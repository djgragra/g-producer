// The interface of G-Producer. It draws and edits recipes; every number comes from the local server (no audio logic here).
import { formatClock, parseTimeInput } from './time.js';
import { createSettings } from './settings.js';
import { createWizard } from './wizard.js';
import { copyText } from './clipboard.js';
import { runCommand } from './command.js';
import { categoryColor, categoryOf, groupByCategory, listCategories } from './categories.js';

const TYPES = ['opening-bed', 'vox', 'element', 'bed', 'free'];
const OPTIONS = [
  ['fadeOutMs', 'opt.fadeOutMs', 300, 'int', 'opt.fadeOutHint'],
  ['underGainDb', 'opt.underGainDb', -12, 'num', 'opt.underGainHint'],
  ['duckRampMs', 'opt.duckRampMs', 300, 'int'],
  ['endGapMs', 'opt.endGapMs', 100, 'int'],
  ['crossfadeMs', 'opt.crossfadeMs', 0, 'int', 'opt.crossfadeHint'],
  ['duckHoldMs', 'opt.duckHoldMs', 0, 'int', 'opt.duckHoldHint'],
  ['openingCrossfadeMs', 'opt.openingCrossfadeMs', 0, 'int', 'opt.openingCrossfadeHint'],
  ['silenceThresholdDb', 'opt.silenceThresholdDb', -50, 'num'],
  ['silenceMinMs', 'opt.silenceMinMs', 100, 'int'],
];

const $ = (id) => document.getElementById(id);
const state = {
  cursorMs: null, // where the listening is on the timeline
  lang: 'en',
  dash: false, // the Dashboard is shown instead of the editor
  theme: 'dark',
  strings: {},
  fallback: {},
  info: null,
  recipes: [],
  health: {}, // show id -> what /api/alerts says (last good run, when it counts as late)
  colors: {}, // category -> #rrggbb chosen by the user (settings.categoryColors)
  catFilter: '', // '' = all shows, '\u0000' = shows without a category, otherwise a category name
  currentId: null, // id on the server, null for a recipe that has not been saved yet
  draft: null,
  dirty: false,
  inputs: {}, // slot -> file chosen for this run
  preview: null,
  search: '',
  seq: 0,
  timer: null,
};
let uid = 0;

// ---- helpers ---------------------------------------------------------------------------------------------
function store(key, value) {
  try {
    if (value === undefined) return localStorage.getItem(key);
    localStorage.setItem(key, value);
  } catch {
    /* storage can be blocked: the page works without it */
  }
  return null;
}

function t(key, params = {}) {
  const text = state.strings[key] ?? state.fallback[key] ?? key;
  return text.replace(/\{(\w+)\}/g, (_, name) => (params[name] === undefined ? `{${name}}` : String(params[name])));
}

function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (name === 'class') node.className = value;
    else if (name === 'text') node.textContent = value;
    else if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
    else if (value === true) node.setAttribute(name, '');
    else node.setAttribute(name, String(value));
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child.nodeType ? child : document.createTextNode(String(child)));
  }
  return node;
}

async function api(method, path, body) {
  const response = await fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-G-Producer': '1' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data = await response.json().catch(() => ({}));
  // opened from another computer and the session ended (or never began): back to the login page
  if (response.status === 401 && data?.error?.code === 'AUTH_REQUIRED') location.href = '/login.html';
  if (!response.ok) {
    const error = new Error(data?.error?.message ?? `HTTP ${response.status}`);
    error.info = data?.error ?? { code: 'INTERNAL', message: error.message, params: {} };
    throw error;
  }
  return data;
}

function describeError(info) {
  if (!info) return '';
  const known = state.strings[`err.${info.code}`] ?? state.fallback[`err.${info.code}`];
  const base = known ? t(`err.${info.code}`, info.params ?? {}) : info.message;
  const detail = info.message && known && !info.message.startsWith('Unexpected') ? info.message : '';
  return detail && detail !== base ? `${base} (${detail.split('\n')[0]})` : base;
}

function describeWarning(w) {
  const key = `warn.${w.code}`;
  return state.strings[key] || state.fallback[key] ? t(key, w.params ?? {}) : w.message;
}

function toast(message) {
  const node = $('toast');
  node.textContent = message;
  node.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (node.hidden = true), 2500);
}

const clone = (value) => JSON.parse(JSON.stringify(value));
const baseName = (path) => String(path ?? '').split(/[\\/]/).pop() ?? '';

// ---- i18n and theme --------------------------------------------------------------------------------------
async function loadStrings(lang) {
  const response = await fetch(`/i18n/${lang}.json`);
  return response.json();
}

function applyI18n(root = document) {
  for (const node of root.querySelectorAll('[data-i18n]')) node.textContent = t(node.dataset.i18n);
  for (const node of root.querySelectorAll('[data-i18n-placeholder]')) node.placeholder = t(node.dataset.i18nPlaceholder);
  for (const node of root.querySelectorAll('[data-i18n-label]')) node.setAttribute('aria-label', t(node.dataset.i18nLabel));
  document.documentElement.lang = state.lang;
  const url = t('tip.url');
  $('tip-btn').href = url;
  $('tip-jar-link').href = url;
}

async function setLanguage(lang) {
  state.fallback = state.fallback.app ? state.fallback : await loadStrings('en');
  state.strings = lang === 'en' ? state.fallback : await loadStrings(lang);
  state.lang = lang;
  store('gp.lang', lang);
  $('lang').value = lang;
  applyI18n();
  renderAll();
  settings?.refresh();
  window.gp?.setSettings({ language: lang }).catch(() => undefined);
}

function setTheme(theme) {
  state.theme = theme;
  document.documentElement.dataset.theme = theme;
  store('gp.theme', theme);
  $('theme').value = theme;
}

