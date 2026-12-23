// The desktop shell in a real Electron window (Playwright drives it). Skipped where Electron or Playwright is missing, or on
// Linux without a display (run it with `xvfb-run -a`).
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { makeFixture } from './e2e-helpers.ts';

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const require = createRequire(import.meta.url);

let electronPath = '';
let playwright: any = null;
try {
  electronPath = require('electron') as string;
  playwright = require('playwright');
} catch {
  /* not installed */
}
const skip = !electronPath || !existsSync(electronPath) || !playwright?._electron || (process.platform === 'linux' && !process.env.DISPLAY);

let app: any;
let page: any;
let userData = '';

before(async () => {
  if (skip) return;
  await build({
    entryPoints: [join(root, 'desktop/main.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    outfile: join(root, 'build/desktop/main.cjs'),
    external: ['electron'],
    define: { 'import.meta.url': '__importMetaUrl' },
    banner: { js: "const __importMetaUrl = require('node:url').pathToFileURL(__filename).href;" },
    logLevel: 'error',
  });
  require('node:fs').copyFileSync(join(root, 'desktop/preload.cjs'), join(root, 'build/desktop/preload.cjs'));
  const fx = makeFixture();
  userData = mkdtempSync(join(tmpdir(), 'g-producer-desktop-ud-'));
  app = await playwright._electron.launch({
    executablePath: electronPath,
    args: [...(process.platform === 'linux' ? ['--no-sandbox'] : []), root],
    env: { ...process.env, G_PRODUCER_USER_DATA: userData, G_PRODUCER_CONFIG: fx.config },
  });
  page = await app.firstWindow();
  await page.waitForSelector('#recipe-list button', { timeout: 30000 });
});

after(async () => {
  await app?.close().catch(() => undefined);
});

test('desktop: a real window with the same interface, the bridge, and the tabs of the desktop app', { skip }, async () => {
  assert.equal(await page.evaluate(() => (window as any).gp?.desktop), true);
  assert.equal(await page.title(), 'G-Producer');
  await page.click('#settings-btn');
  assert.deepEqual(await page.locator('#settings-tabs button:visible').allTextContents(), ['General', 'Alerts', 'Categories', 'Updates', 'Backup', 'Help & About']);
  assert.equal(await page.locator('#desktop-box input[type="checkbox"]').count(), 4);
  assert.equal(await page.isChecked('#set-closeToTray'), true, 'closing hides the window in the tray by default');
  assert.equal(await page.isChecked('#set-trayNotice'), true, 'the closing message is on until the person asks not to see it');
  assert.equal(await page.isChecked('#set-startAtLogin'), false, 'nothing starts at login until it is switched on');
  await page.click('#tab-updates');
  assert.equal(await page.isChecked('#set-checkUpdates'), true);
  await page.click('#tab-help');
  assert.match(await page.textContent('#help-body'), /Electron \d+/);
  assert.equal(await page.isVisible('#help-logs'), true);
  await page.click('#settings-close');
});

test('desktop: the bridge opens only the pages it allows, and gives the real paths of the system dialogs', { skip }, async () => {
  assert.equal(await page.evaluate(() => (window as any).gp.openExternal('https://example.com/')), false);
  assert.equal(await page.evaluate(() => (window as any).gp.openExternal('file:///etc/passwd')), false);
  await app.evaluate(({ dialog }: any) => {
    dialog.showOpenDialog = async (...args: any[]) => ({ canceled: false, filePaths: args.length ? ['/audio/one.wav', '/audio/two.wav'] : [] });
  });
  assert.deepEqual(await page.evaluate(() => (window as any).gp.pickFiles({})), ['/audio/one.wav', '/audio/two.wav']);
  assert.equal(await page.evaluate(() => (window as any).gp.pickFile({})), '/audio/one.wav');
  assert.equal(await page.evaluate(() => (window as any).gp.pickFolder({})), '/audio/one.wav', 'a folder comes from the system dialog too');
});

test('desktop: the page asks for files through the system dialog when it is in the app', { skip }, async () => {
  await app.evaluate(({ dialog }: any) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: ['/audio/picked.wav'] });
  });
  await page.click('#recipe-list button >> nth=0');
  await page.locator('#element-list button:has-text("Browse")').first().click();
  await page.waitForFunction(() => (document.querySelector('#element-list input[id^="file-"]') as HTMLInputElement | null)?.value === '/audio/picked.wav');
  assert.equal(await page.isVisible('#browser[open]'), false, 'the in-page browser is not used in the app');
});

