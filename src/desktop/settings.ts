// The desktop shell's own settings (not the recipes): window, tray, start at login, update choices.
// Kept in one small file in the user's data folder; read defensively, written atomically.

import { readFile } from 'node:fs/promises';
import { writeFileAtomic } from '../app/safefs.ts';
import type { UpdateChoice } from './updater.ts';

export interface WindowState {
  width: number;
  height: number;
  x?: number;
  y?: number;
  maximized: boolean;
}

export interface DesktopSettings {
  startAtLogin: boolean;
  closeToTray: boolean;
  keepAwake: boolean;
  checkUpdates: boolean;
  language: 'en' | 'it' | 'es';
  lastSeenVersion: string;
  update: UpdateChoice;
  lastCheck: { at: number; ok: boolean; error?: string } | null;
  lastError: { t: number; message: string } | null;
  /** Show the message that the app stays in the tray, at every close, until the person ticks "don't show again". */
  trayNotice: boolean;
  window: WindowState;
}

export const DEFAULT_SETTINGS: DesktopSettings = {
  startAtLogin: false,
  closeToTray: true,
  keepAwake: false,
  checkUpdates: true,
  language: 'en',
  lastSeenVersion: '',
  update: {},
  lastCheck: null,
  lastError: null,
  trayNotice: true,
  window: { width: 1280, height: 860, maximized: false },
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);
const int = (v: unknown, min: number, max: number): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, Math.round(v))) : undefined);

/** Whatever was read from disk (or sent by the page) becomes a complete, valid settings object. */
export function sanitizeSettings(raw: unknown, base: DesktopSettings = DEFAULT_SETTINGS): DesktopSettings {
  const r = isObj(raw) ? raw : {};
  const w = isObj(r.window) ? r.window : {};
  const x = int(w.x, -20000, 20000);
  const y = int(w.y, -20000, 20000);
  const update = isObj(r.update) ? r.update : {};
  const check = isObj(r.lastCheck) && typeof r.lastCheck.at === 'number' ? r.lastCheck : null;
  const error = isObj(r.lastError) && typeof r.lastError.t === 'number' ? r.lastError : null;
  return {
    startAtLogin: bool(r.startAtLogin, base.startAtLogin),
    closeToTray: bool(r.closeToTray, base.closeToTray),
    keepAwake: bool(r.keepAwake, base.keepAwake),
    checkUpdates: bool(r.checkUpdates, base.checkUpdates),
    language: r.language === 'it' || r.language === 'es' || r.language === 'en' ? r.language : base.language,
    lastSeenVersion: typeof r.lastSeenVersion === 'string' ? r.lastSeenVersion.slice(0, 40) : base.lastSeenVersion,
    update: {
      ...(typeof update.skipVersion === 'string' && update.skipVersion ? { skipVersion: update.skipVersion.slice(0, 40) } : {}),
      ...(typeof update.remindUntil === 'number' && update.remindUntil > 0 ? { remindUntil: update.remindUntil } : {}),
    },
    lastCheck: check ? { at: check.at as number, ok: check.ok === true, ...(typeof check.error === 'string' ? { error: check.error.slice(0, 300) } : {}) } : base.lastCheck,
    lastError: error ? { t: error.t as number, message: String(error.message ?? '').slice(0, 300) } : base.lastError,
    trayNotice: bool(r.trayNotice, base.trayNotice),
    window: {
      width: int(w.width, 640, 10000) ?? base.window.width,
      height: int(w.height, 480, 10000) ?? base.window.height,
      ...(x !== undefined && y !== undefined ? { x, y } : {}),
      maximized: bool(w.maximized, base.window.maximized),
    },
  };
}

export async function loadSettings(file: string): Promise<{ settings: DesktopSettings; existed: boolean }> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch {
    return { settings: structuredClone(DEFAULT_SETTINGS), existed: false };
  }
  try {
    return { settings: sanitizeSettings(JSON.parse(text)), existed: true };
  } catch {
    return { settings: structuredClone(DEFAULT_SETTINGS), existed: true };
  }
}

export async function saveSettings(file: string, settings: DesktopSettings): Promise<void> {
  await writeFileAtomic(file, `${JSON.stringify(settings, null, 2)}\n`);
}

/** The part of the settings the page may change (the rest belongs to the shell). */
export function applyUserChanges(current: DesktopSettings, changes: unknown): DesktopSettings {
  const c = isObj(changes) ? changes : {};
  const next = structuredClone(current);
  for (const key of ['startAtLogin', 'closeToTray', 'trayNotice', 'keepAwake', 'checkUpdates'] as const) if (typeof c[key] === 'boolean') next[key] = c[key];
  if (c.language === 'en' || c.language === 'it' || c.language === 'es') next.language = c.language;
  return next;
}
