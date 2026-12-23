// The command line of the desktop app: a shortcut can point it at a configuration file, as station tools often do
// (`G-Producer.exe /config=shows.json`, with the folder of the shortcut as the working folder).

import { isAbsolute, resolve } from 'node:path';

/** The file named by `--config=<file>`, `/config=<file>`, `--config <file>` or `/config <file>` (quotes are tolerated), made absolute from `cwd`; null when none is given. */
export function configFromArgs(argv: readonly string[], cwd: string): string | null {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string;
    const m = /^(?:--|\/)config(?:=(.*))?$/i.exec(arg);
    if (!m) continue;
    const raw = (m[1] !== undefined ? m[1] : (argv[i + 1] ?? '')).trim().replace(/^"(.*)"$/, '$1');
    if (raw === '') return null;
    return isAbsolute(raw) ? raw : resolve(cwd, raw);
  }
  return null;
}

const HEADLESS = new Set(['run', 'list', 'validate']);

/**
 * The installed app also answers the command line a downloader calls (`G-Producer.exe run --recipe x --input voice=a.wav`):
 * the arguments from the command on, or null to open the app as usual.
 */
export function headlessArgs(argv: readonly string[]): string[] | null {
  const at = argv.findIndex((arg, i) => i > 0 && HEADLESS.has(arg));
  return at === -1 ? null : argv.slice(at);
}
