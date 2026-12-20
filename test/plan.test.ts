import assert from 'node:assert/strict';
import { test } from 'node:test';
import { plan } from '../src/core/plan.ts';
import { production } from './helpers.ts';

// Golden tests: docs/ENGINE.md section 2 (verified formula) and section 5.5 (typed model).

test('legacy formula: only elements, two of them', () => {
  const p = plan(production([{ type: 'element', cutOut: 4200 }, { type: 'element', cutOut: 61000 }]));
  assert.deepEqual(p.foregroundDelaysMs, [0, 4200]);
  assert.equal(p.totalMs, 65300);
});

test('legacy formula: only elements, three of them', () => {
  const p = plan(production([{ type: 'element', cutOut: 4200 }, { type: 'element', cutOut: 61000 }, { type: 'element', cutOut: 8000 }]));
  assert.deepEqual(p.foregroundDelaysMs, [0, 4200, 65200]);
  assert.equal(p.totalMs, 73300);
});

test('legacy formula: zero first, and tiny values', () => {
  assert.deepEqual(plan(production([{ type: 'element', cutOut: 0 }, { type: 'element', cutOut: 30000 }])).foregroundDelaysMs, [0, 0]);
  assert.equal(plan(production([{ type: 'element', cutOut: 0 }, { type: 'element', cutOut: 30000 }])).totalMs, 30100);
  assert.equal(plan(production([{ type: 'element', cutOut: 1 }, { type: 'element', cutOut: 1 }, { type: 'element', cutOut: 1 }])).totalMs, 103);
});

test('property: total = sum of CUT OUT + endGap, delays are prefix sums (200 random productions)', () => {
  let seed = 12345;
  const rnd = (n: number): number => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed % n;
  };
  for (let run = 0; run < 200; run++) {
    const count = 1 + rnd(8);
    const cuts = Array.from({ length: count }, () => rnd(120_000));
    const gap = rnd(2000);
    const p = plan(production(cuts.map((cutOut) => ({ type: 'element' as const, cutOut })), { endGapMs: gap }));
    assert.equal(p.totalMs, cuts.reduce((a, b) => a + b, 0) + gap);
    let acc = 0;
    cuts.forEach((c, k) => {
      assert.equal(p.foregroundDelaysMs[k], acc);
      acc += c;
    });
  }
});

test('opening+bed + vox: total 15100, bed ducks at the mark and its fade ENDS with the voice', () => {
  const p = plan(production([{ type: 'opening-bed', cutOut: 5000 }, { type: 'vox', cutOut: 10000 }]));
  assert.deepEqual(p.foregroundDelaysMs, [0, 5000]);
  assert.equal(p.fgEndMs, 15000);
  assert.equal(p.totalMs, 15100);
  const bed = p.items[0]?.bed;
  assert.ok(bed);
  assert.equal(bed.duckStartMs, 5000);
  assert.equal(bed.duckRampMs, 300);
  assert.equal(bed.fadeEndMs, 15000);
  assert.equal(bed.fadeStartMs, 14700);
});

test('opening+bed + vox + element: total 18100', () => {
  const p = plan(production([{ type: 'opening-bed', cutOut: 5000 }, { type: 'vox', cutOut: 10000 }, { type: 'element', cutOut: 3000 }]));
  assert.deepEqual(p.foregroundDelaysMs, [0, 5000, 15000]);
  assert.equal(p.totalMs, 18100);
  assert.equal(p.items[0]?.bed?.fadeEndMs, 15000);
});

test('bed + vox + vox: bed starts with the first voice, ends with the last, total 14100', () => {
  const p = plan(production([{ type: 'vox', cutOut: 8000 }, { type: 'vox', cutOut: 6000 }, { type: 'bed', cutOut: 0, duration: 60000 }]));
  assert.deepEqual(p.foregroundDelaysMs, [0, 8000]);
  assert.equal(p.totalMs, 14100);
  const bed = p.items[2];
  assert.equal(bed?.layer, 'bed');
  assert.equal(bed?.delayMs, 0);
  assert.equal(bed?.bed?.duckStartMs, 0);
  assert.equal(bed?.bed?.fadeEndMs, 14000);
});

