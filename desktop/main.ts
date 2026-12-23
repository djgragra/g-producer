// The desktop shell (Electron): a real window with the same interface the local server serves, plus what an always-on tool
// needs: tray, start at login, keep awake, one instance, remembered window, logs, and the guided update.
// The engine and the server are the same code the command line uses; this file holds no audio logic.

import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, Notification, powerSaveBlocker, safeStorage, screen, session, shell, Tray } from 'electron';
import type { IpcMainInvokeEvent } from 'electron';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, release } from 'node:os';
import { dirname, join } from 'node:path';
import { buildSupportInfo } from '../src/app/support.ts';
import { defaultConfigPath, ensureConfig } from '../src/cli/app-mode.ts';
import { isAllowedExternal } from '../src/desktop/links.ts';
import { main as commandLine } from '../src/cli/main.ts';
import { configFromArgs, headlessArgs } from '../src/desktop/args.ts';
import { createLogger } from '../src/desktop/logs.ts';
import { applyUserChanges, loadSettings, sanitizeSettings, saveSettings } from '../src/desktop/settings.ts';
import type { DesktopSettings } from '../src/desktop/settings.ts';
import { UpdateController } from '../src/desktop/update-controller.ts';
import { pageUrl, startupKind, sweepPartials, whatsNew } from '../src/desktop/updater.ts';
import { startServer } from '../src/server/server.ts';
import type { RunningServer } from '../src/server/server.ts';
import { VERSION } from '../src/version.ts';
import { AUDIO_EXTENSIONS, say } from './messages.ts';
import type { Lang } from './messages.ts';

const MAX_BACKUP_BYTES = 5_000_000;
const DAY = 86_400_000;
const HIDDEN_START = process.argv.includes('--hidden');

// where the shell keeps its own files; a test can point it somewhere else
if (process.env.G_PRODUCER_USER_DATA) app.setPath('userData', process.env.G_PRODUCER_USER_DATA);
app.setName('G-Producer');

const userData = app.getPath('userData');
const settingsFile = join(userData, 'desktop.json');
const logger = createLogger({ dir: join(userData, 'logs'), prefix: 'g-producer' });
const log = (level: string, message: string, scope = 'app'): void => logger.log(level, message, scope);

let settings: DesktopSettings = sanitizeSettings(null);
let settingsExisted = false;
let server: RunningServer | null = null;
let configPath = '';
let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;
let serverClosed = false;
let blocker: number | null = null;
let controller: UpdateController | null = null;
let pendingWhatsNew: ReturnType<typeof whatsNew> = null;
let saveTimer: ReturnType<typeof setTimeout> | undefined;

const lang = (): Lang => settings.language;
const appRoot = (): string => app.getAppPath();
const assetPath = (name: string): string => join(appRoot(), 'assets', name);

function persist(): void {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveSettings(settingsFile, settings).catch((error: Error) => log('warn', `settings not saved: ${error.message}`));
  }, 300);
}

function noteError(message: string): void {
  settings.lastError = { t: Date.now(), message };
  log('error', message);
  persist();
}

