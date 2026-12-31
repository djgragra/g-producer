// The local server behind the web interface (docs/SPEC.md section 4.5, docs/ARCHITECTURE.md section 8).
// Loopback only. No framework, no runtime dependency. It is a driver: it builds requests for the same run service
// the command line uses and holds no audio logic.

import { randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, readdir, readFile, rm, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { homedir, platform } from 'node:os';
import { dirname, extname, isAbsolute, resolve, sep } from 'node:path';
import { isSea } from 'node:sea';
import { fileURLToPath } from 'node:url';
import { applyImport, BackupError, backupFileName, buildBackup, missingSecrets, prepareImport } from '../app/backup.ts';
import { AlertService, healthOf } from '../app/alerts.ts';
import { buildAlert } from '../app/alert-texts.ts';
import { loadConfig } from '../app/config.ts';
import { notifyAll, realDeps, sendEmail, sendTelegram } from '../app/notify.ts';
import type { NotifyDeps } from '../app/notify.ts';
import { channelProblem, normalizeNotifications, NotificationStore } from '../app/notify-settings.ts';
import { dashboardStats, readRunLog } from '../app/runlog.ts';
import type { Sealer } from '../app/secrets.ts';
import { ConfigStore } from '../app/store.ts';
import { Watcher } from '../app/watcher.ts';
import type { WatcherOptions } from '../app/watcher.ts';
import { zenonFind } from '../adapters/zenon.ts';
import type { SqlRunner } from '../adapters/zenon-db.ts';
import { ZenonDbStore } from './zenon-db-store.ts';
import { cookieValue, LoginLimiter, SESSION_COOKIE, Sessions } from './network-auth.ts';
import { networkHostHeaders, NetworkStore, networkUrls, verifyPassword } from './network-store.ts';
import type { NetworkSettings } from './network-store.ts';
import { runRequest } from '../app/run.ts';
import type { RunRequest } from '../app/run.ts';
import { formatCommand } from '../core/command.ts';
import { ProducerError } from '../core/errors.ts';
import type { MediaToolchain, PeaksInfo, ProbeInfo, SilenceInfo } from '../core/ports.ts';
import type { ConfigSpec, ProductionSpec } from '../core/types.ts';
import { createDeps } from '../compose.ts';
import { checkCapabilities, FfmpegToolchain, missingFeatures } from '../ffmpeg/toolchain.ts';
import { CONTRACT_VERSIONS, VERSION } from '../version.ts';
import { readWebFile } from './web-assets.ts';

const MAX_BODY = 1_000_000;
const KEEP_TESTS = 5;
const AUDIO_FILE = /\.(wav|wave|mp3|flac|aif|aiff|ogg|opus|m4a|aac|wma)$/i;
const KEEP_LISTENS = 40;
const AUDIO_TYPES: Record<string, string> = {
  '.wav': 'audio/wav',
  '.wave': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.flac': 'audio/flac',
  '.aif': 'audio/aiff',
  '.aiff': 'audio/aiff',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
};

/** Streams a file with byte ranges, so that a player can seek. */
async function streamAudio(req: IncomingMessage, res: ServerResponse, file: string, contentType: string): Promise<void> {
  const info = await stat(file);
  const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''));
  let start = 0;
  let end = info.size - 1;
  if (range) {
    if (range[1] !== '') start = Number(range[1]);
    if (range[2] !== '') end = Math.min(end, Number(range[2]));
    if (range[1] === '' && range[2] !== '') {
      start = Math.max(0, info.size - Number(range[2]));
      end = info.size - 1;
    }
    if (start > end) {
      res.writeHead(416, { 'Content-Range': `bytes */${info.size}` });
      return void res.end();
    }
  }
  res.writeHead(range ? 206 : 200, {
    'Content-Type': contentType,
    'Accept-Ranges': 'bytes',
    'Content-Length': end - start + 1,
    ...(range ? { 'Content-Range': `bytes ${start}-${end}/${info.size}` } : {}),
  });
  createReadStream(file, { start, end }).pipe(res);
}

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "media-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.wav': 'audio/wav',
};

export interface ServerOptions {
  configPath: string;
  port: number;
  /** Loopback only: any other address is refused. Other computers are let in through the network access (D-089), set in the page. */
  host?: string;
  /** Start the watcher for the recipes that have a trigger (default: yes). */
  watch?: boolean | WatcherOptions;
  /** The words that start G-Producer without a window, for the command the page offers to a downloader. */
  cliCommand?: string[];
  /** Where the watcher reports what it does. */
  log?: (message: string) => void;
  /** Alerts (failed, not run for a while): on by default. */
  alerts?: boolean;
  /** Seals the secrets of the alert settings with the system keystore (the desktop shell gives one). */
  sealer?: Sealer;
  /** Shows a desktop notice (the desktop shell gives one). */
  desktopNotice?: (title: string, body: string) => void;
  /** Replaces the network and the mail transport of the alerts (tests). */
  notifyDeps?: NotifyDeps;
  /** Replaces the SQL Server connection of the Zenon Media database (tests). */
  zenonDbRunner?: SqlRunner;
}

