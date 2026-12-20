// Composition root: the only place that knows which adapters exist (docs/ARCHITECTURE.md, dependency rule).

import { createPointsJson } from './adapters/points-json.ts';
import { createZenon } from './adapters/zenon.ts';
import type { Deps } from './app/run.ts';
import type { ZenonDbLookup } from './adapters/zenon-db.ts';
import { ProducerError } from './core/errors.ts';
import type { PointSource } from './core/ports.ts';
import type { ConfigSpec } from './core/types.ts';
import { FfmpegToolchain } from './ffmpeg/toolchain.ts';

export interface Extras {
  /** The Zenon Media database, when it is set up. */
  zenonDb?: () => Promise<ZenonDbLookup | null>;
}

export function createSources(config: ConfigSpec, baseDir: string, extras: Extras = {}): Map<string, PointSource> {
  const sources = new Map<string, PointSource>();
  for (const adapter of config.adapters ?? []) {
    switch (adapter.type) {
      case 'points-json':
        sources.set(adapter.name, createPointsJson(adapter.name, adapter.options, baseDir));
        break;
      case 'zenon':
        sources.set(adapter.name, createZenon(adapter.name, adapter.options, baseDir, extras.zenonDb));
        break;
      default:
        throw new ProducerError('CONFIG_INVALID', `Unknown adapter type "${adapter.type}" (adapter "${adapter.name}")`, { adapter: adapter.name, type: adapter.type });
    }
  }
  return sources;
}

export function createDeps(log: (message: string) => void, extras: Extras = {}): Deps {
  return {
    createToolchain: (ffmpegPath) => new FfmpegToolchain({ ffmpegPath }),
    createSources: (config, baseDir) => createSources(config, baseDir, extras),
    log,
  };
}
