// The watcher: starts a production by itself when its watched files are updated (docs/manual, "In a radio station").
// It polls the files (so it also works on network folders, where file-system events are not reliable), waits until a
// file has stopped changing, and runs the recipe through the same run service as the command line.

import { stat } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import type { ProductionSpec, TriggerSpec } from '../core/types.ts';
import { loadConfig } from './config.ts';
import { runRequest, writeResultFile } from './run.ts';
import type { Deps, RunRequest } from './run.ts';

export interface WatcherOptions {
  /** How often the files are looked at. */
  pollMs?: number;
  /** Replaces the `settleSeconds` of every trigger (tests). */
  settleMs?: number;
  /** Wait before trying again after a failure that may pass (a file changed during the run, an output in use). */
  retryMs?: number;
  log?: (message: string) => void;
}

interface Snapshot {
  mtimeMs: number;
  size: number;
}

type ItemState = 'missing' | 'waiting' | 'settling' | 'updated';

interface Item {
  path: string;
  slot?: string;
  /** The version the recipe has already used (or the one found at start). */
  seen: Snapshot | null;
  /** The version found at the last look. */
  last: Snapshot | null;
  changedAt: number;
  updated: boolean;
  updatedAt: number | null;
}

interface Watched {
  recipe: ProductionSpec;
  trigger: TriggerSpec;
  items: Item[];
  running: boolean;
  retryAt: number;
}

export interface RunRecord {
  at: string;
  recipe: string;
  status: string;
  output: string | null;
  durationMs: number | null;
  error: string | null;
  files: string[];
}

export interface WatchStatus {
  running: boolean;
  recipes: {
    id: string;
    name: string;
    need: number;
    total: number;
    updated: number;
    busy: boolean;
    items: { path: string; slot: string | null; state: ItemState; updatedAt: string | null }[];
  }[];
  history: RunRecord[];
}

const same = (a: Snapshot | null, b: Snapshot | null): boolean => (a === null || b === null ? a === b : a.mtimeMs === b.mtimeMs && a.size === b.size);

async function look(path: string): Promise<Snapshot | null> {
  try {
    const info = await stat(path);
    return info.isFile() ? { mtimeMs: Math.round(info.mtimeMs), size: info.size } : null;
  } catch {
    return null;
  }
}

function needed(trigger: TriggerSpec): number {
  const total = trigger.watch.length;
  const start = trigger.start ?? 'any';
  return start === 'any' ? 1 : start === 'all' ? total : Math.min(total, start);
}

export class Watcher {
  private readonly configPath: string;
  private readonly deps: Deps;
  private readonly options: Required<Pick<WatcherOptions, 'pollMs' | 'retryMs'>> & WatcherOptions;
  private watched: Watched[] = [];
  private timer: NodeJS.Timeout | null = null;
  private stopping = new AbortController();
  private active = false;
  private ticking = false;
  private readonly history: RunRecord[] = [];
  private chain: Promise<unknown> = Promise.resolve();
  private configMtime = 0;

  constructor(configPath: string, deps: Deps, options: WatcherOptions = {}) {
    this.configPath = resolve(configPath);
    this.deps = deps;
    this.options = { pollMs: 2000, retryMs: 5000, ...options };
  }

  private log(message: string): void {
    this.options.log?.(message);
  }

  /** Reads the recipes that have a trigger and takes a first look at their files: what is already there does not start anything. */
  async start(): Promise<void> {
    this.stopping = new AbortController();
    this.active = true;
    await this.load();
    this.schedule();
  }

  /** The recipes were changed (saved in the page): read them again, keeping what is known about files that are still watched. */
  async reload(): Promise<void> {
    if (!this.active) return;
    const previous = new Map(this.watched.flatMap((w) => w.items.map((i) => [`${w.recipe.id}\u0000${i.path}`, i] as const)));
    await this.load(previous);
  }

