// The store of recipes: the configuration file, read and written atomically (docs/ARCHITECTURE.md, ProductionStore).
// "Save" never rewrites an unchanged file and keeps one backup of the previous version per session.

import { copyFile, readFile } from 'node:fs/promises';
import { ProducerError } from '../core/errors.ts';
import type { ConfigSpec, ProductionSpec } from '../core/types.ts';
import { describeProblems, validateConfig } from '../core/validate.ts';
import { deleteCategory, renameCategory } from './categories.ts';
import { loadConfig } from './config.ts';
import type { LoadedConfig } from './config.ts';
import { writeFileAtomic } from './safefs.ts';

export class ConfigStore {
  readonly path: string;
  private backedUp = false;

  constructor(path: string) {
    this.path = path;
  }

  load(): Promise<LoadedConfig> {
    return loadConfig(this.path);
  }

  /**
   * Adds a recipe, or replaces the one called `previousId` (which is also how a rename is saved).
   * With no `previousId` the recipe is new: an id that already exists is refused, never overwritten.
   */
  async saveRecipe(spec: ProductionSpec, previousId?: string): Promise<LoadedConfig> {
    const current = (await this.load()).config;
    const productions = current.productions.filter((p) => p.id !== previousId);
    const index = previousId === undefined ? -1 : current.productions.findIndex((p) => p.id === previousId);
    if (productions.some((p) => p.id === spec.id)) {
      throw new ProducerError('CONFIG_INVALID', `A recipe with the id "${spec.id}" already exists`, { id: spec.id });
    }
    if (index >= 0) productions.splice(index, 0, spec);
    else productions.push(spec);
    return this.write({ ...current, productions });
  }

  async deleteRecipe(id: string): Promise<LoadedConfig> {
    const current = (await this.load()).config;
    if (!current.productions.some((p) => p.id === id)) {
      throw new ProducerError('RECIPE_NOT_FOUND', `No recipe with id "${id}"`, { recipe: id });
    }
    return this.write({ ...current, productions: current.productions.filter((p) => p.id !== id) });
  }

  /**
   * Sets (or, with null, removes) the folder of the Zenon adapter. An existing adapter of that type keeps its name
   * and other options; otherwise one called "zenon" is added.
   */
  async setZenonRoot(root: string | null): Promise<LoadedConfig> {
    const current = (await this.load()).config;
    const others = (current.adapters ?? []).filter((a) => a.type !== 'zenon');
    const existing = (current.adapters ?? []).find((a) => a.type === 'zenon');
    const adapters = root === null ? others : [...others, { type: 'zenon', name: existing?.name ?? 'zenon', options: { ...(existing?.options ?? {}), root } }];
    const next: ConfigSpec = { ...current, adapters };
    if (adapters.length === 0) delete next.adapters;
    return this.write(next);
  }

  /** Which ffmpeg to use: a full path, or null for the one the system finds. */
  async setFfmpegPath(path: string | null): Promise<LoadedConfig> {
    const current = (await this.load()).config;
    const next: ConfigSpec = { ...current };
    if (path === null) delete next.ffmpeg;
    else next.ffmpeg = { ...(current.ffmpeg ?? {}), path };
    return this.write(next);
  }

  /** Renames a category (or merges it into an existing one); the colour follows. */
  async renameCategory(from: string, to: string): Promise<LoadedConfig> {
    const current = (await this.load()).config;
    const result = renameCategory(current.productions, current.settings?.categoryColors ?? {}, from, to);
    if (!result.ok) throw new ProducerError('CONFIG_INVALID', `Category: ${result.error}`, { category: from });
    return this.write(applyCategoryChange(current, result.changed, result.colors));
  }

  /** Deletes a category; its shows move to `moveTo` ('' = no category). No show is ever deleted. */
  async deleteCategory(name: string, moveTo = ''): Promise<LoadedConfig> {
    const current = (await this.load()).config;
    const result = deleteCategory(current.productions, current.settings?.categoryColors ?? {}, name, moveTo);
    if (!result.ok) throw new ProducerError('CONFIG_INVALID', `Category: ${result.error}`, { category: name });
    return this.write(applyCategoryChange(current, result.changed, result.colors));
  }

  /** Sets the colour of a category (#rrggbb), or with null goes back to the automatic one. */
  async setCategoryColor(name: string, color: string | null): Promise<LoadedConfig> {
    const current = (await this.load()).config;
    const colors = { ...(current.settings?.categoryColors ?? {}) };
    const key = name.trim();
    if (!key) throw new ProducerError('CONFIG_INVALID', 'Category: empty', { category: name });
    for (const k of Object.keys(colors)) if (k.toLowerCase() === key.toLowerCase()) delete colors[k];
    if (color !== null) {
      if (!/^#[0-9a-f]{6}$/i.test(color)) throw new ProducerError('CONFIG_INVALID', 'Category: the colour must be #rrggbb', { category: name });
      colors[key] = color;
    }
    return this.write(applyCategoryChange(current, [], colors));
  }

  /** Replaces the whole configuration (a restored backup); validated and written like any other save. */
  replaceConfig(next: ConfigSpec): Promise<LoadedConfig> {
    return this.write(next);
  }

  private async write(next: ConfigSpec): Promise<LoadedConfig> {
    const check = validateConfig(next);
    if (!check.config) {
      throw new ProducerError('CONFIG_INVALID', `The recipe is not valid:\n${describeProblems(check.problems)}`, { problems: check.problems });
    }
    const text = `${JSON.stringify(next, null, 2)}\n`;
    const existing = await readFile(this.path, 'utf8').catch(() => '');
    if (existing !== text) {
      if (!this.backedUp && existing !== '') {
        await copyFile(this.path, `${this.path}.bak`);
        this.backedUp = true;
      }
      await writeFileAtomic(this.path, text);
    }
    return this.load();
  }
}

/** The config with the changed shows swapped in and the colours map saved (an empty map removes the setting). */
function applyCategoryChange(current: ConfigSpec, changed: ProductionSpec[], colors: Record<string, string>): ConfigSpec {
  const byId = new Map(changed.map((p) => [p.id, p]));
  const productions = current.productions.map((p) => {
    const next = byId.get(p.id);
    if (!next) return p;
    if (next.category === '') {
      const { category: _gone, ...rest } = next;
      return rest as ProductionSpec;
    }
    return next;
  });
  const settings = { ...(current.settings ?? {}) };
  if (Object.keys(colors).length > 0) settings.categoryColors = colors;
  else delete settings.categoryColors;
  const next: ConfigSpec = { ...current, productions };
  if (Object.keys(settings).length > 0) next.settings = settings;
  else delete next.settings;
  return next;
}
