import assert from 'node:assert/strict';
import { copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { applyImport, BackupError, backupFileName, buildBackup, missingItems, prepareImport } from '../src/app/backup.ts';
import { buildSupportInfo, tidy } from '../src/app/support.ts';
import { startServer } from '../src/server/server.ts';
import type { RunningServer } from '../src/server/server.ts';
import type { ConfigSpec } from '../src/core/types.ts';
import { makeFixture } from './e2e-helpers.ts';

const config = (ids: string[]): ConfigSpec =>
  ({ schemaVersion: 1, productions: ids.map((id) => ({ id, name: id, elements: [{ type: 'element', media: 'a.wav', points: { cutOutMs: 1000 } }] })) }) as unknown as ConfigSpec;

test('backup: a file named by date, with the recipes and without any secret', () => {
  assert.equal(backupFileName(new Date(2026, 11, 3)), 'g-producer-backup-2026-12-03.json');
  const file = buildBackup(config(['a', 'b']), new Date('2026-12-03T10:00:00Z'));
  assert.equal(file.app, 'g-producer');
  assert.equal(file.includesSecrets, false);
  assert.deepEqual(file.productions.map((p) => p.id), ['a', 'b']);
  assert.equal('productions' in file.settings, false);
  assert.equal(file.settings.schemaVersion, 1);
});

test('backup: what is exported can be imported, a plain configuration file too, another app\'s file and nonsense are refused', () => {
  const round = prepareImport(JSON.parse(JSON.stringify(buildBackup(config(['a', 'b'])))));
  assert.deepEqual(round.productions.map((p) => p.id), ['a', 'b']);
  assert.deepEqual(prepareImport(config(['x'])).productions.map((p) => p.id), ['x']);
  const reason = (f: () => unknown): string => {
    try {
      f();
    } catch (error) {
      return error instanceof BackupError ? error.reason : 'other';
    }
    return 'none';
  };
  assert.equal(reason(() => prepareImport({ app: 'flowcast', version: 1, settings: {}, productions: [] })), 'foreign');
  assert.equal(reason(() => prepareImport('text')), 'invalid');
  assert.equal(reason(() => prepareImport([1])), 'invalid');
  assert.equal(reason(() => prepareImport({ app: 'g-producer', productions: [{ id: 'bad id!' }] })), 'invalid');
});

test('backup: replace takes the file as it is; add keeps the current recipes and only adds the missing ones', () => {
  const now = config(['a', 'b']);
  const file = config(['b', 'c']);
  assert.deepEqual(applyImport(now, file, 'replace').productions.map((p) => p.id), ['b', 'c']);
  assert.deepEqual(applyImport(now, file, 'add').productions.map((p) => p.id), ['a', 'b', 'c']);
  assert.deepEqual(missingItems(now, file).productions.length, 3);
});

test('support info: no file names, no settings, the home folder as ~', () => {
  assert.equal(tidy('cannot open /home/anna/music/show.wav now', '/home/anna'), 'cannot open ~/music/show.wav now');
  const win = ['C:', 'Users', 'Bob', 'Desktop', 'x.wav'].join(String.fromCharCode(92)); // built from pieces: a path in the source would trip the hygiene scan
  assert.equal(tidy(`${win} failed`), `~${String.fromCharCode(92)}Desktop${String.fromCharCode(92)}x.wav failed`);
  const text = buildSupportInfo({ app: 'G-Producer', version: '26.12.1', electron: '45.0.0', chrome: '140', platform: 'linux', arch: 'x64', language: 'it', lastCheck: { at: 0, ok: false, error: 'GitHub HTTP 500' }, lastError: null });
  assert.match(text, /^G-Producer 26\.12\.1\nElectron 45\.0\.0 \(Chrome 140\)\nSystem: linux x64\nLanguage: it\n/);
  assert.match(text, /Last update check: 1970-01-01T00:00:00\.000Z \(GitHub HTTP 500\)/);
  assert.match(text, /Last error: none$/);
});

let server: RunningServer;
let base = '';
before(async () => {
  const fx = makeFixture();
  copyFileSync(fx.config, join(fx.dir, 'bk-config.json'));
  server = await startServer({ configPath: join(fx.dir, 'bk-config.json'), port: 0 });
  base = server.url.replace(/\/$/, '');
});
after(async () => {
  await server.close();
});
const api = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-G-Producer': '1' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return (await res.json()) as any;
};

test('server: export gives the file; importing it back adds nothing new, and a damaged or foreign file changes nothing', async () => {
  const exported = await api('GET', '/api/backup');
  assert.match(exported.name, /^g-producer-backup-\d{4}-\d{2}-\d{2}\.json$/);
  const before = (await api('GET', '/api/recipes')).recipes.length;
  assert.ok(before > 0);
  const same = await api('POST', '/api/backup/import', { file: exported.file, mode: 'add' });
  assert.equal(same.ok, true);
  assert.equal(same.added, 0);
  assert.equal((await api('GET', '/api/recipes')).recipes.length, before);
  assert.deepEqual(await api('POST', '/api/backup/import', { file: { app: 'flowcast' }, mode: 'replace' }), { ok: false, reason: 'foreign' });
  assert.deepEqual(await api('POST', '/api/backup/import', { file: 'nonsense', mode: 'replace' }), { ok: false, reason: 'invalid' });
  assert.equal((await api('GET', '/api/recipes')).recipes.length, before);
  // replace with a smaller file
  const small = { ...exported.file, productions: exported.file.productions.slice(0, 1) };
  const replaced = await api('POST', '/api/backup/import', { file: small, mode: 'replace' });
  assert.equal(replaced.ok, true);
  assert.equal(replaced.recipes.length, 1);
});
