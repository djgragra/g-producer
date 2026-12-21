// Zenon Media database, step M4b: the points and the name of an item, the settings and their password, the server
// routes. A fake SQL runner stands in for the server: fictitious numbers only (no real item, name, address or account).

import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { createZenon } from '../src/adapters/zenon.ts';
import { createZenonDbLookup, describeDbError, FIND_SQL, itemFromRow, pointsFromRow, tediousRunner } from '../src/adapters/zenon-db.ts';
import type { SqlRunner, ZenonDbConnection } from '../src/adapters/zenon-db.ts';
import { normalizeZenonDb, ZenonDbStore, zenonDbProblem } from '../src/server/zenon-db-store.ts';
import { startServer } from '../src/server/server.ts';
import type { RunningServer } from '../src/server/server.ts';
import { makeFixture } from './e2e-helpers.ts';
import type { Fixture } from './e2e-helpers.ts';

const conn: ZenonDbConnection = { server: 'db.example', port: 1433, instance: '', database: 'archive', user: 'reader', password: 'secret-pw-123', encrypt: false };

// a row shaped like the real table: numbers are milliseconds; MIX is the overlap before the Cut Out
const ROW = { NUM_ROTATION: 1234, NAME: ' Item name ', TITLE: '', CUT_IN: 2000, CUT_OUT: 60000, MIX: 2500, INTRO: 4000, MASTER_LENGTH: 62000 };

test('points: the mix point is CUT_OUT minus MIX; MIX 0 puts it on the CUT OUT', () => {
  assert.deepEqual(pointsFromRow({ cutInMs: 2000, cutOutMs: 60000, mixMs: 2500 }), { cutInMs: 2000, cutOutMs: 60000, mixMs: 57500 });
  assert.deepEqual(pointsFromRow({ cutInMs: 0, cutOutMs: 225462, mixMs: 0 }), { cutInMs: 0, cutOutMs: 225462, mixMs: 225462 });
});

test('points: no usable CUT OUT means no points (the file plays whole); a MIX longer than the played part counts as no overlap', () => {
  assert.deepEqual(pointsFromRow({ cutInMs: 0, cutOutMs: 0, mixMs: 0 }), {});
  assert.deepEqual(pointsFromRow({ cutInMs: 5000, cutOutMs: 4000, mixMs: 0 }), {});
  assert.deepEqual(pointsFromRow({ cutInMs: 1000, cutOutMs: 3000, mixMs: 9000 }), { cutInMs: 1000, cutOutMs: 3000, mixMs: 3000 });
});

test('a row becomes an item: trimmed names, nulls and odd values tolerated', () => {
  const item = itemFromRow(ROW);
  assert.equal(item.id, 1234);
  assert.equal(item.name, 'Item name');
  assert.equal(item.title, '');
  assert.equal(item.introMs, 4000);
  assert.equal(item.masterLengthMs, 62000);
  assert.deepEqual(item.points, { cutInMs: 2000, cutOutMs: 60000, mixMs: 57500 });
  const empty = itemFromRow({ NUM_ROTATION: 5, NAME: null, TITLE: null, CUT_IN: null, CUT_OUT: null, MIX: null, INTRO: null, MASTER_LENGTH: null });
  assert.deepEqual(empty.points, {});
  assert.equal(empty.introMs, null);
});

test('lookup: asks one SELECT with the number as a parameter; unknown, non-numeric and too large IDs give null without asking', async () => {
  const asked: { sql: string; id: number | null }[] = [];
  const runner: SqlRunner = async (_c, sql, id) => {
    asked.push({ sql, id });
    return id === 1234 ? [ROW] : [];
  };
  const lookup = createZenonDbLookup(conn, runner);
  assert.equal((await lookup.find('1234'))?.name, 'Item name');
  assert.equal(await lookup.find('999'), null);
  assert.equal(await lookup.find('12ab'), null);
  assert.equal(await lookup.find('99999999999'), null);
  assert.equal(await lookup.find('4294967296'), null);
  assert.equal(asked.length, 2);
  assert.equal(asked[0]?.sql, FIND_SQL);
  assert.match(FIND_SQL, /^SELECT TOP 1 /);
  assert.doesNotMatch(FIND_SQL, /INSERT|UPDATE|DELETE|DROP|EXEC/i);
});