  stop(): void {
    this.active = false;
    this.stopping.abort();
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private async load(previous = new Map<string, Item>()): Promise<void> {
    let loaded;
    this.configMtime = (await stat(this.configPath).catch(() => null))?.mtimeMs ?? 0;
    try {
      loaded = await loadConfig(this.configPath);
    } catch (error) {
      this.log(`watcher: cannot read the recipes: ${(error as Error).message.split('\n')[0]}`);
      return;
    }
    const next: Watched[] = [];
    for (const recipe of loaded.config.productions) {
      if (!recipe.trigger) continue;
      const items: Item[] = [];
      for (const w of recipe.trigger.watch) {
        const path = isAbsolute(w.path) ? w.path : resolve(loaded.dir, w.path);
        const old = previous.get(`${recipe.id}\u0000${path}`);
        const snapshot = old ? old.last : await look(path);
        items.push(old ? { ...old, ...(w.slot !== undefined ? { slot: w.slot } : {}) } : { path, ...(w.slot !== undefined ? { slot: w.slot } : {}), seen: snapshot, last: snapshot, changedAt: Date.now(), updated: false, updatedAt: null });
      }
      const running = this.watched.find((x) => x.recipe.id === recipe.id)?.running ?? false;
      next.push({ recipe, trigger: recipe.trigger, items, running, retryAt: 0 });
      this.log(`watching ${items.length} file(s) for "${recipe.name}" (start: ${recipe.trigger.start ?? 'any'})`);
    }
    this.watched = next;
  }

  private schedule(): void {
    if (!this.active) return;
    this.timer = setTimeout(() => {
      void this.tick().finally(() => this.schedule());
    }, this.options.pollMs);
    this.timer.unref?.();
  }

  /** One look at every watched file, then the decision whether a recipe can start. Exposed for the tests. */
  async tick(): Promise<void> {
    if (this.ticking || !this.active) return;
    this.ticking = true;
    try {
      // the recipes were saved by the page or by hand while this runs: read them again
      const mtime = (await stat(this.configPath).catch(() => null))?.mtimeMs ?? 0;
      if (mtime !== this.configMtime) await this.reload();
      const now = Date.now();
      for (const w of this.watched) {
        const settleMs = this.options.settleMs ?? (w.trigger.settleSeconds ?? 5) * 1000;
        for (const item of w.items) {
          const current = await look(item.path);
          if (!same(current, item.last)) {
            item.last = current;
            item.changedAt = now;
          } else if (current !== null && !same(current, item.seen) && !item.updated && now - item.changedAt >= settleMs) {
            item.updated = true;
            item.updatedAt = now;
            item.seen = current;
            this.log(`updated: ${item.path}`);
          }
        }
        const count = w.items.filter((i) => i.updated).length;
        if (!w.running && count >= needed(w.trigger) && now >= w.retryAt) this.start1(w);
      }
    } finally {
      this.ticking = false;
    }
  }

  private start1(w: Watched): void {
    w.running = true;
    const consumed = w.items.filter((i) => i.updated);
    for (const i of consumed) i.updated = false;
    this.chain = this.chain.then(() => this.run(w, consumed)).catch(() => undefined);
  }

  private async run(w: Watched, consumed: Item[]): Promise<void> {
    const request: RunRequest = {
      mode: 'run',
      jobId: `watch-${w.recipe.id}-${Date.now().toString(36)}`.slice(0, 64),
      resultBase: w.recipe.id,
      configPath: this.configPath,
      recipe: w.recipe.id,
      inputs: w.items.filter((i) => i.slot !== undefined).map((i) => ({ slot: i.slot as string, path: i.path })),
    };
    this.log(`starting "${w.recipe.name}"`);
    const record: RunRecord = { at: new Date().toISOString(), recipe: w.recipe.id, status: 'running', output: null, durationMs: null, error: null, files: consumed.map((i) => i.path) };
    this.history.unshift(record);
    this.history.length = Math.min(this.history.length, 50);
    try {
      const outcome = await runRequest(request, this.deps, this.stopping.signal);
      record.status = outcome.result.status;
      record.durationMs = outcome.result.elapsedMs;
      record.output = outcome.result.outputs[0]?.path ?? null;
      if (outcome.result.error) record.error = `${outcome.result.error.code}: ${outcome.result.error.message.split('\n')[0]}`;
      await writeResultFile(outcome).catch(() => undefined);
      if (outcome.result.status === 'ok') {
        this.log(`done "${w.recipe.name}": ${record.output ?? ''} (${outcome.result.elapsedMs} ms)`);
      } else {
        this.log(`failed "${w.recipe.name}": ${record.error ?? outcome.result.status}`);
        if (outcome.result.error?.retryable && outcome.result.status !== 'interrupted') {
          // a file changed during the run, or the output was in use: try again soon with the same files
          for (const i of consumed) i.updated = true;
          w.retryAt = Date.now() + this.options.retryMs;
        }
      }
    } catch (error) {
      record.status = 'internal-error';
      record.error = (error as Error).message;
      this.log(`failed "${w.recipe.name}": ${record.error}`);
    } finally {
      w.running = false;
    }
  }

  /** Resolves when no recipe is running (tests). */
  async idle(): Promise<void> {
    await this.chain;
  }

  status(): WatchStatus {
    const now = Date.now();
    return {
      running: this.active,
      recipes: this.watched.map((w) => {
        const settleMs = this.options.settleMs ?? (w.trigger.settleSeconds ?? 5) * 1000;
        return {
          id: w.recipe.id,
          name: w.recipe.name,
          need: needed(w.trigger),
          total: w.items.length,
          updated: w.items.filter((i) => i.updated).length,
          busy: w.running,
          items: w.items.map((i) => ({
            path: i.path,
            slot: i.slot ?? null,
            state: (i.last === null ? 'missing' : i.updated ? 'updated' : !same(i.last, i.seen) && now - i.changedAt < settleMs + this.options.pollMs ? 'settling' : 'waiting') as ItemState,
            updatedAt: i.updatedAt === null ? null : new Date(i.updatedAt).toISOString(),
          })),
        };
      }),
      history: this.history.slice(),
    };
  }
}
