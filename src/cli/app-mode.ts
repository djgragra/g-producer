// App mode: what a double click does. It starts the local web interface with a configuration file kept in the user's own
// folder (created empty if missing) and opens the page in the default browser. Nothing here is needed by the headless
// command line; programs that launch G-Producer use `run` (docs/CLI-CONTRACT.md).

import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { posix, win32 } from 'node:path';

/** Where the shows of an app-mode user live: the usual per-user place of each system. */
export function defaultConfigPath(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env, home: string = homedir()): string {
  if (platform === 'win32') return win32.join(env.APPDATA || win32.join(home, 'AppData', 'Roaming'), 'G-Producer', 'config.json');
  if (platform === 'darwin') return posix.join(home, 'Library', 'Application Support', 'G-Producer', 'config.json');
  return posix.join(env.XDG_CONFIG_HOME || posix.join(home, '.config'), 'g-producer', 'config.json');
}

const EMPTY_CONFIG = `${JSON.stringify({ schemaVersion: 1, productions: [] }, null, 2)}\n`;

/** Creates the folder and an empty configuration if there is none; never touches an existing file. */
export async function ensureConfig(path: string, platform: NodeJS.Platform = process.platform): Promise<boolean> {
  const dir = (platform === 'win32' ? win32 : posix).dirname(path);
  await mkdir(dir, { recursive: true });
  try {
    await writeFile(path, EMPTY_CONFIG, { flag: 'wx' });
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw error;
  }
}

export function openInBrowser(url: string, platform: NodeJS.Platform = process.platform): void {
  const [program, args]: [string, string[]] =
    platform === 'win32' ? ['cmd.exe', ['/c', 'start', '', url]] : platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try {
    const child = spawn(program, args, { detached: true, stdio: 'ignore', windowsHide: true });
    child.on('error', () => undefined); // no browser to open: the address is printed anyway
    child.unref();
  } catch {
    // same
  }
}

export type AppLanguage = 'en' | 'it' | 'es';

export function appLanguage(env: NodeJS.ProcessEnv = process.env): AppLanguage {
  const raw = (env.LC_ALL || env.LC_MESSAGES || env.LANG || Intl.DateTimeFormat().resolvedOptions().locale || 'en').toLowerCase();
  return raw.startsWith('it') ? 'it' : raw.startsWith('es') ? 'es' : 'en';
}

export const APP_MESSAGES: Record<AppLanguage, { running: string; opens: string; recipes: string; keep: string; press: string }> = {
  en: {
    running: 'G-Producer {v} is running.',
    opens: 'The page opens in your browser. If it does not, open this address: {url}',
    recipes: 'Your shows are saved in: {config}',
    keep: 'Keep this window open while you use it. Close it, or press Ctrl+C, to stop.',
    press: 'Press Enter to close this window.',
  },
  it: {
    running: 'G-Producer {v} è in funzione.',
    opens: "La pagina si apre nel browser. Se non succede, apri questo indirizzo: {url}",
    recipes: 'I tuoi show sono salvati in: {config}',
    keep: 'Tieni aperta questa finestra mentre lo usi. Chiudila, o premi Ctrl+C, per fermarlo.',
    press: 'Premi Invio per chiudere questa finestra.',
  },
  es: {
    running: 'G-Producer {v} está en marcha.',
    opens: 'La página se abre en tu navegador. Si no ocurre, abre esta dirección: {url}',
    recipes: 'Tus shows se guardan en: {config}',
    keep: 'Mantén esta ventana abierta mientras lo usas. Ciérrala, o pulsa Ctrl+C, para detenerlo.',
    press: 'Pulsa Intro para cerrar esta ventana.',
  },
};

export function fill(text: string, values: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/g, (_, name: string) => values[name] ?? `{${name}}`);
}
