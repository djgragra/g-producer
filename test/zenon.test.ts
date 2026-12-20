// Zenon adapter, step M4a: file location from the ID, clear errors, and a real montage through the CLI.
// Fictitious IDs and a temporary folder only: no real path, ID or schema.

import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { createZenon, zenonFind, zenonRelativePath } from '../src/adapters/zenon.ts';
import { ffmpeg, ffprobeDurationMs, makeFixture, runCli } from './e2e-helpers.ts';
import type { Fixture } from './e2e-helpers.ts';

let fx: Fixture;
let root: string;

before(() => {
  fx = makeFixture();
  root = mkdtempSync(join(tmpdir(), 'g-producer-zenon-root-'));
  const put = (rel: string, src: string): void => {
    mkdirSync(join(root, ...rel.split('/').slice(0, -1)), { recursive: true });
    copyFileSync(src, join(root, ...rel.split('/')));
  };
  put('Sounds/00/00/12/34/56.wav', join(fx.samples, 'vox.wav')); // 0.5 s silence + 6 s tone + 0.7 s silence
  put('Sounds/00/00/00/00/07.wav', join(fx.samples, 'closing.wav'));
  ffmpeg(['-f', 'lavfi', '-i', 'sine=f=800:d=2:sample_rate=48000', '-ac', '2', join(root, 'Sounds', 'unused.wav')]);
});

after(() => undefined);

test('the ID is zero-padded to 10 digits and split into five 2-digit groups', () => {
  assert.equal(zenonRelativePath('123456'), 'Sounds/00/00/12/34/56.wav');
  assert.equal(zenonRelativePath('7'), 'Sounds/00/00/00/00/07.wav');
  assert.equal(zenonRelativePath('1234567890'), 'Sounds/12/34/56/78/90.wav');
  assert.equal(zenonRelativePath('42', 'mp3'), 'Sounds/00/00/00/00/42.mp3');
});

test('an ID that is not a number of up to 10 digits is refused (no path tricks)', () => {
  for (const bad of ['', 'abc', '12345678901', '../../etc/passwd', '12 34', '-1', '1.5']) {
    assert.throws(() => zenonRelativePath(bad), (e: Error) => /SOURCE_ADAPTER_FAILED|not a number/.test(`${(e as { code?: string }).code} ${e.message}`), bad);
  }
});

test('configuration: root is required, extension is checked', () => {
  assert.throws(() => createZenon('z', {}, '/tmp'), /needs options\.root/);
  assert.throws(() => createZenon('z', { root: '/x', extension: '../x' }, '/tmp'), /extension/);
});

test('resolve: finds the file; a missing item names the ID and the path, without touching anything', async () => {
  const source = createZenon('z', { root }, '/tmp');
  const found = await source.resolve({ source: 'z', item: ' 123456 ' });
  assert.equal(found.media, join(root, 'Sounds', '00', '00', '12', '34', '56.wav'));
  assert.equal(found.cutOutMs, undefined, 'points are not invented: the engine measures them');
  await assert.rejects(() => source.resolve({ source: 'z', item: '999' }), /item "999" has no file at/);
});

test('end to end: a production built from Zenon IDs gets its points measured from the audio', async () => {
  const cfg = {
    schemaVersion: 1,
    adapters: [{ type: 'zenon', name: 'zenon', options: { root } }],
    productions: [
      {
        id: 'from-ids', name: 'From IDs',
        elements: [
          { type: 'vox', ref: { source: 'zenon', item: '123456' } },
          { type: 'vox', ref: { source: 'zenon', item: '7' } },
        ],
      },
      { id: 'missing', name: 'Missing', elements: [{ type: 'vox', ref: { source: 'zenon', item: '555' } }] },
    ],
  };
  const path = join(fx.dir, 'config-zenon.json');
  writeFileSync(path, JSON.stringify(cfg));
  const out = fx.newOut();
  const ok = await runCli(['run', '--config', path, '--recipe', 'from-ids', '--out-dir', out, '--result', '-']);
  assert.equal(ok.code, 0, ok.stderr);
  const result = JSON.parse(ok.stdout);
  // two voices: 6 s of sound (0.5 s lead, 0.7 s tail trimmed) and the 4 s jingle file, one after the other
  assert.equal(result.plan.totalMs, 10_100, 'voice 6000 (silences measured and trimmed) + jingle 4000 + 100 end gap');
  const file = result.outputs?.[0]?.path ?? result.outputs?.final?.path;
  assert.ok(typeof file === 'string', JSON.stringify(result.outputs));
  assert.ok(Math.abs(ffprobeDurationMs(file) - 10_100) < 60);
  const bad = await runCli(['run', '--config', path, '--recipe', 'missing', '--out-dir', out, '--result', '-']);
  assert.equal(bad.code, 40);
  assert.equal(JSON.parse(bad.stdout).error.code, 'SOURCE_ADAPTER_FAILED');
});

test('a fixed element chosen by ID with no point typed plays the whole file (CUT IN 0, CUT OUT at the end)', async () => {
  const cfg = {
    schemaVersion: 1,
    adapters: [{ type: 'zenon', name: 'zenon', options: { root } }],
    productions: [
      { id: 'whole', name: 'Whole file', elements: [{ type: 'vox', ref: { source: 'zenon', item: '123456' } }, { type: 'element', ref: { source: 'zenon', item: '7' } }] },
      { id: 'typed', name: 'Typed point', elements: [{ type: 'vox', ref: { source: 'zenon', item: '123456' } }, { type: 'element', ref: { source: 'zenon', item: '7' }, points: { cutOutMs: 1500 } }] },
    ],
  };
  const path = join(fx.dir, 'config-zenon-whole.json');
  writeFileSync(path, JSON.stringify(cfg));
  const whole = await runCli(['run', '--config', path, '--recipe', 'whole', '--out-dir', fx.newOut(), '--result', '-']);
  assert.equal(whole.code, 0, whole.stderr);
  assert.equal(JSON.parse(whole.stdout).plan.totalMs, 10_100, '6000 voice + 4000 whole jingle + 100');
  const typed = await runCli(['run', '--config', path, '--recipe', 'typed', '--out-dir', fx.newOut(), '--result', '-']);
  assert.equal(JSON.parse(typed.stdout).plan.totalMs, 7_600, 'a typed point wins: 6000 + 1500 + 100');
});

test('the file is found in another audio format when there is no wav (mp3 first of the others); a wav wins', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'g-producer-zenon-fmt-'));
  const put = (rel: string): void => {
    mkdirSync(join(dir, ...rel.split('/').slice(0, -1)), { recursive: true });
    writeFileSync(join(dir, ...rel.split('/')), 'x');
  };
  put('Sounds/00/00/00/00/11.mp3');
  put('Sounds/00/00/00/00/12.mp3');
  put('Sounds/00/00/00/00/12.wav');
  put('Sounds/00/00/00/00/13.flac');
  assert.deepEqual(await zenonFind(dir, '11'), { path: join(dir, 'Sounds', '00', '00', '00', '00', '11.mp3'), exists: true });
  assert.equal((await zenonFind(dir, '12')).path.endsWith('12.wav'), true);
  assert.equal((await zenonFind(dir, '13')).path.endsWith('13.flac'), true);
  const none = await zenonFind(dir, '14');
  assert.equal(none.exists, false);
  assert.equal(none.path.endsWith('14.wav'), true, 'the message names where the preferred format would be');
});
