// Safe file handling (docs/CLI-CONTRACT.md section 6): lock per output, temporary folder inside the output folder,
// atomic rename, cleanup of leftovers of dead runs.

import { createHash, randomBytes } from 'node:crypto';
import { createReadStream, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { ProducerError } from '../core/errors.ts';

export const TMP_PREFIX = '.g-producer-tmp-';
const STALE_MS = 60 * 60 * 1000;

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Creates `<file>.lock` exclusively. A lock whose process is gone is taken over. Returns the release function. */
export async function acquireLock(lockPath: string): Promise<() => Promise<void>> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await writeFile(lockPath, String(process.pid), { flag: 'wx' });
      return async () => {
        await rm(lockPath, { force: true, maxRetries: 10, retryDelay: 100 });
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
        throw new ProducerError('OUTPUT_DIR_NOT_WRITABLE', `Cannot create the lock ${lockPath}: ${(error as Error).message}`, { path: lockPath });
      }
      const holder = Number((await readFile(lockPath, 'utf8').catch(() => '')).trim());
      if (Number.isInteger(holder) && holder > 0 && alive(holder)) {
        throw new ProducerError('OUTPUT_LOCKED', 'Another run is writing the same output file', { lock: lockPath, pid: holder });
      }
      await rm(lockPath, { force: true });
    }
  }
  throw new ProducerError('OUTPUT_LOCKED', 'Another run is writing the same output file', { lock: lockPath });
}

/** Removes temporary folders of dead runs (older than one hour) in an output folder. */
export async function cleanStaleTemp(outputDir: string): Promise<void> {
  let names: string[];
  try {
    names = await readdir(outputDir);
  } catch {
    return;
  }
  const now = Date.now();
  for (const name of names) {
    if (!name.startsWith(TMP_PREFIX)) continue;
    const path = join(outputDir, name);
    try {
      const info = await stat(path);
      if (now - info.mtimeMs > STALE_MS) await rm(path, { recursive: true, force: true });
    } catch {
      // somebody else removed it: fine
    }
  }
}

export async function makeTempDir(outputDir: string, jobId: string): Promise<string> {
  return mkdtemp(join(outputDir, `${TMP_PREFIX}${jobId}-`));
}

export async function sha256File(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    createReadStream(path)
      .on('data', (chunk) => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('hex')));
  });
}

/** Writes a small file atomically: temporary name next to it, then rename. */
export async function writeFileAtomic(path: string, content: string): Promise<void> {
  const temp = join(dirname(path), `${TMP_PREFIX}${randomBytes(4).toString('hex')}.tmp`);
  await writeFile(temp, content, 'utf8');
  try {
    await rename(temp, path);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
}

/** The same, synchronous (for the small state files that are written from a timer). */
export function writeFileAtomicSync(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const temp = join(dirname(path), `${TMP_PREFIX}${randomBytes(4).toString('hex')}.tmp`);
  writeFileSync(temp, content, 'utf8');
  try {
    renameSync(temp, path);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}
