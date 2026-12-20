import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bedGainExpression, buildFfmpegArgs, formatCommand } from '../src/core/command.ts';
import { categoryOf, EXIT_CODES } from '../src/core/errors.ts';
import { plan } from '../src/core/plan.ts';
import { formatClock, parseTimeInput, secondsArg } from '../src/core/time.ts';
import { isValidOutputName, validateConfig, validateJob } from '../src/core/validate.ts';
import { VERSION } from '../src/version.ts';
import { production } from './helpers.ts';
import pkg from '../package.json' with { type: 'json' };

test('time input: ms, seconds, clock formats; rounding half up', () => {
  assert.equal(parseTimeInput(1500), 1500);
  assert.equal(parseTimeInput('1500'), 1500);
  assert.equal(parseTimeInput('1.5'), 1500);
  assert.equal(parseTimeInput('1.5s'), 1500);
  assert.equal(parseTimeInput('01:02.500'), 62500);
  assert.equal(parseTimeInput('1:02'), 62000);
  assert.equal(parseTimeInput('1:02:03.250'), 3723250);
  assert.equal(parseTimeInput('0.0005'), 1);
  assert.equal(parseTimeInput('abc'), null);
  assert.equal(parseTimeInput('1:75'), null);
  assert.equal(parseTimeInput(-5), null);
  assert.equal(formatClock(62500), '01:02.500');
  assert.equal(formatClock(3723250), '1:02:03.250');
  assert.equal(secondsArg(65300), '65.300');
  assert.equal(secondsArg(103), '0.103');
});

test('exit codes and categories are stable', () => {
  assert.deepEqual(EXIT_CODES, { ok: 0, 'input-error': 10, 'render-error': 20, 'environment-error': 30, 'adapter-error': 40, interrupted: 50, 'internal-error': 1 });
  assert.equal(categoryOf('INPUT_MISSING'), 'input-error');
  assert.equal(categoryOf('RENDER_TIMEOUT'), 'render-error');
  assert.equal(categoryOf('FFMPEG_MISSING'), 'environment-error');
  assert.equal(categoryOf('SOURCE_ADAPTER_FAILED'), 'adapter-error');
  assert.equal(categoryOf('INTERRUPTED'), 'interrupted');
});

test('version matches package.json', () => {
  assert.equal(VERSION, pkg.version);
});

test('command: legacy sequence has one adelay per input, amix normalize=0, -t with 3 decimals, no trim, no ss', () => {
  const prod = production([{ type: 'element', cutOut: 4200 }, { type: 'element', cutOut: 61000 }, { type: 'element', cutOut: 8000 }]);
  const args = buildFfmpegArgs(prod, plan(prod), { outputPath: 'out/x.wav' });
  const graph = args[args.indexOf('-filter_complex') + 1] as string;
  assert.equal(args.filter((a) => a === '-i').length, 3);
  assert.deepEqual(graph.match(/adelay=\d+:all=1/g), ['adelay=0:all=1', 'adelay=4200:all=1', 'adelay=65200:all=1']);
  assert.ok(graph.includes('amix=inputs=3:normalize=0:duration=longest[mix];[mix]apad=whole_dur=73.300[out]'));
  assert.equal(args[args.indexOf('-t') + 1], '73.300');
  assert.ok(!args.includes('-ss'));
  assert.ok(!graph.includes('atrim') && !graph.includes('afade') && !graph.includes('volume'));
  assert.ok(args.includes('-nostdin') && args.includes('+bitexact') && args.at(-1) === 'out/x.wav');
});

test('command: a path with spaces or shell characters stays ONE argument (no shell, no injection)', () => {
  const prod = production([{ type: 'element', cutOut: 1000 }, { type: 'element', cutOut: 1000 }]);
  const evil = 'in/$(touch pwned); "x" \'y\'.wav';
  prod.elements[0]!.mediaPath = evil;
  const args = buildFfmpegArgs(prod, plan(prod), { outputPath: 'o.wav' });
  assert.equal(args[args.indexOf(evil) - 1], '-i');
  assert.equal(args.filter((a) => a.includes('pwned')).length, 1);
});