test('vox: leading silence is removed (CUT IN applied), length = cutOut - cutIn', () => {
  const p = plan(production([{ type: 'opening-bed', cutOut: 5000 }, { type: 'vox', cutIn: 420, cutOut: 10420 }, { type: 'element', cutOut: 3000 }]));
  assert.deepEqual(p.foregroundDelaysMs, [0, 5000, 15000]);
  assert.equal(p.items[1]?.trimStartMs, 420);
  assert.equal(p.items[1]?.trimEndMs, 10420);
});

test('a short bed is looped when asked, otherwise warned about', () => {
  const looped = plan(production([{ type: 'vox', cutOut: 10000 }, { type: 'bed', cutOut: 0, duration: 4000, loop: true }]));
  assert.equal(looped.items[1]?.loopToMs, 10000);
  const warned = plan(production([{ type: 'vox', cutOut: 10000 }, { type: 'bed', cutOut: 0, duration: 4000 }]));
  assert.equal(warned.items[1]?.loopToMs, null);
  assert.ok(warned.warnings.some((w) => w.code === 'BED_SHORTER_THAN_RANGE'));
});

test('a very short voice shortens the fade instead of going negative', () => {
  const p = plan(production([{ type: 'opening-bed', cutOut: 1000 }, { type: 'vox', cutOut: 200 }]));
  const bed = p.items[0]?.bed;
  assert.ok(bed);
  assert.ok(bed.fadeStartMs >= bed.duckStartMs + bed.duckRampMs || bed.fadeStartMs === bed.fadeEndMs);
  assert.ok(bed.fadeStartMs <= bed.fadeEndMs);
});

test('opening+bed with no voice after it plays as a plain element (warning)', () => {
  const p = plan(production([{ type: 'opening-bed', cutOut: 5000 }, { type: 'element', cutOut: 3000 }]));
  assert.equal(p.items[0]?.bed, null);
  assert.ok(p.warnings.some((w) => w.code === 'BED_WITHOUT_VOX'));
  assert.equal(p.totalMs, 8100);
});

test('structure errors: only beds, bed without voice', () => {
  assert.throws(() => plan(production([{ type: 'bed', cutOut: 0 }])), /at least one element that is not a bed/);
  assert.throws(() => plan(production([{ type: 'element', cutOut: 1000 }, { type: 'bed', cutOut: 0 }])), /needs at least one voice/);
});

// ---- M3: CUT IN, MIX, cross-fade (docs/ENGINE.md section 6) ----

test('defaults leave every fixed element exactly as before (CUT IN and MIX are ignored, with a warning for CUT IN)', () => {
  const p = plan(production([{ type: 'element', cutIn: 1000, cutOut: 5000, mix: 3000 }, { type: 'element', cutOut: 3000 }]));
  assert.deepEqual(p.foregroundDelaysMs, [0, 5000]);
  assert.equal(p.totalMs, 8100);
  assert.equal(p.items[0]?.trimStartMs, null);
  assert.equal(p.items[0]?.trimEndMs, null);
  assert.ok(p.warnings.some((w) => w.code === 'CUT_IN_NOT_APPLIED'));
});

test('applyCutIn: the element plays from its CUT IN and positions shift by -CUT IN', () => {
  const p = plan(production([{ type: 'element', cutIn: 1000, cutOut: 5000 }, { type: 'element', cutOut: 3000 }], { applyCutIn: true }));
  assert.deepEqual(p.foregroundDelaysMs, [0, 4000]);
  assert.equal(p.totalMs, 7100);
  assert.equal(p.items[0]?.trimStartMs, 1000);
});

