import assert from 'node:assert/strict';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { startServer } from '../src/server/server.ts';
import type { RunningServer } from '../src/server/server.ts';
import { makeFixture } from './e2e-helpers.ts';
import type { Fixture } from './e2e-helpers.ts';

let fx: Fixture;
let server: RunningServer;
let base: string;

before(async () => {
  fx = makeFixture();
  // work on a copy so that the saving tests do not disturb other tests of this file
  copyFileSync(fx.config, join(fx.dir, 'ui-config.json'));
  server = await startServer({ configPath: join(fx.dir, 'ui-config.json'), port: 0 });
  base = server.url.replace(/\/$/, '');
});
after(async () => {
  await server.close();
});

const headers = { 'Content-Type': 'application/json', 'X-G-Producer': '1' };
const api = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(base + path, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: res.status, body: (await res.json().catch(() => null)) as any, res };
};

test('state: version, contracts, ffmpeg', async () => {
  const { status, body } = await api('GET', '/api/state');
  assert.equal(status, 200);
  assert.deepEqual(body.contracts, [1]);
  assert.equal(body.ffmpeg.ok, true);
  assert.ok(body.home && body.sep);
});

test('recipes: list, save a new one, rename, delete; one backup is kept; an unchanged save does not rewrite', async () => {
  const list = await api('GET', '/api/recipes');
  assert.ok(list.body.recipes.some((r: { id: string }) => r.id === 'demo-news'));
  const recipe = { id: 'ui-new', name: 'From the UI', elements: [{ type: 'element', media: 'samples/e0.wav', points: { cutOutMs: 2500 } }] };
  const saved = await api('PUT', '/api/recipes/ui-new', recipe);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.ok(saved.body.recipes.some((r: { id: string }) => r.id === 'ui-new'));
  assert.ok(existsSync(join(fx.dir, 'ui-config.json.bak')), 'a backup of the previous file');
  const renamed = await api('PUT', '/api/recipes/ui-new', { ...recipe, id: 'ui-renamed' });
  assert.equal(renamed.status, 200);
  const ids = renamed.body.recipes.map((r: { id: string }) => r.id);
  assert.ok(ids.includes('ui-renamed') && !ids.includes('ui-new'));
  const before = readFileSync(join(fx.dir, 'ui-config.json'), 'utf8');
  await api('PUT', '/api/recipes/ui-renamed', { ...recipe, id: 'ui-renamed' });
  assert.equal(readFileSync(join(fx.dir, 'ui-config.json'), 'utf8'), before);
  const gone = await api('DELETE', '/api/recipes/ui-renamed');
  assert.equal(gone.status, 200);
  assert.ok(!gone.body.recipes.some((r: { id: string }) => r.id === 'ui-renamed'));
  assert.equal((await api('DELETE', '/api/recipes/ui-renamed')).status, 404);
});

test('saving refuses an invalid recipe, a duplicate id and a secret-looking field; the file is untouched', async () => {
  const text = readFileSync(join(fx.dir, 'ui-config.json'), 'utf8');
  const bad = await api('PUT', '/api/recipes/x', { id: 'x', name: 'X', elements: [{ type: 'bed', media: 'b.wav' }] });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error.code, 'CONFIG_INVALID');
  const dup = await api('PUT', '/api/recipes/other', { id: 'demo-news', name: 'Dup', elements: [{ type: 'element', media: 'a.wav', points: { cutOutMs: 1 } }] });
  assert.equal(dup.status, 400);
  const secret = await api('PUT', '/api/recipes/s', { id: 's', name: 'S', password: 'x', elements: [{ type: 'element', media: 'a.wav', points: { cutOutMs: 1 } }] });
  assert.equal(secret.status, 400);
  assert.equal(readFileSync(join(fx.dir, 'ui-config.json'), 'utf8'), text);
});

