// garage-common: alert-state 1
// What the alerts remember between runs and across restarts: the alerts already sent for a show (so "back to normal" follows
// only an alert that went out), and since when a show has been expected (so a newly expected show is not "late" at once).
// It lives in its own file (alert-state.json): it is not a setting, so it is never in a backup.

import { readFileSync } from 'node:fs';
import { writeFileAtomicSync } from './safefs.ts';

export interface ShowAlerts {
  failed: boolean;
  overdue: boolean;
}

interface Data {
  alerted: Record<string, ShowAlerts>;
  /** ISO time from which a show is expected (the first time it was seen with an expectation). */
  armed: Record<string, string>;
}

export class AlertState {
  private data: Data = { alerted: {}, armed: {} };
  private readonly file: string;

  constructor(file: string) {
    this.file = file;
  }

  load(): this {
    try {
      const raw = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<Data>;
      for (const [id, a] of Object.entries(raw.alerted ?? {})) if (a && typeof a === 'object') this.data.alerted[id] = { failed: !!a.failed, overdue: !!a.overdue };
      for (const [id, at] of Object.entries(raw.armed ?? {})) if (typeof at === 'string') this.data.armed[id] = at;
    } catch {
      /* no file yet, or damaged: start empty */
    }
    return this;
  }

  private save(): void {
    try {
      writeFileAtomicSync(this.file, `${JSON.stringify(this.data, null, 1)}\n`);
    } catch {
      /* the alert still goes out; it may be repeated after a restart */
    }
  }

  alerted(id: string): ShowAlerts {
    return { failed: !!this.data.alerted[id]?.failed, overdue: !!this.data.alerted[id]?.overdue };
  }

  setAlerted(id: string, kind: keyof ShowAlerts, on: boolean): void {
    const a = this.alerted(id);
    a[kind] = on;
    if (a.failed || a.overdue) this.data.alerted[id] = a;
    else delete this.data.alerted[id];
    this.save();
  }

  armedAt(id: string): string | null {
    return this.data.armed[id] ?? null;
  }

  arm(id: string, at: string): void {
    if (this.data.armed[id] === at) return;
    this.data.armed[id] = at;
    this.save();
  }

  /** The show is no longer expected: forget since when (what was already said stays). */
  unarm(id: string): void {
    if (id in this.data.armed) {
      delete this.data.armed[id];
      this.save();
    }
  }

  /** The show is gone: forget everything about it. */
  disarm(id: string): void {
    if (id in this.data.armed || id in this.data.alerted) {
      delete this.data.armed[id];
      delete this.data.alerted[id];
      this.save();
    }
  }

  snapshot(): Data {
    return structuredClone(this.data);
  }
}