test('command: bed gets a gain expression, voice is trimmed, short bed loops', () => {
  const prod = production([
    { type: 'opening-bed', cutOut: 5000, gainDb: -3 },
    { type: 'vox', cutIn: 420, cutOut: 10420 },
    { type: 'bed', cutOut: 0, duration: 4000, loop: true },
  ]);
  const args = buildFfmpegArgs(prod, plan(prod), { outputPath: 'o.wav' });
  const graph = args[args.indexOf('-filter_complex') + 1] as string;
  assert.ok(graph.includes("volume='if(lt(t,5.000)"));
  assert.ok(graph.includes('atrim=start=0.420:end=10.420,asetpts=PTS-STARTPTS'));
  assert.ok(graph.includes('aloop=loop=-1:size=2147483647,atrim=end=10.000'));
  assert.equal(args[args.indexOf('-t') + 1], '15.100');
});

test('bed gain expression: full level, ramp, under level, fade that ends at the voice end, then silence', () => {
  const expr = bedGainExpression(0, { duckStartMs: 5000, duckRampMs: 300, underGainDb: -12, fadeStartMs: 14700, fadeEndMs: 15000 });
  // The expression is ffmpeg syntax; evaluate it with JS functions of the same names.
  const js = expr.replaceAll('if(', 'IF(').replaceAll('lt(', 'LT(');
  const fn = new Function('t', 'IF', 'LT', `return ${js};`) as (t: number, IF: (c: number, a: number, b: number) => number, LT: (a: number, b: number) => number) => number;
  const at = (t: number): number => fn(t, (c, a, b) => (c ? a : b), (a, b) => (a < b ? 1 : 0));
  const under = Math.pow(10, -12 / 20);
  assert.equal(at(0), 1);
  assert.equal(at(4.999), 1);
  assert.ok(Math.abs(at(5.15) - (1 + under) / 2) < 1e-4, 'half way down the ramp');
  assert.ok(Math.abs(at(5.3) - under) < 1e-4);
  assert.ok(Math.abs(at(10) - under) < 1e-4);
  assert.ok(Math.abs(at(14.85) - under / 2) < 1e-4, 'half way down the fade');
  assert.equal(at(15), 0);
  assert.equal(at(30), 0);
  // overall gain is carried through
  const quiet = bedGainExpression(-6, { duckStartMs: 0, duckRampMs: 0, underGainDb: -12, fadeStartMs: 2000, fadeEndMs: 2300 });
  const js2 = quiet.replaceAll('if(', 'IF(').replaceAll('lt(', 'LT(');
  const fn2 = new Function('t', 'IF', 'LT', `return ${js2};`) as typeof fn;
  assert.ok(Math.abs(fn2(1, (c, a, b) => (c ? a : b), (a, b) => (a < b ? 1 : 0)) - Math.pow(10, -18 / 20)) < 1e-4, 'level under a voice = gainDb + underGainDb');
});

test('validation: reports every problem, rejects unknown fields and secret-looking fields', () => {
  const { config, problems } = validateConfig({
    schemaVersion: 1,
    adapters: [{ type: 'points-json', name: 'a', options: { file: 'p.json', dbPassword: 'x' } }],
    productions: [
      { id: 'p1', name: 'P', surprise: 1, elements: [{ type: 'bed', media: 'b.wav' }, { type: 'element', media: 'e.wav' }] },
    ],
  });
  assert.equal(config, null);
  const text = problems.map((p) => `${p.path} ${p.message}`).join('\n');
  assert.match(text, /dbPassword.*looks like a secret/);
  assert.match(text, /Unknown field "surprise"/);
  assert.match(text, /needs a CUT OUT/);
  assert.match(text, /bed needs at least one vox/);
});

test('validation: a field naming an environment variable is allowed', () => {
  const { problems } = validateConfig({ schemaVersion: 1, adapters: [{ type: 'x', name: 'a', options: { passwordEnv: 'SOME_VAR' } }], productions: [] });
  assert.ok(!problems.some((p) => /secret/.test(p.message)));
});

test('validation: a good configuration of every structure passes', () => {
  const { config, problems } = validateConfig({
    schemaVersion: 1,
    productions: [
      { id: 'a', name: 'A', elements: [{ type: 'opening-bed', media: 'o.wav', points: { cutOutMs: 5000 } }, { type: 'vox', slot: 'vox', media: 'v.wav' }, { type: 'element', media: 'e.wav', points: { cutOutMs: 3000 } }] },
      { id: 'b', name: 'B', elements: [{ type: 'vox', slot: 'v1' }, { type: 'vox', slot: 'v2' }, { type: 'bed', media: 'b.wav', loop: true, underGainDb: -10 }] },
      { id: 'c', name: 'C', elements: [{ type: 'element', media: 'x.wav', points: { cutOutMs: 4200 } }, { type: 'element', media: 'y.wav', points: { cutOutMs: 61000 } }] },
    ],
  });
  assert.deepEqual(problems.filter((p) => p.level === 'error'), []);
  assert.ok(config);
});