// ---- the window ---------------------------------------------------------------------------------------------
function visibleBounds(): { x?: number; y?: number; width: number; height: number } {
  const w = settings.window;
  if (w.x === undefined || w.y === undefined) return { width: w.width, height: w.height };
  const on = screen.getAllDisplays().some((d) => w.x! < d.bounds.x + d.bounds.width - 40 && w.x! + w.width > d.bounds.x + 40 && w.y! < d.bounds.y + d.bounds.height - 40 && w.y! + 80 > d.bounds.y);
  return on ? { x: w.x, y: w.y, width: w.width, height: w.height } : { width: w.width, height: w.height };
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    ...visibleBounds(),
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: 'G-Producer',
    icon: existsSync(assetPath('icon.png')) ? assetPath('icon.png') : undefined,
    backgroundColor: '#14161a',
    autoHideMenuBar: true,
    webPreferences: { preload: join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  if (settings.window.maximized) win.maximize();
  win.removeMenu();

  const rememberBounds = (): void => {
    if (win.isDestroyed() || win.isMinimized() || win.isFullScreen()) return;
    settings.window.maximized = win.isMaximized();
    if (!win.isMaximized()) {
      const b = win.getBounds();
      settings.window = { ...settings.window, width: b.width, height: b.height, x: b.x, y: b.y };
    }
    persist();
  };
  win.on('resize', rememberBounds);
  win.on('move', rememberBounds);
  win.on('close', (event) => {
    rememberBounds();
    if (quitting) return;
    if (settings.closeToTray && tray) {
      event.preventDefault();
      win.hide();
      // a dialog, as in the other OnAir Garage apps (their common features, 5.5): a system notice is often hidden by
      // Windows (focus assist). It comes at every close until the user ticks "Don't show again" (Settings → General
      // brings it back).
      if (settings.trayNotice) {
        const icon = existsSync(assetPath('icon.png')) ? nativeImage.createFromPath(assetPath('icon.png')).resize({ width: 64, height: 64 }) : undefined;
        void dialog
          .showMessageBox({ type: 'info', title: 'G-Producer', message: say(lang(), 'notice.title'), detail: say(lang(), 'notice.body'), buttons: ['OK'], checkboxLabel: say(lang(), 'notice.dontShow'), checkboxChecked: false, ...(icon ? { icon } : {}) })
          .then((r) => {
            if (!r.checkboxChecked) return;
            settings.trayNotice = false;
            persist();
            mainWindow?.webContents.send('gp:settings', shellSettings()); // the switch in Settings → General follows
          })
          .catch(() => undefined);
      }
    } else {
      quit();
    }
  });
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });

  // the page is only the local server; anything else opens in the system browser (and only the pages we allow)
  const origin = new URL(server!.url).origin;
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternal(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (new URL(url).origin !== origin) {
      event.preventDefault();
      if (isAllowedExternal(url)) void shell.openExternal(url);
    }
  });
  win.webContents.on('render-process-gone', (_e, details) => noteError(`the window process ended: ${details.reason}`));
  win.once('ready-to-show', () => {
    if (!HIDDEN_START) win.show();
  });
  void win.loadURL(server!.url);
  return win;
}

function showWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) mainWindow = createWindow();
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

// ---- tray, login, awake -------------------------------------------------------------------------------------
function buildTray(): void {
  const file = assetPath('icon.png');
  if (!existsSync(file)) return;
  const image = nativeImage.createFromPath(file).resize({ width: 18, height: 18 });
  tray = new Tray(image);
  tray.on('click', showWindow);
  refreshTray();
}

function refreshTray(): void {
  if (!tray) return;
  tray.setToolTip(say(lang(), 'tray.tooltip'));
  tray.setContextMenu(Menu.buildFromTemplate([{ label: say(lang(), 'tray.open'), click: showWindow }, { type: 'separator' }, { label: say(lang(), 'tray.quit'), click: quit }]));
}

function linuxAutostartFile(): string {
  return join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'autostart', 'g-producer.desktop');
}

function applyStartAtLogin(): void {
  try {
    if (process.platform === 'linux') {
      const file = linuxAutostartFile();
      if (settings.startAtLogin) {
        const exec = process.env.APPIMAGE || process.execPath;
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, `[Desktop Entry]\nType=Application\nName=G-Producer\nExec="${exec}" --hidden\nX-GNOME-Autostart-enabled=true\n`);
      } else {
        rmSync(file, { force: true });
      }
    } else {
      app.setLoginItemSettings({ openAtLogin: settings.startAtLogin, args: ['--hidden'] });
    }
  } catch (error) {
    log('warn', `start at login not applied: ${(error as Error).message}`);
  }
}

function applyKeepAwake(): void {
  if (settings.keepAwake && blocker === null) blocker = powerSaveBlocker.start('prevent-app-suspension');
  if (!settings.keepAwake && blocker !== null) {
    powerSaveBlocker.stop(blocker);
    blocker = null;
  }
}

function quit(): void {
  quitting = true;
  app.quit();
}

// ---- update -------------------------------------------------------------------------------------------------
function buildController(): UpdateController {
  return new UpdateController({
    current: VERSION,
    fetchFn: (url, init) => fetch(url, init),
    downloadDir: join(userData, 'updates'),
    settingsFile: configPath,
    backupDir: join(userData, 'backups'),
    language: lang,
    getChoice: () => settings.update,
    setChoice: (choice) => {
      settings.update = choice;
      persist();
    },
    getLastCheck: () => settings.lastCheck,
    setLastCheck: (check) => {
      settings.lastCheck = check;
      persist();
    },
    busy: () => server?.busy() ?? false,
    watching: () => server?.watching() ?? false,
    onState: (state) => mainWindow?.webContents.send('gp:update', state),
    pageUrl: (language) => pageUrl(undefined, language),
  });
}