// ---- recipes ---------------------------------------------------------------------------------------------
function uniqueId(base) {
  const taken = new Set(state.recipes.map((r) => r.id));
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

function blankRecipe() {
  return {
    id: uniqueId('recipe'),
    name: t('msg.newName'),
    elements: [
      { type: 'opening-bed', points: { cutOutMs: 5000 } },
      { type: 'vox', slot: 'vox' },
    ],
  };
}

let wizard = null;
let settings = null;

/** The guided "New show" hands over a finished recipe: it is saved at once, so it shows up in the list. */
async function createFromWizard(recipe) {
  state.currentId = null;
  state.draft = recipe;
  state.dirty = true;
  state.preview = null;
  state.inputs = {};
  renderAll();
  await save();
  schedulePreview(0);
  toast(t('wiz.done'));
}

function confirmDiscard() {
  return !state.dirty || window.confirm(t('msg.confirmDiscard'));
}

async function loadRecipes(selectId) {
  const data = await api('GET', '/api/recipes');
  state.recipes = data.recipes;
  state.colors = data.settings?.categoryColors ?? {};
  await loadHealth();
  const id = selectId ?? state.currentId ?? state.recipes[0]?.id ?? null;
  select(state.recipes.find((r) => r.id === id)?.id ?? state.recipes[0]?.id ?? null, true);
}

function select(id, force = false) {
  if (!force && !confirmDiscard()) return;
  if (!force) state.dash = false;
  state.currentId = id;
  state.draft = id === null ? null : clone(state.recipes.find((r) => r.id === id));
  state.dirty = false;
  state.preview = null;
  state.inputs = {};
  renderAll();
  schedulePreview(0);
}

/** The Dashboard: how the shows have been running (runs per day, totals, per show, latest failures). */
async function renderDashboard() {
  const box = $('dashboard');
  let s;
  try {
    s = await api('GET', '/api/stats');
  } catch (error) {
    return void box.replaceChildren(h('p', { class: 'empty', text: describeError(error.info) }));
  }
  const rate = s.totals.runs ? Math.round((s.totals.ok / s.totals.runs) * 100) : null;
  const hours = s.totals.audioMs / 3600000;
  const tile = (value, label, cls = '') => h('div', { class: `dash-tile ${cls}` }, h('strong', { text: String(value) }), h('span', { text: label }));
  const max = Math.max(1, ...s.days.map((d) => d.ok + d.failed));
  const chart = h('div', { class: 'dash-chart', role: 'img', 'aria-label': t('dash.perDay') },
    s.days.map((d) => {
      const col = h('div', { class: 'dash-col', title: `${d.day}: ${d.ok} ${t('dash.ok')}, ${d.failed} ${t('dash.failed')}` });
      const okBar = h('i', { class: 'ok' });
      okBar.style.height = `${(d.ok / max) * 100}%`;
      const badBar = h('i', { class: 'bad' });
      badBar.style.height = `${(d.failed / max) * 100}%`;
      col.append(badBar, okBar, h('small', { text: d.day.slice(8) }));
      return col;
    }),
  );
  const clock = (iso) => (iso ? new Date(iso).toLocaleString(state.lang === 'it' ? 'it-IT' : state.lang === 'es' ? 'es-ES' : undefined, { dateStyle: 'short', timeStyle: 'short' }) : '—');
  const table = s.shows.length
    ? h('table', { class: 'dash-table' },
        h('thead', {}, h('tr', {}, ...['dash.show', 'dash.runs', 'dash.failed', 'dash.last'].map((k) => h('th', { text: t(k) })))),
        h('tbody', {}, s.shows.map((row) => h('tr', {},
          h('td', {}, h('button', { type: 'button', class: 'link', text: row.name, onclick: () => { if (state.recipes.some((r) => r.id === row.id)) { state.dash = false; select(row.id); } } })),
          h('td', { text: String(row.runs) }),
          h('td', { class: row.failed ? 'bad' : '', text: String(row.failed) }),
          h('td', { class: row.lastOk === false ? 'bad' : '', text: `${clock(row.last)}${row.lastOk === false ? ` · ${t('dash.failed')}` : ''}` }),
        ))),
      )
    : null;
  box.replaceChildren(
    h('h2', { id: 'dash-h', text: t('dash.title') }),
    h('div', { class: 'dash-tiles' },
      tile(s.showCount, t('dash.shows')),
      tile(s.totals.runs, t('dash.runs')),
      tile(rate === null ? '—' : `${rate}%`, t('dash.rate'), rate !== null && rate < 90 ? 'bad' : ''),
      tile(s.totals.failed, t('dash.failed'), s.totals.failed ? 'bad' : ''),
      tile(hours >= 1 ? `${hours.toFixed(1)} h` : `${Math.round(s.totals.audioMs / 60000)} min`, t('dash.audio')),
    ),
    s.totals.runs === 0 ? h('p', { class: 'empty', text: t('dash.none') }) : h('section', { class: 'card' }, h('h3', { text: t('dash.perDay') }), chart),
    table ? h('section', { class: 'card' }, h('h3', { text: t('dash.perShow') }), table) : null,
    s.recentFailures.length
      ? h('section', { class: 'card' }, h('h3', { text: t('dash.recent') }), h('ul', { class: 'dash-fails' }, s.recentFailures.map((f) => h('li', {}, h('b', { text: f.name }), ` · ${clock(f.at)} · `, f.error ? describeError({ code: f.error, message: f.message ?? '' }) : (f.message ?? '')))))
      : null,
    h('p', { class: 'note', text: t('dash.note') }),
  );
}

function showDashboard(on) {
  if (on && !confirmDiscard()) return;
  state.dash = on;
  if (on) state.dirty = false;
  renderAll();
}

function markDirty() {
  state.dirty = true;
  $('unsaved-note').hidden = false;
  renderList();
  schedulePreview();
}

/** The recipe as it will be saved: a file-less element gets a slot, empty fields are dropped. */
function toSpec() {
  const spec = clone(state.draft);
  const used = new Set(spec.elements.map((e) => e.slot).filter(Boolean));
  spec.elements.forEach((element, index) => {
    for (const key of ['media', 'slot']) if (element[key] === '') delete element[key];
    if (element.ref && !(element.ref.item ?? '').trim()) delete element.ref;
    if (element.ref) {
      delete element.slot;
      delete element.media;
    } else if (!element.media && !element.slot) {
      let name = element.type === 'opening-bed' ? 'opening' : element.type;
      if (used.has(name)) name = `${name}${index + 1}`;
      element.slot = name;
      used.add(name);
    }
    if (element.points) {
      // only real points go to the recipe: no empty values, no internal keys
      for (const key of Object.keys(element.points)) if (element.points[key] === undefined || element.points[key] === null || key.startsWith('__')) delete element.points[key];
      if (Object.keys(element.points).length === 0) delete element.points;
    }
    if (element.type === 'vox' && element.points && element.points.mode === 'auto') delete element.points.mode;
    if (element.type === 'vox' && element.points && Object.keys(element.points).length === 0) delete element.points;
  });
  if (spec.trigger) {
    spec.trigger.watch = spec.trigger.watch.filter((w) => w.path && w.path.trim() !== '').map((w) => (w.slot ? { path: w.path.trim(), slot: w.slot } : { path: w.path.trim() }));
    if (spec.trigger.watch.length === 0) delete spec.trigger;
    else if (typeof spec.trigger.start === 'number') spec.trigger.start = Math.min(spec.trigger.start, spec.trigger.watch.length);
  }
  if (!spec.outputId) delete spec.outputId;
  if (!spec.expect) delete spec.expect;
  spec.category = (spec.category ?? '').trim();
  if (!spec.category) delete spec.category;
  if (spec.output && !spec.output.item?.trim()) delete spec.output.item;
  else if (spec.output) spec.output.item = spec.output.item.trim();
  if (!spec.output?.path && !spec.output?.item) delete spec.output;
  if (spec.options && Object.keys(spec.options).length === 0) delete spec.options;
  return spec;
}

async function save() {
  try {
    const spec = toSpec();
    const result = await api('PUT', `/api/recipes/${encodeURIComponent(state.currentId ?? spec.id)}`, spec);
    state.recipes = result.recipes;
    state.currentId = result.saved;
    state.draft = clone(state.recipes.find((r) => r.id === result.saved));
    state.dirty = false;
    renderAll();
    toast(t('run.saved'));
    void loadHealth();
  } catch (error) {
    showResult({ failed: error.info ?? { code: 'INTERNAL', message: error.message, params: {} }, title: t('msg.saveFailed') });
  }
}

async function removeCurrent() {
  if (!state.draft) return;
  if (!window.confirm(t('msg.confirmRemove', { name: state.draft.name }))) return;
  if (state.currentId !== null) {
    const result = await api('DELETE', `/api/recipes/${encodeURIComponent(state.currentId)}`);
    state.recipes = result.recipes;
  }
  select(state.recipes[0]?.id ?? null, true);
}

function duplicate() {
  if (!state.draft || !confirmDiscard()) return;
  const copy = clone(state.draft);
  copy.id = uniqueId(`${copy.id}-copy`);
  copy.name = t('msg.copyName', { name: copy.name });
  delete copy.outputId;
  state.currentId = null;
  state.draft = copy;
  state.dirty = true;
  state.preview = null;
  renderAll();
  schedulePreview(0);
}

function addRecipe() {
  if (!confirmDiscard()) return;
  state.currentId = null;
  state.draft = blankRecipe();
  state.dirty = true;
  state.preview = null;
  state.inputs = {};
  renderAll();
  schedulePreview(0);
}

// ---- rendering -------------------------------------------------------------------------------------------
function renderBanner() {
  const banner = $('banner');
  const ff = state.info?.ffmpeg;
  const missing = ff && !ff.ok;
  const old = ff && ff.ok && ff.tooOld;
  banner.hidden = !(missing || old);
  if (missing) banner.textContent = t('help.ffmpegMissing');
  else if (old) banner.textContent = t('err.FFMPEG_TOO_OLD');
}

function renderAll() {
  renderBanner();
  renderCategoryFilter();
  renderList();
  const has = state.draft !== null;
  $('editor').hidden = !has || state.dash;
  $('empty').hidden = has || state.recipes.length > 0 || state.dash;
  $('dashboard').hidden = !state.dash;
  if (state.dash) void renderDashboard();
  $('dash-btn').setAttribute('aria-pressed', String(state.dash));
  $('dup-recipe').disabled = !has;
  $('del-recipe').disabled = !has;
  $('unsaved-note').hidden = !state.dirty;
  if (!has) return;
  renderDetails();
  renderOptions();
  renderElements();
  renderSlots();
  renderTrigger();
  renderTimeline();
}

const NO_CAT = '\u0000';

/** The coloured dot of a category (set through the CSSOM: the page's CSP has no inline styles). */
function dot(name) {
  const node = h('span', { class: 'cat-dot' });
  node.style.background = categoryColor(name, state.colors);
  return node;
}

function renderCategoryFilter() {
  const select = $('cat-filter');
  const cats = listCategories(state.recipes);
  select.hidden = cats.length === 0;
  if (state.catFilter && state.catFilter !== NO_CAT && !cats.some((c) => c.name.toLowerCase() === state.catFilter.toLowerCase())) state.catFilter = '';
  select.replaceChildren(
    h('option', { value: '', text: t('cat.all') }),
    ...cats.map((c) => h('option', { value: c.name, text: `${c.name} (${c.count})` })),
    h('option', { value: NO_CAT, text: t('cat.none') }),
  );
  select.value = state.catFilter;
  select.onchange = () => {
    state.catFilter = select.value;
    renderList();
  };
  const known = $('cat-list');
  if (known) known.replaceChildren(...cats.map((c) => h('option', { value: c.name })));
}

function renderList() {
  const list = $('recipe-list');
  list.replaceChildren();
  const query = state.search.trim().toLowerCase();
  const wanted = state.catFilter;
  const entries = state.recipes.filter((r) => {
    if (query && !r.name.toLowerCase().includes(query) && !r.id.toLowerCase().includes(query) && !categoryOf(r).toLowerCase().includes(query)) return false;
    if (wanted === NO_CAT) return categoryOf(r) === '';
    return !wanted || categoryOf(r).toLowerCase() === wanted.toLowerCase();
  });
  if (state.currentId === null && state.draft) entries.unshift(state.draft);
  const groups = groupByCategory(entries);
  const grouped = groups.some((g) => g.name !== '');
  for (const group of groups) {
    if (grouped) {
      list.append(
        h(
          'li',
          { class: 'cat-head', role: 'presentation' },
          dot(group.name),
          h('span', { text: group.name || t('cat.none') }),
          h('span', { class: 'cat-count', text: String(group.items.length) }),
        ),
      );
    }
    for (const recipe of group.items) {
      const isCurrent = recipe === state.draft || recipe.id === state.currentId;
      const shown = isCurrent && state.draft ? state.draft : recipe;
      list.append(
        h(
          'li',
          {},
          h(
            'button',
            { type: 'button', 'aria-current': isCurrent && !state.dash ? 'true' : null, onclick: () => {
              if (state.dash) {
                state.dash = false;
                if (isCurrent) return renderAll();
              } else if (isCurrent) return;
              select(recipe.id);
            } },
            h('span', { text: shown.name }),
            isCurrent && state.dirty ? h('span', { class: 'badge', text: t('nav.unsaved') }) : null,
          ),
        ),
      );
    }
  }
}

function bindText(id, getter, setter) {
  const node = $(id);
  node.value = getter() ?? '';
  node.oninput = () => {
    setter(node.value);
    markDirty();
  };
}

function renderDetails() {
  const d = state.draft;
  bindText('f-name', () => d.name, (v) => (d.name = v));
  bindText('f-id', () => d.id, (v) => (d.id = v));
  bindText('f-outputId', () => d.outputId, (v) => (d.outputId = v));
  bindText('f-category', () => d.category, (v) => (d.category = v));
  renderExpect();
  bindText('f-outputPath', () => d.output?.path, (v) => {
    d.output = { ...(d.output ?? {}), path: v };
  });
  renderOutputZenon();
}

// With Zenon Media switched on, the output can be an ID: the item must already exist and its file is the one replaced.
let outputZenonTimer = 0;
function renderOutputZenon() {
  const d = state.draft;
  const field = $('f-outputZenon-field');
  field.hidden = !state.info?.zenon;
  const status = $('f-outputZenon-status');
  const refresh = async () => {
    const id = (d.output?.item ?? '').trim();
    $('f-outputPath').disabled = Boolean(id);
    $('f-outputBrowse').disabled = Boolean(id);
    status.className = '';
    if (!id) {
      status.textContent = t('det.outputZenonHint');
      return;
    }
    const info = await lookupZenon(id).catch(() => null);
    if ((d.output?.item ?? '').trim() !== id) return; // typed on meanwhile
    if (!info || info.valid === false) {
      status.textContent = t('det.outputZenonBad');
      status.className = 'warn';
    } else if (!info.exists) {
      status.textContent = t('det.outputZenonMissing');
      status.className = 'warn';
    } else if (!/\.wav$/i.test(info.path)) {
      status.textContent = t('det.outputZenonFormat', { ext: info.path.split('.').pop().toUpperCase() });
      status.className = 'warn';
    } else {
      status.textContent = t('det.outputZenonFound', { path: info.path });
    }
  };
  bindText('f-outputZenon', () => d.output?.item, (v) => {
    d.output = { ...(d.output ?? {}), item: v };
    clearTimeout(outputZenonTimer);
    outputZenonTimer = setTimeout(refresh, 300);
  });
  refresh();
}

// ---- "how often is this show made?" (alerts) ---------------------------------------------------------------
const EXPECT_KINDS = ['none', 'hours', 'daily', 'weekly', 'days'];

/** The form's choice for a saved expectation: [kind, n]. */
function expectToForm(expect) {
  if (!expect) return ['none', 1];
  if (expect.unit === 'hours') return ['hours', expect.every];
  if (expect.unit === 'weeks') return expect.every === 1 ? ['weekly', 1] : ['days', expect.every * 7];
  return expect.every === 1 ? ['daily', 1] : ['days', expect.every];
}

function expectFromForm(kind, n) {
  const every = Math.max(1, Math.min(999, Math.floor(Number(n)) || 1));
  if (kind === 'hours') return { every, unit: 'hours' };
  if (kind === 'daily') return { every: 1, unit: 'days' };
  if (kind === 'weekly') return { every: 1, unit: 'weeks' };
  if (kind === 'days') return { every, unit: 'days' };
  return null;
}

function renderExpect() {
  const select = $('f-expect');
  const number = $('f-expect-n');
  const [kind, n] = expectToForm(state.draft.expect);
  select.replaceChildren(...EXPECT_KINDS.map((k) => h('option', { value: k, text: t(`exp.${k}`) })));
  select.value = kind;
  number.value = String(n);
  number.hidden = kind !== 'hours' && kind !== 'days';
  number.setAttribute('aria-label', t(kind === 'hours' ? 'exp.hoursN' : 'exp.daysN'));
  const apply = () => {
    const next = expectFromForm(select.value, number.value);
    if (next) state.draft.expect = next;
    else delete state.draft.expect;
    number.hidden = select.value !== 'hours' && select.value !== 'days';
    number.setAttribute('aria-label', t(select.value === 'hours' ? 'exp.hoursN' : 'exp.daysN'));
    markDirty();
    renderExpectStatus();
  };
  select.onchange = apply;
  number.oninput = apply;
  renderExpectStatus();
}

function renderExpectStatus() {
  const node = $('expect-status');
  const d = state.draft;
  if (!d?.expect) {
    node.textContent = t('exp.none.hint');
    return;
  }
  const health = state.health[d.id];
  const when = (iso) => new Date(iso).toLocaleString(state.lang);
  if (!health || state.currentId === null) node.textContent = t('exp.unsaved');
  else if (health.late) node.textContent = t('exp.late', { last: health.lastSuccess ? when(health.lastSuccess) : t('exp.never') });
  else node.textContent = t('exp.ok', { last: health.lastSuccess ? when(health.lastSuccess) : t('exp.never'), due: health.dueAt ? when(health.dueAt) : '' });
}

async function loadHealth() {
  try {
    const data = await api('GET', '/api/alerts');
    state.health = Object.fromEntries(data.shows.map((x) => [x.id, x]));
  } catch {
    state.health = {};
  }
  if (state.draft) renderExpectStatus();
}

function setOption(key, value, fallback) {
  state.draft.options = { ...(state.draft.options ?? {}) };
  if (value === fallback) delete state.draft.options[key];
  else state.draft.options[key] = value;
  markDirty();
}

function renderOptions() {
  const grid = $('options-grid');
  grid.replaceChildren();
  const o = state.draft.options ?? {};
  for (const [key, label, fallback, kind, hint] of OPTIONS) {
    const id = `opt-${key}`;
    const input = h('input', { type: 'number', id, step: kind === 'int' ? '1' : '0.5', value: o[key] ?? fallback });
    input.oninput = () => {
      if (input.value === '') return setOption(key, fallback, fallback);
      setOption(key, Number(input.value), fallback);
    };
    grid.append(h('div', { class: 'field' }, h('label', { for: id, text: t(label) }), input, hint ? h('small', { text: t(hint) }) : null));
  }

  const cutIn = h('input', { type: 'checkbox', id: 'opt-applyCutIn', checked: o.applyCutIn === true });
  cutIn.onchange = () => {
    setOption('applyCutIn', cutIn.checked, false);
    renderElements();
  };
  grid.append(h('div', { class: 'field' }, h('label', { class: 'check', for: 'opt-applyCutIn' }, cutIn, t('opt.applyCutIn')), h('small', { text: t('opt.applyCutInHint') })));

  const anchor = selectField(t('opt.anchor'), o.anchor ?? 'cutOut', [['cutOut', t('opt.anchor.cutOut')], ['mix', t('opt.anchor.mix')]], (v) => {
    setOption('anchor', v, 'cutOut');
    renderElements();
  });
  anchor.querySelector('select').id = 'opt-anchor';
  grid.append(anchor);

  const guard = selectField(t('opt.guardClip'), o.guardClip ?? 'warn', [['off', t('opt.guardClip.off')], ['warn', t('opt.guardClip.warn')], ['limit', t('opt.guardClip.limit')]], (v) => setOption('guardClip', v, 'warn'));
  guard.querySelector('select').id = 'opt-guardClip';
  grid.append(guard);

  // loudness: a switch, then its three numbers
  const on = o.loudnessTargetLufs !== undefined && o.loudnessTargetLufs !== null;
  const toggle = h('input', { type: 'checkbox', id: 'opt-loudness', checked: on });
  toggle.onchange = () => {
    state.draft.options = { ...(state.draft.options ?? {}) };
    if (toggle.checked) state.draft.options.loudnessTargetLufs = -23;
    else delete state.draft.options.loudnessTargetLufs;
    markDirty();
    renderOptions();
  };
  grid.append(h('div', { class: 'field' }, h('label', { class: 'check', for: 'opt-loudness' }, toggle, t('opt.loudness')), h('small', { text: t('opt.loudnessHint') })));
  if (on) {
    for (const [key, label, fallback, min, max] of [['loudnessTargetLufs', 'opt.loudnessTargetLufs', -23, -50, 0], ['truePeakDb', 'opt.truePeakDb', -1, -9, 0], ['loudnessRange', 'opt.loudnessRange', 11, 1, 20]]) {
      const id = `opt-${key}`;
      const input = h('input', { type: 'number', id, min, max, step: '0.5', value: o[key] ?? fallback });
      input.oninput = () => {
        if (input.value === '') return;
        const value = Number(input.value);
        state.draft.options = { ...(state.draft.options ?? {}) };
        if (key !== 'loudnessTargetLufs' && value === fallback) delete state.draft.options[key];
        else state.draft.options[key] = value;
        markDirty();
      };
      grid.append(h('div', { class: 'field' }, h('label', { for: id, text: t(label) }), input));
    }
  }
}

function timeField(label, ms, onChange, hint) {
  // `onChange(ms)` is called with the new value; the returned node has `.input`, so a marker can move the field.
  const id = `tf-${++uid}`;
  const input = h('input', { type: 'text', id, spellcheck: 'false', value: ms === undefined ? '' : formatClock(ms), placeholder: 'mm:ss.mmm' });
  input.onchange = () => {
    const value = parseTimeInput(input.value);
    if (value === null) {
      input.setAttribute('aria-invalid', 'true');
      return;
    }
    input.removeAttribute('aria-invalid');
    input.value = formatClock(value);
    onChange(value);
  };
  const field = h('div', { class: 'field' }, h('label', { for: id, text: label }), input, hint ? h('small', { text: hint }) : null);
  field.input = input;
  return field;
}

/** A signed number of seconds (one decimal) kept as ms: for the shift of an element. */
function shiftField(label, ms, onChange, hint) {
  const id = `sh-${++uid}`;
  const input = h('input', { type: 'number', id, step: '0.1', value: ms ? ms / 1000 : 0 });
  input.onchange = () => {
    const v = Math.round(Number(input.value) * 1000);
    if (Number.isNaN(v)) return input.setAttribute('aria-invalid', 'true');
    input.removeAttribute('aria-invalid');
    onChange(v);
  };
  const field = h('div', { class: 'field' }, h('label', { for: id, text: label }), input, hint ? h('small', { text: hint }) : null);
  field.input = input;
  return field;
}

function levelField(label, value, min, max, onChange) {
  const id = `lv-${++uid}`;
  const number = h('input', { type: 'number', id, min, max, step: '0.5', value });
  const range = h('input', { type: 'range', min, max, step: '0.5', value, 'aria-label': label });
  const apply = (raw) => {
    const v = Math.max(min, Math.min(max, Number(raw)));
    if (Number.isNaN(v)) return;
    number.value = v;
    range.value = v;
    onChange(v);
  };
  number.oninput = () => apply(number.value);
  range.oninput = () => apply(range.value);
  return h('div', { class: 'field' }, h('label', { for: id, text: label }), h('div', { class: 'level' }, range, number));
}

function selectField(label, value, options, onChange) {
  const id = `sf-${++uid}`;
  const select = h('select', { id }, options.map(([val, text]) => h('option', { value: val, text, selected: val === value })));
  select.onchange = () => onChange(select.value);
  return h('div', { class: 'field' }, h('label', { for: id, text: label }), select);
}

function measuredFor(index) {
  return state.preview?.preview?.elements?.find((e) => e.index === index) ?? null;
}

// ---- waveform with draggable points ----------------------------------------------------------------------
const redraws = new Map(); // element index -> redraw function of its waveform
let activeStop = null; // stops the file being listened to (only one at a time)

function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#888';
}

