// M3 on real renders (synthetic audio): CUT IN, MIX, cross-fade, loudness, clip guard.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { before, test } from 'node:test';
import { readFileSync } from 'node:fs';
import { buildFfmpegArgs } from '../src/core/command.ts';
import { plan } from '../src/core/plan.ts';
import { production } from './helpers.ts';
import { bandLevel, ffmpeg, ffprobeDurationMs, runCli } from './e2e-helpers.ts';

const dir = mkdtempSync(join(tmpdir(), 'g-producer-test-m3-'));
const samples = join(dir, 'samples');

before(() => {
  mkdirSync(samples);
  // 1 s of silence, then 5 s of 440 Hz
  ffmpeg(['-f', 'lavfi', '-i', 'sine=f=440:d=5:sample_rate=48000', '-af', 'adelay=1000:all=1', '-ac', '2', join(samples, 'lead.wav')]);
  ffmpeg(['-f', 'lavfi', '-i', 'sine=f=440:d=12:sample_rate=48000', '-ac', '2', join(samples, 'a440.wav')]);
  ffmpeg(['-f', 'lavfi', '-i', 'sine=f=600:d=10:sample_rate=48000', '-ac', '2', join(samples, 'b600.wav')]);
  ffmpeg(['-f', 'lavfi', '-i', 'aevalsrc=0.9*sin(2*PI*440*t):d=10:s=48000', '-ac', '2', join(samples, 'hot.wav')]);
});

async function render(name: string, elements: unknown[], options: Record<string, unknown>) {
  const config = { schemaVersion: 1, productions: [{ id: name, name, options, elements }] };
  const path = join(dir, `${name}.json`);
  writeFileSync(path, JSON.stringify(config));
  const out = join(dir, `out-${name}`);
  mkdirSync(out);
  const r = await runCli(['run', '--config', path, '--recipe', name, '--out-dir', out, '--result', '-']);
  assert.equal(r.code, 0, `${name}: ${r.stderr}`);
  return { result: JSON.parse(r.stdout), file: join(out, `${name}.wav`) };
}

const el = (media: string, cutOutMs: number, extra: Record<string, unknown> = {}) => ({ type: 'element', media: `samples/${media}`, points: { cutOutMs, ...extra } });

test('CUT IN applied: the leading silence of a fixed element is gone and positions shift', async () => {
  const on = await render('cutin-on', [el('lead.wav', 6000, { cutInMs: 1000 }), el('b600.wav', 2000)], { applyCutIn: true });
  assert.deepEqual(on.result.plan.delaysMs, [0, 5000]);
  assert.ok(Math.abs(ffprobeDurationMs(on.file) - 7100) <= 2);
  assert.ok(bandLevel(on.file, 0.1, 0.6, 440) > -35, 'the tone starts at once');
  const off = await render('cutin-off', [el('lead.wav', 6000, { cutInMs: 1000 }), el('b600.wav', 2000)], {});
  assert.deepEqual(off.result.plan.delaysMs, [0, 6000]);
  assert.ok(bandLevel(off.file, 0.1, 0.6, 440) < -60, 'without the option the silence is there (as the original)');
  assert.ok(off.result.warnings.some((w: { code: string }) => w.code === 'CUT_IN_NOT_APPLIED'));
});

test('MIX: the next element enters at the MIX point and the previous one stops at its CUT OUT', async () => {
  const mix = await render('mix-on', [el('a440.wav', 5000, { mixMs: 3000 }), el('b600.wav', 4000)], { anchor: 'mix' });
  assert.deepEqual(mix.result.plan.delaysMs, [0, 3000]);
  assert.ok(Math.abs(ffprobeDurationMs(mix.file) - 7100) <= 2);
  assert.ok(bandLevel(mix.file, 3.2, 4.2, 600) > -35, 'the next element is in at 3 s');
  assert.ok(bandLevel(mix.file, 3.2, 4.2, 440) > -35, 'and the first one is still playing under it');
  assert.ok(bandLevel(mix.file, 5.3, 6.3, 440) < -33, 'the first one stopped at its CUT OUT (5 s): only the leak of the other tone is left');
  const plain = await render('mix-off', [el('a440.wav', 5000, { mixMs: 3000 }), el('b600.wav', 4000)], {});
  assert.deepEqual(plain.result.plan.delaysMs, [0, 5000]);
  assert.ok(bandLevel(plain.file, 5.3, 6.3, 440) > -35, 'as the original: the tail goes on under the next element');
});

test('cross-fade: same length, the outgoing fades out and the incoming fades in over the span', async () => {
  const plain = await render('xf-off', [el('a440.wav', 4000), el('b600.wav', 3000)], {});
  const faded = await render('xf-on', [el('a440.wav', 4000), el('b600.wav', 3000)], { crossfadeMs: 1000 });
  assert.equal(faded.result.plan.totalMs, plain.result.plan.totalMs);
  assert.ok(Math.abs(ffprobeDurationMs(faded.file) - ffprobeDurationMs(plain.file)) <= 2);
  const outStart = bandLevel(faded.file, 4.0, 4.15, 440);
  const outEnd = bandLevel(faded.file, 4.85, 5.0, 440);
  assert.ok(outStart - outEnd > 10, `the first fades out (${outStart} → ${outEnd})`);
  const inStart = bandLevel(faded.file, 4.0, 4.15, 600);
  const inEnd = bandLevel(faded.file, 4.85, 5.0, 600);
  assert.ok(inEnd - inStart > 10, `the second fades in (${inStart} → ${inEnd})`);
  assert.ok(bandLevel(faded.file, 5.3, 6.3, 440) < -33, 'the first is gone after the span (only the leak of the other tone is left)');
  assert.ok(bandLevel(plain.file, 5.3, 6.3, 440) > -35, 'control: without it the tail goes on');
});

