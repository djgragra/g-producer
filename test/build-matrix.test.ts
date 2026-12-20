// scripts/build-matrix.mjs: a trial build is Windows only; a release builds all four systems (docs/DECISIONS.md, D-080).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ids = (release: string) => {
  const r = spawnSync(process.execPath, [join(root, 'scripts/build-matrix.mjs')], { encoding: 'utf8', env: { PATH: process.env.PATH ?? '', RELEASE: release } });
  assert.equal(r.status, 0, r.stderr);
  return (JSON.parse(r.stdout.trim().replace(/^matrix=/, '')).include as { id: string }[]).map((e) => e.id).sort();
};

test('a trial build is Windows only, a release builds all four systems', () => {
  assert.deepEqual(ids('false'), ['win-x64']);
  assert.deepEqual(ids(''), ['win-x64'], 'anything but "true" is a trial');
  assert.deepEqual(ids('true'), ['linux-x64', 'macos-arm64', 'macos-x64', 'win-x64']);
});