function scheduleUpdateChecks(): void {
  const run = (): void => {
    if (!settings.checkUpdates) return;
    controller?.check().then((state) => log('info', `update check: ${state.lastCheck?.ok ? (state.latest ? `version ${state.latest} available` : 'up to date') : 'failed'}`, 'update')).catch((error: Error) => log('warn', `update check failed: ${error.message}`, 'update'));
  };
  setTimeout(run, 15_000);
  setInterval(run, DAY);
}

// ---- messages from the page ---------------------------------------------------------------------------------
function trusted(event: IpcMainInvokeEvent): boolean {
  try {
    return server !== null && new URL(event.senderFrame?.url ?? '').origin === new URL(server.url).origin;
  } catch {
    return false;
  }
}

function handle<T>(channel: string, fn: (event: IpcMainInvokeEvent, ...args: any[]) => T | Promise<T>): void {
  ipcMain.handle(channel, async (event, ...args) => {
    if (!trusted(event)) throw new Error('not allowed');
    return fn(event, ...args);
  });
}

function dialogOptions(start: unknown): { defaultPath?: string } {
  return typeof start === 'string' && start !== '' && existsSync(start) ? { defaultPath: start } : {};
}

/** What the page may see and change of the shell's settings. */
function shellSettings(): { startAtLogin: boolean; closeToTray: boolean; trayNotice: boolean; keepAwake: boolean; checkUpdates: boolean; language: string } {
  return { startAtLogin: settings.startAtLogin, closeToTray: settings.closeToTray, trayNotice: settings.trayNotice, keepAwake: settings.keepAwake, checkUpdates: settings.checkUpdates, language: settings.language };
}

