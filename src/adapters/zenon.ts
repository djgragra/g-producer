// PointSource adapter for Zenon, step M4a: finds an item's audio file from its ID. Read-only; it never writes.
// File location rule (docs/ARCHITECTURE.md section 7.2): <root>/Sounds/GG/GG/GG/GG/GG.wav, where the ID is
// zero-padded to 10 digits and split into five 2-digit groups. No points are returned: the engine then measures
// them from the audio itself (silence at the start and end), as for any file without typed points.
// With the database set up (zenon-db.ts, M4b) the stored Cut In, Cut Out and Mix of the item are returned too.

import { stat } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { ProducerError } from '../core/errors.ts';
import type { PointSource } from '../core/ports.ts';
import type { ZenonDbLookup } from './zenon-db.ts';
import type { ElementRef, PointsResolution } from '../core/types.ts';

const ID_DIGITS = 10;
export const ZENON_ADAPTER_TYPE = 'zenon';

/** Relative path of an item's file under the root, with forward slashes. Throws on an ID that is not 1 to 10 digits. */
export function zenonRelativePath(id: string, extension = 'wav'): string {
  if (!/^[0-9]{1,10}$/.test(id)) {
    throw new ProducerError('SOURCE_ADAPTER_FAILED', `Zenon ID "${id}" is not a number of 1 to ${ID_DIGITS} digits`, { item: id });
  }
  const padded = id.padStart(ID_DIGITS, '0');
  const groups = padded.match(/.{2}/g) as string[];
  return `Sounds/${groups.join('/')}.${extension}`;
}

/** Full path of an item's file under a root folder (the file may or may not exist). */
export function zenonLocate(rootDir: string, id: string, extension = 'wav'): string {
  return join(rootDir, ...zenonRelativePath(id.trim(), extension).split('/'));
}

/** `db` gives the database lookup when it is set up (null: not set up, the points are measured from the audio). */
/** The formats the archive may hold, in the order they are looked for (the adapter's own `extension` goes first). */
export const ZENON_EXTENSIONS = ['wav', 'mp3', 'flac', 'm4a', 'aif', 'aiff', 'ogg', 'opus', 'aac', 'wma'];

/** The item's audio file: the first format that exists. When none does, `path` is where the preferred format would be. */
export async function zenonFind(rootDir: string, id: string, preferred = 'wav'): Promise<{ path: string; exists: boolean }> {
  const order = [preferred, ...ZENON_EXTENSIONS.filter((e) => e !== preferred)];
  for (const extension of order) {
    const path = zenonLocate(rootDir, id, extension);
    if (await stat(path).then((s) => s.isFile(), () => false)) return { path, exists: true };
  }
  return { path: zenonLocate(rootDir, id, preferred), exists: false };
}

export function createZenon(name: string, options: Record<string, unknown> | undefined, baseDir: string, db?: () => Promise<ZenonDbLookup | null>): PointSource {
  const root = options?.root;
  if (typeof root !== 'string' || root === '') {
    throw new ProducerError('CONFIG_INVALID', `Adapter "${name}" (zenon) needs options.root (the folder that contains "Sounds")`, { adapter: name });
  }
  const extension = options?.extension ?? 'wav';
  if (typeof extension !== 'string' || !/^[A-Za-z0-9]{1,5}$/.test(extension)) {
    throw new ProducerError('CONFIG_INVALID', `Adapter "${name}" (zenon): options.extension must be a short file extension such as "wav"`, { adapter: name });
  }
  const rootDir = isAbsolute(root) ? root : resolve(baseDir, root);

  return {
    id: name,
    locate: (item: string) => zenonFind(rootDir, item.trim(), extension),
    async resolve(ref: ElementRef): Promise<PointsResolution> {
      const found = await zenonFind(rootDir, ref.item.trim(), extension);
      const media = found.path;
      if (!found.exists) {
        throw new ProducerError('SOURCE_ADAPTER_FAILED', `Adapter "${name}": item "${ref.item}" has no file at ${media} (nor in another audio format)`, { adapter: name, item: ref.item });
      }
      const lookup = db ? await db() : null;
      const item = lookup ? await lookup.find(ref.item.trim()) : null;
      return item ? { media, ...item.points } : { media };
    },
  };
}
