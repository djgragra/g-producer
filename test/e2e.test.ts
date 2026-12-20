import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { bandLevel, ffprobeDurationMs, makeFixture, readResult, runCli } from './e2e-helpers.ts';

const fx = makeFixture();
const sha = (p: string): string => createHash('sha256').update(readFileSync(p)).digest('hex');
const job = (over: Record<string, unknown>) => ({ contract: 1, jobId: 'job-1', recipe: 'demo-news', inputs: [], outputDir: '', ...over });

test('job mode: renders, writes only the output and the result, stdout empty, plan numbers right', async () => {
  const out = fx.newOut();
  const jobFile = join(fx.dir, 'job.json');
  writeFileSync(jobFile, JSON.stringify(job({ outputDir: out, inputs: [{ slot: 'vox', path: join(fx.samples, 'vox.wav') }], config: 'config.json' })));
  const r = await runCli(['run', '--job', jobFile]);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout, '');
  assert.deepEqual(readdirSync(out).sort(), ['demo-news.wav', 'job-1.result.json']);
  const result = readResult(join(out, 'job-1.result.json'));
  assert.equal(result.status, 'ok');
  assert.equal(result.contract, 1);
  assert.equal(result.recipe.id, 'demo-news');
  // opening+bed 3000, voice measured automatically (6000 audible), closing element 2000, + 100 ms
  assert.ok(Math.abs(result.plan.totalMs - 11100) <= 30, `plan ${result.plan.totalMs}`);
  assert.equal(result.plan.delaysMs[0], 0);
  assert.equal(result.plan.delaysMs[1], 3000);
  assert.ok(Math.abs(result.outputs[0].durationMs - result.plan.totalMs) <= 2);
  assert.equal(result.outputs[0].sha256, sha(join(out, 'demo-news.wav')));
  assert.ok(result.warnings.some((w: { code: string }) => w.code === 'VOX_LEADING_SILENCE_TRIMMED'));
  assert.equal(result.inputs.length, 3);
});

test('idempotent: the same job twice gives the same bytes', async () => {
  const a = fx.newOut();
  const b = fx.newOut();
  for (const out of [a, b]) {
    const r = await runCli(['run', '--config', fx.config, '--recipe', 'demo-news', '--input', `vox=${join(fx.samples, 'vox.wav')}`, '--out-dir', out]);
    assert.equal(r.code, 0, r.stderr);
  }
  assert.equal(sha(join(a, 'demo-news.wav')), sha(join(b, 'demo-news.wav')));
});

test('legacy sequence: three elements give the verified formula (4200 + 6000 + 2000 + 100)', async () => {
  const out = fx.newOut();
  const r = await runCli(['run', '--config', fx.config, '--recipe', 'demo-seq', '--out-dir', out, '--result', '-']);
  assert.equal(r.code, 0, r.stderr);
  const result = JSON.parse(r.stdout);
  assert.deepEqual(result.plan.delaysMs, [0, 4200, 10200]);
  assert.equal(result.plan.totalMs, 12300);
  assert.ok(Math.abs(ffprobeDurationMs(join(out, 'demo-seq.wav')) - 12300) <= 2);
});

test('a single element works (amix with one input)', async () => {
  const out = fx.newOut();
  const r = await runCli(['run', '--config', fx.config, '--recipe', 'demo-one', '--out-dir', out]);
  assert.equal(r.code, 0, r.stderr);
  assert.ok(Math.abs(ffprobeDurationMs(join(out, 'demo-one.wav')) - 3100) <= 2);
});

test('simple mode: selection by output ID, positional file, recipe by name', async () => {
  const out = fx.newOut();
  const byId = await runCli(['run', '--config', fx.config, '--id', 'demo-001', join(fx.samples, 'vox.wav'), '--out-dir', out, '--out-name', 'by-id.wav']);
  assert.equal(byId.code, 0, byId.stderr);
  const byName = await runCli(['run', '--config', fx.config, '--recipe', 'Demo bulletin', '--input', `vox=${join(fx.samples, 'vox.wav')}`, '--out-dir', out, '--out-name', 'by-name.wav']);
  assert.equal(byName.code, 0, byName.stderr);
  assert.equal(sha(join(out, 'by-id.wav')), sha(join(out, 'by-name.wav')));
});

test('a file name with "=" and spaces in --input is kept whole', async () => {
  const out = fx.newOut();
  const odd = join(fx.dir, 'my voice = today.wav');
  writeFileSync(odd, readFileSync(join(fx.samples, 'vox.wav')));
  const r = await runCli(['run', '--config', fx.config, '--recipe', 'demo-news', '--input', `vox=${odd}`, '--out-dir', out]);
  assert.equal(r.code, 0, r.stderr);
});