function waveformPanel(element, index, controls) {
  const details = h('details', { class: 'wave' }, h('summary', { text: t('wave.title') }));
  const canvas = h('canvas', { class: 'wave-canvas', role: 'img', 'aria-label': t('wave.title') });
  const note = h('p', { class: 'note', text: t('wave.hint') });
  const suggestBox = h('div', { class: 'wave-suggest' });
  let data = null;
  let loaded = '';
  let suggestion = null;
  let drag = null;
  let click = null; // a press that may turn out to be a click: listen from there
  let playing = null; // the audio element while this file is being listened to
  let cursorMs = null;
  let frame = 0;
  const points = () => (element.points = element.points ?? {});
  const filePath = () => (element.ref ? zenonItems.get(element.ref.item)?.path ?? '' : (element.slot && state.inputs[element.slot]) || element.media || '');
  const opts = () => state.draft.options ?? {};

  // markers of this element: [key, label, colour, can be dragged]
  function markers() {
    const p = points();
    const list = [];
    const fixed = element.type === 'opening-bed' || element.type === 'element';
    const manualVox = element.type === 'vox' && (p.mode ?? 'auto') === 'manual';
    if (fixed || manualVox) {
      if (manualVox || opts().applyCutIn) list.push(['cutInMs', 'CUT IN', '--ok', true]);
      if (opts().anchor === 'mix') list.push(['mixMs', 'MIX', '--accent', true]);
      list.push(['cutOutMs', 'CUT OUT', '--bad', true]);
    } else if (element.type === 'vox') {
      const m = measuredFor(index);
      if (m) {
        list.push(['cutInMs', 'CUT IN', '--ok', false], ['cutOutMs', 'CUT OUT', '--bad', false]);
      }
    }
    return list;
  }

  const valueOf = (key) => {
    const p = points();
    if (element.type === 'vox' && (p.mode ?? 'auto') !== 'manual') {
      const m = measuredFor(index);
      return m ? m[key] : undefined;
    }
    return p[key];
  };

  function draw() {
    if (!data) return;
    const dpr = window.devicePixelRatio || 1;
    const width = Math.max(200, canvas.clientWidth || 600);
    const height = 96;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const g = canvas.getContext('2d');
    canvas.dataset.ready = 'true';
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, width, height);
    const mid = height / 2;
    g.fillStyle = cssVar('--accent');
    const n = data.peaks.length;
    // drawn relative to the loudest peak of the file, so that quiet and loud files are equally readable
    const loudest = Math.max(0.02, ...data.peaks);
    for (let x = 0; x < width; x++) {
      const peak = data.peaks[Math.min(n - 1, Math.floor((x / width) * n))] ?? 0;
      const half = Math.max(1, (peak / loudest) * (mid - 4));
      g.fillRect(x, mid - half, 1, half * 2);
    }
    const xOf = (ms) => (ms / data.durationMs) * width;
    const line = (ms, label, colour, dashed) => {
      const x = Math.max(0.5, Math.min(width - 0.5, xOf(ms)));
      g.strokeStyle = cssVar(colour);
      g.fillStyle = cssVar(colour);
      g.lineWidth = 2;
      g.setLineDash(dashed ? [4, 3] : []);
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x, height);
      g.stroke();
      g.setLineDash([]);
      g.font = '11px system-ui, sans-serif';
      g.fillText(label, Math.min(x + 3, width - 52), 11);
    };
    if (suggestion && !suggestion.allSilent) {
      if (suggestion.leadingEndMs > 0) line(suggestion.leadingEndMs, '↦', '--ok', true);
      if (suggestion.trailingStartMs !== null) line(suggestion.trailingStartMs, '↤', '--bad', true);
    }
    for (const [key, label, colour] of markers()) {
      const ms = valueOf(key);
      if (ms !== undefined && ms !== null) line(ms, label, colour, false);
    }
    if (cursorMs !== null) line(cursorMs, '', '--text', false); // where the listening is now
  }
  redraws.set(index, draw);

  // ---- listening to this file (the page asks the server for a one-off address, then plays it)
  const playButton = h('button', { type: 'button', class: 'play', text: `▶ ${t('wave.play')}`, 'aria-pressed': 'false' });
  function stopPlayback() {
    cancelAnimationFrame(frame);
    const audio = playing;
    playing = null;
    if (audio) audio.pause();
    if (activeStop === stopPlayback) activeStop = null;
    cursorMs = null;
    playButton.textContent = `▶ ${t('wave.play')}`;
    playButton.setAttribute('aria-pressed', 'false');
    draw();
  }
  async function playFrom(ms) {
    const path = filePath();
    if (!path) return void (note.textContent = t('wave.noFile'));
    activeStop?.();
    try {
      const { url } = await api('POST', '/api/listen', { path });
      const audio = new Audio(url);
      audio.currentTime = Math.max(0, ms) / 1000;
      audio.addEventListener('ended', () => playing === audio && stopPlayback());
      audio.addEventListener('error', () => {
        if (playing === audio) note.textContent = t('wave.playFail');
        if (playing === audio) stopPlayback();
      });
      playing = audio;
      activeStop = stopPlayback;
      playButton.textContent = `■ ${t('wave.stop')}`;
      playButton.setAttribute('aria-pressed', 'true');
      const loop = () => {
        if (playing !== audio) return;
        cursorMs = audio.currentTime * 1000;
        draw();
        frame = requestAnimationFrame(loop);
      };
      await audio.play();
      loop();
    } catch (error) {
      note.textContent = error?.info ? describeError(error.info) : t('wave.playFail');
      stopPlayback();
    }
  }
  playButton.onclick = async () => {
    if (playing) return stopPlayback();
    if (!data) await load();
    await playFrom(0);
  };

  async function load() {
    const path = filePath();
    if (!path) {
      data = null;
      note.textContent = t('wave.noFile');
      return;
    }
    if (path === loaded && data) return draw();
    note.textContent = t('wave.loading');
    try {
      data = await api('GET', `/api/waveform?path=${encodeURIComponent(path)}&bins=800`);
      loaded = path;
      suggestion = null;
      suggestBox.replaceChildren();
      note.textContent = markers().some((m) => m[3]) ? t('wave.hint') : t('wave.measured');
      draw();
    } catch (error) {
      data = null;
      note.textContent = describeError(error.info);
    }
  }
  details.addEventListener('toggle', () => {
    if (details.open) load();
  });

  const setPoint = (key, ms) => {
    points()[key] = ms;
    if (controls[key]) controls[key].value = formatClock(ms);
    markDirty();
    draw();
  };

  function nearest(x) {
    const width = canvas.clientWidth || 600;
    let best = null;
    for (const [key, , , draggable] of markers()) {
      const ms = valueOf(key);
      if (!draggable || ms === undefined || ms === null) continue;
      const distance = Math.abs((ms / data.durationMs) * width - x);
      if (distance <= 9 && (best === null || distance < best.distance)) best = { key, distance };
    }
    return best?.key ?? null;
  }
  const msAt = (event) => {
    const rect = canvas.getBoundingClientRect();
    return Math.max(0, Math.min(data.durationMs, Math.round(((event.clientX - rect.left) / rect.width) * data.durationMs)));
  };
  canvas.addEventListener('pointerdown', (event) => {
    if (!data) return;
    const rect = canvas.getBoundingClientRect();
    drag = nearest(event.clientX - rect.left);
    if (drag) canvas.setPointerCapture(event.pointerId);
    else click = { x: event.clientX, ms: msAt(event) };
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!data) return;
    const rect = canvas.getBoundingClientRect();
    canvas.style.cursor = drag || nearest(event.clientX - rect.left) ? 'ew-resize' : 'default';
    if (!drag) return;
    let ms = msAt(event);
    // keep CUT IN <= MIX <= CUT OUT
    const p = points();
    if (drag === 'cutInMs') ms = Math.min(ms, p.mixMs ?? p.cutOutMs ?? ms, p.cutOutMs ?? ms);
    if (drag === 'mixMs') ms = Math.max(p.cutInMs ?? 0, Math.min(ms, p.cutOutMs ?? ms));
    if (drag === 'cutOutMs') ms = Math.max(ms, p.mixMs ?? 0, p.cutInMs ?? 0);
    setPoint(drag, ms);
  });
  const end = () => {
    drag = null;
    click = null;
  };
  canvas.addEventListener('pointerup', (event) => {
    const press = click;
    const wasDrag = drag !== null;
    end();
    if (press && !wasDrag && data && Math.abs(event.clientX - press.x) < 4) playFrom(press.ms);
  });
  canvas.addEventListener('pointercancel', end);
  // a double click puts a point that is missing (for example a MIX that has not been set yet)
  canvas.addEventListener('dblclick', (event) => {
    if (!data) return;
    for (const [key, , , draggable] of markers()) {
      if (draggable && (points()[key] === undefined || points()[key] === null)) return setPoint(key, msAt(event));
    }
  });

  if (element.type !== 'bed') {
    const button = h('button', {
      type: 'button',
      text: t('wave.suggest'),
      onclick: async () => {
        if (!data) await load();
        if (!data) return;
        const o = state.draft.options ?? {};
        try {
          suggestion = await api('GET', `/api/silence?path=${encodeURIComponent(filePath())}&threshold=${o.silenceThresholdDb ?? -50}&min=${o.silenceMinMs ?? 100}`);
        } catch (error) {
          note.textContent = describeError(error.info);
          return;
        }
        suggestBox.replaceChildren();
        if (suggestion.allSilent) {
          suggestBox.append(h('p', { class: 'note', text: t('wave.allSilent') }));
        } else {
          const end = suggestion.trailingStartMs ?? suggestion.durationMs;
          suggestBox.append(
            h('p', { class: 'note', text: t('wave.suggestion', { start: formatClock(suggestion.leadingEndMs), end: formatClock(end) }) }),
            h('div', { class: 'row' },
              controls.cutInMs ? h('button', { type: 'button', text: t('wave.useCutIn'), onclick: () => setPoint('cutInMs', suggestion.leadingEndMs) }) : null,
              controls.cutOutMs ? h('button', { type: 'button', text: t('wave.useCutOut'), onclick: () => setPoint('cutOutMs', end) }) : null),
          );
        }
        draw();
      },
    });
    details.append(note, canvas, h('p', { class: 'note', text: t('wave.playHint') }), h('div', { class: 'row' }, playButton, button), suggestBox);
  } else {
    details.append(note, canvas, h('p', { class: 'note', text: t('wave.playHint') }), h('div', { class: 'row' }, playButton));
  }
  if (details.open) load();
  return details;
}