function registerIpc(): void {
  handle('gp:state', () => {
    const whats = pendingWhatsNew;
    return {
      version: VERSION,
      electron: process.versions.electron,
      settings: shellSettings(),
      whatsNew: whats,
      update: controller?.state() ?? null,
    };
  });

  handle('gp:set-settings', (_e, changes: unknown) => {
    const before = settings;
    settings = applyUserChanges(settings, changes);
    if (settings.startAtLogin !== before.startAtLogin) applyStartAtLogin();
    if (settings.keepAwake !== before.keepAwake) applyKeepAwake();
    if (settings.language !== before.language) refreshTray();
    persist();
    return shellSettings();
  });

  const pick = async (multiple: boolean, options: unknown): Promise<string[]> => {
    const start = typeof options === 'object' && options !== null ? (options as { start?: unknown }).start : undefined;
    const parent = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
    const config = {
      ...dialogOptions(start),
      properties: multiple ? (['openFile', 'multiSelections'] as ('openFile' | 'multiSelections')[]) : (['openFile'] as 'openFile'[]),
      filters: [{ name: say(lang(), 'dlg.audio'), extensions: AUDIO_EXTENSIONS }, { name: say(lang(), 'dlg.all'), extensions: ['*'] }],
    };
    const result = parent ? await dialog.showOpenDialog(parent, config) : await dialog.showOpenDialog(config);
    return result.canceled ? [] : result.filePaths;
  };
  // a folder (the Zenon archive): the system's own dialog, openDirectory
  handle('gp:pick-folder', async (_e, options: unknown) => {
    const start = typeof options === 'object' && options !== null ? (options as { start?: unknown }).start : undefined;
    const parent = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
    const config = { ...dialogOptions(start), properties: ['openDirectory'] as 'openDirectory'[] };
    const result = parent ? await dialog.showOpenDialog(parent, config) : await dialog.showOpenDialog(config);
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });
  // a file to create: "Save as" (the file need not exist); the page sends the folder and a suggested name
  handle('gp:pick-save', async (_e, options: unknown) => {
    const given = typeof options === 'object' && options !== null ? (options as { start?: unknown; name?: unknown }) : {};
    const name = typeof given.name === 'string' ? given.name.replace(/[\\/:*?"<>|]/g, '_').slice(0, 120) : '';
    const folder = typeof given.start === 'string' && given.start !== '' && existsSync(given.start) ? given.start : '';
    const parent = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
    const config = {
      ...(folder ? { defaultPath: join(folder, name) } : name ? { defaultPath: name } : {}),
      filters: [{ name: say(lang(), 'dlg.audio'), extensions: ['wav'] }, { name: say(lang(), 'dlg.all'), extensions: ['*'] }],
    };
    const result = parent ? await dialog.showSaveDialog(parent, config) : await dialog.showSaveDialog(config);
    if (result.canceled || !result.filePath) return null;
    return /\.[A-Za-z0-9]{2,5}$/.test(result.filePath) ? result.filePath : `${result.filePath}.wav`;
  });
  handle('gp:pick-file', async (_e, options) => (await pick(false, options))[0] ?? null);
  handle('gp:pick-files', (_e, options) => pick(true, options));

  handle('gp:save-text', async (_e, name: unknown, text: unknown) => {
    if (typeof name !== 'string' || typeof text !== 'string' || text.length > MAX_BACKUP_BYTES) return { ok: false };
    const safe = name.replace(/[^\w.-]/g, '_').slice(0, 80) || 'backup.json';
    const parent = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
    const config = { defaultPath: join(app.getPath('documents'), safe), filters: [{ name: say(lang(), 'dlg.json'), extensions: ['json'] }] };
    const result = parent ? await dialog.showSaveDialog(parent, config) : await dialog.showSaveDialog(config);
    if (result.canceled || !result.filePath) return { ok: false };
    writeFileSync(result.filePath, text, { mode: 0o600 });
    log('info', 'backup exported', 'backup');
    return { ok: true };
  });

  handle('gp:open-text', async () => {
    const parent = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
    const config = { properties: ['openFile'] as 'openFile'[], filters: [{ name: say(lang(), 'dlg.json'), extensions: ['json'] }] };
    const result = parent ? await dialog.showOpenDialog(parent, config) : await dialog.showOpenDialog(config);
    const file = result.filePaths[0];
    if (result.canceled || !file) return null;
    if (statSync(file).size > MAX_BACKUP_BYTES) return { tooBig: true };
    return { text: readFileSync(file, 'utf8') };
  });

  handle('gp:open-external', (_e, url: unknown) => {
    if (!isAllowedExternal(url)) return false;
    void shell.openExternal(url as string);
    return true;
  });
  handle('gp:open-logs', async () => {
    mkdirSync(join(userData, 'logs'), { recursive: true });
    return (await shell.openPath(join(userData, 'logs'))) === '';
  });
  handle('gp:support-info', () =>
    buildSupportInfo({
      app: 'G-Producer',
      version: VERSION,
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      platform: process.platform,
      arch: process.arch,
      osRelease: release(),
      language: settings.language,
      lastCheck: settings.lastCheck,
      lastError: settings.lastError,
      home: homedir(),
    }),
  );
  handle('gp:ack-whats-new', () => {
    pendingWhatsNew = null;
    settings.lastSeenVersion = VERSION;
    persist();
    return true;
  });

  handle('gp:update-state', () => controller?.state() ?? null);
  handle('gp:update-check', () => controller?.check());
  handle('gp:update-download', () => controller?.download());
  handle('gp:update-cancel', () => {
    controller?.cancel();
    return true;
  });
  handle('gp:update-remind', () => controller?.remindLater());
  handle('gp:update-skip', () => controller?.skip());
  handle('gp:update-install', async (_e, confirmed: unknown) => {
    const answer = controller?.install(confirmed === true) ?? { ok: false as const, reason: 'not-ready' as const };
    if (!answer.ok) return answer;
    log('info', `installing the update (${answer.plan.kind})`, 'update');
    if (answer.plan.kind === 'run-installer') {
      await shell.openPath(answer.plan.file);
      quit();
    } else if (answer.plan.kind === 'open-image') {
      await shell.openPath(answer.plan.file);
    } else {
      shell.showItemInFolder(answer.plan.file);
    }
    return { ok: true, hint: answer.plan.hint ?? null };
  });
}

// ---- start --------------------------------------------------------------------------------------------------
async function boot(): Promise<void> {
  const loaded = await loadSettings(settingsFile);
  settings = loaded.settings;
  settingsExisted = loaded.existed;
  logger.prune();
  sweepPartials(join(userData, 'updates'));
  log('info', `G-Producer ${VERSION} starting (Electron ${process.versions.electron}, ${process.platform} ${process.arch})`);

  // a shortcut can name the file: `G-Producer.exe /config=shows.json` (relative to the shortcut's folder); then the environment; then the user's folder
  const fromArgs = configFromArgs(process.argv, process.cwd());
  configPath = fromArgs || process.env.G_PRODUCER_CONFIG || defaultConfigPath();
  if (!fromArgs && !process.env.G_PRODUCER_CONFIG) await ensureConfig(configPath);
  else log('info', `configuration from ${fromArgs ? 'the command line' : 'G_PRODUCER_CONFIG'}: ${configPath}`);
  // alerts: secrets are sealed with the system keystore, and the desktop notice is shown here
  const sealer = {
    available: () => safeStorage.isEncryptionAvailable(),
    seal: (plain: string) => safeStorage.encryptString(plain).toString('base64'),
    open: (sealed: string) => {
      try {
        return safeStorage.decryptString(Buffer.from(sealed, 'base64'));
      } catch {
        return '';
      }
    },
  };
  const desktopNotice = (title: string, body: string): void => {
    if (!Notification.isSupported()) throw new Error('Desktop notices are not available here');
    const notice = new Notification({ title, body });
    notice.on('click', () => showWindow());
    notice.show();
  };
  // a downloader starts the same program without a window (`run`); from the sources, Electron needs the app folder too
  const cliCommand = app.isPackaged ? [process.execPath] : [process.execPath, appRoot()];
  server = await startServer({ configPath, port: 0, watch: true, cliCommand, sealer, desktopNotice, log: (line: string) => log('info', line, 'watch') });
  log('info', 'the interface is served on this computer only', 'server');

  // what's new, once, after an update (the CHANGELOG travels inside the app)
  const kind = startupKind(settings.lastSeenVersion, VERSION, settingsExisted);
  if (kind === 'updated') {
    try {
      pendingWhatsNew = whatsNew(readFileSync(join(appRoot(), 'CHANGELOG.md'), 'utf8'), VERSION);
    } catch {
      pendingWhatsNew = null;
    }
    if (!pendingWhatsNew) settings.lastSeenVersion = VERSION;
  } else {
    settings.lastSeenVersion = VERSION;
  }

  controller = buildController();
  registerIpc();
  // the page asks for nothing but to write to the clipboard (Copy CMD, copy an address, support info)
  session.defaultSession.setPermissionRequestHandler((_wc, permission, done) => done(permission === 'clipboard-sanitized-write'));
  buildTray();
  applyStartAtLogin();
  applyKeepAwake();
  mainWindow = createWindow();
  scheduleUpdateChecks();
  persist();
}

/** `G-Producer.exe run …`: no window, no tray, no single-instance lock (the app may well be open), the command line's exit code. */
async function headless(args: string[]): Promise<void> {
  await app.whenReady();
  app.dock?.hide();
  const sealer = {
    available: () => safeStorage.isEncryptionAvailable(),
    seal: (plain: string) => safeStorage.encryptString(plain).toString('base64'),
    open: (sealed: string) => {
      try {
        return safeStorage.decryptString(Buffer.from(sealed, 'base64'));
      } catch {
        return '';
      }
    },
  };
  // without --config the run uses the same shows as the window does
  const hasConfig = args.some((a) => a === '--config' || a.startsWith('--config=')) || Boolean(process.env.G_PRODUCER_CONFIG);
  await commandLine(hasConfig ? args : [...args, '--config', defaultConfigPath()], { sealer });
  app.exit(Number(process.exitCode ?? 0));
}

const cliArgs = headlessArgs(process.argv);
if (cliArgs) {
  void headless(cliArgs).catch((error: Error) => {
    process.stderr.write(`error INTERNAL: ${error.message}\n`);
    app.exit(1);
  });
} else if (!process.env.G_PRODUCER_ALLOW_SECOND && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (app.isReady()) showWindow();
  });
  app.on('activate', () => {
    if (app.isReady()) showWindow();
  });
  // with the window closed the app stays in the tray (it watches files); quitting is explicit
  app.on('window-all-closed', () => undefined);
  app.on('before-quit', (event) => {
    quitting = true;
    if (!serverClosed && server) {
      event.preventDefault();
      serverClosed = true;
      void server
        .close()
        .catch(() => undefined)
        .finally(() => {
          log('info', 'bye');
          void logger.flush().finally(() => app.exit(0));
        });
    }
  });
  app.whenReady().then(boot).catch((error: Error) => {
    log('error', `start failed: ${error.message}`);
    dialog.showErrorBox('G-Producer', say(lang(), 'start.error', { error: error.message }));
    app.exit(1);
  });
}