test('preview: plan, measured voice points, warnings and the command in three shells', async () => {
  const recipe = (await api('GET', '/api/recipes')).body.recipes.find((r: { id: string }) => r.id === 'demo-news');
  const { status, body } = await api('POST', '/api/preview', { production: recipe, inputs: { vox: join(fx.samples, 'vox.wav') } });
  assert.equal(status, 200);
  assert.equal(body.status, 'ok');
  assert.ok(Math.abs(body.plan.totalMs - 11100) <= 30);
  const vox = body.preview.elements.find((e: { type: string }) => e.type === 'vox');
  assert.ok(Math.abs(vox.cutInMs - 500) <= 30 && Math.abs(vox.cutOutMs - 6500) <= 30);
  assert.match(body.commands.posix, /-filter_complex/);
  assert.match(body.commands.cmd, /-filter_complex/);
  assert.ok(body.warnings.some((w: { code: string }) => w.code === 'VOX_LEADING_SILENCE_TRIMMED'));
  const missing = await api('POST', '/api/preview', { production: recipe, inputs: { vox: join(fx.dir, 'nope.wav') } });
  assert.equal(missing.body.status, 'input-error');
  assert.equal(missing.body.error.code, 'INPUT_MISSING');
});

test('run: test mode gives playable audio (with ranges); run mode writes the output file', async () => {
  const recipe = (await api('GET', '/api/recipes')).body.recipes.find((r: { id: string }) => r.id === 'demo-news');
  const inputs = { vox: join(fx.samples, 'vox.wav') };
  const test = await api('POST', '/api/run', { mode: 'test', production: recipe, inputs });
  assert.equal(test.body.status, 'ok', JSON.stringify(test.body.error));
  assert.match(test.body.audioUrl, /^\/api\/test-audio\/[0-9a-f]{16}\.wav$/);
  const audio = await fetch(base + test.body.audioUrl, { headers: { Range: 'bytes=0-43' } });
  assert.equal(audio.status, 206);
  assert.equal(Buffer.from(await audio.arrayBuffer()).subarray(0, 4).toString(), 'RIFF');
  const out = fx.newOut();
  const real = await api('POST', '/api/run', { mode: 'run', production: recipe, inputs, outDir: out });
  assert.equal(real.body.status, 'ok', JSON.stringify(real.body.error));
  assert.ok(existsSync(join(out, 'demo-news.wav')));
  assert.equal(real.body.audioUrl, null);
  const noDefault = (await api('GET', '/api/recipes')).body.recipes.find((r: { id: string }) => r.id === 'demo-nodefault');
  const failed = await api('POST', '/api/run', { mode: 'run', production: noDefault, inputs: {}, outDir: out });
  assert.equal(failed.body.status, 'input-error');
  assert.equal(failed.body.error.code, 'SLOT_MISSING');
});

test('file browser lists folders and audio files only, and refuses relative paths', async () => {
  const { body } = await api('GET', `/api/fs?dir=${encodeURIComponent(fx.samples)}`);
  const names = body.entries.map((e: { name: string }) => e.name);
  assert.ok(names.includes('vox.wav'));
  assert.ok(!names.includes('not-audio.txt'));
  assert.equal(body.entries.find((e: { name: string }) => e.name === 'vox.wav').kind, 'file');
  assert.equal((await api('GET', '/api/fs?dir=relative/path')).status, 400);
});

test('security: only this server\'s own host, a custom header for changes, same-origin only, no path traversal, CSP', async () => {
  const send = (opts: { path: string; method?: string; headers?: Record<string, string> }) =>
    new Promise<{ status: number; headers: Record<string, string | string[] | undefined>; text: string }>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port: server.port, path: opts.path, method: opts.method ?? 'GET', headers: opts.headers }, (res) => {
        let text = '';
        res.on('data', (c) => (text += c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, text }));
      });
      req.on('error', reject);
      req.end(opts.method === 'POST' || opts.method === 'PUT' ? '{}' : undefined);
    });
  assert.equal((await send({ path: '/api/state', headers: { Host: 'evil.example' } })).status, 403, 'DNS rebinding');
  assert.equal((await send({ path: '/api/preview', method: 'POST' })).status, 403, 'no custom header');
  assert.equal((await send({ path: '/api/preview', method: 'POST', headers: { 'X-G-Producer': '1', Origin: 'http://evil.example' } })).status, 403, 'foreign origin');
  assert.equal((await send({ path: '/api/recipes/demo-news', method: 'PUT', headers: { 'X-G-Producer': '1', Origin: `http://127.0.0.1:${server.port}`, 'Content-Type': 'application/json' } })).status, 400, 'same origin passes the guard');
  const page = await send({ path: '/' });
  assert.equal(page.status, 200);
  assert.match(String(page.headers['content-security-policy']), /script-src 'self'/);
  assert.equal(page.headers['x-content-type-options'], 'nosniff');
  assert.equal((await send({ path: '/..%2f..%2fpackage.json' })).status, 404);
  assert.equal((await send({ path: '/%2e%2e/package.json' })).status, 404);
  assert.equal((await send({ path: '/package.json' })).status, 404);
  assert.equal((await send({ path: '/', method: 'POST' })).status, 405);
});

