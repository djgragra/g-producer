// garage-common: categories 1
// Categories of the items the user creates (here: shows). The category is the free text of a field on the item
// (empty = no category); there is no separate table. Pure functions: they return the items that change and the new
// colours map and touch nothing; the store saves the result (the hub's common features, "Categories").

export const CATEGORY_PALETTE = ['#5b8cff', '#a478f0', '#38c6d9', '#35c98f', '#e6b450', '#ef6bab', '#ff8a4c', '#7bd88f', '#c084fc', '#4dd0e1', '#f2727f', '#8fb339'];
export const NO_CATEGORY_COLOR = '#9aa1ae';
export const HEX_RE = /^#[0-9a-f]{6}$/i;

export type CategoryColors = Record<string, string>;
export interface Categorized {
  category?: string | undefined;
}

export const tidyName = (name: unknown): string => String(name ?? '').trim();
const same = (a: unknown, b: unknown): boolean => tidyName(a).toLowerCase() === tidyName(b).toLowerCase();
export const categoryOf = (item: Categorized | null | undefined): string => tidyName(item?.category);

/** Automatic and stable colour: a hash of the name over the palette. */
export function autoColor(name: string): string {
  let h = 0;
  for (const ch of tidyName(name)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return CATEGORY_PALETTE[h % CATEGORY_PALETTE.length] as string;
}

export function categoryColor(name: string, colors: CategoryColors = {}): string {
  const key = tidyName(name);
  if (!key) return NO_CATEGORY_COLOR;
  const custom = colors[key];
  return custom !== undefined && HEX_RE.test(custom) ? custom : autoColor(key);
}

/** [{ name, count }] sorted by name; names that differ only in capitalisation count as one (the first spelling wins). */
export function listCategories(items: Categorized[]): { name: string; count: number }[] {
  const map = new Map<string, { name: string; count: number }>();
  for (const item of items) {
    const name = categoryOf(item);
    if (!name) continue;
    const key = name.toLowerCase();
    const entry = map.get(key) ?? { name, count: 0 };
    entry.count++;
    map.set(key, entry);
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function findExisting(items: Categorized[], name: string, exceptKey: string): string | null {
  for (const item of items) {
    const found = categoryOf(item);
    if (found !== '' && same(found, name) && found.toLowerCase() !== exceptKey) return found;
  }
  return null;
}

export type CategoryChange<T> = { ok: true; changed: T[]; colors: CategoryColors; merged?: boolean } | { ok: false; error: 'empty' | 'same' };

/**
 * Renames `from` to `to`. If `to` already exists (any capitalisation) the two merge and the items take the name and the
 * colour of the existing one. Otherwise the colour moves to the new name.
 */
export function renameCategory<T extends Categorized>(items: T[], colors: CategoryColors, from: string, to: string): CategoryChange<T> {
  const src = tidyName(from);
  const dst = tidyName(to);
  if (!src || !dst) return { ok: false, error: 'empty' };
  const srcKey = src.toLowerCase();
  const target = findExisting(items, dst, srcKey);
  const final = target ?? dst;
  const next: CategoryColors = { ...colors };
  const mine = Object.keys(next).find((k) => k.toLowerCase() === srcKey);
  const color = mine !== undefined ? next[mine] : undefined;
  for (const k of Object.keys(next)) if (k.toLowerCase() === srcKey) delete next[k];
  if (!target && color) next[final] = color;
  const changed = items.filter((item) => categoryOf(item).toLowerCase() === srcKey).map((item) => ({ ...item, category: final }));
  return { ok: true, changed, colors: next, merged: target !== null };
}

/** Deletes `name`: its items go to `moveTo` (another category, or '' = no category). Never deletes items. */
export function deleteCategory<T extends Categorized>(items: T[], colors: CategoryColors, name: string, moveTo = ''): CategoryChange<T> {
  const src = tidyName(name);
  if (!src) return { ok: false, error: 'empty' };
  const srcKey = src.toLowerCase();
  const dest = tidyName(moveTo);
  if (dest && dest.toLowerCase() === srcKey) return { ok: false, error: 'same' };
  const final = dest ? (findExisting(items, dest, srcKey) ?? dest) : '';
  const next: CategoryColors = { ...colors };
  for (const k of Object.keys(next)) if (k.toLowerCase() === srcKey) delete next[k];
  const changed = items.filter((item) => categoryOf(item).toLowerCase() === srcKey).map((item) => ({ ...item, category: final }));
  return { ok: true, changed, colors: next };
}