test('anchor mix: the next element enters at MIX; the previous is stopped at its CUT OUT', () => {
  const p = plan(production([{ type: 'element', mix: 3000, cutOut: 5000 }, { type: 'element', cutOut: 4000 }], { anchor: 'mix' }));
  assert.deepEqual(p.foregroundDelaysMs, [0, 3000]);
  assert.equal(p.fgEndMs, 7000);
  assert.equal(p.totalMs, 7100);
  assert.equal(p.items[0]?.trimEndMs, 5000);
});

test('anchor mix: the total is the LATEST end, also when the previous element outlasts the next', () => {
  const p = plan(production([{ type: 'element', mix: 1000, cutOut: 9000 }, { type: 'element', cutOut: 2000 }], { anchor: 'mix' }));
  assert.deepEqual(p.foregroundDelaysMs, [0, 1000]);
  assert.equal(p.fgEndMs, 9000);
  assert.equal(p.totalMs, 9100);
});

test('anchor mix without a MIX point falls back to CUT OUT (warning)', () => {
  const p = plan(production([{ type: 'element', cutOut: 5000 }, { type: 'element', cutOut: 4000 }], { anchor: 'mix' }));
  assert.deepEqual(p.foregroundDelaysMs, [0, 5000]);
  assert.ok(p.warnings.some((w) => w.code === 'MIX_MISSING'));
});

test('CUT IN and MIX together: hand-off = MIX - CUT IN, total uses the latest end', () => {
  const p = plan(production([{ type: 'element', cutIn: 500, mix: 3500, cutOut: 6000 }, { type: 'element', cutOut: 1000 }], { applyCutIn: true, anchor: 'mix' }));
  assert.deepEqual(p.foregroundDelaysMs, [0, 3000]);
  assert.equal(p.fgEndMs, 5500);
  assert.equal(p.totalMs, 5600);
});

test('CUT IN after CUT OUT, or MIX before CUT IN, are refused', () => {
  assert.throws(() => plan(production([{ type: 'element', cutIn: 6000, cutOut: 5000 }], { applyCutIn: true })), /CUT IN is after CUT OUT/);
  assert.throws(() => plan(production([{ type: 'element', cutIn: 2000, mix: 1000, cutOut: 5000 }, { type: 'element', cutOut: 1 }], { applyCutIn: true, anchor: 'mix' })), /MIX is before CUT IN/);
});

test('cross-fade: the timeline and the total do not change; the incoming fades in, the outgoing out', () => {
  const plain = plan(production([{ type: 'element', cutOut: 4000 }, { type: 'element', cutOut: 6000 }]));
  const faded = plan(production([{ type: 'element', cutOut: 4000 }, { type: 'element', cutOut: 6000 }], { crossfadeMs: 500 }));
  assert.equal(faded.totalMs, plain.totalMs);
  assert.deepEqual(faded.foregroundDelaysMs, plain.foregroundDelaysMs);
  assert.equal(faded.items[1]?.fadeInMs, 500);
  assert.deepEqual(faded.items[0]?.fadeOut, { startMs: 4000, durMs: 500 });
  assert.equal(faded.items[0]?.trimEndMs, 4500);
  assert.equal(faded.items[0]?.fadeInMs, null);
  assert.equal(faded.items[1]?.fadeOut, null);
});

test('cross-fade: not after an opening+bed (its bed ducks instead), no fade-out of a voice, span limited by the incoming length', () => {
  const p = plan(production([{ type: 'opening-bed', cutOut: 5000 }, { type: 'vox', cutOut: 10000 }, { type: 'element', cutOut: 200 }], { crossfadeMs: 500 }));
  assert.equal(p.items[1]?.fadeInMs, null, 'voice after an opening+bed');
  assert.equal(p.items[0]?.fadeOut, null);
  assert.equal(p.items[1]?.fadeOut, null, 'a voice has nothing past its CUT OUT');
  assert.equal(p.items[2]?.fadeInMs, 200, 'span limited by the 200 ms element');
  assert.equal(p.totalMs, 15000 + 200 + 100);
});