test('the bed: full level before the mark, about -12 dB under the voice, silent after the voice ends', async () => {
  const out = fx.newOut();
  const r = await runCli(['run', '--config', fx.config, '--recipe', 'demo-news', '--input', `vox=${join(fx.samples, 'vox.wav')}`, '--out-dir', out]);
  assert.equal(r.code, 0, r.stderr);
  const file = join(out, 'demo-news.wav');
  const before = bandLevel(file, 0.5, 2.5, 200);
  const under = bandLevel(file, 3.6, 8.5, 200);
  const after = bandLevel(file, 9.5, 10.5, 200); // the closing element plays, the bed is gone
  assert.ok(Math.abs(before - under - 12) < 1.5, `before ${before} under ${under}`);
  assert.ok(after < under - 12, `after ${after}`);
  const voice = bandLevel(file, 4, 8, 1000);
  assert.ok(Math.abs(voice - before) < 1.5, 'the voice is at full level');
});

test('bed + two voices + looped bed: total is the sum of the voices + 100 ms', async () => {
  const out = fx.newOut();
  const r = await runCli(['run', '--config', fx.config, '--recipe', 'demo-bed', '--input', `v1=${join(fx.samples, 'vox.wav')}`, '--input', `v2=${join(fx.samples, 'vox2.wav')}`, '--out-dir', out, '--result', '-']);
  assert.equal(r.code, 0, r.stderr);
  const result = JSON.parse(r.stdout);
  assert.ok(Math.abs(result.plan.totalMs - (6000 + 5000 + 100)) <= 30);
  const file = join(out, 'demo-bed.wav');
  // the 3 s bed is repeated: it is still under the second voice
  assert.ok(bandLevel(file, 8, 10, 300) > -45);
});

test('dry run and print-cmd write nothing and show the command', async () => {
  const out = fx.newOut();
  const dry = await runCli(['run', '--config', fx.config, '--recipe', 'demo-seq', '--out-dir', out, '--dry-run']);
  assert.equal(dry.code, 0, dry.stderr);
  assert.equal(JSON.parse(dry.stdout).dryRun, true);
  assert.deepEqual(readdirSync(out), []);
  const cmd = await runCli(['print-cmd', '--config', fx.config, '--recipe', 'demo-seq', '--out-dir', out, '--shell', 'posix']);
  assert.equal(cmd.code, 0, cmd.stderr);
  assert.match(cmd.stdout, /-filter_complex .*adelay=4200:all=1/);
  assert.deepEqual(readdirSync(out), []);
});

test('test command renders into a temporary folder and leaves the output folder alone', async () => {
  const out = fx.newOut();
  const r = await runCli(['test', '--config', fx.config, '--recipe', 'demo-seq', '--out-dir', out]);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout.trim(), /g-producer-test-.*demo-seq\.wav$/);
  assert.deepEqual(readdirSync(out), []);
});

test('exit codes and error codes: input errors', async () => {
  const out = fx.newOut();
  const run = (extra: string[]) => runCli(['run', '--config', fx.config, '--out-dir', out, '--result', '-', ...extra]);
  const cases: [string[], string][] = [
    [['--recipe', 'nope'], 'RECIPE_NOT_FOUND'],
    [['--id', 'nope'], 'RECIPE_NOT_FOUND'],
    [['--recipe', 'demo-nodefault'], 'SLOT_MISSING'],
    [['--recipe', 'demo-news', '--input', 'zzz=a.wav'], 'SLOT_UNKNOWN'],
    [['--recipe', 'demo-news', '--input', `vox=${join(fx.dir, 'missing.wav')}`], 'INPUT_MISSING'],
    [['--recipe', 'demo-news', '--input', `vox=${join(fx.samples, 'not-audio.wav')}`], 'INPUT_NOT_AUDIO'],
    [['--recipe', 'demo-seq', '--out-name', '../evil.wav'], 'OUTPUT_NAME_INVALID'],
    [['--recipe', 'demo-seq', '--out-name', 'x.mp3'], 'OUTPUT_NAME_INVALID'],
  ];
  for (const [args, code] of cases) {
    const r = await run(args);
    assert.equal(r.code, 10, `${code}: exit ${r.code} ${r.stderr}`);
    assert.equal(JSON.parse(r.stdout).error.code, code);
  }
  assert.deepEqual(readdirSync(out), [], 'nothing is left behind by failed runs');
});

