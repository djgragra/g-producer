// Categories: the pure module, its browser twin, the store and the server route.
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { after, before, test } from 'node:test';
import { CATEGORY_PALETTE, autoColor, categoryColor, deleteCategory, listCategories, renameCategory } from '../src/app/categories.ts';
import { backupFileName, buildBackup, prepareImport } from '../src/app/backup.ts';
import { startServer } from '../src/server/server.ts';
import type { RunningServer } from '../src/server/server.ts';
import { validateConfig } from '../src/core/validate.ts';
import { makeFixture } from './e2e-helpers.ts';

const items = [{ id: 'a', category: 'News' }, { id: 'b', category: ' news ' }, { id: 'c', category: 'Music' }, { id: 'd' }];

test('listCategories: capitalisation and spaces are one category, sorted, no empty', () => {
  assert.deepEqual(listCategories(items), [{ name: 'Music', count: 1 }, { name: 'News', count: 2 }]);
});

test('colours: automatic and stable, custom wins, none is grey', () => {
  assert.equal(autoColor('News'), autoColor(' News '));
  assert.ok(CATEGORY_PALETTE.includes(autoColor('anything')));
  assert.equal(categoryColor('News', { News: '#112233' }), '#112233');
  assert.equal(categoryColor('News', { News: 'red' }), autoColor('News'), 'an invalid colour is ignored');
  assert.equal(categoryColor(''), '#9aa1ae');
});

test('rename moves the colour; a name that exists merges (and takes its colour)', () => {
  const r = renameCategory(items, { Music: '#aa0000' }, 'Music', 'Radio 2');
  assert.ok(r.ok);
  if (r.ok) {
    assert.deepEqual(r.changed.map((i) => [i.id, i.category]), [['c', 'Radio 2']]);
    assert.deepEqual(r.colors, { 'Radio 2': '#aa0000' });
  }
  const m = renameCategory(items, { Music: '#aa0000', News: '#00aa00' }, 'Music', 'news');
  assert.ok(m.ok);
  if (m.ok) {
    assert.equal(m.merged, true);
    assert.equal(m.changed[0]?.category, 'News');
    assert.deepEqual(m.colors, { News: '#00aa00' });
  }
  assert.deepEqual(renameCategory(items, {}, 'Music', '  '), { ok: false, error: 'empty' });
});

test('delete: the items move, are never deleted', () => {
  const none = deleteCategory(items, { News: '#00aa00' }, 'News');
  assert.ok(none.ok);
  if (none.ok) {
    assert.deepEqual(none.changed.map((i) => [i.id, i.category]), [['a', ''], ['b', '']]);
    assert.deepEqual(none.colors, {});
  }
  const move = deleteCategory(items, {}, 'News', 'music');
  assert.ok(move.ok);
  if (move.ok) assert.deepEqual(move.changed.map((i) => i.category), ['Music', 'Music']);
  assert.deepEqual(deleteCategory(items, {}, 'News', 'NEWS'), { ok: false, error: 'same' });
});

test('the browser twin gives the same colours and groups as the server module', async () => {
  const web: any = await import(pathToFileURL(resolve('web/categories.js')).href);
  assert.deepEqual(web.CATEGORY_PALETTE, CATEGORY_PALETTE);
  for (const name of ['News', 'Radio 2', 'Música', 'x', 'Weekly show']) assert.equal(web.autoColor(name), autoColor(name));
  assert.deepEqual(web.listCategories(items), listCategories(items));
  assert.equal(web.categoryColor('news', { News: '#112233' }), '#112233');
});

test('validation: category is text up to 60 characters; settings.categoryColors needs #rrggbb', () => {
  const base = { schemaVersion: 1, productions: [{ id: 'x', name: 'X', elements: [{ type: 'vox', slot: 'v' }] }] };
  assert.ok(validateConfig({ ...base, productions: [{ ...base.productions[0], category: 'News' }] }).config);
  assert.equal(validateConfig({ ...base, productions: [{ ...base.productions[0], category: 'x'.repeat(61) }] }).config, null);
  assert.equal(validateConfig({ ...base, productions: [{ ...base.productions[0], category: 3 }] }).config, null);
  assert.ok(validateConfig({ ...base, settings: { categoryColors: { News: '#112233' } } }).config);
  assert.equal(validateConfig({ ...base, settings: { other: 1 } }).config, null);
});

let server: RunningServer;
let configPath: string;
before(async () => {
  const fx = makeFixture();
  configPath = join(mkdtempSync(join(tmpdir(), 'gp-cat-')), 'config.json');
  copyFileSync(fx.config, configPath);
  server = await startServer({ configPath, port: 0, watch: false });
});
after(async () => {
  await server.close();
});
const base = () => server.url.replace(/\/$/, '');
const call = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(base() + path, { method, headers: { 'Content-Type': 'application/json', 'X-G-Producer': '1' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: res.status, body: (await res.json().catch(() => null)) as any };
};

test('server: set a category on a show, colour it, rename it, back it up, delete it', async () => {
  const { body: first } = await call('GET', '/api/recipes');
  const show = first.recipes[0];
  assert.deepEqual(first.settings, {});
  assert.equal((await call('PUT', `/api/recipes/${show.id}`, { ...show, category: 'News' })).status, 200);

  let r = await call('POST', '/api/categories', { action: 'color', name: 'news', color: '#123456' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.settings, { categoryColors: { news: '#123456' } });
  assert.equal((await call('POST', '/api/categories', { action: 'color', name: 'News', color: 'nope' })).status, 400);

  r = await call('POST', '/api/categories', { action: 'rename', name: 'News', to: 'Bulletins' });
  assert.equal(r.body.recipes.find((p: any) => p.id === show.id).category, 'Bulletins');
  assert.deepEqual(r.body.settings, { categoryColors: { Bulletins: '#123456' } }, 'the colour follows the name');

  const file = JSON.parse(readFileSync(configPath, 'utf8'));
  const backup = buildBackup(file);
  assert.deepEqual(backup.settings.settings, { categoryColors: { Bulletins: '#123456' } }, 'categories are in the backup');
  assert.deepEqual(prepareImport(JSON.parse(JSON.stringify(backup))).settings, { categoryColors: { Bulletins: '#123456' } });
  assert.match(backupFileName(), /\.json$/);

  r = await call('POST', '/api/categories', { action: 'delete', name: 'Bulletins', moveTo: '' });
  assert.equal(r.body.recipes.length, first.recipes.length, 'no show is deleted');
  assert.equal(r.body.recipes.find((p: any) => p.id === show.id).category, undefined);
  assert.deepEqual(r.body.settings, {});
  assert.equal(JSON.parse(readFileSync(configPath, 'utf8')).settings, undefined, 'an empty settings object is not left behind');
  assert.equal((await call('POST', '/api/categories', { action: 'bogus', name: 'x' })).status, 400);
});
