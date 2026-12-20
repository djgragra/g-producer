// garage-common: backup 1
// Configuration backup (the hub's common features, "Backup and restore"). Pure code: the server and the desktop shell only
// move files. G-Producer holds no passwords or tokens, so the file never carries secrets and there is no "include
// passwords" box. What is never in a backup: run history, logs, the state of the automatic start, window position.

import type { ConfigSpec, ProductionSpec } from '../core/types.ts';
import { validateConfig } from '../core/validate.ts';

export const APP_SLUG = 'g-producer';
export const BACKUP_VERSION = 1;
export const MAX_BACKUP_BYTES = 5_000_000;

export interface BackupFile {
  app: string;
  version: number;
  exportedAt: string;
  includesSecrets: false;
  settings: Record<string, unknown>;
  productions: ProductionSpec[];
}

const pad = (n: number): string => String(n).padStart(2, '0');
export const backupFileName = (d: Date = new Date()): string => `${APP_SLUG}-backup-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.json`;

/** Settings (everything but the recipes) and the recipes (the items of this app). */
export function buildBackup(config: ConfigSpec, now: Date = new Date()): BackupFile {
  const { productions, ...settings } = structuredClone(config) as ConfigSpec & Record<string, unknown>;
  return { app: APP_SLUG, version: BACKUP_VERSION, exportedAt: now.toISOString(), includesSecrets: false, settings, productions };
}

export type ImportFailure = 'invalid' | 'foreign' | 'too-big';

export class BackupError extends Error {
  readonly reason: ImportFailure;
  constructor(reason: ImportFailure) {
    super(reason);
    this.reason = reason;
  }
}

/**
 * The complete configuration the file describes, validated like a saved one. Throws BackupError('foreign') for another app's
 * file and ('invalid') for anything unreadable. A plain configuration file (the recipes file itself) is accepted too.
 */
export function prepareImport(parsed: unknown): ConfigSpec {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new BackupError('invalid');
  const file = parsed as Record<string, unknown>;
  if ('app' in file && file.app !== APP_SLUG) throw new BackupError('foreign');
  const settings = file.settings && typeof file.settings === 'object' && !Array.isArray(file.settings) ? (file.settings as Record<string, unknown>) : {};
  const body: Record<string, unknown> = 'app' in file ? { ...settings, productions: file.productions ?? [] } : { ...file };
  const { config } = validateConfig(body);
  if (!config) throw new BackupError('invalid');
  return config;
}

/** "Add only the missing items": by id, settings untouched. */
export function missingItems(current: ConfigSpec, incoming: ConfigSpec): ConfigSpec {
  const have = new Set(current.productions.map((p) => p.id));
  return { ...current, productions: [...current.productions, ...incoming.productions.filter((p) => !have.has(p.id))] };
}

/** What has to be typed again after an import: nothing, G-Producer keeps no secrets. Kept so that every app answers the same way. */
export const missingSecrets = (): string[] => [];

export function applyImport(current: ConfigSpec, incoming: ConfigSpec, mode: 'replace' | 'add'): ConfigSpec {
  if (mode === 'replace') return incoming;
  if (mode === 'add') return missingItems(current, incoming);
  throw new BackupError('invalid');
}