test('job validation: contract version, unknown field, bad names', () => {
  const good = { contract: 1, jobId: 'job-1', recipe: 'r', inputs: [{ slot: 'vox', path: 'a.wav' }], outputDir: 'out' };
  assert.equal(validateJob(good).jobId, 'job-1');
  assert.throws(() => validateJob({ ...good, contract: 2 }), (e: unknown) => (e as { code: string }).code === 'JOB_CONTRACT_UNSUPPORTED');
  assert.throws(() => validateJob({ ...good, extra: true }), (e: unknown) => (e as { code: string }).code === 'JOB_INVALID');
  assert.throws(() => validateJob({ ...good, jobId: '../x' }), (e: unknown) => (e as { code: string }).code === 'JOB_INVALID');
  assert.throws(() => validateJob({ ...good, params: { options: { fadeOutMs: -1 } } }), (e: unknown) => (e as { code: string }).code === 'JOB_INVALID');
});

test('output names: plain .wav file names only', () => {
  for (const ok of ['a.wav', 'News 1.WAV', 'a-b_c.wav']) assert.ok(isValidOutputName(ok), ok);
  for (const bad of ['../a.wav', 'a/b.wav', 'a\\b.wav', 'C:a.wav', 'a.mp3', '.wav', '.hidden.wav', 'a\u0000.wav', 'a?.wav']) assert.ok(!isValidOutputName(bad), bad);
});

test('formatCommand quotes for each shell', () => {
  assert.equal(formatCommand('ffmpeg', ['-i', 'a b.wav'], 'posix'), "ffmpeg -i 'a b.wav'");
  assert.equal(formatCommand('ffmpeg', ['-i', "it's.wav"], 'posix'), "ffmpeg -i 'it'\\''s.wav'");
  assert.equal(formatCommand('ffmpeg', ['-i', 'a b.wav'], 'cmd'), 'ffmpeg -i "a b.wav"');
  assert.equal(formatCommand('ffmpeg', ['-i', 'a b.wav'], 'powershell'), "ffmpeg -i 'a b.wav'");
});

test('command: cross-fade adds afade filters with an equal-power curve; the limiter and the float codec are options', () => {
  const prod = production([{ type: 'element', cutOut: 4000 }, { type: 'element', cutOut: 6000 }], { crossfadeMs: 500, guardClip: 'limit' });
  const args = buildFfmpegArgs(prod, plan(prod), { outputPath: 'o.wav', codec: 'pcm_f32le' });
  const graph = args[args.indexOf('-filter_complex') + 1] as string;
  assert.ok(graph.includes('afade=t=in:st=0:d=0.500:curve=qsin'));
  assert.ok(graph.includes('afade=t=out:st=4.000:d=0.500:curve=qsin'));
  assert.ok(graph.includes('atrim=end=4.500'));
  assert.ok(graph.includes('alimiter=limit=0.988553:level=disabled,apad=whole_dur=10.100'));
  assert.equal(args[args.indexOf('-c:a') + 1], 'pcm_f32le');
  assert.equal(args[args.indexOf('-t') + 1], '10.100');
});

test('command: CUT IN is a start trim and MIX stops the previous element at its CUT OUT', () => {
  const prod = production([{ type: 'element', cutIn: 1000, mix: 3000, cutOut: 5000 }, { type: 'element', cutOut: 2000 }], { applyCutIn: true, anchor: 'mix' });
  const graph = buildFfmpegArgs(prod, plan(prod), { outputPath: 'o.wav' }).join(' ');
  assert.ok(graph.includes('atrim=start=1.000:end=5.000,asetpts=PTS-STARTPTS'));
  assert.ok(graph.includes('adelay=2000:all=1'));
});

test('options: new options are validated (values, enums, null target)', () => {
  const ok = validateConfig({ schemaVersion: 1, productions: [{ id: 'a', name: 'A', options: { applyCutIn: true, anchor: 'mix', crossfadeMs: 300, guardClip: 'limit', loudnessTargetLufs: -23, truePeakDb: -1, loudnessRange: 11 }, elements: [{ type: 'element', media: 'a.wav', points: { cutOutMs: 1 } }] }] });
  assert.deepEqual(ok.problems.filter((p) => p.level === 'error'), []);
  const nullTarget = validateConfig({ schemaVersion: 1, productions: [{ id: 'a', name: 'A', options: { loudnessTargetLufs: null }, elements: [{ type: 'element', media: 'a.wav', points: { cutOutMs: 1 } }] }] });
  assert.deepEqual(nullTarget.problems.filter((p) => p.level === 'error'), []);
  const bad = validateConfig({ schemaVersion: 1, productions: [{ id: 'a', name: 'A', options: { anchor: 'x', guardClip: 'maybe', crossfadeMs: -1, loudnessTargetLufs: 5, applyCutIn: 'yes' }, elements: [{ type: 'element', media: 'a.wav', points: { cutOutMs: 1 } }] }] });
  assert.equal(bad.problems.filter((p) => p.level === 'error').length, 5);
});

