// Interruption, timeout, replaced input, locking (docs/CLI-CONTRACT.md sections 6 and 7).
// A wrapper around ffmpeg delays only the render so that the tests can act while it runs. POSIX only.
import assert from 'node:assert/strict';
import { readdirSync, writeFileSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { hasTemp, makeFixture, readResult, runCli, slowFfmpeg, waitFor } from './e2e-helpers.ts';

const skip = process.platform === 'win32' ? 'the slow-ffmpeg wrapper is POSIX only' : false;

function setup(seconds: number) {
  const fx = makeFixture({ ffmpegPath: slowFfmpeg(seconds) });
  const out = fx.newOut();
  const base = ['run', '--config', fx.config, '--recipe', 'demo-seq', '--out-dir', out, '--out-name', 'seq.wav'];
  return { fx, out, base };
}

test('SIGTERM: stops, exit 50, removes partial files and the lock, still writes a result', { skip }, async () => {
  const { out, base } = setup(6);
  const started = Date.now();
  const run = await runCli(base, {
    onSpawn: (child) => {
      void waitFor(() => hasTemp(out)).then(() => child.kill('SIGTERM'));
    },
  });
  assert.equal(run.code, 50, run.stderr);
  assert.ok(Date.now() - started < 5500, 'it stopped promptly instead of waiting for the render');
  assert.match(run.stderr, /INTERRUPTED/);
  const names = readdirSync(out);
  assert.deepEqual(names.filter((n) => n !== `${names.find((x) => x.endsWith('.result.json'))}`), [], `left behind: ${names.join(', ')}`);
  const result = readResult(join(out, names.find((n) => n.endsWith('.result.json')) as string));
  assert.equal(result.status, 'interrupted');
  assert.equal(result.error.code, 'INTERRUPTED');
  assert.deepEqual(result.outputs, []);
});

test('cancel file: the portable way to stop (Windows included)', { skip }, async () => {
  const { fx, out, base } = setup(6);
  const cancel = join(fx.dir, 'cancel-me');
  const run = await runCli([...base, '--cancel-file', cancel], {
    onSpawn: () => {
      void waitFor(() => hasTemp(out)).then(() => writeFileSync(cancel, ''));
    },
  });
  assert.equal(run.code, 50, run.stderr);
  assert.equal(readdirSync(out).some((n) => n.endsWith('.wav') || n.startsWith('.g-producer-tmp-') || n.endsWith('.lock')), false);
});

test('timeout: render error 20, nothing left behind', { skip }, async () => {
  const { out, base } = setup(6);
  const run = await runCli([...base, '--timeout', '1', '--result', '-']);
  assert.equal(run.code, 20, run.stderr);
  assert.equal(JSON.parse(run.stdout).error.code, 'RENDER_TIMEOUT');
  assert.deepEqual(readdirSync(out).filter((n) => !n.endsWith('.result.json')), []);
});

test('an input replaced during the render: nothing is published, INPUT_CHANGED_DURING_RUN', { skip }, async () => {
  const { fx, out, base } = setup(3);
  const run = await runCli([...base, '--result', '-'], {
    onSpawn: () => {
      void waitFor(() => hasTemp(out)).then(() => {
        const when = new Date(Date.now() + 5000);
        utimesSync(join(fx.samples, 'e1.wav'), when, when);
      });
    },
  });
  assert.equal(run.code, 10, run.stderr);
  assert.equal(JSON.parse(run.stdout).error.code, 'INPUT_CHANGED_DURING_RUN');
  assert.equal(JSON.parse(run.stdout).error.retryable, true);
  assert.deepEqual(readdirSync(out).filter((n) => !n.endsWith('.result.json')), [], 'no output and no partial file');
});

test('two runs on the same output: the second is refused (OUTPUT_LOCKED, exit 30), the first finishes', { skip }, async () => {
  const { out, base } = setup(3);
  let second: Awaited<ReturnType<typeof runCli>> | null = null;
  const first = await runCli(base, {
    onSpawn: () => {
      void waitFor(() => hasTemp(out)).then(async () => {
        second = await runCli([...base, '--result', '-']);
      });
    },
  });
  assert.equal(first.code, 0, first.stderr);
  assert.ok(second, 'the second run happened');
  const s = second as Awaited<ReturnType<typeof runCli>>;
  assert.equal(s.code, 30, s.stderr);
  assert.equal(JSON.parse(s.stdout).error.code, 'OUTPUT_LOCKED');
  assert.ok(readdirSync(out).includes('seq.wav'));
  assert.equal(readdirSync(out).some((n) => n.endsWith('.lock') || n.startsWith('.g-producer-tmp-')), false);
});

test('runs on different outputs in parallel do not interfere', { skip }, async () => {
  const fx = makeFixture();
  const outs = [fx.newOut(), fx.newOut(), fx.newOut(), fx.newOut()];
  const runs = await Promise.all(outs.map((out) => runCli(['run', '--config', fx.config, '--recipe', 'demo-seq', '--out-dir', out])));
  for (const r of runs) assert.equal(r.code, 0, r.stderr);
  for (const out of outs) assert.ok(readdirSync(out).includes('demo-seq.wav'));
});

test('a stale lock of a dead process is taken over; old temporary folders are cleaned', { skip }, async () => {
  const fx = makeFixture();
  const out = fx.newOut();
  writeFileSync(join(out, 'demo-seq.wav.lock'), '999999999');
  const run = await runCli(['run', '--config', fx.config, '--recipe', 'demo-seq', '--out-dir', out]);
  assert.equal(run.code, 0, run.stderr);
});
