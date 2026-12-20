// What the real runs did, per show: the last ones, kept in a small file next to the configuration. The alerts read it
// ("failed", "not run for a while"); every way of running a show (the page, the automatic start, the command line) writes it.
// A test render or a dry run is not a run. Writing never changes the outcome of the run: a failure here is ignored.

import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { writeFileAtomic } from './safefs.ts';

export const RUNLOG_FILE = 'g-producer-runs.json';
const KEEP_PER_SHOW = 200;

export interface RunEntry {
  /** ISO time the run ended. */
  at: string;
  ok: boolean;
  /** Error code when it failed. */
  error: string | null;
  /** Short reason shown in the alert. */
  message: string | null;
  /** Length of the audio file made (ms), when the run worked. */
  audioMs?: number;
}

export type RunLog = Record<string, RunEntry[]>;

export const runLogPath = (configPath: string): string => join(dirname(configPath), RUNLOG_FILE);

export async function readRunLog(configPath: string): Promise<RunLog> {
  try {
    const raw: unknown = JSON.parse(await readFile(runLogPath(configPath), 'utf8'));
    const out: RunLog = {};
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return out;
    for (const [id, list] of Object.entries(raw)) {
      if (!Array.isArray(list)) continue;
      out[id] = list
        .filter((e): e is Record<string, unknown> => typeof e === 'object' && e !== null && typeof (e as Record<string, unknown>).at === 'string')
        .map((e) => ({ at: String(e.at), ok: e.ok === true, error: typeof e.error === 'string' ? e.error : null, message: typeof e.message === 'string' ? e.message : null, ...(typeof e.audioMs === 'number' ? { audioMs: e.audioMs } : {}) }));
    }
    return out;
  } catch {
    return {};
  }
}

export async function recordRun(configPath: string, recipeId: string, entry: RunEntry): Promise<void> {
  try {
    const log = await readRunLog(configPath);
    log[recipeId] = [...(log[recipeId] ?? []), entry].slice(-KEEP_PER_SHOW);
    await writeFileAtomic(runLogPath(configPath), `${JSON.stringify(log, null, 1)}\n`);
  } catch {
    /* the run is what matters; the history may miss a line */
  }
}

export interface DashboardStats {
  days: { day: string; ok: number; failed: number }[];
  totals: { runs: number; ok: number; failed: number; audioMs: number };
  shows: { id: string; runs: number; ok: number; failed: number; last: string | null; lastOk: boolean | null; audioMs: number }[];
  recentFailures: { id: string; at: string; error: string | null; message: string | null }[];
}

/** What the Dashboard shows: runs per day (last `days` days, local time), totals and per-show counts, the latest failures. */
export function dashboardStats(log: RunLog, now: Date, days = 14): DashboardStats {
  const key = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const perDay = new Map<string, { ok: number; failed: number }>();
  for (let i = days - 1; i >= 0; i--) perDay.set(key(new Date(now.getFullYear(), now.getMonth(), now.getDate() - i)), { ok: 0, failed: 0 });
  const totals = { runs: 0, ok: 0, failed: 0, audioMs: 0 };
  const shows: DashboardStats['shows'] = [];
  const failures: DashboardStats['recentFailures'] = [];
  for (const [id, entries] of Object.entries(log)) {
    const row = { id, runs: entries.length, ok: 0, failed: 0, last: entries.at(-1)?.at ?? null, lastOk: entries.at(-1)?.ok ?? null, audioMs: 0 };
    for (const e of entries) {
      if (e.ok) {
        row.ok++;
        row.audioMs += e.audioMs ?? 0;
      } else {
        row.failed++;
        failures.push({ id, at: e.at, error: e.error, message: e.message });
      }
      const bucket = perDay.get(key(new Date(e.at)));
      if (bucket) e.ok ? bucket.ok++ : bucket.failed++;
    }
    totals.runs += row.runs;
    totals.ok += row.ok;
    totals.failed += row.failed;
    totals.audioMs += row.audioMs;
    shows.push(row);
  }
  shows.sort((a, b) => b.runs - a.runs);
  failures.sort((a, b) => b.at.localeCompare(a.at));
  return { days: [...perDay].map(([day, v]) => ({ day, ...v })), totals, shows, recentFailures: failures.slice(0, 8) };
}

/** Consecutive failures at the end of the list (0 if the last run worked). */
export function failureStreak(entries: RunEntry[]): number {
  let n = 0;
  for (let i = entries.length - 1; i >= 0 && !(entries[i] as RunEntry).ok; i--) n++;
  return n;
}

export const lastSuccess = (entries: RunEntry[]): string | null => [...entries].reverse().find((e) => e.ok)?.at ?? null;
