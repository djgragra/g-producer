import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plan } from '../src/core/plan.ts';
import { validateConfig } from '../src/core/validate.ts';
import { production } from './helpers.ts';

test('an element can start earlier than the hand-off of the previous one', () => {
  const p = plan(production([{ type: 'opening-bed', cutOut: 5000 }, { type: 'vox', cutOut: 10000 }, { type: 'element', cutOut: 4000, offset: -1500 }]));
  assert.deepEqual(p.foregroundDelaysMs, [0, 5000, 13500]);
  assert.equal(p.totalMs, 13500 + 4000 + 100);
});

test('an offset never moves an element before the start', () => {
  const p = plan(production([{ type: 'vox', cutOut: 1000 }, { type: 'element', cutOut: 2000, offset: -5000 }]));
  assert.equal(p.foregroundDelaysMs[1], 0);
  assert.ok(p.warnings.some((w) => w.code === 'OFFSET_BEFORE_START'));
});

test('a free element sits at its own start and can extend the result', () => {
  const p = plan(production([{ type: 'vox', cutOut: 10000 }, { type: 'free', cutOut: 6000, duration: 6000, startsAt: 8000 }]));
  const free = p.items.find((i) => i.type === 'free');
  assert.equal(free?.delayMs, 8000);
  assert.equal(free?.trimEndMs, null);
  assert.deepEqual(p.foregroundDelaysMs, [0]);
  assert.equal(p.totalMs, 14100);
});

test('a free element needs no CUT OUT and is validated', () => {
  const ok = validateConfig({ schemaVersion: 1, productions: [{ id: 'a', name: 'A', elements: [{ type: 'vox', slot: 'v' }, { type: 'free', media: 'x.wav', startsAt: 2000 }] }] });
  assert.equal(ok.problems.filter((p) => p.level === 'error').length, 0);
  const bad = validateConfig({ schemaVersion: 1, productions: [{ id: 'a', name: 'A', elements: [{ type: 'vox', slot: 'v', offsetMs: 5 }, { type: 'free', media: 'x.wav', loop: true }] }] });
  assert.ok(bad.problems.some((p) => p.path.endsWith('offsetMs')));
  assert.ok(bad.problems.some((p) => p.path.endsWith('loop')));
});

test('the ffmpeg command delays a free element to its start', async () => {
  const { buildFfmpegArgs } = await import('../src/core/command.ts');
  const prod = production([{ type: 'vox', cutOut: 10000 }, { type: 'free', cutOut: 6000, duration: 6000, startsAt: 8000 }]);
  const args = buildFfmpegArgs(prod, plan(prod), { outputPath: 'out.wav' });
  assert.match(args.join(' '), /adelay=8000:all=1/);
});