// ---- Zenon: choose an element by its ID -------------------------------------------------------------------
const zenonItems = new Map(); // ID -> answer of /api/zenon/item ({ configured, valid, exists, path })

async function lookupZenon(id) {
  if (!id) return null;
  const info = await api('GET', `/api/zenon/item?id=${encodeURIComponent(id)}`);
  zenonItems.set(id, info);
  return info;
}

/** What an element is called: the title Zenon Media (or the file's own tags) gives it, then its ID; else the file name. */
function elementName(spec) {
  if (spec?.ref) {
    const id = spec.ref.item;
    const info = zenonItems.get(id);
    const title = info?.db?.title || info?.db?.name || info?.fileTitle || '';
    if (!id) return '';
    return title ? `${title} (${id})` : `ID ${id}`;
  }
  return spec?.media ? baseName(spec.media) : spec?.slot ?? '';
}

const titleAsked = new Set();
/** Asks for the title of every Zenon item on the timeline that has not been looked up yet, then draws the names again. */
function fetchTitles() {
  for (const element of state.draft?.elements ?? []) {
    const id = element.ref?.item;
    if (!id || zenonItems.has(id) || titleAsked.has(id)) continue;
    titleAsked.add(id);
    lookupZenon(id).then(() => {
      titleAsked.delete(id);
      renderTimeline();
    }, () => titleAsked.delete(id));
  }
}

/** The "File | Zenon ID" choice and, under it, either the file field or the ID field with what was found. */
function sourceBlock(element, index, fileRow, slotRow) {
  const zenonMode = Boolean(element.ref);
  if (!zenonMode && !state.info.zenon) return [fileRow, slotRow]; // Zenon is optional: nothing about it until it is switched on in Settings
  const choice = (value, label) => {
    const button = h('button', { type: 'button', class: `seg${(value === 'zenon') === zenonMode ? ' on' : ''}`, 'aria-pressed': String((value === 'zenon') === zenonMode), text: label });
    button.onclick = () => {
      if ((value === 'zenon') === zenonMode) return;
      if (value === 'zenon') {
        element.ref = { source: state.info.zenon?.name ?? 'zenon', item: '' };
        delete element.slot;
      } else {
        delete element.ref;
      }
      markDirty();
      renderElements();
      renderTrigger();
    };
    return button;
  };
  const head = h('div', { class: 'field' }, h('span', { text: t('el.source') }), h('div', { class: 'seg-row', role: 'group', 'aria-label': t('el.source') }, ...(state.info.zenon ? [choice('zenon', t('el.srcZenon')), choice('file', t('el.srcFile'))] : [choice('file', t('el.srcFile')), choice('zenon', t('el.srcZenon'))])));
  if (!zenonMode) return [head, fileRow, slotRow];

  const status = h('p', { class: 'measured', role: 'status' });
  const show = (info) => {
    if (!element.ref.item) status.textContent = t('zenon.type');
    else if (!info) status.textContent = '';
    else if (!info.configured) status.textContent = t('zenon.noRoot');
    else if (!info.valid) status.textContent = t('zenon.badId');
    else status.textContent = info.exists ? `${t('zenon.found')}: ${info.path}${info.durationMs ? ` (${formatClock(info.durationMs)})` : ''}` : `${t('zenon.notFound')}: ${info.path}`;
    status.className = `measured${info && info.valid && !info.exists ? ' warn' : ''}`;
    showDb(info);
  };
  // what Zenon Media's database says about the item (only when it is set up in Settings): name and stored points
  const dbStatus = h('p', { class: 'measured', role: 'status', id: 'zenon-db-status' });
  const wholeNote = h('p', { class: 'measured', text: t('zenon.wholeFile') });
  const showDb = (info) => {
    const db = info?.db;
    dbStatus.className = 'measured';
    dbStatus.textContent = '';
    const ownCutOut = element.points?.cutOutMs !== undefined;
    wholeNote.hidden = ownCutOut || Boolean(db?.points?.cutOutMs);
    if (!db) return;
    if (db.error) {
      const known = db.error.reason && t(`zdb.err.${db.error.reason}`) !== `zdb.err.${db.error.reason}` ? t(`zdb.err.${db.error.reason}`, { server: '', database: '' }) : db.error.message;
      dbStatus.textContent = t('zenon.dbError', { error: known });
      dbStatus.className = 'measured warn';
      return;
    }
    if (!db.found) {
      dbStatus.textContent = t('zenon.dbMissing');
      return;
    }
    const name = [db.name, db.title].filter(Boolean).join(' — ');
    const p = db.points ?? {};
    dbStatus.textContent =
      p.cutOutMs === undefined
        ? t('zenon.dbNoPoints', { name })
        : t('zenon.dbPoints', { name, cutIn: formatClock(p.cutInMs ?? 0), cutOut: formatClock(p.cutOutMs), mix: formatClock(p.mixMs ?? p.cutOutMs) });
  };
  const idId = `zid-${++uid}`;
  const input = h('input', { type: 'text', id: idId, inputmode: 'numeric', autocomplete: 'off', spellcheck: 'false', maxlength: '10', value: element.ref.item, placeholder: t('zenon.placeholder') });
  let timer = null;
  input.oninput = () => {
    input.value = input.value.replace(/[^0-9]/g, '');
    element.ref.item = input.value;
    markDirty();
    clearTimeout(timer);
    timer = setTimeout(async () => {
      show(await lookupZenon(input.value).catch(() => null));
    }, 500);
  };
  input.onchange = () => setTimeout(renderTrigger, 300);
  if (element.ref.item) lookupZenon(element.ref.item).then(show, () => {});
  show(zenonItems.get(element.ref.item) ?? null);
  const nodes = [head, h('div', { class: 'field' }, h('label', { for: idId, text: t('zenon.id') }), input, status, dbStatus)];
  if (element.type === 'opening-bed' || element.type === 'element') nodes.push(wholeNote);
  else wholeNote.hidden = true;
  if (!state.info.zenon) nodes.push(zenonRootBox(null));
  else nodes.push(zenonRootShown());
  return nodes;
}

/** Where the Zenon archive is: a folder that contains "Sounds". Saved in the configuration, asked once. */
function zenonRootBox(current, onSaved) {
  const input = h('input', { type: 'text', spellcheck: 'false', value: current ?? '', placeholder: t('zenon.rootPlaceholder'), 'aria-label': t('zenon.rootLabel') });
  const note = h('p', { class: 'measured', text: t('zenon.rootHelp') });
  const save = async () => {
    try {
      const result = await api('PUT', '/api/zenon', { root: input.value });
      state.info.zenon = result.zenon;
      zenonItems.clear();
      toast(result.hasSounds ? t('zenon.rootSaved') : t('zenon.rootNoSounds'));
      if (onSaved) return onSaved();
      renderElements();
      schedulePreview(0);
    } catch (error) {
      note.textContent = error.info?.message ?? error.message;
    }
  };
  const browse = h('button', {
    type: 'button',
    text: t('el.browse'),
    onclick: async () => {
      const picked = await pickFolder(input.value || current);
      if (!picked) return;
      input.value = picked;
      await save();
    },
  });
  const saveButton = h('button', { type: 'button', text: t('zenon.rootSave'), onclick: save });
  return h('div', { class: 'field' }, h('label', { text: t('zenon.rootLabel') }), h('div', { class: 'file-row' }, input, browse, saveButton), note);
}

/** Which ffmpeg to use: what is in use now, a folder (or file) to choose, and a way back to the one the system finds. */
function ffmpegBox(onChanged) {
  const f = state.info.ffmpeg ?? {};
  const input = h('input', { type: 'text', id: 'ffmpeg-path', spellcheck: 'false', value: f.configured ?? '', placeholder: t('ff.placeholder'), 'aria-label': t('ff.label') });
  const status = f.ok
    ? f.tooOld
      ? h('p', { class: 'measured warn', id: 'ffmpeg-status', text: `${f.version} (${f.path}): ${t('err.FFMPEG_TOO_OLD')}` })
      : h('p', { class: 'measured', id: 'ffmpeg-status', text: `${t('ff.using')}: ${f.version} (${f.path})` })
    : h('p', { class: 'measured warn', id: 'ffmpeg-status', text: t('help.ffmpegMissing') });
  const note = h('p', { class: 'measured', id: 'ffmpeg-note' });
  const fail = (error) => {
    note.className = 'measured warn';
    note.textContent = error.info ? describeError(error.info) : error.message;
  };
  const save = async () => {
    try {
      state.info = await api('PUT', '/api/ffmpeg', { path: input.value });
      toast(t('ff.saved'));
      renderBanner();
      onChanged();
    } catch (error) {
      fail(error);
    }
  };
  const browse = h('button', {
    type: 'button',
    text: t('el.browse'),
    onclick: async () => {
      const picked = await pickFolder(input.value || null);
      if (!picked) return;
      input.value = picked;
      await save();
    },
  });
  // look at it without saving: does it start, is it recent enough, which way it will mix
  const test = async () => {
    try {
      const r = await api('POST', '/api/ffmpeg/test', { path: input.value });
      note.className = 'measured';
      note.textContent = `${t(r.olderMode ? 'ff.testOlder' : 'ff.testOk')} ${r.version} (${r.path})`;
    } catch (error) {
      fail(error);
    }
  };
  const parts = [
    status,
    h('div', { class: 'field' }, h('label', { for: 'ffmpeg-path', text: t('ff.label') }), h('div', { class: 'file-row' }, input, browse, h('button', { type: 'button', id: 'ffmpeg-test', text: t('ff.test'), onclick: test }), h('button', { type: 'button', id: 'ffmpeg-save', text: t('ff.save'), onclick: save }))),
    note,
  ];
  if (f.configured) {
    parts.push(
      h('button', {
        type: 'button',
        id: 'ffmpeg-reset',
        text: t('ff.reset'),
        onclick: async () => {
          try {
            state.info = await api('DELETE', '/api/ffmpeg');
            renderBanner();
            onChanged();
          } catch (error) {
            fail(error);
          }
        },
      }),
    );
  }
  return h('div', {}, ...parts);
}

/** The folder already chosen, with a button to change it. */
function zenonRootShown() {
  const box = h('div', { class: 'field' });
  const show = () => {
    const change = h('button', { type: 'button', class: 'link', text: t('zenon.rootChange'), onclick: () => box.replaceWith(zenonRootBox(state.info.zenon.root)) });
    box.replaceChildren(h('p', { class: 'measured' }, `${t('zenon.root')}: ${state.info.zenon.root} `, change));
  };
  show();
  return box;
}

