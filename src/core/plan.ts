// The planner: a pure function from a resolved production to delays, bed shapes, cross-fades and total length.
// Formulas: docs/ENGINE.md sections 2, 5.4 and 6. No I/O here.

import { ProducerError } from './errors.ts';
import type { BedShape, Plan, PlanItem, ResolvedElement, ResolvedProduction, Warning } from './types.ts';

export function plan(production: ResolvedProduction): Plan {
  const { options, elements } = production;
  const warnings: Warning[] = [];

  const foreground = elements.filter((e) => e.type !== 'bed' && e.type !== 'free');
  const frees = elements.filter((e) => e.type === 'free');
  if (foreground.length === 0) {
    throw new ProducerError('CONFIG_INVALID', 'A production needs at least one element that is not a bed', {
      production: production.id,
    });
  }
  const voices = foreground.filter((e) => e.type === 'vox');
  if (elements.some((e) => e.type === 'bed') && voices.length === 0) {
    throw new ProducerError('CONFIG_INVALID', 'A bed needs at least one voice (vox) to play under', {
      production: production.id,
    });
  }

  // Where an element starts to play in its own file. A voice always starts at its CUT IN (leading silence removed);
  // a fixed element only when `applyCutIn` is on (the original never applied CUT IN).
  const startOf = (e: ResolvedElement): number => (e.type === 'vox' || options.applyCutIn ? e.cutInMs : 0);
  // The end of its audible content on the output timeline, counted from its own start.
  const endLenOf = (e: ResolvedElement): number => e.cutOutMs - startOf(e);
  // The point that lets the next element in: CUT OUT (as the original) or MIX.
  const anchorOf = (e: ResolvedElement): number => (options.anchor === 'mix' && e.mixMs !== null ? e.mixMs : e.cutOutMs);
  const handoffOf = (e: ResolvedElement): number => anchorOf(e) - startOf(e);

  for (const [position, element] of foreground.entries()) {
    if (endLenOf(element) < 0) {
      throw new ProducerError('CONFIG_INVALID', `Element ${element.index}: CUT IN is after CUT OUT`, { index: element.index });
    }
    if (handoffOf(element) < 0) {
      throw new ProducerError('CONFIG_INVALID', `Element ${element.index}: MIX is before CUT IN`, { index: element.index });
    }
    if (options.anchor === 'mix' && element.mixMs === null && element.type !== 'vox' && position < foreground.length - 1) {
      warnings.push({
        code: 'MIX_MISSING',
        message: `Element ${element.index} has no MIX point: its CUT OUT lets the next element in`,
        params: { index: element.index },
      });
    }
    if (!options.applyCutIn && element.type !== 'vox' && element.cutInMs > 0) {
      warnings.push({
        code: 'CUT_IN_NOT_APPLIED',
        message: `Element ${element.index} has a CUT IN that is not applied (the option is off)`,
        params: { index: element.index, cutInMs: element.cutInMs },
      });
    }
  }

  // Sequencing rule (verified on the original): delay[k] = delay[k-1] + handoff[k-1].
  const delays = new Map<number, number>();
  const foregroundDelaysMs: number[] = [];
  let cursor = 0;
  let fgEndMs = 0;
  for (const element of foreground) {
    // `offsetMs` moves an element earlier or later than where the previous one hands off; never before 0
    let start = cursor + element.offsetMs;
    if (start < 0) {
      warnings.push({
        code: 'OFFSET_BEFORE_START',
        message: `Element ${element.index} would start before the beginning: it starts at 0`,
        params: { index: element.index, offsetMs: element.offsetMs },
      });
      start = 0;
    }
    delays.set(element.index, start);
    foregroundDelaysMs.push(start);
    fgEndMs = Math.max(fgEndMs, start + endLenOf(element));
    cursor = start + handoffOf(element);
  }
  // Free elements sit at their own start and only extend the result when they end after everything else.
  const freeEndOf = (e: ResolvedElement): number => (e.startsAt === 'first-vox' ? 0 : e.startsAt) + endLenOfFree(e);
  const endLenOfFree = (e: ResolvedElement): number => e.cutOutMs - (e.cutInMs > 0 ? e.cutInMs : 0);
  let totalMs = fgEndMs + options.endGapMs;
  for (const free of frees) {
    if (endLenOfFree(free) <= 0) {
      throw new ProducerError('CONFIG_INVALID', `Element ${free.index}: CUT IN is after CUT OUT`, { index: free.index });
    }
    totalMs = Math.max(totalMs, freeEndOf(free) + options.endGapMs);
  }

  const firstVoice = voices[0];
  const lastVoice = voices[voices.length - 1];
  const lastVoiceEndMs = lastVoice ? (delays.get(lastVoice.index) ?? 0) + endLenOf(lastVoice) : 0;
  const firstVoiceDelayMs = firstVoice ? (delays.get(firstVoice.index) ?? 0) : 0;

  const items: PlanItem[] = elements.map((element): PlanItem => {
    const isBedType = element.type === 'bed';
    if (element.type === 'free') {
      const startMs = element.startsAt === 'first-vox' ? 0 : element.startsAt;
      if (startMs >= fgEndMs) {
        warnings.push({
          code: 'FREE_AFTER_END',
          message: `Free element ${element.index} starts after the other elements have ended`,
          params: { index: element.index, startMs },
        });
      }
      return {
        index: element.index,
        type: element.type,
        layer: 'foreground',
        delayMs: startMs,
        trimStartMs: element.cutInMs > 0 ? element.cutInMs : null,
        trimEndMs: element.cutOutMs < element.durationMs ? element.cutOutMs : null,
        gainDb: element.gainDb,
        bed: null,
        loopToMs: null,
        fadeInMs: null,
        fadeOut: null,
      };
    }
    const ownDelay = isBedType
      ? element.startsAt === 'first-vox'
        ? firstVoiceDelayMs
        : element.startsAt
      : (delays.get(element.index) ?? 0);

    let trimStartMs: number | null = null;
    let trimEndMs: number | null = null;
    if (element.type === 'vox') {
      trimStartMs = element.cutInMs > 0 ? element.cutInMs : null;
      trimEndMs = element.cutOutMs;
    } else if (!isBedType) {
      trimStartMs = options.applyCutIn && element.cutInMs > 0 ? element.cutInMs : null;
    }

    let bed: BedShape | null = null;
    let loopToMs: number | null = null;

    if (element.type === 'element' && element.durationMs < element.cutOutMs) {
      warnings.push({
        code: 'ELEMENT_SHORTER_THAN_CUTOUT',
        message: `Element ${element.index} is shorter than its CUT OUT: a gap of silence follows it`,
        params: { index: element.index, durationMs: element.durationMs, cutOutMs: element.cutOutMs },
      });
    }

    if (element.type === 'opening-bed') {
      const duckStartAbs = ownDelay + handoffOf(element);
      if (!lastVoice || lastVoiceEndMs <= duckStartAbs) {
        warnings.push({
          code: 'BED_WITHOUT_VOX',
          message: `Opening+bed ${element.index} has no voice after it: it plays as a plain element`,
          params: { index: element.index },
        });
        if (options.anchor === 'mix') trimEndMs = element.cutOutMs;
      } else {
        // `duckHoldMs`: the base keeps its full level for a while after the voice has entered (a tail that overlaps
        // at full level); limited so that the ramp still ends before the voice does.
        const room = Math.max(0, lastVoiceEndMs - duckStartAbs - options.duckRampMs);
        const hold = Math.min(options.duckHoldMs, room);
        bed = shapeOf(element, ownDelay, handoffOf(element) + hold, options.duckRampMs, lastVoiceEndMs, options);
      }
      if (element.durationMs < element.cutOutMs) {
        warnings.push({
          code: 'ELEMENT_SHORTER_THAN_CUTOUT',
          message: `Opening+bed ${element.index} is shorter than its CUT OUT: a gap of silence follows it`,
          params: { index: element.index, durationMs: element.durationMs, cutOutMs: element.cutOutMs },
        });
      }
    } else if (element.type === 'element') {
      // With MIX the previous element is stopped at its CUT OUT, so that it does not play on under what follows.
      if (options.anchor === 'mix') trimEndMs = element.cutOutMs;
    } else if (isBedType) {
      const bedEndAbs = element.endsAt === 'foreground-end' ? fgEndMs : lastVoiceEndMs;
      const range = bedEndAbs - ownDelay;
      if (range <= 0) {
        throw new ProducerError('CONFIG_INVALID', `Bed ${element.index} starts after the end of its range`, {
          index: element.index,
          startMs: ownDelay,
          endMs: bedEndAbs,
        });
      }
      bed = shapeOf(element, ownDelay, 0, 0, bedEndAbs, options);
      if (element.durationMs < range) {
        if (element.loop) {
          loopToMs = range;
        } else {
          warnings.push({
            code: 'BED_SHORTER_THAN_RANGE',
            message: `Bed ${element.index} is shorter than the voices it plays under and ends earlier`,
            params: { index: element.index, durationMs: element.durationMs, rangeMs: range },
          });
        }
      }
    }

    return {
      index: element.index,
      type: element.type,
      layer: isBedType ? 'bed' : 'foreground',
      delayMs: ownDelay,
      trimStartMs,
      trimEndMs,
      gainDb: element.gainDb,
      bed,
      loopToMs,
      fadeInMs: null,
      fadeOut: null,
    };
  });

  // Cross-fades: the timeline does not change (the next element enters where it always did); the incoming element
  // fades in and the outgoing one fades out over the same span. An opening+bed is not faded out (its bed ducks under
  // the voice instead; `openingCrossfadeMs` only fades the voice in) and a voice has no audio past its CUT OUT.
  const xf = options.crossfadeMs;
  if (xf > 0 || options.openingCrossfadeMs > 0) {
    for (let k = 1; k < foreground.length; k++) {
      const outgoing = foreground[k - 1] as ResolvedElement;
      const incoming = foreground[k] as ResolvedElement;
      const incomingItem = items.find((i) => i.index === incoming.index) as PlanItem;
      const outgoingItem = items.find((i) => i.index === outgoing.index) as PlanItem;
      if (outgoing.type === 'opening-bed' && outgoingItem.bed !== null) {
        // The bed ducks by itself; only the incoming voice fades in, and only if `openingCrossfadeMs` asks for it.
        const openSpan = Math.min(options.openingCrossfadeMs, endLenOf(incoming));
        if (openSpan > 0) incomingItem.fadeInMs = openSpan;
        continue;
      }
      const span = Math.min(xf, endLenOf(incoming));
      if (span <= 0) continue;
      incomingItem.fadeInMs = span;
      if (outgoing.type === 'element') {
        const startMs = handoffOf(outgoing);
        const hardEnd = outgoingItem.trimEndMs === null ? Infinity : outgoingItem.trimEndMs - startOf(outgoing);
        const durMs = Math.min(span, hardEnd - startMs);
        if (durMs > 0) {
          outgoingItem.fadeOut = { startMs, durMs };
          outgoingItem.trimEndMs = startOf(outgoing) + startMs + durMs;
        }
      }
    }
  }

  return { items, foregroundDelaysMs, fgEndMs, totalMs, warnings };
}

function shapeOf(
  element: ResolvedElement,
  ownDelayMs: number,
  duckStartMs: number,
  rampMs: number,
  bedEndAbsMs: number,
  options: ResolvedProduction['options'],
): BedShape {
  const fadeEndMs = bedEndAbsMs - ownDelayMs;
  const earliestFade = duckStartMs + rampMs;
  // The fade ENDS at the end of the last voice (owner, 2026-11-29). A very short voice shortens the fade.
  const fadeStartMs = Math.min(fadeEndMs, Math.max(earliestFade, fadeEndMs - options.fadeOutMs));
  return { duckStartMs, duckRampMs: rampMs, underGainDb: element.underGainDb, fadeStartMs, fadeEndMs };
}