export interface RunningServer {
  url: string;
  port: number;
  /** True while a run started from the page, or an automatic start, is working (the desktop shell refuses to update then). */
  busy(): boolean;
  /** The addresses other computers can use, or [] while the network access is off or could not start. */
  networkUrls(): string[];
  /** True when at least one recipe has an automatic start that is being watched. */
  watching(): boolean;
  close(): Promise<void>;
}

/** probe, silence and peak results are cached by file identity, so that a live preview does not re-read the same audio. */
function cached(inner: MediaToolchain): MediaToolchain {
  const probes = new Map<string, ProbeInfo>();
  const silences = new Map<string, SilenceInfo>();
  const waves = new Map<string, PeaksInfo>();
  const key = async (path: string, extra = ''): Promise<string> => {
    const info = await stat(path).catch(() => null);
    return info ? `${path}|${info.size}|${Math.round(info.mtimeMs)}|${extra}` : '';
  };
  const wrapped = Object.create(inner) as MediaToolchain;
  wrapped.probe = async (path) => {
    const k = await key(path);
    const hit = k ? probes.get(k) : undefined;
    if (hit) return hit;
    const value = await inner.probe(path);
    if (k) probes.set(k, value);
    return value;
  };
  wrapped.detectSilence = async (path, threshold, minMs) => {
    const k = await key(path, `${threshold}|${minMs}`);
    const hit = k ? silences.get(k) : undefined;
    if (hit) return hit;
    const value = await inner.detectSilence(path, threshold, minMs);
    if (k) silences.set(k, value);
    return value;
  };
  wrapped.peaks = async (path, bins) => {
    const k = await key(path, String(bins));
    const hit = k ? waves.get(k) : undefined;
    if (hit) return hit;
    const value = await inner.peaks(path, bins);
    if (k) waves.set(k, value);
    return value;
  };
  return wrapped;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': TYPES['.json'] as string, 'Content-Length': Buffer.byteLength(text) });
  res.end(text);
}