function renderElements() {
  activeStop?.(); // the panels are rebuilt: whatever was playing stops
  const list = $('element-list');
  list.replaceChildren();
  redraws.clear();
  const d = state.draft;
  d.elements.forEach((element, index) => {
    const points = (element.points = element.points ?? {});
    const idFile = `file-${++uid}`;
    const fileInput = h('input', { type: 'text', id: idFile, spellcheck: 'false', value: element.media ?? '', placeholder: t('el.noFile') });
    fileInput.oninput = () => {
      renameWatched(element.media, fileInput.value);
      element.media = fileInput.value;
      markDirty();
    };
    // redrawn a moment after the field is left, so a click that made it lose focus is not swallowed by the redraw
    fileInput.onchange = () => setTimeout(renderTrigger, 300);
    const browse = h('button', {
      type: 'button',
      text: t('el.browse'),
      onclick: async () => {
        const picked = await pickFile(element.media);
        if (picked) {
          renameWatched(element.media, picked);
          element.media = picked;
          fileInput.value = picked;
          markDirty();
          renderTrigger();
        }
      },
    });
    const slotId = `slot-${++uid}`;
    const slotInput = h('input', { type: 'text', id: slotId, spellcheck: 'false', value: element.slot ?? '' });
    slotInput.oninput = () => {
      element.slot = slotInput.value;
      markDirty();
      renderSlotsSoon();
    };

    const fields = [];
    fields.push(levelField(t('el.gain'), element.gainDb ?? 0, -60, 12, (v) => {
      element.gainDb = v === 0 ? undefined : v;
      markDirty();
    }));
    if (element.type === 'opening-bed' || element.type === 'bed') {
      fields.push(levelField(t('el.under'), element.underGainDb ?? state.draft.options?.underGainDb ?? -12, -60, 0, (v) => {
        element.underGainDb = v;
        markDirty();
      }));
    }
    const opts = state.draft.options ?? {};
    const controls = {};
    const pointField = (key, label) => {
      const field = timeField(label, points[key], (v) => {
        points[key] = v;
        markDirty();
        redraws.get(index)?.();
      });
      controls[key] = field.input;
      fields.push(field);
    };
    if (element.type === 'element') {
      fields.push(shiftField(t('el.offset'), element.offsetMs, (v) => {
        element.offsetMs = v === 0 ? undefined : v;
        markDirty();
        schedulePreview(150);
      }, t('el.offset.help')));
    }
    if (element.type === 'opening-bed' || element.type === 'element') {
      if (opts.applyCutIn) pointField('cutInMs', t('el.cutIn'));
      if (opts.anchor === 'mix') pointField('mixMs', t('el.mix'));
      pointField('cutOutMs', t('el.cutOut'));
    }
    if (element.type === 'free') {
      fields.push(timeField(t('el.freeStart'), element.startsAt ?? 0, (v) => {
        element.startsAt = v;
        markDirty();
        schedulePreview(150);
      }, t('el.freeStart.help')));
    }
    if (element.type === 'vox') {
      const mode = points.mode ?? 'auto';
      fields.push(selectField(t('el.mode'), mode, [['auto', t('el.mode.auto')], ['whole-file', t('el.mode.whole-file')], ['manual', t('el.mode.manual')]], (v) => {
        points.mode = v;
        markDirty();
        renderElements();
      }));
      if (mode === 'manual') {
        pointField('cutInMs', t('el.cutIn'));
        if (opts.anchor === 'mix') pointField('mixMs', t('el.mix'));
        pointField('cutOutMs', t('el.cutOut'));
      } else {
        const m = measuredFor(index);
        fields.push(h('p', { class: 'measured', 'data-live': '1', text: m ? `${t('el.measured')}: ${formatClock(m.cutInMs)} → ${formatClock(m.cutOutMs)}` : '' }));
      }
    }
    if (element.type === 'bed') {
      fields.push(selectField(t('el.endsAt'), element.endsAt ?? 'last-vox', [['last-vox', t('el.endsAt.last-vox')], ['foreground-end', t('el.endsAt.foreground-end')]], (v) => {
        element.endsAt = v;
        markDirty();
      }));
      const loop = h('input', { type: 'checkbox', checked: element.loop === true });
      loop.onchange = () => {
        element.loop = loop.checked;
        markDirty();
      };
      fields.push(h('label', { class: 'check' }, loop, t('el.loop')));
    }

    const typeSelect = selectField(t('el.type'), element.type, TYPES.map((x) => [x, t(`type.${x}`)]), (v) => {
      element.type = v;
      for (const key of ['startsAt', 'endsAt', 'loop', 'underGainDb', 'offsetMs']) delete element[key];
      if (v === 'free') element.startsAt = 0;
      if (v === 'vox') element.points = { ...(element.points ?? {}) };
      markDirty();
      renderElements();
    });

    list.append(
      h(
        'article',
        { class: 'element', 'data-type': element.type },
        h(
          'div',
          { class: 'element-head' },
          h('div', { class: 'grow' }, element.ref && elementName(element) ? h('strong', { class: 'el-title', text: elementName(element) }) : null, typeSelect, h('small', { text: t(`type.${element.type}.help`) })),
          h(
            'div',
            { class: 'row' },
            h('button', { type: 'button', class: 'icon', 'aria-label': t('el.up'), title: t('el.up'), text: '↑', disabled: index === 0, onclick: () => move(index, -1) }),
            h('button', { type: 'button', class: 'icon', 'aria-label': t('el.down'), title: t('el.down'), text: '↓', disabled: index === d.elements.length - 1, onclick: () => move(index, 1) }),
            h('button', { type: 'button', class: 'icon', 'aria-label': t('el.remove'), title: t('el.remove'), text: '✕', onclick: () => {
              d.elements.splice(index, 1);
              markDirty();
              renderElements();
            } }),
          ),
        ),
        ...sourceBlock(
          element,
          index,
          h('div', { class: 'field' }, h('label', { for: idFile, text: t('el.file') }), h('div', { class: 'file-row' }, fileInput, browse)),
          h('div', { class: 'field' }, h('label', { for: slotId, text: t('el.slot') }), slotInput),
        ),
        h('div', { class: 'grid2' }, fields),
        waveformPanel(element, index, controls),
      ),
    );
  });
}

function move(index, delta) {
  const list = state.draft.elements;
  const target = index + delta;
  if (target < 0 || target >= list.length) return;
  [list[index], list[target]] = [list[target], list[index]];
  markDirty();
  renderElements();
}

let slotTimer = null;
function renderSlotsSoon() {
  clearTimeout(slotTimer);
  slotTimer = setTimeout(renderSlots, 300);
}

function renderSlots() {
  const box = $('slots');
  box.replaceChildren();
  const slots = state.draft.elements.filter((e) => e.slot).map((e) => ({ slot: e.slot, media: e.media }));
  if (slots.length === 0) return;
  box.append(h('p', { class: 'note', text: t('run.slotsHint') }));
  for (const { slot, media } of slots) {
    const input = h('input', { type: 'text', spellcheck: 'false', value: state.inputs[slot] ?? '', placeholder: media ? baseName(media) : t('el.noFile'), 'aria-label': slot });
    input.oninput = () => {
      if (input.value) state.inputs[slot] = input.value;
      else delete state.inputs[slot];
      schedulePreview();
    };
    box.append(
      h('div', { class: 'slot-row' }, h('span', { class: 'name', text: slot }), input, h('button', {
        type: 'button',
        text: t('el.browse'),
        onclick: async () => {
          const picked = await pickFile(state.inputs[slot] || media);
          if (picked) {
            state.inputs[slot] = picked;
            input.value = picked;
            schedulePreview(0);
          }
        },
      })),
    );
  }
}

// ---- automatic start (trigger) ---------------------------------------------------------------------------
function recipeSlots() {
  return state.draft.elements.map((e) => e.slot).filter(Boolean);
}

const mediaOf = (element) => element.media || '';
const slotOfWatch = (w) => w.slot ?? '';

/** The file of an element moved: what was watched under the old name is watched under the new one. */
function renameWatched(oldPath, newPath) {
  if (!state.draft?.trigger || !oldPath || oldPath === newPath) return;
  for (const w of state.draft.trigger.watch) if (w.path === oldPath) w.path = newPath;
}

/** Puts a file in the list of watched files (once), giving it the slot it most probably belongs to. */
function addWatched(path) {
  const trig = state.draft.trigger;
  if (!path || trig.watch.some((w) => w.path === path)) return false;
  const name = baseName(path).toLowerCase();
  const elements = state.draft.elements;
  const same = elements.find((e) => e.slot && baseName(e.media).toLowerCase() === name);
  const slots = recipeSlots();
  const slot = same?.slot ?? (slots.length === 1 ? slots[0] : undefined);
  const free = slot && !trig.watch.some((w) => w.slot === slot) ? slot : undefined;
  trig.watch.push({ path, ...(free ? { slot: free } : {}) });
  return true;
}

function removeEmptyWatch() {
  const trig = state.draft.trigger;
  trig.watch = trig.watch.filter((w) => w.path !== '');
}

function renderTrigger() {
  const box = $('trigger-box');
  box.replaceChildren();
  const d = state.draft;
  const enable = h('input', { type: 'checkbox', id: 'trig-enable', checked: !!d.trigger });
  enable.onchange = () => {
    if (enable.checked) {
      d.trigger = { watch: [], start: 'any' };
      // the quickest start: watch the voice (the file that changes), if there is one
      const voice = d.elements.find((e) => e.type === 'vox' && mediaOf(e));
      if (voice) d.trigger.watch.push({ path: mediaOf(voice), ...(voice.slot ? { slot: voice.slot } : {}) });
    } else delete d.trigger;
    markDirty();
    renderTrigger();
  };
  box.append(h('label', { class: 'check switch', for: 'trig-enable' }, enable, h('strong', { text: t('trig.enable') })), h('p', { class: 'note', text: t('trig.hint') }));
  renderTriggerStatus();
  if (!d.trigger) return;
  const trig = d.trigger;

  // 1. the elements of the show: one switch each
  box.append(h('h3', { class: 'sub', text: t('trig.which') }));
  const rows = d.elements.map((element, index) => ({ element, index })).filter(({ element }) => element.slot || element.media);
  if (rows.length === 0) box.append(h('p', { class: 'note', text: t('trig.noElements') }));
  const owned = new Set();
  const list = h('ul', { class: 'watch-list' });
  for (const { element, index } of rows) {
    const path = mediaOf(element);
    const entry = path ? trig.watch.find((w) => w.path === path && slotOfWatch(w) === (element.slot ?? '')) : undefined;
    if (entry) owned.add(entry);
    const id = `trig-el-${index}`;
    const toggle = h('input', { type: 'checkbox', id, checked: !!entry });
    toggle.onchange = async () => {
      if (toggle.checked) {
        let file = mediaOf(element);
        if (!file) {
          file = await pickFile(null);
          if (!file) return void (toggle.checked = false);
          element.media = file;
        }
        trig.watch.push({ path: file, ...(element.slot ? { slot: element.slot } : {}) });
      } else if (entry) {
        trig.watch.splice(trig.watch.indexOf(entry), 1);
      }
      markDirty();
      renderElements();
      renderTrigger();
    };
    const what = h('span', { class: 'watch-what' }, h('span', { class: `chip t-${element.type}`, text: t(`type.${element.type}`).split(' (')[0] }), element.slot ? h('span', { class: 'note', text: t('trig.slotOf', { name: element.slot }) }) : null);
    const file = h('span', { class: 'watch-file', title: path }, path ? baseName(path) : h('span', { class: 'note', text: t('el.noFile') }));
    const change = h('button', { type: 'button', class: 'link', text: path ? t('trig.change') : t('trig.chooseFile'), onclick: async () => {
      const picked = await pickFile(path || null);
      if (!picked) return;
      renameWatched(path, picked);
      element.media = picked;
      markDirty();
      renderElements();
      renderTrigger();
    } });
    list.append(h('li', { class: entry ? 'on' : '' }, h('label', { for: id, class: 'watch-toggle' }, toggle, t('trig.watch')), what, file, change));
  }
  box.append(list);

  // 2. other files: anything else that arrives somewhere (a downloader's folder)
  const others = trig.watch.filter((w) => !owned.has(w));
  if (others.length) {
    box.append(h('h3', { class: 'sub', text: t('trig.others') }));
    const otherList = h('ul', { class: 'watch-list' });
    others.forEach((w, i) => {
      const slot = h('select', { id: `trig-slot-${i}`, 'aria-label': t('trig.slot') }, [h('option', { value: '', text: t('trig.noSlot') }), ...recipeSlots().map((name) => h('option', { value: name, text: name, selected: name === w.slot }))]);
      slot.onchange = () => {
        if (slot.value) w.slot = slot.value;
        else delete w.slot;
        markDirty();
        renderTrigger();
      };
      otherList.append(h('li', { class: 'on' },
        h('span', { class: 'watch-file', title: w.path }, baseName(w.path) || w.path),
        h('span', { class: 'watch-slot' }, slot),
        h('button', { type: 'button', class: 'icon', 'aria-label': t('trig.remove'), title: t('trig.remove'), text: '✕', onclick: () => {
          trig.watch.splice(trig.watch.indexOf(w), 1);
          markDirty();
          renderTrigger();
        } })));
    });
    box.append(otherList);
  }
  const add = h('button', { type: 'button', id: 'trig-add', text: t('trig.addFiles'), onclick: async () => {
    const files = await pickFiles(trig.watch.at(-1)?.path ?? rows.map(({ element }) => mediaOf(element)).find(Boolean) ?? null);
    let changed = false;
    for (const f of files) if (trig.watch.length < 20 && addWatched(f)) changed = true;
    if (changed) {
      markDirty();
      renderTrigger();
    }
  } });
  box.append(h('div', { class: 'row' }, add, h('span', { class: 'note', text: t('trig.drop') })));

  // 3. when does it start: three big choices
  box.append(h('h3', { class: 'sub', text: t('trig.when') }));
  const mode = typeof trig.start === 'number' ? 'count' : trig.start ?? 'any';
  const choice = (value, label, extra) => {
    const id = `trig-start-${value}`;
    const radio = h('input', { type: 'radio', name: 'trig-start', id, value, checked: mode === value });
    radio.onchange = () => {
      trig.start = value === 'count' ? Math.max(1, Math.min(2, trig.watch.length)) : value;
      markDirty();
      renderTrigger();
    };
    return h('label', { class: `choice${mode === value ? ' on' : ''}`, for: id }, radio, h('span', {}, label), extra ?? null);
  };
  let countInput = null;
  if (mode === 'count') {
    countInput = h('input', { type: 'number', id: 'trig-count', min: 1, max: Math.max(1, trig.watch.length), step: 1, value: trig.start, 'aria-label': t('trig.count') });
    countInput.oninput = () => {
      trig.start = Math.max(1, Math.min(Math.max(1, trig.watch.length), Number(countInput.value) || 1));
      markDirty();
    };
  }
  box.append(h('div', { class: 'choices' }, choice('any', t('trig.start.any')), choice('all', t('trig.start.all')), choice('count', t('trig.start.count'), countInput)));

  // 4. advanced
  const settle = h('input', { type: 'number', id: 'trig-settle', min: 1, max: 3600, step: 1, value: trig.settleSeconds ?? 5 });
  settle.oninput = () => {
    const n = Number(settle.value);
    if (!n) return;
    if (n === 5) delete trig.settleSeconds;
    else trig.settleSeconds = Math.max(1, Math.min(3600, Math.round(n)));
    markDirty();
  };
  box.append(h('details', { class: 'advanced' }, h('summary', { text: t('trig.advanced') }), h('div', { class: 'field' }, h('label', { for: 'trig-settle', text: t('trig.settle') }), settle, h('small', { text: t('trig.settleHint') }))));

  // drop files on the card (desktop app: the real path is known; in a browser it is not)
  const card = $('trigger-card');
  card.ondragover = (event) => {
    event.preventDefault();
    card.classList.add('drop');
  };
  card.ondragleave = () => card.classList.remove('drop');
  card.ondrop = (event) => {
    event.preventDefault();
    card.classList.remove('drop');
    const paths = [...(event.dataTransfer?.files ?? [])].map((f) => window.gp?.pathForFile?.(f) ?? f.path ?? '').filter(Boolean);
    if (paths.length === 0) return void toast(t('trig.dropNeedsApp'));
    let changed = false;
    for (const p of paths) if (trig.watch.length < 20 && addWatched(p)) changed = true;
    if (changed) {
      markDirty();
      renderTrigger();
    }
  };
}

