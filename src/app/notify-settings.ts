// The settings of the alerts: which channels, their addresses and the switches. Kept in their own file next to the
// configuration (not in the shows file, so a backup never carries them); the secrets in it are sealed (secrets.ts).
// Headless use (serve, app --no-window, a service): secrets come from environment variables, never from a file.

import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { ProducerError } from '../core/errors.ts';
import { openSettings, sealSettings } from './secrets.ts';
import type { Sealer } from './secrets.ts';
import { writeFileAtomic } from './safefs.ts';

export interface NotificationSettings {
  /** Desktop notice (only where the desktop shell is running). */
  desktop: boolean;
  /** Language of the alert texts. */
  language: 'en' | 'it' | 'es';
  /** Name of this installation, in the prefix of every message: [G-Producer · name]. */
  installation: string;
  /** Failures in a row before "failed" is announced. */
  failAfter: number;
  events: { failed: boolean; overdue: boolean; recovered: boolean };
  telegram: { enabled: boolean; botToken: string; recipients: { chatId: string; note: string }[] };
  email: { enabled: boolean; host: string; port: number; secure: boolean; user: string; pass: string; from: string; recipients: string[]; allowSelfSigned: boolean };
}

export const DEFAULT_NOTIFICATIONS: NotificationSettings = {
  desktop: true,
  language: 'en',
  installation: '',
  failAfter: 1,
  events: { failed: true, overdue: true, recovered: false },
  telegram: { enabled: false, botToken: '', recipients: [] },
  email: { enabled: false, host: '', port: 587, secure: false, user: '', pass: '', from: '', recipients: [], allowSelfSigned: false },
};

export const NOTIFICATIONS_FILE = 'g-producer-notifications.json';
export const ALERT_STATE_FILE = 'alert-state.json';
export const TOKEN_RE = /^\d+:[\w-]{20,}$/;
const ADDRESS_RE = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;

/** Addresses separated by commas, semicolons, spaces or new lines: valid and unique ones only, at most 20. */
export function parseAddresses(input: string | string[]): string[] {
  const parts = (Array.isArray(input) ? input.join(',') : input).split(/[\s,;]+/).map((a) => a.trim()).filter(Boolean);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const address of parts) {
    const key = address.toLowerCase();
    if (!ADDRESS_RE.test(address) || seen.has(key)) continue;
    seen.add(key);
    out.push(address);
  }
  return out.slice(0, 20);
}

const text = (v: unknown, max = 200): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);
const obj = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** A settings object from anything (a file, a request): known fields only, bad values back to the default, never throws. */
export function normalizeNotifications(raw: unknown): NotificationSettings {
  const r = obj(raw);
  const events = obj(r.events);
  const tg = obj(r.telegram);
  const em = obj(r.email);
  const d = DEFAULT_NOTIFICATIONS;
  const recipients: { chatId: string; note: string }[] = [];
  for (const entry of Array.isArray(tg.recipients) ? tg.recipients : []) {
    const e = obj(entry);
    const chatId = text(e.chatId, 40);
    if (/^-?\d+$/.test(chatId) || /^@[\w]{4,}$/.test(chatId)) recipients.push({ chatId, note: text(e.note, 60) });
  }
  const port = Number(em.port);
  const failAfter = Number(r.failAfter);
  return {
    desktop: bool(r.desktop, d.desktop),
    language: r.language === 'it' || r.language === 'es' ? r.language : 'en',
    installation: text(r.installation, 40),
    failAfter: Number.isInteger(failAfter) && failAfter >= 1 && failAfter <= 20 ? failAfter : d.failAfter,
    events: { failed: bool(events.failed, d.events.failed), overdue: bool(events.overdue, d.events.overdue), recovered: bool(events.recovered, d.events.recovered) },
    telegram: { enabled: bool(tg.enabled, false), botToken: text(tg.botToken, 300), recipients: recipients.slice(0, 10) },
    email: {
      enabled: bool(em.enabled, false),
      host: text(em.host),
      port: Number.isInteger(port) && port > 0 && port < 65536 ? port : d.email.port,
      secure: bool(em.secure, false),
      user: text(em.user),
      pass: typeof em.pass === 'string' ? em.pass.slice(0, 300) : '',
      from: text(em.from),
      recipients: parseAddresses(Array.isArray(em.recipients) ? (em.recipients as unknown[]).map(String) : typeof em.recipients === 'string' ? em.recipients : ''),
      allowSelfSigned: bool(em.allowSelfSigned, false),
    },
  };
}

