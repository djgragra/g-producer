// garage-common: categories 1
// The browser's half of the categories module (the server's half is src/app/categories.ts; a test keeps the two in step).
// A category is the free text of a field on the show; names that differ only in capitalisation are one category.

export const CATEGORY_PALETTE = ['#5b8cff', '#a478f0', '#38c6d9', '#35c98f', '#e6b450', '#ef6bab', '#ff8a4c', '#7bd88f', '#c084fc', '#4dd0e1', '#f2727f', '#8fb339'];
export const NO_CATEGORY_COLOR = '#9aa1ae';
const HEX_RE = /^#[0-9a-f]{6}$/i;

export const tidyName = (name) => String(name ?? '').trim();
export const categoryOf = (item) => tidyName(item?.category);

export function autoColor(name) {
  let h = 0;
  for (const ch of tidyName(name)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return CATEGORY_PALETTE[h % CATEGORY_PALETTE.length];
}

export function categoryColor(name, colors = {}) {
  const key = tidyName(name);
  if (!key) return NO_CATEGORY_COLOR;
  const wanted = Object.keys(colors).find((k) => k.toLowerCase() === key.toLowerCase());
  const custom = wanted === undefined ? undefined : colors[wanted];
  return typeof custom === 'string' && HEX_RE.test(custom) ? custom : autoColor(key);
}

/** [{ name, count }] sorted by name, capitalisation-insensitive (the first spelling wins). */
export function listCategories(items) {
  const map = new Map();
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

/** The items grouped for the list: named categories in name order, then the ones without. */
export function groupByCategory(items) {
  const groups = new Map();
  for (const item of items) {
    const name = categoryOf(item);
    const key = name.toLowerCase();
    const group = groups.get(key) ?? { name, items: [] };
    group.items.push(item);
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => (a.name === '' ? 1 : b.name === '' ? -1 : a.name.localeCompare(b.name)));
}