test('errors: login, permission, database and network problems are named; the password never appears', () => {
  const code = (e: object) => (describeDbError(e, conn).params as { reason: string }).reason;
  assert.equal(code({ code: 'ELOGIN', message: 'Login failed for user reader' }), 'login-failed');
  assert.equal(code({ number: 18456 }), 'login-failed');
  assert.equal(code({ number: 4060 }), 'no-database');
  assert.equal(code({ number: 229 }), 'no-permission');
  assert.equal(code({ code: 'ESOCKET', message: 'Failed to connect to SOMESERVER:1433 - getaddrinfo ENOTFOUND SOMESERVER' }), 'name-not-found');
  assert.equal(code({ code: 'ESOCKET', message: 'x' }), 'unreachable');
  assert.equal(code({ code: 'ETIMEOUT', message: 'x' }), 'unreachable');
  assert.equal(code(new Error('odd')), 'other');
  const leaked = describeDbError({ code: 'ELOGIN', message: `bad secret-pw-123 here` }, conn);
  assert.doesNotMatch(JSON.stringify([leaked.message, leaked.params]), /secret-pw-123/);
});

test('the real driver: a closed port gives a friendly "did not answer" error, quickly, with no crash', async () => {
  const lookup = createZenonDbLookup({ ...conn, server: '127.0.0.1', port: 1 }, tediousRunner);
  await assert.rejects(lookup.test(), (e: Error & { params?: { reason?: string } }) => e.params?.reason === 'unreachable' && /did not answer/.test(e.message));
});

test('settings: bad values go back to the defaults; a complete connection is required only when switched on', () => {
  const s = normalizeZenonDb({ enabled: true, server: 'db.example', port: 99999, database: '', user: ' reader ', password: 'x'.repeat(400), encrypt: 'yes' });
  assert.equal(s.port, 1433);
  assert.equal(s.database, 'zenondb');
  assert.equal(s.user, 'reader');
  assert.equal(s.password.length, 300);
  assert.equal(s.encrypt, false);
  assert.equal(zenonDbProblem({ ...s, server: 'bad host!' }), 'bad-server');
  assert.equal(zenonDbProblem({ ...s, user: '' }), 'no-user');
  assert.equal(zenonDbProblem({ ...s, password: '' }), 'no-password');
  assert.equal(zenonDbProblem({ ...s, password: 'ok' }), null);
});

const sealer = { available: () => true, seal: (p: string) => Buffer.from(`~${p}`).toString('base64'), open: (s: string) => Buffer.from(s, 'base64').toString().slice(1) };

test('the store seals the password, keeps it when the page sends none, and the file never holds it in plain text', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'g-producer-zdb-'));
  const store = new ZenonDbStore(join(dir, 'cfg.json'), sealer, {});
  await store.save({ ...conn, enabled: true });
  const file = readFileSync(store.path, 'utf8');
  assert.doesNotMatch(file, /secret-pw-123/);
  assert.match(file, /enc:v1:/);
  await store.save({ ...conn, enabled: true, password: '', database: 'other' }); // the page does not know the password
  const loaded = await store.load();
  assert.equal(loaded.settings.password, 'secret-pw-123');
  assert.equal(loaded.settings.database, 'other');
  assert.equal(loaded.retype, false);
  assert.equal(loaded.sealed, true);
  // sealed on another computer: it comes back empty and asks to be typed again
  const other = new ZenonDbStore(join(dir, 'cfg.json'), { ...sealer, open: () => '' }, {});
  assert.equal((await other.load()).retype, true);
  // headless: the environment wins and is never written back
  const env = new ZenonDbStore(join(dir, 'cfg2.json'), null, { G_PRODUCER_ZENON_DB_PASSWORD: 'from-env-9999' });
  await env.save({ ...conn, enabled: true, password: 'from-env-9999' });
  assert.doesNotMatch(readFileSync(env.path, 'utf8'), /from-env-9999/);
  assert.equal((await env.load()).settings.password, 'from-env-9999');
});