test('exit codes: job errors, missing ffmpeg, missing output folder', async () => {
  const bad = join(fx.dir, 'bad-job.json');
  writeFileSync(bad, JSON.stringify({ ...job({ outputDir: fx.dir }), extraField: 1 }));
  const r1 = await runCli(['run', '--job', bad, '--config', fx.config]);
  assert.equal(r1.code, 10);
  assert.match(r1.stderr, /JOB_INVALID/);
  writeFileSync(bad, JSON.stringify(job({ contract: 2, outputDir: fx.dir })));
  const r2 = await runCli(['run', '--job', bad, '--config', fx.config]);
  assert.equal(r2.code, 10);
  assert.match(r2.stderr, /JOB_CONTRACT_UNSUPPORTED/);

  const noFfmpeg = makeFixture({ ffmpegPath: join(fx.dir, 'no-such-ffmpeg') });
  const r3 = await runCli(['run', '--config', noFfmpeg.config, '--recipe', 'demo-seq', '--out-dir', noFfmpeg.newOut()]);
  assert.equal(r3.code, 30);
  assert.match(r3.stderr, /FFMPEG_MISSING/);

  const r4 = await runCli(['run', '--config', fx.config, '--recipe', 'demo-seq', '--out-dir', join(fx.dir, 'no-such-folder')]);
  assert.equal(r4.code, 30);
  assert.match(r4.stderr, /OUTPUT_DIR_MISSING/);
  assert.equal(readdirSync(fx.dir).includes('no-such-folder'), false, 'a missing output folder is never created');
});

test('config problems are all reported, secrets are refused', async () => {
  const path = join(fx.dir, 'secret-config.json');
  writeFileSync(path, JSON.stringify({ schemaVersion: 1, adapters: [{ type: 'points-json', name: 'a', options: { file: 'x.json', apiKey: 'abc' } }], productions: [] }));
  const r = await runCli(['validate', '--config', path]);
  assert.equal(r.code, 10);
  assert.match(r.stderr, /looks like a secret/);
  const ok = await runCli(['validate', '--config', fx.config]);
  assert.equal(ok.code, 0, ok.stderr);
});

test('points-json adapter: points and file come from a JSON file; a missing item is an adapter error', async () => {
  const dir = fx.dir;
  writeFileSync(join(dir, 'points.json'), JSON.stringify({ closing: { media: 'samples/closing.wav', cutOutMs: 1500 } }));
  const cfg = {
    schemaVersion: 1,
    adapters: [{ type: 'points-json', name: 'pts', options: { file: 'points.json' } }],
    productions: [
      { id: 'viaref', name: 'Via ref', elements: [{ type: 'element', media: 'samples/e0.wav', points: { cutOutMs: 2000 } }, { type: 'element', ref: { source: 'pts', item: 'closing' } }] },
      { id: 'badref', name: 'Bad ref', elements: [{ type: 'element', media: 'samples/e0.wav', points: { cutOutMs: 2000 } }, { type: 'element', ref: { source: 'pts', item: 'nothing' } }] },
    ],
  };
  const path = join(dir, 'config-ref.json');
  writeFileSync(path, JSON.stringify(cfg));
  const out = fx.newOut();
  const ok = await runCli(['run', '--config', path, '--recipe', 'viaref', '--out-dir', out, '--result', '-']);
  assert.equal(ok.code, 0, ok.stderr);
  assert.equal(JSON.parse(ok.stdout).plan.totalMs, 3600);
  const bad = await runCli(['run', '--config', path, '--recipe', 'badref', '--out-dir', out, '--result', '-']);
  assert.equal(bad.code, 40);
  assert.equal(JSON.parse(bad.stdout).error.code, 'SOURCE_ADAPTER_FAILED');
});

test('doctor, version, list', async () => {
  const doc = await runCli(['doctor', '--json']);
  assert.equal(doc.code, 0, doc.stderr);
  const info = JSON.parse(doc.stdout);
  assert.equal(info.ok, true);
  assert.ok(info.ffmpegVersion);
  const v = await runCli(['--version', '--json']);
  assert.deepEqual(JSON.parse(v.stdout).contracts, [1]);
  const list = await runCli(['list', '--config', fx.config]);
  assert.match(list.stdout, /demo-news\tDemo bulletin\tdemo-001\tvox/);
});

test('input sanity: utimes helper is available for the interruption tests', () => {
  assert.equal(typeof utimesSync, 'function');
});