test('property: a cross-fade never changes the total or the delays (200 random productions)', () => {
  let seed = 777;
  const rnd = (n: number): number => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed % n;
  };
  for (let run = 0; run < 200; run++) {
    const els = Array.from({ length: 1 + rnd(5) }, () => ({ type: (rnd(2) ? 'element' : 'vox') as 'element' | 'vox', cutOut: 500 + rnd(20_000) }));
    const base = plan(production(els));
    const faded = plan(production(els, { crossfadeMs: rnd(2000) }));
    assert.equal(faded.totalMs, base.totalMs);
    assert.deepEqual(faded.foregroundDelaysMs, base.foregroundDelaysMs);
  }
});

test('duckHoldMs: the base of an opening+bed keeps full level after the voice has entered; timeline and total unchanged', () => {
  const els = [{ type: 'opening-bed' as const, cutOut: 5000 }, { type: 'vox' as const, cutOut: 10000 }];
  const plain = plan(production(els));
  const held = plan(production(els, { duckHoldMs: 2000 }));
  assert.equal(plain.items[0]?.bed?.duckStartMs, 5000);
  assert.equal(held.items[0]?.bed?.duckStartMs, 7000);
  assert.equal(held.items[0]?.bed?.duckRampMs, 300);
  assert.equal(held.totalMs, plain.totalMs);
  assert.deepEqual(held.foregroundDelaysMs, plain.foregroundDelaysMs);
  assert.equal(held.items[0]?.bed?.fadeEndMs, plain.items[0]?.bed?.fadeEndMs);
});

test('duckHoldMs: limited so that the ramp still ends before the voice does', () => {
  const p = plan(production([{ type: 'opening-bed', cutOut: 5000 }, { type: 'vox', cutOut: 1000 }], { duckHoldMs: 60000 }));
  const bed = p.items[0]?.bed;
  assert.ok(bed);
  assert.ok(bed.duckStartMs + bed.duckRampMs <= bed.fadeEndMs, `${bed.duckStartMs} + ramp <= ${bed.fadeEndMs}`);
  assert.equal(bed.duckStartMs, 5700);
});

test('openingCrossfadeMs: the voice after an opening+bed fades in; the bed is not faded out; nothing else changes', () => {
  const els = [{ type: 'opening-bed' as const, cutOut: 5000 }, { type: 'vox' as const, cutOut: 10000 }, { type: 'element' as const, cutOut: 3000 }];
  const plain = plan(production(els));
  const p = plan(production(els, { openingCrossfadeMs: 800 }));
  assert.equal(p.items[1]?.fadeInMs, 800);
  assert.equal(p.items[0]?.fadeOut, null);
  assert.equal(p.items[2]?.fadeInMs, null, 'crossfadeMs is 0: the other junctions are untouched');
  assert.equal(p.totalMs, plain.totalMs);
  assert.deepEqual(p.foregroundDelaysMs, plain.foregroundDelaysMs);
  assert.deepEqual(p.items[0]?.bed, plain.items[0]?.bed);
  const short = plan(production([{ type: 'opening-bed', cutOut: 5000 }, { type: 'vox', cutOut: 300 }], { openingCrossfadeMs: 800 }));
  assert.equal(short.items[1]?.fadeInMs, 300, 'span limited by the voice length');
  const both = plan(production(els, { openingCrossfadeMs: 800, crossfadeMs: 500 }));
  assert.equal(both.items[1]?.fadeInMs, 800);
  assert.equal(both.items[2]?.fadeInMs, 500);
});

test('defaults: with both new options at 0 the plan is the same as before', () => {
  const els = [{ type: 'opening-bed' as const, cutOut: 5000 }, { type: 'vox' as const, cutOut: 10000 }];
  assert.deepEqual(plan(production(els, { duckHoldMs: 0, openingCrossfadeMs: 0 })), plan(production(els)));
});