test('the store: switched off gives no lookup; switched on but incomplete is an error, never silent', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'g-producer-zdb-'));
  const store = new ZenonDbStore(join(dir, 'cfg.json'), null, {});
  assert.equal(await store.lookup(), null);
  writeFileSync(store.path, JSON.stringify({ enabled: true, server: 'db.example', user: 'reader' }));
  await assert.rejects(store.lookup(), /not complete/);
  await assert.rejects(store.save({ enabled: true, server: 'db.example' }), (e: Error & { code?: string }) => e.code === 'CONFIG_INVALID');
});

test('the Zenon adapter returns the stored points with the file; without the database it returns the file only', async () => {
  const root = mkdtempSync(join(tmpdir(), 'g-producer-zdb-root-'));
  mkdirSync(join(root, 'Sounds', '00', '00', '00', '12', '34'), { recursive: true });
  const fx = makeFixture();
  copyFileSync(join(fx.samples, 'vox.wav'), join(root, 'Sounds', '00', '00', '00', '12', '34.wav'));
  const lookup = createZenonDbLookup(conn, async () => [ROW]);
  const withDb = createZenon('z', { root }, '/tmp', async () => lookup);
  const found = await withDb.resolve({ source: 'z', item: '1234' });
  assert.deepEqual({ cutInMs: found.cutInMs, cutOutMs: found.cutOutMs, mixMs: found.mixMs }, { cutInMs: 2000, cutOutMs: 60000, mixMs: 57500 });
  const noDb = createZenon('z', { root }, '/tmp', async () => null);
  assert.deepEqual(Object.keys(await noDb.resolve({ source: 'z', item: '1234' })), ['media']);
  const missing = createZenon('z', { root }, '/tmp', async () => createZenonDbLookup(conn, async () => []));
  assert.deepEqual(Object.keys(await missing.resolve({ source: 'z', item: '1234' })), ['media']);
  const down = createZenon('z', { root }, '/tmp', async () => createZenonDbLookup(conn, async () => { throw { code: 'ESOCKET', message: 'x' }; }));
  await assert.rejects(down.resolve({ source: 'z', item: '1234' }), /did not answer/);
});

// ---- server routes ------------------------------------------------------------------------------------------
let fx: Fixture;
let server: RunningServer;
let base: string;
let root: string;
let fail = false;
const asked: (number | null)[] = [];

before(async () => {
  fx = makeFixture();
  root = mkdtempSync(join(tmpdir(), 'g-producer-zdb-ui-'));
  mkdirSync(join(root, 'Sounds', '00', '00', '00', '12', '34'), { recursive: true });
  copyFileSync(join(fx.samples, 'vox.wav'), join(root, 'Sounds', '00', '00', '00', '12', '34.wav'));
  const configPath = join(fx.dir, 'zdb-config.json');
  copyFileSync(fx.config, configPath);
  const runner: SqlRunner = async (_c, _sql, id) => {
    asked.push(id);
    if (fail) throw { code: 'ELOGIN', message: 'Login failed' };
    return id === 1234 ? [ROW] : [];
  };
  server = await startServer({ configPath, port: 0, zenonDbRunner: runner, sealer });
  base = server.url.replace(/\/$/, '');
});
after(async () => {
  await server.close();
});

const headers = { 'Content-Type': 'application/json', 'X-G-Producer': '1' };
const api = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(base + path, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: res.status, body: (await res.json().catch(() => null)) as any };
};

