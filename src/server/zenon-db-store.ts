// The connection to Zenon Media's database (D-087): server, port, database, a read-only account and its password. Kept in its
// own file next to the configuration (not in the shows file, so a backup never carries it); the password is sealed with the
// system keystore like the alert secrets (secrets.ts). Headless use (serve, watch, a service): the password can come from
// G_PRODUCER_ZENON_DB_PASSWORD, which wins over the file and is never written back.

import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createZenonDbLookup } from '../adapters/zenon-db.ts';
import type { SqlRunner, ZenonDbConnection, ZenonDbLookup } from '../adapters/zenon-db.ts';
import { ProducerError } from '../core/errors.ts';
import { writeFileAtomic } from '../app/safefs.ts';
import { SEALED_PREFIX } from '../app/secrets.ts';
import type { Sealer } from '../app/secrets.ts';

export interface ZenonDbSettings extends ZenonDbConnection {
  enabled: boolean;
}

export const DEFAULT_ZENON_DB: ZenonDbSettings = { enabled: false, server: '', port: 1433, instance: '', database: 'zenondb', user: '', password: '', encrypt: false };
export const ZENON_DB_FILE = 'g-producer-zenon-db.json';
const HOST_RE = /^[A-Za-z0-9_.\-]{1,253}$/;
const NAME_RE = /^[A-Za-z0-9_.\-$ ]{1,128}$/;

const text = (v: unknown, max = 128): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const obj = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** Settings from anything (a file, a request): known fields only, bad values back to the default, never throws. */
export function normalizeZenonDb(raw: unknown): ZenonDbSettings {
  const r = obj(raw);
  const d = DEFAULT_ZENON_DB;
  const port = Number(r.port);
  const database = text(r.database);
  return {
    enabled: typeof r.enabled === 'boolean' ? r.enabled : false,
    server: text(r.server, 253),
    port: Number.isInteger(port) && port > 0 && port < 65536 ? port : d.port,
    instance: text(r.instance, 64),
    database: database === '' ? d.database : database,
    user: text(r.user),
    password: typeof r.password === 'string' ? r.password.slice(0, 300) : '',
    encrypt: typeof r.encrypt === 'boolean' ? r.encrypt : d.encrypt,
  };
}

/** What stops the connection from being used (null = fine). */
export function zenonDbProblem(s: ZenonDbSettings): string | null {
  if (!HOST_RE.test(s.server)) return 'bad-server';
  if (s.instance !== '' && !NAME_RE.test(s.instance)) return 'bad-instance';
  if (!NAME_RE.test(s.database)) return 'bad-database';
  if (s.user === '') return 'no-user';
  if (s.password === '') return 'no-password';
  return null;
}

export class ZenonDbStore {
  readonly path: string;
  private readonly sealer: Sealer | null;
  private readonly env: NodeJS.ProcessEnv;
  private readonly runner: SqlRunner | undefined;

  constructor(configPath: string, sealer: Sealer | null = null, env: NodeJS.ProcessEnv = process.env, runner?: SqlRunner) {
    this.path = join(dirname(configPath), ZENON_DB_FILE);
    this.sealer = sealer;
    this.env = env;
    this.runner = runner;
  }

  /** The settings in plain. `retype` is true when the password was sealed on another computer; `sealed` tells whether a keystore exists. */
  async load(): Promise<{ settings: ZenonDbSettings; retype: boolean; sealed: boolean; fromEnv: boolean }> {
    let raw: unknown = {};
    try {
      raw = JSON.parse(await readFile(this.path, 'utf8'));
    } catch {
      raw = {};
    }
    const settings = normalizeZenonDb(raw);
    let retype = false;
    if (settings.password.startsWith(SEALED_PREFIX)) {
      const plain = this.sealer?.available() ? this.sealer.open(settings.password.slice(SEALED_PREFIX.length)) : '';
      settings.password = plain;
      retype = plain === '';
    }
    const fromEnv = Boolean(this.env.G_PRODUCER_ZENON_DB_PASSWORD);
    if (fromEnv) {
      settings.password = this.env.G_PRODUCER_ZENON_DB_PASSWORD as string;
      retype = false;
    }
    return { settings, retype, sealed: this.sealer?.available() ?? false, fromEnv };
  }

  /** Saves what was typed. An empty password keeps the saved one (the page never receives it back). */
  async save(input: unknown): Promise<ZenonDbSettings> {
    const incoming = normalizeZenonDb(input);
    const current = await this.load();
    const settings = { ...incoming, password: incoming.password !== '' ? incoming.password : current.settings.password };
    if (settings.enabled) {
      const problem = zenonDbProblem(settings);
      if (problem) throw new ProducerError('CONFIG_INVALID', `Zenon Media database: ${problem}`, { problem });
    }
    const toWrite = structuredClone(settings);
    if (this.env.G_PRODUCER_ZENON_DB_PASSWORD && toWrite.password === this.env.G_PRODUCER_ZENON_DB_PASSWORD) toWrite.password = '';
    if (toWrite.password !== '' && this.sealer?.available()) toWrite.password = SEALED_PREFIX + this.sealer.seal(toWrite.password);
    await writeFileAtomic(this.path, `${JSON.stringify(toWrite, null, 2)}\n`);
    return settings;
  }

  async clear(): Promise<void> {
    await writeFileAtomic(this.path, `${JSON.stringify(DEFAULT_ZENON_DB, null, 2)}\n`);
  }

  /** The lookup to use now, or null when the database is not set up or switched off. */
  async lookup(): Promise<ZenonDbLookup | null> {
    const { settings } = await this.load();
    if (!settings.enabled) return null;
    // switched on but not usable: say so, never fall back to "no points" without telling (the audio would come out different)
    if (zenonDbProblem(settings)) {
      throw new ProducerError('SOURCE_ADAPTER_FAILED', 'Zenon Media database: it is switched on, but the connection is not complete here (a password sealed on another computer, or none, is the usual cause: set it again in Settings, or give G_PRODUCER_ZENON_DB_PASSWORD).', { reason: 'incomplete' });
    }
    return createZenonDbLookup(settings, this.runner);
  }

  /** A lookup for what is typed on the page (not saved yet); an empty password is the saved one. */
  async lookupFor(input: unknown): Promise<ZenonDbLookup> {
    const incoming = normalizeZenonDb(input);
    const current = await this.load();
    const settings = { ...incoming, password: incoming.password !== '' ? incoming.password : current.settings.password };
    const problem = zenonDbProblem(settings);
    if (problem) throw new ProducerError('CONFIG_INVALID', `Zenon Media database: ${problem}`, { problem });
    return createZenonDbLookup(settings, this.runner);
  }
}
