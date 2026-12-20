// The files of the web interface: read from the `web/` folder, or from inside the single-file program (Node SEA assets).

import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { getRawAsset, isSea } from 'node:sea';
import { fileURLToPath } from 'node:url';

const WEB_ROOT = fileURLToPath(new URL('../../web/', import.meta.url));

/** `name` is relative to `web/` (`index.html`, `i18n/en.json`). Returns null when there is no such file. */
export async function readWebFile(name: string): Promise<Buffer | null> {
  if (name.includes('\0') || name.split(/[\\/]/).includes('..')) return null;
  if (isSea()) {
    try {
      return Buffer.from(getRawAsset(`web/${name.replaceAll('\\', '/')}`));
    } catch {
      return null;
    }
  }
  const file = resolve(WEB_ROOT, name);
  if (!file.startsWith(WEB_ROOT)) return null;
  try {
    return await readFile(file);
  } catch {
    return null;
  }
}
