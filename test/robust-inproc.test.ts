// Interruption, timeout, replaced input and locking, tested IN PROCESS so that they run on every system, Windows included.
// The render is made slow with ffmpeg's own `-re` (read at native speed), so the real kill/cleanup path is exercised.
import assert from 'node:assert/strict';
import { readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { runRequest, writeResultFile } from '../src/app/run.ts';
import type { RunRequest } from '../src/app/run.ts';
import { createDeps } from '../src/compose.ts';
import type { MediaToolchain } from '../src/core/ports.ts';
import { hasTemp, makeFixture, runCli, waitFor } from './e2e-helpers.ts';

function slowDeps() {
  const deps = createDeps(() => undefined);
  const make = deps.createToolchain;
  deps.createToolchain = (path) => {
    const inner = make(path);
    const slow = Object.create(inner) as MediaToolchain;
    slow.render = (args, options) => inner.render(args.flatMap((a) => (a === '-i' ? ['-re', '-i'] : [a])), options);
    return slow;
  };
  return deps;
}

const fx = makeFixture();

function request(out: string, over: Partial<RunRequest> = {}): RunRequest {
  return { mode: 'run', jobId: 'job-x', configPath: fx.config, recipe: 'demo-seq', inputs: [], outputDir: out, outputName: 'seq.wav', ...over };
}

const leftovers = (out: string): string[] => readdirSync(out).filter((n) => !n.endsWith('.result.json'));

test('an abort while ffmpeg runs: interrupted, nothing left behind, result written', async () => {
  const out = fx.newOut();
  const stop = new AbortController();
  const running = runRequest(request(out), slowDeps(), stop.signal);
  await waitFor(() => hasTemp(out));
  stop.abort();
  const outcome = await running;
  assert.equal(outcome.exitCode, 50);
  assert.equal(outcome.result.status, 'interrupted');
  assert.equal(outcome.result.error?.code, 'INTERRUPTED');
  await writeResultFile(outcome);
  assert.deepEqual(leftovers(out), []);
});

test('the cancel file appearing while ffmpeg runs (the portable way to stop a run)', async () => {
  const out = fx.newOut();
  const cancel = join(fx.dir, 'cancel-inproc');
  const running = runRequest(request(out, { cancelFile: cancel }), slowDeps(), new AbortController().signal);
  await waitFor(() => hasTemp(out));
  writeFileSync(cancel, '');
  const outcome = await running;
  assert.equal(outcome.exitCode, 50);
  assert.deepEqual(leftovers(out), []);
});

test('a cancel file that exists before the start: exit 50 and nothing is written (CLI, every system)', async () => {
  const out = fx.newOut();
  const cancel = join(fx.dir, 'cancel-before');
  writeFileSync(cancel, '');
  const run = await runCli(['run', '--config', fx.config, '--recipe', 'demo-seq', '--out-dir', out, '--cancel-file', cancel]);
  assert.equal(run.code, 50, run.stderr);
  assert.match(run.stderr, /INTERRUPTED/);
  assert.deepEqual(leftovers(out), []);
});

test('timeout: render error, nothing left behind', async () => {
  const out = fx.newOut();
  const outcome = await runRequest(request(out, { timeoutSec: 1 }), slowDeps(), new AbortController().signal);
  assert.equal(outcome.exitCode, 20);
  assert.equal(outcome.result.error?.code, 'RENDER_TIMEOUT');
  assert.deepEqual(leftovers(out), []);
});

test('an input replaced during the render: nothing published', async () => {
  const out = fx.newOut();
  const running = runRequest(request(out, { recipe: 'demo-one' }), slowDeps(), new AbortController().signal);
  await waitFor(() => hasTemp(out));
  const when = new Date(Date.now() + 5000);
  utimesSync(join(fx.samples, 'e0.wav'), when, when);
  const outcome = await running;
  assert.equal(outcome.exitCode, 10);
  assert.equal(outcome.result.error?.code, 'INPUT_CHANGED_DURING_RUN');
  assert.equal(outcome.result.error?.retryable, true);
  assert.deepEqual(leftovers(out), []);
});

test('two runs on the same output: the second is refused while the first finishes', async () => {
  const out = fx.newOut();
  const deps = slowDeps();
  const first = runRequest(request(out, { recipe: 'demo-one', outputName: 'one.wav' }), deps, new AbortController().signal);
  await waitFor(() => hasTemp(out));
  const second = await runRequest(request(out, { recipe: 'demo-one', outputName: 'one.wav', jobId: 'job-y' }), deps, new AbortController().signal);
  assert.equal(second.exitCode, 30);
  assert.equal(second.result.error?.code, 'OUTPUT_LOCKED');
  const firstOutcome = await first;
  assert.equal(firstOutcome.exitCode, 0, JSON.stringify(firstOutcome.result.error));
  assert.deepEqual(leftovers(out), ['one.wav']);
});