test('api: the settings come back without the password; the test uses what is typed; the item lookup adds the database answer', async () => {
  assert.equal((await api('PUT', '/api/zenon', { root })).status, 200);
  const before = (await api('GET', '/api/zenon/db')).body;
  assert.equal(before.enabled, false);
  assert.equal(before.hasPassword, false);
  assert.equal((await api('GET', '/api/zenon/item?id=1234')).body.db, undefined, 'without the database nothing changes');

  assert.equal((await api('PUT', '/api/zenon/db', { ...conn, enabled: true, password: '' })).status, 400, 'switched on without a password is refused');
  const saved = (await api('PUT', '/api/zenon/db', { ...conn, enabled: true })).body;
  assert.equal(saved.enabled, true);
  assert.equal(saved.hasPassword, true);
  assert.equal(saved.sealed, true);
  assert.equal(JSON.stringify(saved).includes('secret-pw-123'), false, 'the password never goes back to the page');

  const test1 = (await api('POST', '/api/zenon/db/test', { ...conn, password: '' })).body; // empty = the saved one
  assert.equal(test1.ok, true);
  assert.equal(typeof test1.ms, 'number');
  const bad = (await api('POST', '/api/zenon/db/test', { ...conn, server: 'bad host!' })).body;
  assert.equal(bad.ok, false);

  const item = (await api('GET', '/api/zenon/item?id=1234')).body;
  assert.equal(item.exists, true);
  assert.equal(item.db.found, true);
  assert.equal(item.db.name, 'Item name');
  assert.deepEqual(item.db.points, { cutInMs: 2000, cutOutMs: 60000, mixMs: 57500 });
  assert.equal((await api('GET', '/api/zenon/item?id=77')).body.db.found, false);

  fail = true;
  const broken = (await api('GET', '/api/zenon/item?id=1234')).body;
  assert.equal(broken.db.error.reason, 'login-failed');
  assert.equal((await api('POST', '/api/zenon/db/test', { ...conn, password: '' })).body.ok, false);
  fail = false;

  assert.equal((await api('DELETE', '/api/zenon/db')).body.enabled, false);
  assert.equal((await api('GET', '/api/zenon/item?id=1234')).body.db, undefined);
});

// ---- the page (where Playwright is installed) ---------------------------------------------------------------
let playwright: any = null;
try {
  playwright = createRequire(import.meta.url)('playwright');
} catch {
  playwright = null;
}

test('page: set the database in Settings, test it, and see the name and points on an element', { skip: playwright ? false : 'Playwright is not installed' }, async () => {
  const browser = await playwright.chromium.launch();
  try {
    await api('PUT', '/api/zenon', { root });
    await api('DELETE', '/api/zenon/db');
    const page = await browser.newPage();
    const problems: string[] = [];
    page.on('console', (m: any) => ['error', 'warning'].includes(m.type()) && problems.push(m.text()));
    page.on('pageerror', (e: Error) => problems.push(e.message));
    await page.goto(server.url);
    await page.waitForSelector('#recipe-list button');
    await page.click('#settings-btn');
    await page.waitForSelector('#zdb-box #zdb-server');
    assert.match(await page.textContent('#zdb-box'), /read-only account/i);
    await page.fill('#zdb-server', conn.server);
    await page.fill('#zdb-database', conn.database);
    await page.fill('#zdb-user', conn.user);
    await page.fill('#zdb-password', conn.password);
    await page.click('#zdb-test');
    await page.waitForFunction(() => /Connected \(/.test(document.querySelector('#zdb-result')?.textContent ?? ''));
    await page.check('#zdb-enabled');
    await page.click('#zdb-save');
    await page.waitForFunction(() => /Saved/.test(document.querySelector('#zdb-result')?.textContent ?? ''));
    assert.match(await page.getAttribute('#zdb-password', 'placeholder'), /saved/);
    assert.equal(await page.inputValue('#zdb-password'), '', 'the password is never put back in the field');
    fail = true;
    await page.fill('#zdb-password', '');
    await page.click('#zdb-test');
    await page.waitForFunction(() => /refused the user name or the password/.test(document.querySelector('#zdb-result')?.textContent ?? ''));
    fail = false;
    await page.click('#settings-close');
    // on an element chosen by ID the card shows the name and the points read from the database
    await page.reload();
    await page.waitForSelector('#recipe-list button');
    const vox = '.element[data-type="vox"]';
    await page.waitForSelector(`${vox} .seg`);
    await page.click(`${vox} .seg:has-text("Zenon Media ID")`);
    await page.fill(`${vox} input[inputmode="numeric"]`, '1234');
    await page.waitForFunction(() => /from Zenon Media: Cut In 00:02\.000, Cut Out 01:00\.000, Mix 00:57\.500/.test(document.querySelector('#zenon-db-status')?.textContent ?? ''));
    assert.match(await page.textContent('#zenon-db-status'), /Item name/);
    await page.fill(`${vox} input[inputmode="numeric"]`, '77');
    await page.waitForFunction(() => /Not found in the Zenon Media database/.test(document.querySelector('#zenon-db-status')?.textContent ?? ''));
    assert.deepEqual(problems, []);
    await page.close();
  } finally {
    await browser.close();
  }
});
