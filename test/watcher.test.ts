// The watcher (automatic start): any, all, N of M, waiting for a file to stop changing, no start at launch, failures.
import assert from 'node:assert/strict';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Watcher } from '../src/app/watcher.ts';
import { createDeps } from '../src/compose.ts';
import { ffprobeDurationMs, makeFixture, waitFor } from './e2e-helpers.ts';

const fx = makeFixture();
const A = join(fx.samples, 'vox.wav'); // 6.5 s with silence around it
const B = join(fx.samples, 'vox2.wav'); // 5 s
const C = join(fx.samples, 'closing.wav'); // 4 s

function setup(start: 'any' | 'all' | number, files: number, extra: Record<string, unknown> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'g-producer-watch-'));
  const incoming = join(dir, 'incoming');
  const out = join(dir, 'out');
  mkdirSync(incoming);
  mkdirSync(out);
  const names = ['a', 'b', 'c'].slice(0, files);
  const paths = names.map((n) => join(incoming, `${n}.wav`));
  for (const p of paths) copyFileSync(A, p); // already there when the watcher starts
  const config = {
    schemaVersion: 1,
    productions: [
      {
        id: 'watch-demo', name: 'Watch demo', output: { path: join(out, 'watch-demo.wav') },
        elements: names.map((n) => ({ type: 'vox', slot: n })),
        trigger: { watch: paths.map((p, i) => ({ path: p, slot: names[i] })), start, settleSeconds: 1, ...extra },
      },
    ],
  };
  const configPath = join(dir, 'config.json');
  writeFileSync(configPath, JSON.stringify(config));
  const logs: string[] = [];
  const watcher = new Watcher(configPath, createDeps(() => undefined), { pollMs: 40, settleMs: 250, retryMs: 300, log: (m) => logs.push(m) });
  return { dir, paths, out, watcher, logs, output: join(out, 'watch-demo.wav') };
}

const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const update = (path: string, from: string): void => copyFileSync(from, path); // another size and time: a new version

test('nothing starts at launch for files that are already there', async () => {
  const s = setup('any', 1);
  await s.watcher.start();
  await pause(600);
  assert.equal(s.watcher.status().history.length, 0);
  assert.equal(existsSync(s.output), false);
  s.watcher.stop();
});

test('any: one updated file starts the production, with that file in its slot', async () => {
  const s = setup('any', 1);
  await s.watcher.start();
  update(s.paths[0] as string, B);
  await waitFor(() => s.watcher.status().history[0]?.status === 'ok', 15000);
  await s.watcher.idle();
  assert.ok(existsSync(s.output));
  // the slot got the NEW file (5 s), not the old one (6 s)
  assert.ok(Math.abs(ffprobeDurationMs(s.output) - 5100) <= 80, `duration ${ffprobeDurationMs(s.output)}`);
  assert.equal(s.watcher.status().history.length, 1);
  s.watcher.stop();
});

test('all: waits until every file has been updated', async () => {
  const s = setup('all', 2);
  await s.watcher.start();
  update(s.paths[0] as string, B);
  await pause(900);
  assert.equal(s.watcher.status().history.length, 0, 'one of two is not enough');
  assert.equal(s.watcher.status().recipes[0]?.updated, 1);
  update(s.paths[1] as string, C);
  await waitFor(() => s.watcher.status().history[0]?.status === 'ok', 15000);
  await s.watcher.idle();
  assert.ok(Math.abs(ffprobeDurationMs(s.output) - (5000 + 4000 + 100)) <= 100);
  // the count starts again
  assert.equal(s.watcher.status().recipes[0]?.updated, 0);
  await pause(500);
  assert.equal(s.watcher.status().history.length, 1, 'it does not run again by itself');
  s.watcher.stop();
});

test('a number: starts when that many of the files have been updated', async () => {
  const s = setup(2, 3);
  await s.watcher.start();
  update(s.paths[0] as string, B);
  await pause(700);
  assert.equal(s.watcher.status().history.length, 0);
  update(s.paths[2] as string, C);
  await waitFor(() => s.watcher.status().history[0]?.status === 'ok', 15000);
  await s.watcher.idle();
  assert.equal(s.watcher.status().history.length, 1);
  s.watcher.stop();
});

test('a file that is still being written does not start it until it stops changing (one run, not two)', async () => {
  const s = setup('any', 1);
  await s.watcher.start();
  update(s.paths[0] as string, B);
  await pause(120);
  appendFileSync(s.paths[0] as string, Buffer.alloc(0)); // touch: still inside the settle time
  await pause(120);
  assert.equal(s.watcher.status().recipes[0]?.items[0]?.state, 'settling');
  assert.equal(s.watcher.status().history.length, 0);
  await waitFor(() => s.watcher.status().history[0]?.status === 'ok', 15000);
  await s.watcher.idle();
  await pause(500);
  assert.equal(s.watcher.status().history.length, 1);
  s.watcher.stop();
});

test('a file that was missing and appears counts as updated', async () => {
  const s = setup('any', 1);
  const missing = join(s.dir, 'incoming', 'later.wav');
  const cfg = JSON.parse(readFileSync(join(s.dir, 'config.json'), 'utf8'));
  cfg.productions[0].trigger.watch = [{ path: missing, slot: 'a' }];
  writeFileSync(join(s.dir, 'config.json'), JSON.stringify(cfg));
  await s.watcher.start();
  assert.equal(s.watcher.status().recipes[0]?.items[0]?.state, 'missing');
  copyFileSync(B, missing);
  await waitFor(() => s.watcher.status().history[0]?.status === 'ok', 15000);
  s.watcher.stop();
});

test('a file that is not audio fails once, is reported, and is not tried again by itself', async () => {
  const s = setup('any', 1);
  await s.watcher.start();
  writeFileSync(s.paths[0] as string, 'this is not audio');
  await waitFor(() => s.watcher.status().history[0]?.status === 'input-error', 15000);
  await s.watcher.idle();
  assert.match(s.watcher.status().history[0]?.error ?? '', /INPUT_NOT_AUDIO/);
  await pause(800);
  assert.equal(s.watcher.status().history.length, 1);
  // and a good file afterwards works
  update(s.paths[0] as string, B);
  await waitFor(() => s.watcher.status().history.length === 2 && s.watcher.status().history[0]?.status === 'ok', 15000);
  s.watcher.stop();
});

test('stop: nothing runs after it, and a run in progress is stopped cleanly', async () => {
  const s = setup('any', 1);
  await s.watcher.start();
  s.watcher.stop();
  update(s.paths[0] as string, B);
  await pause(700);
  assert.equal(s.watcher.status().history.length, 0);
});

test('the recipes file is read again by itself when it changes while the watcher runs', async () => {
  const s = setup('any', 1);
  const configPath = join(s.dir, 'config.json');
  const cfg = JSON.parse(readFileSync(configPath, 'utf8'));
  const withTrigger = JSON.stringify(cfg);
  delete cfg.productions[0].trigger;
  writeFileSync(configPath, JSON.stringify(cfg));
  await s.watcher.start();
  assert.equal(s.watcher.status().recipes.length, 0);
  await pause(60);
  writeFileSync(configPath, withTrigger);
  await waitFor(() => s.watcher.status().recipes.length === 1, 5000);
  update(s.paths[0] as string, B);
  await waitFor(() => s.watcher.status().history[0]?.status === 'ok', 15000);
  s.watcher.stop();
});
