// The alerts of G-Producer: a show failed, a show that is expected has not run for a while, and (optionally) the show is
// back to normal. `evaluateAlerts` decides what to say (it only keeps "expected since" and clears what no longer holds); the service sends it and, only after
// it was delivered, writes what was said into alert-state.json, so a failed send is tried again at the next look.
// A show without an expectation is never "late": no setting, no alarm.

import { dirname, join } from 'node:path';
import type { ExpectSpec, ProductionSpec } from '../core/types.ts';
import { ALERT_STATE_FILE } from './notify-settings.ts';
import type { NotificationStore } from './notify-settings.ts';
import { AlertState } from './alert-state.ts';
import { buildAlert } from './alert-texts.ts';
import type { AlertFacts } from './alert-texts.ts';
import { loadConfig } from './config.ts';
import { delivered, notifyAll } from './notify.ts';
import type { DeliveryReport, NotifyDeps } from './notify.ts';
import type { NotificationSettings } from './notify-settings.ts';
import { failureStreak, lastSuccess, readRunLog } from './runlog.ts';
import type { RunLog } from './runlog.ts';

const HOUR = 3_600_000;
const UNIT_MS = { hours: HOUR, days: 24 * HOUR, weeks: 7 * 24 * HOUR };

export const periodMs = (e: ExpectSpec): number => e.every * UNIT_MS[e.unit];
/** A show is late only after its period plus a margin: a fifth of the period, at least 30 minutes, at most 12 hours. */
export const graceMs = (e: ExpectSpec): number => Math.min(12 * HOUR, Math.max(HOUR / 2, periodMs(e) / 5));

export interface AlertEvent {
  /** What happened. */
  facts: AlertFacts;
  showId: string;
  /** What to remember once it was delivered. */
  commit(state: AlertState): void;
}

/** What each show is doing right now, for the page. */
export interface ShowHealth {
  id: string;
  expect: ExpectSpec | null;
  lastRun: { at: string; ok: boolean } | null;
  lastSuccess: string | null;
  failures: number;
  /** ISO time after which the show counts as late (null: no expectation). */
  dueAt: string | null;
  late: boolean;
}

export function healthOf(production: ProductionSpec, runs: RunLog, state: AlertState, now: Date): ShowHealth {
  const entries = runs[production.id] ?? [];
  const ok = lastSuccess(entries);
  const last = entries[entries.length - 1];
  let dueAt: string | null = null;
  if (production.expect) {
    const reference = ok ?? state.armedAt(production.id) ?? now.toISOString();
    dueAt = new Date(Date.parse(reference) + periodMs(production.expect) + graceMs(production.expect)).toISOString();
  }
  return {
    id: production.id,
    expect: production.expect ?? null,
    lastRun: last ? { at: last.at, ok: last.ok } : null,
    lastSuccess: ok,
    failures: failureStreak(entries),
    dueAt,
    late: dueAt !== null && now.getTime() > Date.parse(dueAt),
  };
}

export function evaluateAlerts(productions: ProductionSpec[], runs: RunLog, state: AlertState, settings: NotificationSettings, now: Date): AlertEvent[] {
  const events: AlertEvent[] = [];
  const known = new Set(productions.map((p) => p.id));
  for (const id of Object.keys(state.snapshot().alerted)) if (!known.has(id)) state.disarm(id);
  for (const production of productions) {
    const id = production.id;
    const name = production.name || id;
    // "since when is it expected": the first time we saw an expectation (a newly expected show is not late at once)
    if (production.expect) {
      if (state.armedAt(id) === null) state.arm(id, now.toISOString());
    } else {
      state.unarm(id);
      if (state.alerted(id).overdue) state.setAlerted(id, 'overdue', false);
    }
    const health = healthOf(production, runs, state, now);
    const was = state.alerted(id);

    // failed
    if (health.failures >= settings.failAfter && !was.failed) {
      if (settings.events.failed) {
        const last = (runs[id] ?? [])[(runs[id] ?? []).length - 1];
        events.push({ showId: id, facts: { kind: 'failed', show: name, failures: health.failures, reason: last?.message ?? last?.error ?? '' }, commit: (s) => s.setAlerted(id, 'failed', true) });
      }
    } else if (health.failures === 0 && was.failed) {
      if (settings.events.recovered) events.push({ showId: id, facts: { kind: 'recovered', show: name }, commit: (s) => s.setAlerted(id, 'failed', false) });
      else state.setAlerted(id, 'failed', false);
    }

    // not run for a while
    if (production.expect && health.late && !was.overdue) {
      if (settings.events.overdue) {
        const never = health.lastSuccess === null;
        const since = never ? null : Date.parse(health.lastSuccess as string);
        events.push({
          showId: id,
          facts: { kind: 'overdue', show: name, every: production.expect, never, hours: since === null ? 0 : Math.floor((now.getTime() - since) / HOUR) },
          commit: (s) => s.setAlerted(id, 'overdue', true),
        });
      }
    } else if (!health.late && was.overdue) {
      state.setAlerted(id, 'overdue', false);
    }
  }
  return events;
}

export interface AlertServiceOptions {
  configPath: string;
  notifications: NotificationStore;
  deps: NotifyDeps;
  now?: () => Date;
  log?: (message: string) => void;
}

export class AlertService {
  readonly state: AlertState;
  private readonly options: AlertServiceOptions;
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<DeliveryReport[]> | null = null;

  constructor(options: AlertServiceOptions) {
    this.options = options;
    this.state = new AlertState(join(dirname(options.configPath), ALERT_STATE_FILE)).load();
  }

  /** Looks once at every show and sends what is new. Returns what each message did. Never throws. */
  check(): Promise<DeliveryReport[]> {
    this.running ??= this.checkNow().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async checkNow(): Promise<DeliveryReport[]> {
    const reports: DeliveryReport[] = [];
    try {
      const { settings } = await this.options.notifications.load();
      const loaded = await loadConfig(this.options.configPath);
      const runs = await readRunLog(this.options.configPath);
      const events = evaluateAlerts(loaded.config.productions, runs, this.state, settings, (this.options.now ?? (() => new Date()))());
      for (const event of events) {
        const message = buildAlert(settings.language, event.facts, settings.installation);
        const report = await notifyAll(settings, message, this.options.deps);
        reports.push(report);
        // only a delivered message is remembered; with no channel at all nothing is said and nothing is remembered
        if (delivered(report)) event.commit(this.state);
        else if (Object.keys(report).length > 0) this.options.log?.(`alert not delivered for ${event.showId}: ${Object.entries(report).map(([c, r]) => (r && !r.ok ? `${c}: ${r.error}` : '')).filter(Boolean).join(' | ')}`);
      }
    } catch (error) {
      this.options.log?.(`alerts: ${error instanceof Error ? error.message : String(error)}`);
    }
    return reports;
  }

  start(everyMs = 60_000): void {
    this.stop();
    this.timer = setInterval(() => void this.check(), everyMs);
    this.timer.unref();
    void this.check();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