test('desktop: closing the window keeps the program running in the tray, and a second start brings the window back', { skip }, async () => {
  const hidden = await app.evaluate(async ({ BrowserWindow }: any) => {
    const w = BrowserWindow.getAllWindows()[0];
    w.close();
    await new Promise((r) => setTimeout(r, 400));
    return !w.isDestroyed() && !w.isVisible();
  });
  assert.equal(hidden, true, 'hidden, not closed: the automatic start keeps working');
  const shown = await app.evaluate(async ({ app: electronApp, BrowserWindow }: any) => {
    electronApp.emit('second-instance');
    await new Promise((r) => setTimeout(r, 400));
    return BrowserWindow.getAllWindows().some((w: any) => w.isVisible());
  });
  assert.equal(shown, true);
});

test('desktop: settings are kept in the shell\'s own file, the log says what started, support info has no names', { skip }, async () => {
  await page.click('#settings-btn');
  await page.check('#set-keepAwake');
  await page.uncheck('#set-closeToTray');
  await page.click('#settings-close');
  await page.waitForFunction(() => true);
  await new Promise((r) => setTimeout(r, 800));
  const saved = JSON.parse(readFileSync(join(userData, 'desktop.json'), 'utf8'));
  assert.equal(saved.keepAwake, true);
  assert.equal(saved.closeToTray, false);
  assert.equal(saved.startAtLogin, false);
  const logs = readdirSync(join(userData, 'logs'));
  assert.ok(logs.some((n) => /^g-producer_\d{2}-\d{2}-\d{4}\.log$/.test(n)), 'one log file per day');
  assert.match(readFileSync(join(userData, 'logs', logs[0] as string), 'utf8'), /G-Producer 26\.\d+\.\d+ starting/);
  const info = await page.evaluate(() => (window as any).gp.supportInfo());
  assert.match(info, /^G-Producer \d+\.\d+\.\d+\nElectron /);
  assert.ok(!info.includes(userData));
});

test('desktop: a shortcut can name the configuration, relative to its own folder (/config=file)', { skip }, async () => {
  const fx2 = makeFixture();
  const ud = mkdtempSync(join(tmpdir(), 'g-producer-desktop-cfg-'));
  const env: Record<string, string | undefined> = { ...process.env, G_PRODUCER_USER_DATA: ud, G_PRODUCER_ALLOW_SECOND: '1' };
  delete env.G_PRODUCER_CONFIG;
  const second = await playwright._electron.launch({
    executablePath: electronPath,
    cwd: dirname(fx2.config),
    args: [...(process.platform === 'linux' ? ['--no-sandbox'] : []), root, `/config=${basename(fx2.config)}`],
    env,
  });
  try {
    const win = await second.firstWindow();
    await win.waitForSelector('#recipe-list button', { timeout: 30000 });
    assert.ok((await win.locator('#recipe-list button').count()) > 0, 'the shows of that file are listed');
  } finally {
    await second.close().catch(() => undefined);
  }
});

test('desktop: the page can write to the clipboard (Copy CMD, copy address, support info)', { skip }, async () => {
  await app.evaluate(({ BrowserWindow, clipboard }: any) => {
    BrowserWindow.getAllWindows()[0].show();
    BrowserWindow.getAllWindows()[0].focus();
    clipboard.clear();
  });
  const failed = await page.evaluate(() => navigator.clipboard.writeText('copied by the page').then(() => '', (e: Error) => e.message));
  assert.equal(failed, '', 'the write is allowed');
  assert.equal(await app.evaluate(({ clipboard }: any) => clipboard.readText()), 'copied by the page');
});

test('desktop: the installed app also runs a show for a downloader, with no window, while the app is open', { skip }, async () => {
  const fx2 = makeFixture();
  const out = fx2.newOut();
  const env: Record<string, string | undefined> = { ...process.env, G_PRODUCER_USER_DATA: userData };
  delete env.G_PRODUCER_CONFIG;
  const run = (args: string[]) => spawnSync(electronPath, [...(process.platform === 'linux' ? ['--no-sandbox'] : []), root, ...args], { env, encoding: 'utf8', timeout: 90_000 });
  const ok = run(['run', '--config', fx2.config, '--recipe', 'demo-news', '--input', `vox=${join(fx2.samples, 'vox2.wav')}`, '--out-dir', out]);
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(readdirSync(out).filter((name) => name.endsWith('.wav')).length, 1, 'the file was made');
  const unknown = run(['run', '--config', fx2.config, '--recipe', 'no-such-show']);
  assert.notEqual(unknown.status, 0);
  assert.match(unknown.stderr, /RECIPE_NOT_FOUND/);
});
