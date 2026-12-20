import type { ElementType, ResolvedElement, ResolvedProduction } from '../src/core/types.ts';
import { DEFAULT_OPTIONS } from '../src/core/types.ts';

export interface El {
  type: ElementType;
  cutOut: number;
  cutIn?: number;
  mix?: number;
  duration?: number;
  gainDb?: number;
  underGainDb?: number;
  loop?: boolean;
  offset?: number;
  startsAt?: 'first-vox' | number;
  endsAt?: 'last-vox' | 'foreground-end';
}

export function production(elements: El[], options: Partial<typeof DEFAULT_OPTIONS> = {}): ResolvedProduction {
  const resolved: ResolvedElement[] = elements.map((e, index) => ({
    index,
    type: e.type,
    mediaPath: `samples/e${index}.wav`,
    gainDb: e.gainDb ?? 0,
    underGainDb: e.underGainDb ?? -12,
    cutInMs: e.cutIn ?? 0,
    mixMs: e.mix ?? null,
    cutOutMs: e.cutOut,
    durationMs: e.duration ?? e.cutOut + 60_000,
    loop: e.loop ?? false,
    offsetMs: e.offset ?? 0,
    startsAt: e.startsAt ?? 'first-vox',
    endsAt: e.endsAt ?? 'last-vox',
  }));
  return { id: 'demo', name: 'Demo', options: { ...DEFAULT_OPTIONS, ...options }, sampleRate: 48000, channels: 2, elements: resolved };
}