/** What stops a channel from being used (null = fine). Used when saving and before a send. */
export function channelProblem(settings: NotificationSettings, channel: 'telegram' | 'email'): string | null {
  if (channel === 'telegram') {
    const t = settings.telegram;
    if (!TOKEN_RE.test(t.botToken)) return 'bad-token';
    if (t.recipients.length === 0) return 'no-recipients';
    return null;
  }
  const e = settings.email;
  if (!e.host) return 'no-host';
  if (!ADDRESS_RE.test(e.from)) return 'bad-from';
  if (e.recipients.length === 0) return 'no-recipients';
  return null;
}

/** Secrets that headless runs take from the environment (they win over the file, and are never written back). */
export function applyEnvSecrets(settings: NotificationSettings, env: NodeJS.ProcessEnv = process.env): NotificationSettings {
  const copy = structuredClone(settings);
  if (env.G_PRODUCER_TELEGRAM_TOKEN) copy.telegram.botToken = env.G_PRODUCER_TELEGRAM_TOKEN;
  if (env.G_PRODUCER_SMTP_PASSWORD) copy.email.pass = env.G_PRODUCER_SMTP_PASSWORD;
  return copy;
}

export class NotificationStore {
  readonly path: string;
  private readonly sealer: Sealer | null;
  private readonly env: NodeJS.ProcessEnv;

  constructor(configPath: string, sealer: Sealer | null = null, env: NodeJS.ProcessEnv = process.env) {
    this.path = join(dirname(configPath), NOTIFICATIONS_FILE);
    this.sealer = sealer;
    this.env = env;
  }

  /** The settings in plain, and the secrets that have to be typed again. A missing or damaged file gives the defaults. */
  async load(): Promise<{ settings: NotificationSettings; retype: string[]; sealed: boolean; fromEnv: string[] }> {
    let raw: unknown = {};
    try {
      raw = JSON.parse(await readFile(this.path, 'utf8'));
    } catch {
      raw = {};
    }
    const opened = openSettings(normalizeNotifications(raw), this.sealer);
    const withEnv = applyEnvSecrets(opened.settings, this.env);
    const fromEnv = [this.env.G_PRODUCER_TELEGRAM_TOKEN ? 'telegram.botToken' : '', this.env.G_PRODUCER_SMTP_PASSWORD ? 'email.pass' : ''].filter(Boolean);
    return { settings: withEnv, retype: opened.retype.filter((s) => !fromEnv.includes(s)), sealed: this.sealer?.available() ?? false, fromEnv };
  }

  async save(input: unknown): Promise<NotificationSettings> {
    const settings = normalizeNotifications(input);
    if (settings.telegram.enabled) {
      const problem = channelProblem(settings, 'telegram');
      if (problem) throw new ProducerError('CONFIG_INVALID', `Telegram: ${problem}`, { channel: 'telegram', problem });
    }
    if (settings.email.enabled) {
      const problem = channelProblem(settings, 'email');
      if (problem) throw new ProducerError('CONFIG_INVALID', `Email: ${problem}`, { channel: 'email', problem });
    }
    // a secret that came from the environment is not written to the file
    const toWrite = structuredClone(settings);
    if (this.env.G_PRODUCER_TELEGRAM_TOKEN && toWrite.telegram.botToken === this.env.G_PRODUCER_TELEGRAM_TOKEN) toWrite.telegram.botToken = '';
    if (this.env.G_PRODUCER_SMTP_PASSWORD && toWrite.email.pass === this.env.G_PRODUCER_SMTP_PASSWORD) toWrite.email.pass = '';
    await writeFileAtomic(this.path, `${JSON.stringify(sealSettings(toWrite, this.sealer), null, 2)}\n`);
    return settings;
  }
}