test('app mode: the per-user configuration path of each system, and the messages in three languages', async () => {
  const { defaultConfigPath, APP_MESSAGES, fill } = await import('../src/cli/app-mode.ts');
  const w = (...parts: string[]): string => ['X', ':', '\\', ...parts].join(''); // invented Windows paths, built so that they do not look real
  assert.equal(defaultConfigPath('win32', { APPDATA: w('Users\\ann\\AppData\\Roaming') }, w('Users\\ann')), w('Users\\ann\\AppData\\Roaming\\G-Producer\\config.json'));
  assert.equal(defaultConfigPath('win32', {}, w('Users\\ann')), w('Users\\ann\\AppData\\Roaming\\G-Producer\\config.json'));
  assert.equal(defaultConfigPath('darwin', {}, '/Users/ann'), '/Users/ann/Library/Application Support/G-Producer/config.json');
  assert.equal(defaultConfigPath('linux', {}, '/home/ann'), '/home/ann/.config/g-producer/config.json');
  assert.equal(defaultConfigPath('linux', { XDG_CONFIG_HOME: '/data/cfg' }, '/home/ann'), '/data/cfg/g-producer/config.json');
  assert.deepEqual(Object.keys(APP_MESSAGES.it), Object.keys(APP_MESSAGES.en));
  assert.deepEqual(Object.keys(APP_MESSAGES.es), Object.keys(APP_MESSAGES.en));
  for (const lang of ['en', 'it', 'es'] as const) assert.match(fill(APP_MESSAGES[lang].opens, { url: 'http://x/' }), /http:\/\/x\//);
});

test('trigger validation: files, slots of the recipe, start, wait time', () => {
  const recipe = (trigger: unknown) => ({ schemaVersion: 1, productions: [{ id: 'r', name: 'R', elements: [{ type: 'vox', slot: 'vox' }, { type: 'element', media: 'x.wav', points: { cutOutMs: 1 } }], trigger }] });
  const errors = (trigger: unknown): string => validateConfig(recipe(trigger)).problems.filter((p) => p.level === 'error').map((p) => `${p.path} ${p.message}`).join('\n');
  assert.equal(errors({ watch: [{ path: 'a.wav', slot: 'vox' }], start: 'all', settleSeconds: 3 }), '');
  assert.equal(errors({ watch: [{ path: 'a.wav' }, { path: 'b.wav' }], start: 2 }), '');
  assert.match(errors({ watch: [] }), /1 to 20 files/);
  assert.match(errors({ watch: [{ path: 'a.wav', slot: 'nope' }] }), /slot of this recipe/);
  assert.match(errors({ watch: [{ path: 'a.wav' }], start: 3 }), /integer between 1 and 1/);
  assert.match(errors({ watch: [{ path: 'a.wav' }], start: 'sometimes' }), /integer/);
  assert.match(errors({ watch: [{ path: 'a.wav' }], settleSeconds: 0 }), /settleSeconds/);
  assert.match(errors({ watch: [{ path: 'a.wav', extra: 1 }] }), /Unknown field/);
});

test('an ffmpeg that does not know amix normalize / adelay all is reported as too old, with what it said', async () => {
  const { classifyFfmpegFailure } = await import('../src/ffmpeg/toolchain.ts');
  const old = classifyFfmpegFailure("[Parsed_amix_7 @ 0000] Option 'normalize' not found\nError initializing complex filters.\n", 1);
  assert.equal(old.code, 'FFMPEG_TOO_OLD');
  assert.equal(old.params.option, 'normalize');
  assert.match(String(old.params.stderrTail), /Option 'normalize' not found/);
  assert.equal(classifyFfmpegFailure("Option 'all' not found", 1).code, 'FFMPEG_TOO_OLD');
  assert.equal(classifyFfmpegFailure('No space left on device', 1).code, 'DISK_FULL');
  assert.equal(classifyFfmpegFailure('something else', 1).code, 'RENDER_FFMPEG_FAILED');
});
