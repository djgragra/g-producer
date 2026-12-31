// Access from other computers of the local network (D-089), switched off by default. The settings live in their own file next to
// the configuration (never in the shows file, so a backup does not carry them). The password is never stored: only a salted
// scrypt hash. It is set from the interface of the computer where G-Producer runs, never from a remote page.

import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { hostname, networkInterfaces } from 'node:os';
import { dirname, join } from 'node:path';
import { writeFileAtomic } from '../app/safefs.ts';
import { ProducerError } from '../core/errors.ts';

export const NETWORK_FILE = 'g-producer-network.json';
export const DEFAULT_NETWORK_PORT = 4710;
export const MIN_PASSWORD = 8;
const MAX_PASSWORD = 200;
const HOST_RE = /^[A-Za-z0-9_.\-]{1,253}$/;

export interface NetworkSettings {
  enabled: boolean;
  /** The fixed port the other computers connect to. */
  port: number;
  /** Extra names the page may be reached by (a DNS alias); the computer's own addresses and name are always accepted. */
  hosts: string[];
  /** `scrypt$salt$hash` (base64), or '' when no password has been set. */
  passwordHash: string;
}

export const DEFAULT_NETWORK: NetworkSettings = { enabled: false, port: DEFAULT_NETWORK_PORT, hosts: [], passwordHash: '' };

const obj = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export function normalizeNetwork(raw: unknown): NetworkSettings {
  const r = obj(raw);
  const port = Number(r.port);
  const hosts = Array.isArray(r.hosts) ? r.hosts.filter((h): h is string => typeof h === 'string').map((h) => h.trim().toLowerCase()).filter((h) => HOST_RE.test(h)) : [];
  return {
    enabled: r.enabled === true,
    port: Number.isInteger(port) && port >= 1024 && port < 65536 ? port : DEFAULT_NETWORK_PORT,
    hosts: [...new Set(hosts)].slice(0, 10),
    passwordHash: typeof r.passwordHash === 'string' && /^scrypt\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/.test(r.passwordHash) ? r.passwordHash : '',
  };
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('base64')}$${scryptSync(password, salt, 32).toString('base64')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [kind, salt, hash] = stored.split('$');
  if (kind !== 'scrypt' || !salt || !hash || password.length > MAX_PASSWORD) return false;
  const expected = Buffer.from(hash, 'base64');
  const actual = scryptSync(password, Buffer.from(salt, 'base64'), expected.length);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** The `Host` values a remote page may use: this computer's addresses and name, plus the names added in the settings. */
export function networkHostHeaders(port: number, extra: string[], interfaces = networkInterfaces(), name = hostname()): string[] {
  const names = new Set<string>([name.toLowerCase(), ...extra]);
  for (const list of Object.values(interfaces)) {
    for (const entry of list ?? []) {
      if (entry.internal) continue;
      names.add(entry.family === 'IPv6' ? `[${entry.address.split('%')[0]}]` : entry.address);
    }
  }
  return [...names].map((n) => `${n}:${port}`);
}

/** The addresses to show to the person who must type them on the other computer. */
export function networkUrls(port: number, extra: string[], interfaces = networkInterfaces(), name = hostname()): string[] {
  const urls: string[] = [`http://${name.toLowerCase()}:${port}/`];
  for (const list of Object.values(interfaces)) for (const entry of list ?? []) if (!entry.internal && entry.family === 'IPv4') urls.push(`http://${entry.address}:${port}/`);
  for (const h of extra) urls.push(`http://${h}:${port}/`);
  return [...new Set(urls)];
}

export interface NetworkInput {
  enabled?: unknown;
  port?: unknown;
  hosts?: unknown;
  /** A new password; empty or missing keeps the saved one. */
  password?: unknown;
}

export class NetworkStore {
  readonly path: string;

  constructor(configPath: string) {
    this.path = join(dirname(configPath), NETWORK_FILE);
  }

  async load(): Promise<NetworkSettings> {
    try {
      return normalizeNetwork(JSON.parse(await readFile(this.path, 'utf8')));
    } catch {
      return { ...DEFAULT_NETWORK, hosts: [] };
    }
  }

  /** What would be saved for this input (validated); nothing is written. */
  async prepare(input: NetworkInput): Promise<NetworkSettings> {
    const current = await this.load();
    const next = normalizeNetwork({ ...input, passwordHash: current.passwordHash });
    const password = typeof input.password === 'string' ? input.password : '';
    if (password !== '') {
      if (password.length < MIN_PASSWORD) throw new ProducerError('CONFIG_INVALID', `Network access: the password needs at least ${MIN_PASSWORD} characters`, { problem: 'short-password', min: MIN_PASSWORD });
      if (password.length > MAX_PASSWORD) throw new ProducerError('CONFIG_INVALID', 'Network access: the password is too long', { problem: 'long-password' });
      next.passwordHash = hashPassword(password);
    }
    if (next.enabled && next.passwordHash === '') throw new ProducerError('CONFIG_INVALID', 'Network access: set a password before switching it on', { problem: 'no-password' });
    return next;
  }

  async write(settings: NetworkSettings): Promise<void> {
    await writeFileAtomic(this.path, `${JSON.stringify(settings, null, 2)}\n`);
  }
}