function renderTriggerStatus() {
  const box = $('trigger-status');
  box.replaceChildren();
  if (!state.draft?.trigger && !state.watch?.history?.length) return;
  if (state.dirty && state.draft?.trigger) box.append(h('p', { class: 'note', text: t('trig.unsaved') }));
  const w = state.watch;
  if (!w || !w.running) return void box.append(h('p', { class: 'note', text: t('trig.noWatcher') }));
  const mine = w.recipes.find((r) => r.id === state.currentId);
  if (mine) {
    box.append(h('p', { class: 'trig-line' }, h('strong', { text: `${t('trig.status')}: ` }), mine.busy ? t('trig.busy') : t('trig.progress', { updated: mine.updated, need: mine.need })));
    box.append(h('ul', { class: 'trig-list' }, mine.items.map((i) => h('li', {}, `${baseName(i.path)}${i.slot ? ` → ${i.slot}` : ''}: ${t(`trig.state.${i.state}`)}`))));
  }
  const runs = (w.history ?? []).filter((r) => r.recipe === state.currentId).slice(0, 5);
  box.append(h('p', { class: 'trig-line' }, h('strong', { text: t('trig.runs') })));
  if (runs.length === 0) box.append(h('p', { class: 'note', text: t('trig.noRuns') }));
  else {
    box.append(h('ul', { class: 'trig-list' }, runs.map((r) => {
      const label = r.status === 'ok' ? t('trig.run.ok') : r.status === 'running' ? t('trig.run.running') : t('trig.run.failed');
      const when = new Date(r.at).toLocaleTimeString();
      return h('li', { class: r.status === 'ok' ? 'ok' : r.status === 'running' ? '' : 'bad' }, `${when} · ${label}${r.durationMs ? ` · ${formatClock(r.durationMs)}` : ''}${r.error ? ` · ${r.error}` : ''}`);
    })));
  }
}

async function refreshWatch() {
  try {
    state.watch = await api('GET', '/api/watch');
  } catch {
    return;
  }
  if (state.draft) renderTriggerStatus();
}

// ---- preview and timeline --------------------------------------------------------------------------------
function schedulePreview(delay = 400) {
  clearTimeout(state.timer);
  if (!state.draft) return;
  state.timer = setTimeout(runPreview, delay);
  const box = $('timeline');
  if (!state.preview) box.replaceChildren(h('p', { class: 'tl-msg', text: t('tl.working') }));
}

async function runPreview() {
  const mine = ++state.seq;
  try {
    const data = await api('POST', '/api/preview', { production: toSpec(), inputs: state.inputs });
    if (mine !== state.seq) return;
    state.preview = data;
  } catch (error) {
    if (mine !== state.seq) return;
    state.preview = { status: 'input-error', error: error.info ?? { code: 'INTERNAL', message: error.message, params: {} }, warnings: [], plan: null, preview: null, commands: null };
  }
  renderTimeline();
  updateMeasured();
}

function updateMeasured() {
  for (const redraw of redraws.values()) redraw();
  const nodes = $('element-list').querySelectorAll(':scope > .element');
  nodes.forEach((node, index) => {
    const note = node.querySelector('.measured[data-live]'); // not the Zenon status line, which has its own text
    const m = measuredFor(index);
    if (note) note.textContent = m ? `${t('el.measured')}: ${formatClock(m.cutInMs)} → ${formatClock(m.cutOutMs)}` : '';
  });
}

function tickStep(totalMs) {
  for (const s of [1, 2, 5, 10, 15, 30, 60, 120, 300]) if (totalMs / 1000 / s <= 10) return s * 1000;
  return 600000;
}

/** The end of a jingle or opening on the timeline: drag it (or use the arrow keys) to move the hand-off point. */
function handoffHandle({ track, fg, spec, index, from, len, cutOutMs, total, sourceMs }) {
  const handle = h('span', { class: 'tl-handle', role: 'slider', tabindex: '0', 'aria-label': t('tl.handoff'), 'aria-valuemin': 100, 'aria-valuenow': Math.round(cutOutMs), title: `${t('tl.handoff')}: ${formatClock(cutOutMs)}` });
  const place = (ms) => {
    const end = ((from + len + (ms - cutOutMs)) / total) * 100;
    handle.style.left = `${Math.max(0, Math.min(100, end))}%`;
    fg.style.width = `${Math.max(0.3, ((len + (ms - cutOutMs)) / total) * 100)}%`;
    handle.title = `${t('tl.handoff')}: ${formatClock(ms)}`;
  };
  place(cutOutMs);
  const clampMs = (ms) => {
    const max = Number.isFinite(sourceMs) ? sourceMs : Infinity;
    return Math.max(100, Math.min(max, Math.round(ms / 10) * 10));
  };
  const commit = (ms) => {
    spec.points.cutOutMs = ms;
    markDirty();
    renderElements();
    schedulePreview(150);
  };
  handle.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    handle.setPointerCapture(event.pointerId);
    const width = track.getBoundingClientRect().width || 1;
    const x0 = event.clientX;
    let ms = cutOutMs;
    const move = (e) => {
      ms = clampMs(cutOutMs + ((e.clientX - x0) / width) * total);
      place(ms);
    };
    const up = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', up);
      if (ms !== cutOutMs) commit(ms);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
  });
  handle.addEventListener('keydown', (event) => {
    const step = event.shiftKey ? 1000 : 100;
    if (event.key === 'ArrowRight') commit(clampMs(cutOutMs + step));
    else if (event.key === 'ArrowLeft') commit(clampMs(cutOutMs - step));
    else return;
    event.preventDefault();
  });
  return handle;
}

/** A free element or a late element can be dragged along the timeline: a free one changes its start, the other its shift. */
function moveBar({ track, fg, spec, item, total }) {
  const isFree = item.type === 'free';
  fg.classList.add('tl-movable');
  fg.tabIndex = 0;
  fg.setAttribute('role', 'slider');
  fg.setAttribute('aria-label', t('tl.move'));
  fg.title = `${fg.title} · ${t('tl.move')}`;
  const apply = (deltaMs) => {
    if (isFree) spec.startsAt = Math.max(0, Math.round((item.delayMs + deltaMs) / 10) * 10);
    else {
      const next = Math.round(((spec.offsetMs ?? 0) + deltaMs) / 10) * 10;
      spec.offsetMs = next === 0 ? undefined : next;
    }
    markDirty();
    renderElements();
    schedulePreview(150);
  };
  fg.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    fg.setPointerCapture(event.pointerId);
    const width = track.getBoundingClientRect().width || 1;
    const x0 = event.clientX;
    const left0 = parseFloat(fg.style.left) || 0;
    let delta = 0;
    const move = (e) => {
      delta = ((e.clientX - x0) / width) * total;
      fg.style.left = `${Math.max(0, left0 + ((e.clientX - x0) / width) * 100)}%`;
    };
    const up = () => {
      fg.removeEventListener('pointermove', move);
      fg.removeEventListener('pointerup', up);
      fg.removeEventListener('pointercancel', up);
      if (Math.abs(delta) >= 10) apply(delta);
    };
    fg.addEventListener('pointermove', move);
    fg.addEventListener('pointerup', up);
    fg.addEventListener('pointercancel', up);
  });
  fg.addEventListener('keydown', (event) => {
    const step = event.shiftKey ? 1000 : 100;
    if (event.key === 'ArrowRight') apply(step);
    else if (event.key === 'ArrowLeft') apply(-step);
    else return;
    event.preventDefault();
  });
}

/** Moves the listening cursor on the timeline (null hides it). */
function setCursor(ms) {
  state.cursorMs = ms;
  const total = state.preview?.plan?.totalMs;
  document.querySelectorAll('#timeline .tl-cursor').forEach((line) => {
    line.hidden = ms === null || !total;
    if (ms !== null && total) line.style.left = `${Math.max(0, Math.min(100, (ms / total) * 100))}%`;
  });
  // zoomed in, the view follows the playhead while it plays
  const scroller = document.querySelector('#timeline .tl-scroll');
  const audio = $('result').querySelector('audio');
  if (ms !== null && total && scroller && audio && !audio.paused && scroller.scrollWidth > scroller.clientWidth) {
    const x = (ms / total) * scroller.scrollWidth;
    if (x < scroller.scrollLeft + 190 || x > scroller.scrollLeft + scroller.clientWidth - 40) scroller.scrollLeft = Math.max(0, x - scroller.clientWidth / 3);
  }
}

let tlZoom = 1; // how many times the timeline is stretched (1 = the whole show fits the width; scrolls sideways above 1)

/** Changes the zoom and keeps what is in the middle of the view in the middle. */
function setTimelineZoom(next) {
  const zoom = Math.max(1, Math.min(40, Math.round(next * 100) / 100));
  if (zoom === tlZoom) return;
  const old = $('timeline').querySelector('.tl-scroll');
  const centre = old && old.scrollWidth ? (old.scrollLeft + old.clientWidth / 2) / old.scrollWidth : 0;
  tlZoom = zoom;
  renderTimeline();
  const fresh = $('timeline').querySelector('.tl-scroll');
  if (fresh) fresh.scrollLeft = Math.max(0, centre * fresh.scrollWidth - fresh.clientWidth / 2);
}