test('opening+bed: duckHoldMs keeps the tail at full level under the first words, openingCrossfadeMs fades the voice in', async () => {
  const els = [
    { type: 'opening-bed', media: 'samples/a440.wav', points: { cutOutMs: 3000 } },
    { type: 'vox', media: 'samples/b600.wav', points: { mode: 'manual', cutInMs: 0, cutOutMs: 6000 } },
  ];
  const plain = await render('ob-plain', els, {});
  const held = await render('ob-hold', els, { duckHoldMs: 1500 });
  const fade = await render('ob-fade', els, { openingCrossfadeMs: 1000 });
  for (const run of [held, fade]) {
    assert.equal(run.result.plan.totalMs, plain.result.plan.totalMs);
    assert.ok(Math.abs(ffprobeDurationMs(run.file) - ffprobeDurationMs(plain.file)) <= 2);
  }
  // 3.3-4.3 s: the voice has entered at 3 s. Plain: the base is already ducked. Held: still at full level (until 4.5 s).
  const ducked = bandLevel(plain.file, 3.4, 4.2, 440);
  const kept = bandLevel(held.file, 3.4, 4.2, 440);
  assert.ok(kept - ducked > 8, `held ${kept} vs plain ${ducked}`);
  assert.ok(bandLevel(held.file, 5.2, 6.2, 440) < kept - 8, 'and it ducks afterwards');
  // the voice fades in: quiet at the start, full after the span
  const start = bandLevel(fade.file, 3.0, 3.15, 600);
  const end = bandLevel(fade.file, 3.9, 4.0, 600);
  assert.ok(end - start > 10, `voice ${start} -> ${end}`);
  assert.ok(bandLevel(plain.file, 3.0, 3.15, 600) - start > 10, 'control: without it the voice enters at once');
});

test('loudness: the result lands on the EBU R128 target and the true peak stays under the limit', async () => {
  for (const target of [-23, -16]) {
    const run = await render(`loud${-target}`, [el('b600.wav', 4000), el('a440.wav', 4000)], { loudnessTargetLufs: target, truePeakDb: -1 });
    const audio = run.result.audio;
    assert.ok(audio && audio.integratedLufs !== null, 'analysed');
    assert.ok(Math.abs(audio.integratedLufs - target) < 1.0, `target ${target}, got ${audio.integratedLufs}`);
    assert.ok(audio.truePeakDb <= -0.5, `true peak ${audio.truePeakDb}`);
    assert.ok(Math.abs(ffprobeDurationMs(run.file) - run.result.plan.totalMs) <= 2, 'same length as planned');
  }
});

test('clip guard: a hot mix is reported; the limiter keeps it under -0.1 dBFS', async () => {
  const hot = [el('hot.wav', 1000), el('hot.wav', 3000)];
  const warned = await render('hot-warn', hot, { guardClip: 'warn' });
  assert.ok(warned.result.warnings.some((w: { code: string }) => w.code === 'PEAK_TOO_HIGH'), JSON.stringify(warned.result.audio));
  assert.ok(warned.result.audio.truePeakDb > -0.1);
  const limited = await render('hot-limit', hot, { guardClip: 'limit' });
  assert.ok(limited.result.audio.truePeakDb <= 0.05, `limited peak ${limited.result.audio.truePeakDb}`);
  const off = await render('hot-off', hot, { guardClip: 'off' });
  assert.equal(off.result.audio, undefined, 'no analysis when the guard is off');
});

test('a normal mix has no peak warning by default', async () => {
  const run = await render('quiet', [el('a440.wav', 3000), el('b600.wav', 3000)], {});
  assert.ok(!run.result.warnings.some((w: { code: string }) => w.code === 'PEAK_TOO_HIGH'));
  assert.ok(run.result.audio.truePeakDb < -0.1);
});

test('older ffmpeg (before 4.4, no amix normalize): the amerge + pan mix gives the same samples as amix normalize=0', () => {
  for (const channels of [2, 1] as const) {
    const prod = production(
      [
        { type: 'opening-bed', cutOut: 3000 },
        { type: 'vox', cutOut: 6000 },
        { type: 'element', cutOut: 2000 },
      ],
      { crossfadeMs: 400, openingCrossfadeMs: 300, duckHoldMs: 500 },
    );
    prod.channels = channels;
    ['a440.wav', 'b600.wav', 'hot.wav'].forEach((name, i) => {
      (prod.elements[i] as { mediaPath: string }).mediaPath = join(samples, name);
    });
    const planned = plan(prod);
    const pcm: Buffer[] = [];
    for (const legacyMix of [false, true]) {
      const out = join(dir, `legacy-${channels}-${legacyMix}.wav`);
      ffmpeg(buildFfmpegArgs(prod, planned, { outputPath: out, legacyMix, progress: false }));
      pcm.push(readFileSync(out));
    }
    const [modern, legacy] = pcm as [Buffer, Buffer];
    assert.equal(legacy.length, modern.length, `${channels} ch: same length`);
    let worst = 0;
    for (let at = 44; at + 1 < modern.length; at += 2) worst = Math.max(worst, Math.abs(modern.readInt16LE(at) - legacy.readInt16LE(at)));
    assert.ok(worst <= 1, `${channels} ch: the two mixes differ by at most 1 LSB (worst ${worst})`);
  }
});
