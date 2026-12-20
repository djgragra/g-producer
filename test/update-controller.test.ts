import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { UpdateController } from '../src/desktop/update-controller.ts';
import type { UpdateHost, UpdateState } from '../src/desktop/update-controller.ts';

// the installer of the system the test runs on (the controller picks it like the app does)
const NAME = process.platform === 'win32' ? 'G-Producer-Setup-26.12.2.exe' : process.platform === 'darwin' ? `G-Producer-26.12.2${process.arch === 'arm64' ? '-arm64' : '-x64'}.dmg` : 'G-Producer-26.12.2.AppImage';
const payload = Buffer.alloc(120_000, 3);
const sha = crypto.createHash('sha256').update(payload).digest('hex');
const base = 'https://github.com/djgragra/g-producer/releases/download/v26.12.2/';

const release = (tag = 'v26.12.2') => ({
  tag_name: tag,
  body: '- A better thing',
  assets: [NAME, 'SHA256SUMS.txt'].map((n) => ({ name: n, size: payload.length, browser_download_url: `${base}${n}` })),
});

function fakeFetch(opts: { rel?: unknown; status?: number; sums?: string } = {}) {
  return async (url: string, init?: { signal?: AbortSignal }): Promise<Response> => {
    if (url.startsWith('https://api.github.com/')) return new Response(JSON.stringify(opts.rel ?? release()), { status: opts.status ?? 200 });
    if (url.endsWith('SHA256SUMS.txt')) return new Response(opts.sums ?? `${sha}  ${NAME}\n`);
    return new Response(new Blob([payload]).stream(), { headers: { 'content-length': String(payload.length) } });
  };
}

function setup(over: Partial<UpdateHost> = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'g-producer-upd-'));
  const settingsFile = path.join(dir, 'config.json');
  fs.writeFileSync(settingsFile, '{"schemaVersion":1,"productions":[]}');
  const states: UpdateState[] = [];
  let choice = {};
  let last: UpdateState['lastCheck'] = null;
  const host: UpdateHost = {
    current: '26.12.1',
    fetchFn: fakeFetch(),
    downloadDir: path.join(dir, 'dl'),
    settingsFile,
    backupDir: path.join(dir, 'backups'),
    platform: 'win32',
    now: () => 1_000,
    getChoice: () => choice,
    setChoice: (c) => { choice = c; },
    getLastCheck: () => last,
    setLastCheck: (c) => { last = c; },
    busy: () => false,
    watching: () => false,
    onState: (s) => states.push(s),
    pageUrl: (lang) => `https://onairgarage.com/${lang}/tools/g-producer/`,
    ...over,
  };
  return { controller: new UpdateController(host), states, dir, host };
}

test('update: a check finds the newer version and shows the banner; it downloads nothing by itself', async () => {
  const { controller, dir } = setup();
  const s = await controller.check();
  assert.equal(s.phase, 'available');
  assert.equal(s.latest, '26.12.2');
  assert.equal(s.banner, true);
  assert.equal(s.hasInstaller, true);
  assert.equal(s.lastCheck?.ok, true);
  assert.equal(fs.existsSync(path.join(dir, 'dl', NAME)), false, 'a check never downloads');
});

test('update: same version, or an unreachable server, says so and shows nothing', async () => {
  const same = setup({ fetchFn: fakeFetch({ rel: release('v26.12.1') }) });
  assert.equal((await same.controller.check()).phase, 'idle');
  const down = setup({ fetchFn: fakeFetch({ status: 500 }) });
  const s = await down.controller.check();
  assert.equal(s.phase, 'idle');
  assert.deepEqual(s.lastCheck, { at: 1000, ok: false, error: 'GitHub HTTP 500' });
});

test('update: download with progress, verified, then "Close and install" keeps a safety copy and starts the installer on Windows', async () => {
  const { controller, states, dir } = setup();
  await controller.check();
  const s = await controller.download();
  assert.equal(s.phase, 'ready');
  assert.ok(states.some((x) => x.phase === 'downloading'));
  const answer = controller.install();
  assert.equal(answer.ok, true);
  if (answer.ok) {
    assert.equal(answer.plan.kind, 'run-installer');
    assert.equal(answer.plan.quit, true);
    assert.equal(path.basename(answer.plan.file), NAME);
    assert.ok(answer.safetyCopy && fs.readFileSync(answer.safetyCopy, 'utf8').includes('schemaVersion'));
  }
  assert.ok(fs.existsSync(path.join(dir, 'backups', 'pre-update-26.12.1.json')));
});

test('update: a checksum that does not match is an error, the file is deleted and install is refused', async () => {
  const { controller, dir } = setup({ fetchFn: fakeFetch({ sums: `${'0'.repeat(64)}  ${NAME}\n` }) });
  await controller.check();
  const s = await controller.download();
  assert.equal(s.phase, 'error');
  assert.match(s.error ?? '', /checksum-mismatch/);
  assert.deepEqual(fs.existsSync(path.join(dir, 'dl')) ? fs.readdirSync(path.join(dir, 'dl')) : [], []);
  assert.deepEqual(controller.install(), { ok: false, reason: 'not-ready' });
});

test('update: install is refused while a run is working and asks first when files are watched', async () => {
  let busy = true;
  let watching = true;
  const { controller } = setup({ busy: () => busy, watching: () => watching });
  await controller.check();
  await controller.download();
  assert.deepEqual(controller.install(), { ok: false, reason: 'busy' });
  busy = false;
  assert.deepEqual(controller.install(), { ok: false, reason: 'confirm' });
  assert.equal(controller.install(true).ok, true);
  watching = false;
  assert.equal(controller.install().ok, true);
});

test('update: "remind me later" and "skip this version" hide the banner, a newer version brings it back', async () => {
  let now = 1_000;
  const { controller, host } = setup({ now: () => now });
  await controller.check();
  assert.equal(controller.remindLater().banner, false);
  now += 25 * 3_600_000;
  assert.equal(controller.state().banner, true, 'a day later');
  assert.equal(controller.skip().banner, false);
  now += 90 * 86_400_000;
  assert.equal(controller.state().banner, false, 'skipped until a newer one');
  host.fetchFn = fakeFetch({ rel: { ...release('v26.12.3'), assets: [] } });
  const s = await controller.check();
  assert.equal(s.latest, '26.12.3');
  assert.equal(s.banner, true);
  assert.equal(s.hasInstaller, false, 'a release without installers offers no download');
});

test('update: cancelling a download leaves nothing behind and the update stays available', async () => {
  const slow = async (url: string, init?: { signal?: AbortSignal }): Promise<Response> => {
    if (url.startsWith('https://api.github.com/')) return new Response(JSON.stringify(release()));
    if (url.endsWith('SHA256SUMS.txt')) return new Response(`${sha}  ${NAME}\n`);
    const stream = new ReadableStream({
      pull(c) {
        return new Promise((_, reject) => init?.signal?.addEventListener('abort', () => { c.error(new Error('aborted')); reject(new Error('aborted')); }));
      },
    });
    return new Response(stream, { headers: { 'content-length': '1000' } });
  };
  const { controller, dir } = setup({ fetchFn: slow });
  await controller.check();
  const pending = controller.download();
  await new Promise((r) => setTimeout(r, 50));
  controller.cancel();
  const s = await pending;
  assert.equal(s.phase, 'available');
  assert.deepEqual(fs.existsSync(path.join(dir, 'dl')) ? fs.readdirSync(path.join(dir, 'dl')).filter((n) => n.endsWith('.part')) : [], []);
});