function renderTimeline() {
  const box = $('timeline');
  const keepScroll = box.querySelector('.tl-scroll')?.scrollLeft ?? 0; // moving an element must not throw the view back to the start
  box.replaceChildren();
  const p = state.preview;
  if (!p) return void box.append(h('p', { class: 'tl-msg', text: t('tl.working') }));
  if (p.status !== 'ok' || !p.preview || !p.plan) {
    return void box.append(h('p', { class: 'tl-msg bad', text: p.error ? describeError(p.error) : t('tl.empty') }));
  }
  const total = p.plan.totalMs;
  if (tlZoom > 1 && total < 4000) tlZoom = 1;
  const pct = (ms) => `${Math.max(0, Math.min(100, (ms / total) * 100))}%`;
  const bar = (cls, from, to, title) => {
    const el = h('div', { class: `tl-bar ${cls}`, title });
    el.style.left = pct(from);
    el.style.width = `${Math.max(0.3, ((to - from) / total) * 100)}%`;
    return el;
  };
  const zoomButton = (id, text, label, onclick, disabled = false) => h('button', { type: 'button', class: 'icon', id, text, title: label, 'aria-label': label, disabled, onclick });
  const zoomBar = h('div', { class: 'tl-zoom', role: 'group', 'aria-label': t('tl.zoom') },
    zoomButton('tl-zoom-out', '−', t('tl.zoomOut'), () => setTimelineZoom(tlZoom / 1.5), tlZoom <= 1),
    h('span', { class: 'tl-zoom-level', id: 'tl-zoom-level', text: `×${Number(tlZoom.toFixed(2))}` }),
    zoomButton('tl-zoom-in', '+', t('tl.zoomIn'), () => setTimelineZoom(tlZoom * 1.5), tlZoom >= 40),
    zoomButton('tl-zoom-fit', '⤢', t('tl.zoomFit'), () => setTimelineZoom(1), tlZoom <= 1),
  );
  const inner = h('div', { class: 'tl-inner' });
  inner.style.width = `${tlZoom * 100}%`;
  const scroller = h('div', { class: 'tl-scroll' }, inner);
  scroller.addEventListener('wheel', (event) => {
    if (!event.ctrlKey && !event.metaKey) return; // a plain wheel scrolls the page as usual
    event.preventDefault();
    setTimelineZoom(tlZoom * (event.deltaY < 0 ? 1.25 : 0.8));
  }, { passive: false });
  const playing = !($('result').querySelector('audio')?.paused ?? true);
  const playBar = h('div', { class: 'tl-play', role: 'group', 'aria-label': t('tl.play') },
    zoomButton('tl-play', playing ? '❚❚' : '▶', playing ? t('tl.pause') : t('tl.play'), () => void togglePlay()),
    zoomButton('tl-stop', '■', t('tl.stop'), () => stopPlay()),
  );
  box.append(h('div', { class: 'tl-head' }, playBar, h('p', { class: 'tl-total', text: `${t('tl.total')}: ${formatClock(total)}` }), zoomBar), h('p', { class: 'note', text: t('tl.dragHint') }), scroller);

  const ruler = h('div', { class: 'tl-ruler' });
  const step = tickStep(total / tlZoom);
  for (let ms = 0; ms <= total; ms += step) {
    const tick = h('span', { class: 'tl-tick', text: formatClock(ms).replace(/\.000$/, '') });
    tick.style.left = pct(ms);
    ruler.append(tick);
  }
  inner.append(ruler);
  requestAnimationFrame(() => {
    scroller.scrollLeft = keepScroll;
  });

  const items = p.preview.items;
  const measured = p.preview.elements;
  // a dashed line through every lane where each element after the first one comes in: what overlaps what is read at a glance
  const entries = [...new Set(items.slice(1).map((item) => item.delayMs))];
  const cursorLine = () => {
    const line = h('div', { class: 'tl-cursor', hidden: state.cursorMs === null });
    line.style.left = pct(state.cursorMs ?? 0);
    return line;
  };
  // after a Test, a click on a lane listens to the result from that point
  const seekable = (track) => {
    // a click puts the playhead there; when the listening is up to date it goes on from that point
    track.addEventListener('click', (event) => {
      if (event.target.closest('.tl-handle, .tl-movable')) return;
      const rect = track.getBoundingClientRect();
      const ms = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)) * total;
      const audio = $('result').querySelector('audio');
      if (audio && state.audioKey === testKey()) {
        audio.currentTime = ms / 1000;
        audio.play().catch(() => {});
      } else {
        setCursor(ms);
      }
    });
    return track;
  };
  ruler.append(cursorLine());
  seekable(ruler);
  const entryLine = (ms) => {
    const line = h('div', { class: 'tl-entry', title: `${t('tl.enters')}: ${formatClock(ms)}` });
    line.style.left = pct(ms);
    return line;
  };
  items.forEach((item) => {
    const m = measured.find((e) => e.index === item.index);
    const spec = state.draft.elements[item.index];
    const label = `${t(`type.${item.type}`).split(' (')[0]}${elementName(spec) ? ` · ${elementName(spec)}` : ''}`;
    const track = h('div', { class: 'tl-track' });
    // the whole file is drawn, from where it starts: solid up to the point where the next element enters, striped after it
    // (the rest of the file keeps playing under the next element), up to the end of the file
    const start = item.trimStartMs ?? 0;
    const fileLen = Number.isFinite(m?.durationMs) ? m.durationMs - start : null;
    if (item.layer === 'foreground') {
      const len = item.bed ? item.bed.duckStartMs : item.type === 'free' ? (item.trimEndMs ?? m.durationMs) - start : m.cutOutMs - start;
      const fg = bar(item.type === 'opening-bed' ? 'opening' : item.type, item.delayMs, item.delayMs + len, `${t('tl.foreground')}: ${formatClock(item.delayMs)} → ${formatClock(item.delayMs + len)}`);
      track.append(fg);
      if (spec && (item.type === 'free' || (item.type === 'element' && item.index > 0))) moveBar({ track, fg, spec, item, total });
      if (item.type === 'element' && !item.bed && item.trimEndMs === null && fileLen !== null) {
        const tailEnd = Math.min(item.delayMs + fileLen, total);
        if (tailEnd > item.delayMs + len) track.append(bar('element-tail', item.delayMs + len, tailEnd, t('tl.tail')));
      }
      if ((item.type === 'opening-bed' || item.type === 'element') && spec?.points && Number.isFinite(m?.cutOutMs)) track.append(handoffHandle({ track, fg, spec, index: item.index, from: item.delayMs, len, cutOutMs: m.cutOutMs, total, sourceMs: m.durationMs }));
      if (item.fadeInMs) track.append(bar('xfade', item.delayMs, item.delayMs + item.fadeInMs, t('tl.xfade')));
      if (item.fadeOut) track.append(bar('xfade', item.delayMs + item.fadeOut.startMs, item.delayMs + item.fadeOut.startMs + item.fadeOut.durMs, t('tl.xfade')));
    }
    if (item.bed) {
      const b = item.bed;
      const opening = item.type === 'opening-bed';
      // an opening's bed is its own file: it cannot last longer than the file
      const clip = opening && fileLen !== null ? item.delayMs + fileLen : Infinity;
      const underFrom = item.delayMs + b.duckStartMs;
      const underTo = Math.min(item.delayMs + b.fadeStartMs, clip);
      if (underTo > underFrom) track.append(bar(opening ? 'opening-under' : 'bed-under', underFrom, underTo, opening ? t('tl.tail') : t('tl.under')));
      const fadeFrom = item.delayMs + b.fadeStartMs;
      const fadeTo = Math.min(item.delayMs + b.fadeEndMs, clip);
      if (fadeTo > fadeFrom) track.append(bar(opening ? 'opening-fade' : 'bed-fade', fadeFrom, fadeTo, t('tl.fade')));
    }
    entries.forEach((ms) => track.append(entryLine(ms)));
    track.append(cursorLine());
    inner.append(h('div', { class: 'tl-lane' }, h('span', { class: 'tl-label', title: label, text: label }), seekable(track)));
  });
  const gap = h('div', { class: 'tl-track' });
  gap.append(bar('gap', p.preview.fgEndMs, total, `${t('tl.gap')}: ${formatClock(total - p.preview.fgEndMs)}. ${t('tl.gapHelp')}`));
  entries.forEach((ms) => gap.append(entryLine(ms)));
  gap.append(cursorLine());
  inner.append(h('div', { class: 'tl-lane' }, h('span', { class: 'tl-label', title: t('tl.gapHelp'), text: t('tl.gap') }), seekable(gap)));
  fetchTitles();
  box.append(
    h(
      'div',
      { class: 'tl-legend' },
      ...[['var(--opening)', t('type.opening-bed').split(' (')[0]], ['var(--voice)', 'Vox'], ['var(--element)', 'Element'], ['var(--free)', t('type.free').split(' (')[0]], ['repeating-linear-gradient(45deg, var(--opening) 0 3px, transparent 3px 6px)', t('tl.tail')], ['var(--bed-under)', `${t('tl.bed')}: ${t('tl.under')}`]].map(([color, text]) => {
        const swatch = h('i');
        swatch.style.background = color;
        return h('span', {}, swatch, text);
      }),
    ),
  );
  const opening = items.find((item) => item.bed);
  const next = opening ? items.find((item) => item.index !== opening.index && item.delayMs >= opening.delayMs) : null;
  if (opening && next) box.append(h('p', { class: 'note tl-explain', text: t('tl.explainBed', { at: formatClock(next.delayMs) }) }));
  if (p.warnings.length) {
    // the same message for several elements is said once, with how many
    const said = new Map();
    for (const w of p.warnings) said.set(describeWarning(w), (said.get(describeWarning(w)) ?? 0) + 1);
    box.append(h('ul', { class: 'note' }, [...said].map(([text, count]) => h('li', { text: count > 1 ? `${text} (×${count})` : text }))));
  }
}

// ---- running ---------------------------------------------------------------------------------------------
function showResult({ failed, ok, title, audioUrl, command, startMs = 0 }) {
  const box = $('result');
  box.replaceChildren();
  if (failed) {
    box.append(h('p', { class: 'bad', text: `${title ?? t('run.failed')}: ${describeError(failed)}` }));
    if (failed.message && failed.message.includes('\n')) box.append(h('pre', { text: failed.message }));
    // what ffmpeg itself said, so that a failure can be told apart (and copied into a message)
    if (failed.params?.stderrTail) box.append(h('pre', { text: String(failed.params.stderrTail) }));
  }
  if (ok) {
    const out = ok.outputs[0];
    box.append(h('p', { class: 'ok', text: `${t('run.done')}. ${t('run.duration')}: ${formatClock(out?.durationMs ?? 0)}` }));
    if (out && !audioUrl) box.append(h('p', { text: `${t('run.output')}: ${out.path}` }));
    if (ok.audio && (ok.audio.truePeakDb !== null || ok.audio.integratedLufs !== null)) {
      const parts = [];
      if (ok.audio.integratedLufs !== null) parts.push(`${t('run.loudness')}: ${ok.audio.integratedLufs.toFixed(1)} LUFS`);
      if (ok.audio.truePeakDb !== null) parts.push(`${t('run.peak')}: ${ok.audio.truePeakDb.toFixed(1)} dBTP`);
      box.append(h('p', { class: 'note', text: parts.join(' · ') }));
    }
    if (audioUrl) {
      // the Test result is played at once (the Test button was just pressed) and the timeline shows where it is
      const audio = h('audio', { controls: true, src: audioUrl, 'aria-label': t('run.listen') });
      const sync = () => {
        const b = document.getElementById('tl-play');
        if (b) {
          b.textContent = audio.paused ? '▶' : '❚❚';
          b.title = audio.paused ? t('tl.play') : t('tl.pause');
        }
      };
      audio.addEventListener('play', sync);
      audio.addEventListener('pause', sync);
      audio.addEventListener('ended', sync);
      audio.addEventListener('timeupdate', () => setCursor(audio.currentTime * 1000));
      audio.addEventListener('seeked', () => setCursor(audio.currentTime * 1000));
      audio.addEventListener('loadedmetadata', () => {
        if (startMs > 0 && startMs < audio.duration * 1000 - 50) audio.currentTime = startMs / 1000;
      }, { once: true });
      box.append(audio);
      setCursor(startMs);
      audio.play().catch(() => {});
    }
    if (ok.warnings?.length) box.append(h('p', { class: 'warn', text: t('run.warnings') }), h('ul', {}, ok.warnings.map((w) => h('li', { text: describeWarning(w) }))));
  }
  if (command) {
    const shell = h('select', { 'aria-label': t('run.shell') }, ['posix', 'cmd', 'powershell'].map((name) => h('option', { value: name, text: name, selected: name === command.default })));
    const text = h('pre', { class: 'cmd', text: command.commands[command.default] });
    shell.onchange = () => (text.textContent = command.commands[shell.value]);
    box.append(h('p', { text: t('run.command') }), h('p', { class: 'note', text: command.note }), h('div', { class: 'row' }, h('span', { text: t('run.shell') }), shell), text);
  }
}

function missingSlot() {
  for (const element of state.draft.elements) {
    if (element.slot && !element.media && !state.inputs[element.slot]) return element.slot;
  }
  return null;
}

/** What the listening was made from: the same key means the audio still matches the show on the page. */
function testKey() {
  return state.draft ? JSON.stringify([toSpec(), state.inputs]) : '';
}

/** Stop: the sound stops and the playhead goes back to where the listening began. */
function stopPlay() {
  const audio = $('result').querySelector('audio');
  if (audio) audio.pause();
  setCursor(state.playFrom ?? 0);
  if (audio) audio.currentTime = (state.playFrom ?? 0) / 1000;
}

/** Space: play from the playhead, or stop. A listening that no longer matches the show is made again first. */
async function togglePlay() {
  if (!state.draft || state.dash) return;
  const audio = $('result').querySelector('audio');
  if (audio && !audio.paused) return void audio.pause();
  state.playFrom = state.cursorMs ?? 0;
  const total = state.preview?.plan?.totalMs ?? 0;
  let from = state.cursorMs ?? 0;
  if (total && from >= total - 50) from = 0;
  if (audio && state.audioKey === testKey()) {
    audio.currentTime = from / 1000;
    audio.play().catch(() => {});
  } else {
    await run('test', from);
  }
}

async function run(mode, startMs = state.cursorMs ?? 0) {
  const slot = missingSlot();
  if (slot) return showResult({ failed: { code: 'SLOT_MISSING', message: t('run.needFile', { slot }), params: { slot } } });
  const outDir = $('f-outDir').value.trim();
  if (mode === 'run' && !outDir && !state.draft.output?.path && !state.draft.output?.item?.trim()) return showResult({ failed: { code: 'JOB_INVALID', message: t('run.noOutput'), params: {} } });
  const buttons = ['btn-test', 'btn-generate'].map($);
  buttons.forEach((b) => (b.disabled = true));
  $('result').replaceChildren(h('p', { text: t('run.working') }));
  try {
    const key = testKey();
    const data = await api('POST', '/api/run', { mode, production: toSpec(), inputs: state.inputs, ...(outDir ? { outDir } : {}) });
    if (mode === 'run') void loadHealth();
    if (data.status === 'ok') {
      state.audioKey = data.audioUrl ? key : null;
      showResult({ ok: data, audioUrl: data.audioUrl, startMs });
    }
    else showResult({ failed: data.error });
  } catch (error) {
    showResult({ failed: error.info });
  } finally {
    buttons.forEach((b) => (b.disabled = false));
  }
}