function errorBody(error: unknown): { status: number; body: { error: { code: string; message: string; params: Record<string, unknown> } } } {
  if (error instanceof ProducerError) {
    const status = error.code === 'RECIPE_NOT_FOUND' ? 404 : 400;
    return { status, body: { error: { code: error.code, message: error.message, params: error.params } } };
  }
  return { status: 500, body: { error: { code: 'INTERNAL', message: `Unexpected error: ${(error as Error).message}`, params: {} } } };
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw new ProducerError('JOB_INVALID', 'The request is too large');
    chunks.push(chunk as Buffer);
  }
  if (size === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new ProducerError('JOB_INVALID', 'The request is not valid JSON');
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function inputsOf(raw: unknown): { slot: string; path: string }[] {
  if (raw === undefined) return [];
  if (!isObject(raw)) throw new ProducerError('JOB_INVALID', '"inputs" must be an object of slot: path');
  return Object.entries(raw)
    .filter(([, path]) => typeof path === 'string' && path !== '')
    .map(([slot, path]) => ({ slot, path: path as string }));
}

export async function startServer(options: ServerOptions): Promise<RunningServer> {
  const host = options.host ?? '127.0.0.1';
  if (!['127.0.0.1', 'localhost', '::1'].includes(host)) {
    throw new ProducerError('JOB_INVALID', 'The interface listens on the local machine (127.0.0.1). To let other computers of the network in, switch on Settings → General → Network access (it asks for a password).');
  }
  const store = new ConfigStore(resolve(options.configPath));
  await store.load(); // fails early with CONFIG_INVALID
  const zenonDb = new ZenonDbStore(store.path, options.sealer ?? null, process.env, options.zenonDbRunner);
  const baseDeps = createDeps(() => undefined, { zenonDb: () => zenonDb.lookup() });
  const make = baseDeps.createToolchain;
  const toolchains = new Map<string, MediaToolchain>();
  baseDeps.createToolchain = (path) => {
    const k = path ?? '';
    let value = toolchains.get(k);
    if (!value) {
      value = cached(make(path));
      toolchains.set(k, value);
    }
    return value;
  };

  const watcher =
    options.watch === false ? null : new Watcher(store.path, baseDeps, { ...(typeof options.watch === 'object' ? options.watch : {}), ...(options.log ? { log: options.log } : {}) });
  await watcher?.start();

  const notifications = new NotificationStore(store.path, options.sealer ?? null);
  const notifyDeps = options.notifyDeps ?? realDeps(options.desktopNotice);
  const alerts = options.alerts === false ? null : new AlertService({ configPath: store.path, notifications, deps: notifyDeps, ...(options.log ? { log: options.log } : {}) });
  alerts?.start();

  const tests = new Map<string, { file: string; dir: string }>();
  // source files the page may play (an element's own audio): an opaque id per file, never a path in a URL
  const listens = new Map<string, string>();
  let chain: Promise<unknown> = Promise.resolve();
  let pending = 0;
  const exclusive = <T>(job: () => Promise<T>): Promise<T> => {
    pending++;
    const next = chain.then(job, job).finally(() => pending--);
    chain = next.catch(() => undefined);
    return next;
  };
  let allowedHosts: string[] = [];

  // network access (D-089): a second listener, only while it is switched on and has a password
  const networkStore = new NetworkStore(store.path);
  const sessions = new Sessions();
  const limiter = new LoginLimiter();
  const remoteRequests = new WeakSet<IncomingMessage>();
  let netSettings: NetworkSettings = await networkStore.load();
  let netServer: Server | null = null;
  let netPort = 0;

  /** The Zenon adapter of the configuration, if any: its name and the folder that contains "Sounds". */
  function zenonOf(config: ConfigSpec): { name: string; root: string } | null {
    const adapter = (config.adapters ?? []).find((a) => a.type === 'zenon');
    const root = adapter?.options?.root;
    return adapter && typeof root === 'string' ? { name: adapter.name, root } : null;
  }

  /** The Zenon Media database settings for the page: everything but the password, which never leaves the server. */
  async function zenonDbBody(): Promise<unknown> {
    const { settings, retype, sealed, fromEnv } = await zenonDb.load();
    const { password, ...shown } = settings;
    return { ...shown, hasPassword: password !== '', retype, sealed, fromEnv };
  }

  /** The network access for the page: never the hash. `remote` tells the page it cannot change it from here. */
  async function networkBody(remote: boolean): Promise<unknown> {
    const saved = await networkStore.load();
    return {
      enabled: saved.enabled,
      port: saved.port,
      hosts: saved.hosts,
      hasPassword: saved.passwordHash !== '',
      remote,
      listening: netServer !== null,
      urls: netServer ? networkUrls(netPort, netSettings.hosts) : [],
    };
  }

  async function stateBody(): Promise<unknown> {
    const loaded = await store.load();
    const toolchain = new FfmpegToolchain({ ffmpegPath: loaded.config.ffmpeg?.path ?? null });
    let ffmpeg: Record<string, unknown>;
    try {
      const info = await toolchain.info();
      const capabilities = await checkCapabilities(toolchain);
      const missing = missingFeatures(capabilities);
      // `path` = the one in use, `configured` = the one chosen here (null: the one the system finds); `tooOld` = it lacks something
      ffmpeg = { ok: true, version: info.ffmpegVersion, path: info.ffmpegPath, configured: loaded.config.ffmpeg?.path ?? null, capabilities, tooOld: missing.length > 0 };
    } catch (error) {
      ffmpeg = { ok: false, code: error instanceof ProducerError ? error.code : 'INTERNAL', configured: loaded.config.ffmpeg?.path ?? null };
    }
    return {
      version: VERSION,
      contracts: CONTRACT_VERSIONS,
      platform: `${platform()}`,
      node: process.version,
      configPath: store.path,
      cliCommand: options.cliCommand ?? (isSea() ? [process.execPath] : [process.execPath, fileURLToPath(new URL('../cli/bin.ts', import.meta.url))]),
      configDir: loaded.dir,
      zenon: zenonOf(loaded.config),
      home: homedir(),
      sep,
      ffmpeg,
    };
  }

  async function listDir(dirParam: string | null): Promise<unknown> {
    if (dirParam === null || dirParam === '') {
      if (platform() === 'win32') {
        const drives: { name: string; kind: 'dir' }[] = [];
        for (const letter of 'CDEFGHIJKLMNOPQRSTUVWXYZ') {
          if (await access(`${letter}:\\`).then(() => true, () => false)) drives.push({ name: `${letter}:\\`, kind: 'dir' });
        }
        return { dir: '', parent: null, entries: drives, home: homedir() };
      }
      dirParam = homedir();
    }
    if (!isAbsolute(dirParam)) throw new ProducerError('INPUT_MISSING', 'The folder must be an absolute path', { dir: dirParam });
    let names;
    try {
      names = await readdir(dirParam, { withFileTypes: true });
    } catch {
      throw new ProducerError('INPUT_MISSING', `Cannot open the folder ${dirParam}`, { dir: dirParam });
    }
    const entries: { name: string; kind: 'dir' | 'file' }[] = [];
    for (const entry of names) {
      if (entry.name.startsWith('.')) continue;
      if (entry.isDirectory()) entries.push({ name: entry.name, kind: 'dir' });
      else if (entry.isFile() && AUDIO_FILE.test(entry.name)) entries.push({ name: entry.name, kind: 'file' });
    }
    entries.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'dir' ? -1 : 1));
    const parent = dirname(dirParam);
    return { dir: dirParam, parent: parent === dirParam ? (platform() === 'win32' ? '' : null) : parent, entries: entries.slice(0, 2000), home: homedir() };
  }

  function productionOf(body: Record<string, unknown>): ProductionSpec {
    if (!isObject(body.production)) throw new ProducerError('JOB_INVALID', 'Missing "production"');
    return body.production as unknown as ProductionSpec;
  }

  async function handleApi(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const route = `${req.method} ${url.pathname}`;
    const recipeMatch = /^\/api\/recipes\/([^/]+)$/.exec(url.pathname);

    if (route === 'GET /api/state') return sendJson(res, 200, await stateBody());

    if (route === 'GET /api/recipes') {
      const loaded = await store.load();
      return sendJson(res, 200, { recipes: loaded.config.productions, warnings: loaded.warnings, settings: loaded.config.settings ?? {} });
    }

    if (route === 'GET /api/notifications') return sendJson(res, 200, { ...(await notifications.load()), desktop: Boolean(options.desktopNotice) });

    if (route === 'PUT /api/notifications') {
      const body = await readBody(req);
      await notifications.save(body);
      void alerts?.check();
      return sendJson(res, 200, { ...(await notifications.load()), desktop: Boolean(options.desktopNotice) });
    }

    if (route === 'POST /api/notifications/test') {
      const body = await readBody(req);
      if (!isObject(body) || (body.channel !== 'telegram' && body.channel !== 'email' && body.channel !== 'desktop')) throw new ProducerError('JOB_INVALID', 'Missing "channel"');
      // what is on the page is tested, saved or not; a secret left empty on the page is the saved one
      const saved = (await notifications.load()).settings;
      const given = normalizeNotifications(body.settings ?? saved);
      if (given.telegram.botToken === '') given.telegram.botToken = saved.telegram.botToken;
      if (given.email.pass === '') given.email.pass = saved.email.pass;
      const message = buildAlert(given.language, { kind: 'test', show: '' }, given.installation);
      if (body.channel === 'desktop') {
        if (!options.desktopNotice) return sendJson(res, 200, { ok: false, error: 'not-available' });
        const report = await notifyAll({ ...given, telegram: { ...given.telegram, enabled: false }, email: { ...given.email, enabled: false }, desktop: true }, message, notifyDeps, [0]);
        return sendJson(res, 200, report.desktop ?? { ok: false, error: 'not-available' });
      }
      const problem = channelProblem(given, body.channel);
      if (problem) return sendJson(res, 200, { ok: false, error: problem });
      const result = body.channel === 'telegram' ? await sendTelegram(given, `${message.subject}\n\n${message.body}`, notifyDeps, [0]) : await sendEmail(given, message.subject, message.body, notifyDeps, [0]);
      return sendJson(res, 200, result);
    }

    if (route === 'GET /api/stats') {
      const loaded = await loadConfig(store.path);
      const stats = dashboardStats(await readRunLog(store.path), new Date());
      const names = new Map(loaded.config.productions.map((p) => [p.id, p.name]));
      return sendJson(res, 200, { ...stats, shows: stats.shows.map((s) => ({ ...s, name: names.get(s.id) ?? s.id })), recentFailures: stats.recentFailures.map((f) => ({ ...f, name: names.get(f.id) ?? f.id })), showCount: loaded.config.productions.length });
    }

    if (route === 'GET /api/alerts') {
      const loaded = await loadConfig(store.path);
      const runs = await readRunLog(store.path);
      const now = new Date();
      return sendJson(res, 200, { shows: alerts ? loaded.config.productions.map((p) => healthOf(p, runs, alerts.state, now)) : [] });
    }

    if (route === 'POST /api/categories') {
      const body = await readBody(req);
      if (!isObject(body) || typeof body.name !== 'string') throw new ProducerError('JOB_INVALID', 'Missing "name"');
      let loaded;
      if (body.action === 'rename' && typeof body.to === 'string') loaded = await store.renameCategory(body.name, body.to);
      else if (body.action === 'delete') loaded = await store.deleteCategory(body.name, typeof body.moveTo === 'string' ? body.moveTo : '');
      else if (body.action === 'color') loaded = await store.setCategoryColor(body.name, typeof body.color === 'string' ? body.color : null);
      else throw new ProducerError('JOB_INVALID', 'Unknown category action');
      await watcher?.reload();
      return sendJson(res, 200, { recipes: loaded.config.productions, settings: loaded.config.settings ?? {} });
    }

    if (recipeMatch && req.method === 'PUT') {
      const id = decodeURIComponent(recipeMatch[1] as string);
      const body = await readBody(req);
      if (!isObject(body)) throw new ProducerError('JOB_INVALID', 'The body must be a recipe');
      const spec = body as unknown as ProductionSpec;
      const exists = (await store.load()).config.productions.some((p) => p.id === id);
      const loaded = await store.saveRecipe(spec, exists ? id : undefined);
      await watcher?.reload();
      return sendJson(res, 200, { recipes: loaded.config.productions, saved: spec.id });
    }

    if (recipeMatch && req.method === 'DELETE') {
      const loaded = await store.deleteRecipe(decodeURIComponent(recipeMatch[1] as string));
      await watcher?.reload();
      return sendJson(res, 200, { recipes: loaded.config.productions });
    }

    if (route === 'GET /api/backup') {
      const loaded = await store.load();
      return sendJson(res, 200, { name: backupFileName(), file: buildBackup(loaded.config) });
    }

    if (route === 'POST /api/backup/import') {
      const body = await readBody(req);
      if (!isObject(body)) throw new ProducerError('JOB_INVALID', 'The body must be an object');
      const mode = body.mode === 'add' ? 'add' : 'replace';
      let incoming;
      try {
        incoming = prepareImport(body.file);
      } catch (error) {
        if (error instanceof BackupError) return sendJson(res, 200, { ok: false, reason: error.reason });
        throw error;
      }
      const current = (await store.load()).config;
      const loaded = await store.replaceConfig(applyImport(current, incoming, mode));
      await watcher?.reload();
      return sendJson(res, 200, { ok: true, mode, recipes: loaded.config.productions, added: loaded.config.productions.length - (mode === 'add' ? current.productions.length : 0), retype: missingSecrets() });
    }

    if (route === 'POST /api/preview') {
      const body = await readBody(req);
      if (!isObject(body)) throw new ProducerError('JOB_INVALID', 'The body must be an object');
      const request: RunRequest = {
        mode: 'run',
        jobId: 'preview',
        configPath: store.path,
        production: productionOf(body),
        inputs: inputsOf(body.inputs),
        dryRun: true,
      };
      const outcome = await runRequest(request, baseDeps, new AbortController().signal);
      const command = outcome.result.command;
      const commands = command
        ? {
            posix: formatCommand(command[0] as string, command.slice(1), 'posix'),
            cmd: formatCommand(command[0] as string, command.slice(1), 'cmd'),
            powershell: formatCommand(command[0] as string, command.slice(1), 'powershell'),
          }
        : null;
      return sendJson(res, 200, { status: outcome.result.status, error: outcome.result.error, warnings: outcome.result.warnings, plan: outcome.result.plan, preview: outcome.result.preview ?? null, commands });
    }

    if (route === 'POST /api/run') {
      const body = await readBody(req);
      if (!isObject(body)) throw new ProducerError('JOB_INVALID', 'The body must be an object');
      const mode = body.mode === 'test' ? 'test' : 'run';
      const request: RunRequest = {
        mode,
        jobId: `ui-${Date.now().toString(36)}`,
        configPath: store.path,
        production: productionOf(body),
        inputs: inputsOf(body.inputs),
        ...(typeof body.outDir === 'string' && body.outDir !== '' ? { outputDir: body.outDir } : {}),
      };
      const outcome = await exclusive(() => runRequest(request, baseDeps, new AbortController().signal));
      if (mode === 'run') void alerts?.check();
      let audioUrl: string | null = null;
      const output = outcome.result.outputs[0];
      if (mode === 'test' && output) {
        const id = randomBytes(8).toString('hex');
        tests.set(id, { file: output.path, dir: dirname(output.path) });
        audioUrl = `/api/test-audio/${id}.wav`;
        while (tests.size > KEEP_TESTS) {
          const oldest = tests.keys().next().value as string;
          const old = tests.get(oldest);
          tests.delete(oldest);
          if (old) await rm(old.dir, { recursive: true, force: true }).catch(() => undefined);
        }
      }
      return sendJson(res, 200, { ...outcome.result, audioUrl });
    }

    const audioMatch = /^\/api\/test-audio\/([0-9a-f]{16})\.wav$/.exec(url.pathname);
    if (audioMatch && req.method === 'GET') {
      const entry = tests.get(audioMatch[1] as string);
      if (!entry) return sendJson(res, 404, { error: { code: 'INPUT_MISSING', message: 'That test render is gone', params: {} } });
      return streamAudio(req, res, entry.file, 'audio/wav');
    }

    // listening to one element's own file: the page asks for an id (POST, with the page's header), then plays it
    if (route === 'POST /api/listen') {
      const body = await readBody(req);
      const raw = isObject(body) && typeof body.path === 'string' ? body.path : '';
      const loaded = await store.load();
      const path = isAbsolute(raw) ? raw : resolve(loaded.dir, raw);
      if (raw === '' || !AUDIO_FILE.test(path)) throw new ProducerError('INPUT_NOT_AUDIO', 'Give the path of an audio file', { path: raw });
      const info = await stat(path).catch(() => null);
      if (!info?.isFile()) throw new ProducerError('INPUT_MISSING', `File not found: ${path}`, { path });
      const id = randomBytes(8).toString('hex');
      listens.set(id, path);
      while (listens.size > KEEP_LISTENS) listens.delete(listens.keys().next().value as string);
      return sendJson(res, 200, { url: `/api/listen/${id}` });
    }
    const listenMatch = /^\/api\/listen\/([0-9a-f]{16})$/.exec(url.pathname);
    if (listenMatch && req.method === 'GET') {
      const file = listens.get(listenMatch[1] as string);
      if (!file) return sendJson(res, 404, { error: { code: 'INPUT_MISSING', message: 'That file is not available for listening any more', params: {} } });
      return streamAudio(req, res, file, AUDIO_TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream');
    }

    // the ffmpeg path is a program that G-Producer runs: a remote page must not be able to choose it
    if (remoteRequests.has(req) && ['PUT /api/ffmpeg', 'POST /api/ffmpeg/test', 'DELETE /api/ffmpeg'].includes(route)) {
      return sendJson(res, 403, { error: { code: 'JOB_INVALID', message: 'ffmpeg can only be set on the computer where G-Producer runs', params: {} } });
    }

    if (route === 'PUT /api/ffmpeg' || route === 'POST /api/ffmpeg/test') {
      const body = await readBody(req);
      let path = isObject(body) && typeof body.path === 'string' ? body.path.trim() : '';
      const testing = route === 'POST /api/ffmpeg/test';
      // a test with nothing typed looks at the one the system finds
      let target: string | null = null;
      if (!(testing && path === '')) {
        if (path === '' || !isAbsolute(path)) {
          throw new ProducerError('CONFIG_INVALID', 'Give the full path of ffmpeg, or of the folder that contains ffmpeg and ffprobe', { path });
        }
        const info = await stat(path).catch(() => null);
        if (!info) throw new ProducerError('INPUT_MISSING', `Not found: ${path}`, { path });
        if (info.isDirectory()) path = resolve(path, platform() === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
        target = path;
      }
      // it has to run, have its ffprobe beside it and know the filters and options the engine uses, or it is not saved
      const candidate = new FfmpegToolchain({ ffmpegPath: target });
      const found = await candidate.info();
      const missing = missingFeatures(await checkCapabilities(candidate));
      if (missing.length > 0) {
        throw new ProducerError('FFMPEG_TOO_OLD', `This ffmpeg (${found.ffmpegVersion}) lacks: ${missing.join(', ')}`, { version: found.ffmpegVersion, missing: missing.join(', ') });
      }
      if (testing) {
        return sendJson(res, 200, { ok: true, version: found.ffmpegVersion, path: found.ffmpegPath, olderMode: !(await candidate.supportsAmixNormalize()) });
      }
      await store.setFfmpegPath(path);
      return sendJson(res, 200, await stateBody());
    }

    if (route === 'DELETE /api/ffmpeg') {
      await store.setFfmpegPath(null);
      return sendJson(res, 200, await stateBody());
    }

    if (route === 'PUT /api/zenon') {
      const body = await readBody(req);
      const root = isObject(body) && typeof body.root === 'string' ? body.root.trim() : '';
      if (root === '' || !isAbsolute(root)) {
        throw new ProducerError('CONFIG_INVALID', 'Give the full path of the folder that contains "Sounds"', { path: root });
      }
      const info = await stat(root).catch(() => null);
      if (!info?.isDirectory()) throw new ProducerError('INPUT_MISSING', `Folder not found: ${root}`, { path: root });
      const hasSounds = await stat(resolve(root, 'Sounds')).then((s) => s.isDirectory(), () => false);
      const loaded = await store.setZenonRoot(root);
      return sendJson(res, 200, { zenon: zenonOf(loaded.config), hasSounds });
    }

    if (route === 'DELETE /api/zenon') {
      const loaded = await store.setZenonRoot(null);
      return sendJson(res, 200, { zenon: zenonOf(loaded.config) });
    }

    if (route === 'GET /api/zenon/item') {
      const zenon = zenonOf((await store.load()).config);
      if (!zenon) return sendJson(res, 200, { configured: false });
      const id = url.searchParams.get('id') ?? '';
      let path: string;
      let exists: boolean;
      try {
        ({ path, exists } = await zenonFind(zenon.root, id.trim()));
      } catch {
        return sendJson(res, 200, { configured: true, valid: false });
      }
      let durationMs: number | undefined;
      let fileTitle: string | undefined;
      if (exists) {
        const toolchain = baseDeps.createToolchain((await store.load()).config.ffmpeg?.path);
        const probed = await toolchain.probe(path).then((p) => p, () => undefined);
        durationMs = probed?.durationMs;
        fileTitle = probed?.title;
      }
      // the points and the name stored in Zenon Media's database, when it is set up (a failure is shown, never hidden)
      let db: Record<string, unknown> | undefined;
      const lookup = await zenonDb.lookup();
      if (lookup) {
        try {
          const item = await lookup.find(id);
          db = item ? { found: true, name: item.name, title: item.title, introMs: item.introMs, points: item.points, raw: item.raw } : { found: false };
        } catch (error) {
          db = { error: error instanceof ProducerError ? { code: error.code, message: error.message, ...(error.params ?? {}) } : { code: 'INTERNAL', message: 'The database could not be read.' } };
        }
      }
      return sendJson(res, 200, { configured: true, valid: true, path, exists, ...(durationMs !== undefined ? { durationMs } : {}), ...(fileTitle ? { fileTitle } : {}), ...(db ? { db } : {}) });
    }

    if (route === 'GET /api/network') return sendJson(res, 200, await networkBody(remoteRequests.has(req)));

    if (route === 'PUT /api/network') {
      // only from the computer where G-Producer runs: a remote page can neither switch the access off nor change the password
      if (remoteRequests.has(req)) return sendJson(res, 403, { error: { code: 'JOB_INVALID', message: 'Forbidden', params: {} } });
      const previous = netSettings;
      const next = await networkStore.prepare((await readBody(req)) as Record<string, unknown>);
      try {
        await applyNetwork(next);
      } catch (error) {
        await applyNetwork(previous).catch(() => undefined);
        throw error;
      }
      await networkStore.write(next);
      return sendJson(res, 200, await networkBody(false));
    }

    if (route === 'POST /api/logout') {
      sessions.end(sessionOf(req));
      res.setHeader('Set-Cookie', Sessions.expiredCookie());
      return sendJson(res, 200, { ok: true });
    }

    if (route === 'GET /api/zenon/db') return sendJson(res, 200, await zenonDbBody());

    if (route === 'PUT /api/zenon/db') {
      await zenonDb.save(await readBody(req));
      return sendJson(res, 200, await zenonDbBody());
    }

    if (route === 'DELETE /api/zenon/db') {
      await zenonDb.clear();
      return sendJson(res, 200, await zenonDbBody());
    }

    if (route === 'POST /api/zenon/db/test') {
      // what is typed on the page is tested, saved or not; an empty password is the saved one
      try {
        const lookup = await zenonDb.lookupFor(await readBody(req));
        return sendJson(res, 200, { ok: true, ...(await lookup.test()) });
      } catch (error) {
        if (error instanceof ProducerError) return sendJson(res, 200, { ok: false, code: error.code, message: error.message, ...(error.params ?? {}) });
        throw error;
      }
    }

    if (route === 'GET /api/watch') return sendJson(res, 200, watcher ? watcher.status() : { running: false, recipes: [], history: [] });

    if (route === 'GET /api/fs') return sendJson(res, 200, await listDir(url.searchParams.get('dir')));

    if (route === 'GET /api/waveform' || route === 'GET /api/silence') {
      const loaded = await store.load();
      const raw = url.searchParams.get('path') ?? '';
      const path = isAbsolute(raw) ? raw : resolve(loaded.dir, raw);
      if (raw === '' || !AUDIO_FILE.test(path)) throw new ProducerError('INPUT_NOT_AUDIO', 'Give the path of an audio file', { path: raw });
      const info = await stat(path).catch(() => null);
      if (!info?.isFile()) throw new ProducerError('INPUT_MISSING', `File not found: ${path}`, { path });
      const toolchain = baseDeps.createToolchain(loaded.config.ffmpeg?.path);
      if (route === 'GET /api/waveform') {
        const bins = Math.max(50, Math.min(2000, Number(url.searchParams.get('bins') ?? 800) || 800));
        return sendJson(res, 200, await toolchain.peaks(path, bins));
      }
      const threshold = Number(url.searchParams.get('threshold') ?? -50);
      const minMs = Number(url.searchParams.get('min') ?? 100);
      const probe = await toolchain.probe(path);
      const silence = await toolchain.detectSilence(path, Number.isFinite(threshold) ? threshold : -50, Number.isFinite(minMs) && minMs > 0 ? minMs : 100);
      return sendJson(res, 200, { durationMs: probe.durationMs, ...silence });
    }

    return sendJson(res, 404, { error: { code: 'JOB_INVALID', message: 'Unknown request', params: {} } });
  }

  async function handleStatic(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const name = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\/+/, '');
    const data = await readWebFile(name);
    if (!data) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return void res.end('Not found');
    }
    res.writeHead(200, { 'Content-Type': TYPES[extname(name).toLowerCase()] ?? 'application/octet-stream', 'Content-Length': data.length });
    res.end(req.method === 'HEAD' ? undefined : data);
  }

  const PUBLIC_REMOTE = new Set(['/login.html', '/login.js', '/login.css', '/style.css', '/assets/icon.png']);

  function sessionOf(req: IncomingMessage): string | undefined {
    return cookieValue(req.headers.cookie, SESSION_COOKIE);
  }

  async function handleLogin(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const address = req.socket.remoteAddress ?? '?';
    const wait = limiter.wait(address);
    if (wait > 0) return sendJson(res, 429, { error: { code: 'AUTH_LOCKED', message: 'Too many attempts', params: { seconds: wait } } });
    const body = await readBody(req);
    const password = isObject(body) && typeof body.password === 'string' ? body.password : '';
    const current = await networkStore.load();
    if (!current.enabled || current.passwordHash === '' || !verifyPassword(password, current.passwordHash)) {
      limiter.fail(address);
      await new Promise((done) => setTimeout(done, 400)); // slows a guessing script down
      return sendJson(res, 401, { error: { code: 'AUTH_FAILED', message: 'Wrong password', params: {} } });
    }
    limiter.ok(address);
    res.setHeader('Set-Cookie', sessions.cookie(sessions.create()));
    sendJson(res, 200, { ok: true });
  }

  const onRequest = (remote: boolean) => (req: IncomingMessage, res: ServerResponse): void => {
    res.setHeader('Content-Security-Policy', CSP);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store');
    const url = new URL(req.url ?? '/', 'http://localhost');
    // DNS-rebinding guard: the Host header must be this server's own address.
    const hosts = remote ? networkHostHeaders(netPort, netSettings.hosts) : allowedHosts;
    if (!hosts.includes(String(req.headers.host ?? '').toLowerCase())) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      return void res.end('Forbidden host');
    }
    if (remote) remoteRequests.add(req);
    const mutating = req.method !== 'GET' && req.method !== 'HEAD';
    if (url.pathname.startsWith('/api/')) {
      // A page of another site cannot add this header without a pre-flight request, which is not answered.
      const origin = req.headers.origin;
      if (mutating && (req.headers['x-g-producer'] !== '1' || (origin !== undefined && !hosts.some((h) => origin.toLowerCase() === `http://${h}`)))) {
        return sendJson(res, 403, { error: { code: 'JOB_INVALID', message: 'Forbidden', params: {} } });
      }
    }
    if (remote && !sessions.valid(sessionOf(req))) {
      // from another computer nothing but the login page is served without a session
      if (req.method === 'POST' && url.pathname === '/api/login') {
        handleLogin(req, res).catch((error: unknown) => {
          const { status, body } = errorBody(error);
          if (!res.headersSent) sendJson(res, status, body);
          else res.end();
        });
        return;
      }
      if (!mutating && PUBLIC_REMOTE.has(url.pathname)) return void handleStatic(req, res, url);
      if (url.pathname.startsWith('/api/')) return sendJson(res, 401, { error: { code: 'AUTH_REQUIRED', message: 'Log in first', params: {} } });
      res.writeHead(302, { Location: '/login.html' });
      return void res.end();
    }
    if (url.pathname.startsWith('/api/')) {
      handleApi(req, res, url).catch((error: unknown) => {
        const { status, body } = errorBody(error);
        if (!res.headersSent) sendJson(res, status, body);
        else res.end();
      });
      return;
    }
    if (mutating) {
      res.writeHead(405);
      return void res.end();
    }
    void handleStatic(req, res, url);
  };

  const server: Server = createServer(onRequest(false));

  /** Starts, stops or moves the second listener to match the settings. Throws (and leaves it off) when the port is not free. */
  async function applyNetwork(next: NetworkSettings): Promise<void> {
    const want = next.enabled && next.passwordHash !== '';
    if (netServer && (!want || netPort !== next.port)) {
      const old = netServer;
      netServer = null;
      old.closeAllConnections();
      await new Promise<void>((done) => old.close(() => done()));
    }
    if (netSettings.passwordHash !== next.passwordHash || !want) sessions.clear();
    netSettings = next;
    if (!want || netServer) return;
    const listener = createServer(onRequest(true));
    try {
      await new Promise<void>((done, fail) => {
        listener.once('error', fail);
        listener.listen(next.port, '0.0.0.0', () => done());
      });
    } catch (error) {
      const inUse = (error as NodeJS.ErrnoException).code === 'EADDRINUSE';
      throw new ProducerError('JOB_INVALID', inUse ? `Network access: port ${next.port} is already in use` : `Network access could not start: ${(error as Error).message}`, { problem: inUse ? 'port-in-use' : 'listen-failed', port: next.port });
    }
    netServer = listener;
    netPort = next.port;
  }

  await new Promise<void>((done, fail) => {
    server.once('error', fail);
    server.listen(options.port, host, () => done());
  });
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : options.port;
  allowedHosts = [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`];
  if (netSettings.enabled && netSettings.passwordHash !== '') {
    // an occupied port must not stop the local interface: the page tells why the access is off
    await applyNetwork(netSettings).catch((error: Error) => options.log?.(`network access is off: ${error.message}`));
  }

  return {
    url: `http://${host === '::1' ? '[::1]' : host}:${port}/`,
    port,
    networkUrls: () => (netServer ? networkUrls(netPort, netSettings.hosts) : []),
    watching: () => (watcher?.status().recipes.length ?? 0) > 0,
    busy: () => pending > 0 || (watcher?.status().recipes.some((r) => r.busy) ?? false),
    async close() {
      sessions.clear();
      if (netServer) {
        netServer.closeAllConnections();
        await new Promise<void>((done) => netServer?.close(() => done()));
        netServer = null;
      }
      watcher?.stop();
      alerts?.stop();
      await new Promise<void>((done) => {
        server.closeAllConnections();
        server.close(() => done());
      });
      for (const { dir } of tests.values()) await rm(dir, { recursive: true, force: true }).catch(() => undefined);
      tests.clear();
    },
  };
}
