// PointSource adapter: looks an item up in a JSON file written by hand or by any other program.
//   { "<item>": { "media": "path", "cutInMs": 0, "mixMs": 0, "cutOutMs": 4200 } }
// Independent of any playout system (docs/ARCHITECTURE.md section 7.1).

import { readFile } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import { ProducerError } from '../core/errors.ts';
import type { PointSource } from '../core/ports.ts';
import type { ElementRef, PointsResolution } from '../core/types.ts';

export function createPointsJson(name: string, options: Record<string, unknown> | undefined, baseDir: string): PointSource {
  const file = options?.file;
  if (typeof file !== 'string' || file === '') {
    throw new ProducerError('CONFIG_INVALID', `Adapter "${name}" (points-json) needs options.file`, { adapter: name });
  }
  const path = isAbsolute(file) ? file : resolve(baseDir, file);
  let table: Promise<Record<string, unknown>> | null = null;

  const load = (): Promise<Record<string, unknown>> => {
    table ??= readFile(path, 'utf8').then(
      (text) => {
        const parsed: unknown = JSON.parse(text);
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('not an object');
        return parsed as Record<string, unknown>;
      },
      (error: Error) => {
        throw new ProducerError('SOURCE_ADAPTER_FAILED', `Adapter "${name}": cannot read ${path}: ${error.message}`, { adapter: name });
      },
    );
    return table;
  };

  return {
    id: name,
    async resolve(ref: ElementRef): Promise<PointsResolution> {
      let data: Record<string, unknown>;
      try {
        data = await load();
      } catch (error) {
        if (error instanceof ProducerError) throw error;
        throw new ProducerError('SOURCE_ADAPTER_FAILED', `Adapter "${name}": ${path} is not a valid JSON object`, { adapter: name });
      }
      const entry = data[ref.item];
      if (typeof entry !== 'object' || entry === null) {
        throw new ProducerError('SOURCE_ADAPTER_FAILED', `Adapter "${name}": no item "${ref.item}"`, { adapter: name, item: ref.item });
      }
      const record = entry as Record<string, unknown>;
      const out: PointsResolution = {};
      for (const key of ['cutInMs', 'mixMs', 'cutOutMs'] as const) {
        const value = record[key];
        if (value === undefined) continue;
        if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
          throw new ProducerError('SOURCE_ADAPTER_FAILED', `Adapter "${name}": item "${ref.item}" has an invalid ${key}`, {
            adapter: name,
            item: ref.item,
          });
        }
        out[key] = value;
      }
      if (typeof record.media === 'string') out.media = isAbsolute(record.media) ? record.media : resolve(baseDir, record.media);
      return out;
    },
  };
}