/** The line for a downloader: G-Producer's `run` on the saved show (not the ffmpeg call, whose times fit one voice only). */
function copyCommand() {
  // the line runs what is saved, so unsaved changes would not be in it
  if (state.dirty) return showResult({ failed: { code: 'JOB_INVALID', message: t('run.saveFirst'), params: {} } });
  const spec = toSpec();
  const slots = spec.elements.map((element) => element.slot).filter(Boolean);
  const parts = { program: state.info.cliCommand, config: state.info.configPath, recipe: spec.id, slots };
  const commands = Object.fromEntries(['posix', 'cmd', 'powershell'].map((shell) => [shell, runCommand(parts, shell)]));
  const platformDefault = /^win/i.test(state.info.platform ?? '') ? 'cmd' : 'posix';
  showResult({ command: { commands, default: platformDefault, note: t(slots.length > 0 ? 'run.commandNote' : 'run.commandNoSlot') } });
  // when nothing can be copied the command is on the page to select
  copyText(commands[platformDefault]).then((done) => done && toast(t('run.copied')));
  return undefined;
}

// ---- file browser ----------------------------------------------------------------------------------------
let browserDone = null;
let browserParent = null;
let browserMulti = null; // Set of chosen paths while the dialog is used to choose several files
let browserFolder = false; // true while the dialog is used to choose a folder
let browserDir = ''; // the folder shown now
let browserSave = false; // true while the dialog is used to name a file to create
let lastDir = store('gp.lastDir') || null; // the folder of the last file chosen: the next Browse starts there

function browserStart(startPath) {
  return startPath && /[\\/]/.test(startPath) ? startPath.replace(/[\\/][^\\/]*$/, '') || null : null;
}

function setBrowserMode(multiple, folder = false, save = false) {
  browserMulti = multiple ? new Set() : null;
  browserFolder = folder;
  browserSave = save;
  $('browser-h').textContent = t(save ? 'dlg.saveAs' : folder ? 'dlg.pickFolder' : multiple ? 'dlg.addFiles' : 'dlg.browse');
  $('browser-ok').textContent = t(save ? 'dlg.saveHere' : folder ? 'dlg.useFolder' : 'dlg.addSelected');
  $('browser-all').hidden = !multiple;
  $('browser-count').hidden = !multiple;
  $('browser-ok').hidden = !(multiple || folder || save);
  $('browser-name-row').hidden = !save;
  updateBrowserCount();
}

function updateBrowserCount() {
  if (browserFolder) $('browser-ok').disabled = browserDir === '';
  if (browserSave) $('browser-ok').disabled = browserDir === '' || $('browser-name').value.trim() === '';
  if (!browserMulti) return;
  $('browser-count').textContent = t('dlg.selected', { n: browserMulti.size });
  $('browser-ok').disabled = browserMulti.size === 0;
}

const dirOf = (path) => (path && /[\\/]/.test(path) ? path.replace(/[\\/][^\\/]*$/, '') || null : null);
const joinPath = (dir, name) => (dir ? `${dir.replace(/[\\/]$/, '')}${state.info?.sep ?? '/'}${name}` : name);

/**
 * Where a dialog starts. Usually the folder of the file already in the field; with { last: true } (the guided
 * "New show") the folder of the last file chosen anywhere, because the next file is most likely near it.
 * Returns { path, dir }: dir says that path is already a folder.
 */
function pickStart(startPath, options = {}) {
  if (options.last && lastDir) return { path: lastDir, dir: true };
  if (startPath) return { path: startPath, dir: Boolean(options.isDir) };
  if (lastDir) return { path: lastDir, dir: true };
  return { path: null, dir: false };
}
const browserFolderFor = (start) => (start.dir ? start.path : browserStart(start.path));

function rememberDir(path, isDir = false) {
  const dir = isDir ? path : dirOf(path);
  if (!dir) return;
  lastDir = dir;
  store('gp.lastDir', dir);
}

/** The page's own browser, for a plain browser or where the system dialog is not there. */
function browserPick(multiple, folder, save, start) {
  setBrowserMode(multiple, folder, save);
  return openBrowser(browserFolderFor(start)).then(() => {
    $('browser').showModal();
    return new Promise((resolve) => {
      browserDone = resolve;
    });
  });
}

/** One existing file: the system's own dialog in the desktop app, this page's browser otherwise. Null when cancelled. */
async function pickFile(startPath, options) {
  const start = pickStart(startPath, options);
  const picked = window.gp?.pickFile ? ((await window.gp.pickFile({ start: start.path })) ?? null) : await browserPick(false, false, false, start);
  if (picked) rememberDir(picked);
  return picked;
}

/** A folder: the system's own dialog in the desktop app, this page's browser (folders only) otherwise. Null when cancelled. */
async function pickFolder(startPath, options) {
  const start = pickStart(startPath, { ...options, isDir: true });
  const picked = window.gp?.pickFolder ? ((await window.gp.pickFolder({ start: start.path })) ?? null) : await browserPick(false, true, false, start);
  if (picked) rememberDir(picked, true);
  return picked;
}

/** Several files at once: the system's own dialog in the desktop app, this page's browser with ticks otherwise. */
async function pickFiles(startPath, options) {
  const start = pickStart(startPath, options);
  const picked = window.gp?.pickFiles ? ((await window.gp.pickFiles({ start: start.path })) ?? []) : await browserPick(true, false, false, start);
  if (picked.length > 0) rememberDir(picked[0]);
  return picked;
}

/** A file to create (it need not exist): "Save as" in the desktop app, folder + name in this page's browser. Null when cancelled. */
async function pickSave(currentPath, defaultName, options) {
  const named = currentPath ? baseName(currentPath) : defaultName || '';
  const start = currentPath && !options?.last ? { path: dirOf(currentPath), dir: true } : pickStart(null, options);
  let picked;
  if (window.gp?.pickSave) {
    picked = (await window.gp.pickSave({ start: start.path, name: named })) ?? null;
  } else {
    setBrowserMode(false, false, true);
    $('browser-name').value = named;
    picked = await browserPick(false, false, true, start);
  }
  if (picked) rememberDir(picked);
  return picked;
}

async function openBrowser(dir) {
  const query = dir ? `?dir=${encodeURIComponent(dir)}` : '';
  let data;
  try {
    data = await api('GET', `/api/fs${query}`);
  } catch {
    data = await api('GET', '/api/fs');
  }
  browserParent = data.parent;
  browserDir = data.dir || '';
  updateBrowserCount();
  $('browser-path').textContent = data.dir || '/';
  $('browser-up').disabled = data.parent === null;
  const list = $('browser-list');
  list.replaceChildren();
  if (data.entries.filter((e) => !browserFolder || e.kind === 'dir').length === 0) list.append(h('li', { class: 'note', text: t('dlg.empty') }));
  const join = (name) => joinPath(data.dir, name);
  state.browserFiles = data.entries.filter((e) => e.kind === 'file').map((e) => join(e.name));
  for (const entry of data.entries) {
    if (browserFolder && entry.kind === 'file') continue;
    if (browserSave && entry.kind === 'file') {
      list.append(h('li', {}, h('button', { type: 'button', class: 'quiet', text: `🎵 ${entry.name}`, onclick: () => { $('browser-name').value = entry.name; updateBrowserCount(); } })));
      continue;
    }
    if (browserMulti && entry.kind === 'file') {
      const path = join(entry.name);
      const box = h('input', { type: 'checkbox', checked: browserMulti.has(path) });
      box.onchange = () => {
        if (box.checked) browserMulti.add(path);
        else browserMulti.delete(path);
        updateBrowserCount();
      };
      list.append(h('li', {}, h('label', { class: 'pick' }, box, `🎵 ${entry.name}`)));
      continue;
    }
    list.append(
      h('li', {}, h('button', {
        type: 'button',
        text: `${entry.kind === 'dir' ? '📁 ' : '🎵 '}${entry.name}`,
        onclick: () => (entry.kind === 'dir' ? openBrowser(join(entry.name)) : closeBrowser(join(entry.name))),
      })),
    );
  }
  state.browserHome = data.home;
}

function closeBrowser(value) {
  $('browser').close();
  const done = browserDone;
  browserDone = null;
  if (done) done(value);
}

function finishMulti() {
  if (browserFolder) return closeBrowser(browserDir || null);
  if (browserSave) {
    const typed = $('browser-name').value.trim();
    if (!typed || !browserDir) return;
    const name = /\.[A-Za-z0-9]{2,5}$/.test(typed) ? typed : `${typed}.wav`;
    if ((state.browserFiles ?? []).includes(joinPath(browserDir, name)) && !confirm(t('dlg.overwrite', { name }))) return;
    return closeBrowser(joinPath(browserDir, name));
  }
  const chosen = browserMulti ? [...browserMulti] : [];
  closeBrowser(chosen);
}

// ---- start -----------------------------------------------------------------------------------------------
async function start() {
  const lang = ['en', 'it', 'es'].includes(store('gp.lang')) ? store('gp.lang') : 'en'; // English at the first start
  const theme = ['dark', 'light', 'system'].includes(store('gp.theme')) ? store('gp.theme') : 'dark';
  setTheme(theme);
  state.info = await api('GET', '/api/state');
  await setLanguage(lang);
  $('lang').onchange = (e) => setLanguage(e.target.value);
  $('theme').onchange = (e) => setTheme(e.target.value);
  settings = createSettings({
    t, h, $, api, state, toast, reloadRecipes: () => loadRecipes(), categoryDot: dot, alertsChanged: () => loadHealth(), categoriesChanged: (result) => {
      state.recipes = result.recipes;
      state.colors = result.settings?.categoryColors ?? {};
      if (state.draft && state.currentId !== null) {
        const saved = state.recipes.find((r) => r.id === state.currentId);
        if (saved && !state.dirty) state.draft = clone(saved);
        else if (saved) state.draft.category = saved.category;
      }
      renderAll();
    },
    ffmpeg: { box: ffmpegBox },
    zenon: {
      rootBox: zenonRootBox,
      changed: () => {
        zenonItems.clear();
        if (state.draft) {
          renderElements();
          schedulePreview(0);
        }
      },
    },
  });
  await settings.init();
  $('search').oninput = (e) => {
    state.search = e.target.value;
    renderList();
  };
  $('add-recipe').onclick = addRecipe;
  $('dash-btn').onclick = () => showDashboard(!state.dash);
  wizard = createWizard({
    t, h, $, api, pickFile: (path) => pickFile(path, { last: true }), pickFiles: (path) => pickFiles(path, { last: true }), pickSave: (path, name) => pickSave(path, name, { last: true }), baseName, uniqueId, describeError, create: createFromWizard,
    zenon: { root: () => state.info.zenon, lookup: lookupZenon, rootBox: zenonRootBox },
  });
  $('wizard-btn').onclick = () => confirmDiscard() && wizard.open();
  $('dup-recipe').onclick = duplicate;
  $('del-recipe').onclick = removeCurrent;
  $('add-free').onclick = () => {
    state.draft.elements.push(state.info.zenon ? { type: 'free', ref: { source: state.info.zenon.name, item: '' }, startsAt: 0 } : { type: 'free', startsAt: 0 });
    markDirty();
    renderElements();
  };
  $('add-element').onclick = () => {
    const type = state.draft.elements.some((e) => e.type === 'vox') ? 'element' : 'vox';
    // with Zenon Media set up, a new jingle, bed or element starts as a Zenon Media ID (a voice is a file); otherwise as a file with a 3 s CUT OUT to be changed
    state.draft.elements.push(state.info.zenon && type !== 'vox' ? { type, ref: { source: state.info.zenon.name, item: '' } } : { type, points: { cutOutMs: 3000 } });
    markDirty();
    renderElements();
  };
  $('btn-test').onclick = () => run('test');
  document.addEventListener('keydown', (event) => {
    if (event.code !== 'Space' || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target;
    if (target instanceof Element && target.closest('input, textarea, select, button, summary, a, [contenteditable], dialog')) return;
    if (document.querySelector('dialog[open]')) return;
    event.preventDefault();
    void togglePlay();
  });
  $('btn-generate').onclick = () => run('run');
  $('btn-copy').onclick = copyCommand;
  $('btn-save').onclick = save;
  $('browser-cancel').onclick = () => closeBrowser(browserMulti ? [] : null);
  $('browser-ok').onclick = finishMulti;
  $('browser-name').oninput = updateBrowserCount;
  $('browser-name').onkeydown = (event) => {
    if (event.key === 'Enter') finishMulti();
  };
  $('f-outputBrowse').onclick = async () => {
    const field = $('f-outputPath');
    const picked = await pickSave(field.value.trim() || null, `${state.draft?.id ?? 'show'}.wav`);
    if (picked) {
      field.value = picked;
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }
  };
  $('browser-all').onclick = () => {
    for (const path of state.browserFiles ?? []) browserMulti?.add(path);
    openBrowser($('browser-path').textContent === '/' ? null : $('browser-path').textContent);
    updateBrowserCount();
  };
  $('browser').addEventListener('cancel', () => {
    const done = browserDone;
    browserDone = null;
    if (done) done(browserMulti ? [] : null);
  });
  $('browser-up').onclick = () => openBrowser(browserParent ?? '');
  $('browser-home').onclick = () => openBrowser(state.browserHome ?? null);
  await loadRecipes();
  // with a history of real runs the page opens on the Dashboard (unless the address names a view, like #shows); a new installation opens on the editor
  try {
    if (!location.hash && (await api('GET', '/api/stats')).totals.runs > 0) showDashboard(true);
  } catch {
    /* the editor is enough */
  }
  await refreshWatch();
  setInterval(refreshWatch, 3000);
}

start().catch((error) => {
  document.body.prepend(h('p', { class: 'empty', text: error.message }));
});