test('the server refuses to listen on anything but the local machine', async () => {
  await assert.rejects(startServer({ configPath: fx.config, port: 0, host: '0.0.0.0' }), /local machine/);
});

test('a bad configuration stops the server from starting', async () => {
  const path = join(fx.dir, 'broken.json');
  writeFileSync(path, '{ not json');
  await assert.rejects(startServer({ configPath: path, port: 0 }), /not valid JSON/);
});

test('waveform: peak envelope of a file (a full-level tone is near the top, silence is flat)', async () => {
  const { status, body } = await api('GET', `/api/waveform?path=${encodeURIComponent(join(fx.samples, 'e0.wav'))}&bins=100`);
  assert.equal(status, 200);
  assert.ok(Math.abs(body.durationMs - 9000) <= 5);
  assert.ok(body.peaks.length >= 90 && body.peaks.length <= 101, `bins ${body.peaks.length}`);
  assert.ok(body.peaks.every((p: number) => p >= 0 && p <= 1));
  assert.ok(Math.max(...body.peaks) > 0.1 && Math.max(...body.peaks) < 0.2, 'sine at the default amplitude (1/8)');
  const voice = await api('GET', `/api/waveform?path=${encodeURIComponent(join(fx.samples, 'vox.wav'))}&bins=130`);
  const first = voice.body.peaks.slice(0, 5);
  const middle = voice.body.peaks.slice(60, 65);
  assert.ok(Math.max(...first) < 0.01 && Math.min(...middle) > 0.05, 'silence at the start of the voice, tone in the middle');
});

test('silence suggestions: the start and end of a voice, and refusals', async () => {
  const { body } = await api('GET', `/api/silence?path=${encodeURIComponent(join(fx.samples, 'vox.wav'))}`);
  assert.ok(Math.abs(body.leadingEndMs - 500) <= 30);
  assert.ok(Math.abs(body.trailingStartMs - 6500) <= 30);
  assert.equal(body.allSilent, false);
  assert.equal((await api('GET', '/api/silence?path=')).status, 400);
  assert.equal((await api('GET', `/api/waveform?path=${encodeURIComponent(join(fx.samples, 'not-audio.txt'))}`)).status, 400);
  assert.equal((await api('GET', `/api/waveform?path=${encodeURIComponent(join(fx.dir, 'missing.wav'))}`)).status, 400);
});

test('watch status: recipes with a trigger, their files and their state', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'g-producer-apiwatch-'));
  const file = join(dir, 'in.wav');
  copyFileSync(join(fx.samples, 'vox.wav'), file);
  const config = { schemaVersion: 1, productions: [{ id: 'w', name: 'W', output: { path: join(dir, 'w.wav') }, elements: [{ type: 'vox', slot: 'v' }], trigger: { watch: [{ path: file, slot: 'v' }, { path: join(dir, 'later.wav') }], start: 'all' } }] };
  const path = join(dir, 'config.json');
  writeFileSync(path, JSON.stringify(config));
  const other = await startServer({ configPath: path, port: 0, watch: { pollMs: 100, settleMs: 200 } });
  try {
    const res = await fetch(other.url + 'api/watch');
    const body = (await res.json()) as any;
    assert.equal(body.running, true);
    assert.equal(body.recipes[0].id, 'w');
    assert.equal(body.recipes[0].need, 2);
    assert.equal(body.recipes[0].total, 2);
    assert.deepEqual(body.recipes[0].items.map((i: any) => i.state), ['waiting', 'missing']);
    assert.deepEqual(body.history, []);
  } finally {
    await other.close();
  }
  const quiet = await startServer({ configPath: path, port: 0, watch: false });
  try {
    const body = (await (await fetch(quiet.url + 'api/watch')).json()) as any;
    assert.equal(body.running, false);
  } finally {
    await quiet.close();
  }
});

test('listening: a source file gets a one-off address, plays with byte ranges, and only audio files are accepted', async () => {
  const made = await api('POST', '/api/listen', { path: join(fx.samples, 'vox.wav') });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  assert.match(made.body.url, /^\/api\/listen\/[0-9a-f]{16}$/);
  const whole = await fetch(base + made.body.url);
  assert.equal(whole.status, 200);
  assert.equal(whole.headers.get('content-type'), 'audio/wav');
  const size = Number(whole.headers.get('content-length'));
  assert.equal((await whole.arrayBuffer()).byteLength, size);
  const part = await fetch(base + made.body.url, { headers: { Range: 'bytes=0-99' } });
  assert.equal(part.status, 206);
  assert.equal((await part.arrayBuffer()).byteLength, 100);
  assert.equal((await fetch(base + '/api/listen/0000000000000000')).status, 404, 'an unknown id is gone');
  assert.equal((await api('POST', '/api/listen', { path: join(fx.dir, 'ui-config.json') })).status, 400, 'a config file is not audio');
  const missing = await api('POST', '/api/listen', { path: join(fx.samples, 'nope.wav') });
  assert.equal(missing.body.error.code, 'INPUT_MISSING', 'a missing file is reported');
  const noHeader = await fetch(base + '/api/listen', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: join(fx.samples, 'vox.wav') }) });
  assert.equal(noHeader.status, 403, 'a page that is not ours cannot ask for it');
});

test('ffmpeg: choose which one to use; a missing, relative or too old one is refused and nothing is saved', async () => {
  const state = (await api('GET', '/api/state')).body.ffmpeg;
  assert.equal(state.ok, true);
  assert.equal(state.tooOld, false);
  assert.equal(state.configured, null);
  assert.ok(state.path);

  assert.equal((await api('PUT', '/api/ffmpeg', { path: 'ffmpeg' })).status, 400, 'a relative path is refused');
  assert.equal((await api('PUT', '/api/ffmpeg', { path: join(fx.dir, 'nope') })).body.error.code, 'INPUT_MISSING');

  if (process.platform !== 'win32') {
    // a folder with an "ffmpeg" that knows nothing: too old
    const old = join(fx.dir, 'old-ffmpeg');
    mkdirSync(old);
    for (const name of ['ffmpeg', 'ffprobe']) {
      writeFileSync(join(old, name), '#!/bin/sh\necho "ffmpeg version 4.3.2"\nexit 0\n');
      chmodSync(join(old, name), 0o755);
    }
    const refused = await api('PUT', '/api/ffmpeg', { path: old });
    assert.equal(refused.body.error.code, 'FFMPEG_TOO_OLD');
    assert.match(refused.body.error.params.version, /4\.3\.2/);
    assert.equal((await api('GET', '/api/state')).body.ffmpeg.configured, null, 'not saved');

    // the real one, given as a folder and as a file, is saved and shown; then back to the system's choice
    const { execFileSync } = await import('node:child_process');
    const real = execFileSync('sh', ['-c', 'command -v ffmpeg']).toString().trim();
    const saved = await api('PUT', '/api/ffmpeg', { path: real });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(saved.body.ffmpeg.configured, real);
    assert.equal(saved.body.ffmpeg.path, real);
    const byFolder = await api('PUT', '/api/ffmpeg', { path: real.slice(0, real.lastIndexOf('/')) });
    assert.equal(byFolder.body.ffmpeg.configured, real, 'a folder means the ffmpeg inside it');
    assert.equal((await api('DELETE', '/api/ffmpeg')).body.ffmpeg.configured, null);

    // Test looks without saving: the one the system finds (nothing typed), a given one, a refused one
    const found = await api('POST', '/api/ffmpeg/test', { path: '' });
    assert.equal(found.body.ok, true);
    assert.ok(found.body.version && found.body.path);
    assert.equal(typeof found.body.olderMode, 'boolean');
    assert.equal((await api('POST', '/api/ffmpeg/test', { path: old })).body.error.code, 'FFMPEG_TOO_OLD');
    assert.equal((await api('GET', '/api/state')).body.ffmpeg.configured, null, 'a test saves nothing');
  }
});
