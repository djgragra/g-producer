// The output as a Zenon Media ID: the item must already exist, its .wav is replaced, and a copy of the original is kept
// next to it. Fictitious IDs and a temporary folder only.

import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { startServer } from '../src/server/server.ts';
import type { RunningServer } from '../src/server/server.ts';
import { makeFixture } from './e2e-helpers.ts';
import type { Fixture } from './e2e-helpers.ts';

let playwright: any = null;
try {
  playwright = createRequire(import.meta.url)('playwright');
} catch {
  playwright = null;
}
const skip = playwright ? false : 'Playwright is not installed';

let fx: Fixture;
let root: string;
let server: RunningServer;
let base: string;
let folder: string;

before(async () => {
  fx = makeFixture();
  root = mkdtempSync(join(tmpdir(), 'g-producer-zenon-out-'));
  folder = join(root, 'Sounds', '00', '00', '00', '00');
  mkdirSync(folder, { recursive: true });
  copyFileSync(join(fx.samples, 'e1.wav'), join(folder, '42.wav')); // the item that will be replaced (20 s)
  copyFileSync(join(fx.samples, 'e1.wav'), join(folder, '43.mp3')); // an item that is not a WAV (only the name matters here)
  const configPath = join(fx.dir, 'zenon-out-config.json');
  copyFileSync(fx.config, configPath);
  server = await startServer({ configPath, port: 0 });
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
const production = (zenonId: string) => ({
  id: 'zout', name: 'To Zenon',
  output: { item: zenonId },
  elements: [{ type: 'element', media: join(fx.samples, 'closing.wav'), points: { cutOutMs: 2000 } }],
});

test('without the Zenon Media folder set up, a Zenon ID as output says so', async () => {
  await api('DELETE', '/api/zenon');
  const r = await api('POST', '/api/run', { mode: 'run', production: production('42') });
  assert.equal(r.body.status, 'environment-error', JSON.stringify(r.body));
  assert.equal(r.body.error.code, 'OUTPUT_ITEM_SOURCE_MISSING');
  await api('PUT', '/api/zenon', { root });
});

test('an ID that does not exist is refused: the item must already be there', async () => {
  const r = await api('POST', '/api/run', { mode: 'run', production: production('999') });
  assert.equal(r.body.error.code, 'OUTPUT_ITEM_NOT_FOUND', JSON.stringify(r.body));
  assert.deepEqual(readdirSync(folder).sort(), ['42.wav', '43.mp3']);
});

test('an item in another format is refused and nothing is touched', async () => {
  const r = await api('POST', '/api/run', { mode: 'run', production: production('43') });
  assert.equal(r.body.error.code, 'OUTPUT_ITEM_FORMAT', JSON.stringify(r.body));
  assert.deepEqual(readdirSync(folder).sort(), ['42.wav', '43.mp3']);
});

test('a test run makes no change to the item', async () => {
  const before = readFileSync(join(folder, '42.wav'));
  const r = await api('POST', '/api/run', { mode: 'test', production: production('42') });
  assert.equal(r.body.status, 'ok', JSON.stringify(r.body));
  assert.ok(before.equals(readFileSync(join(folder, '42.wav'))));
  assert.deepEqual(readdirSync(folder).sort(), ['42.wav', '43.mp3']);
});

test('a run replaces the item and keeps a copy of the original next to it, not named .wav', async () => {
  const originalSize = statSync(join(folder, '42.wav')).size;
  const r = await api('POST', '/api/run', { mode: 'run', production: production('42') });
  assert.equal(r.body.status, 'ok', JSON.stringify(r.body));
  assert.equal(r.body.outputs[0].path, join(folder, '42.wav'));
  assert.notEqual(statSync(join(folder, '42.wav')).size, originalSize, 'the file was replaced');
  const copies = readdirSync(folder).filter((n) => /^42\.wav\.bak-\d{8}-\d{6}$/.test(n));
  assert.equal(copies.length, 1, readdirSync(folder).join(', '));
  assert.equal(statSync(join(folder, copies[0]!)).size, originalSize, 'the copy is the original');
  assert.equal(readdirSync(folder).filter((n) => n.toLowerCase().endsWith('.wav')).length, 1, 'the archive sees no second .wav');
});

test('the page: the output ID field shows what will be replaced and warns about a missing item', { skip }, async () => {
  const browser = await playwright.chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 1400 } });
    await page.goto(`${base}#shows`);
    await page.waitForSelector('#recipe-list button');
    await page.click('#recipe-list button');
    await page.waitForSelector('#f-outputZenon');
    assert.equal(await page.locator('#f-outputZenon').isVisible(), true, 'visible once the Zenon Media folder is set');
    await page.fill('#f-outputZenon', '42');
    await page.waitForFunction(() => /42\.wav/.test(document.querySelector('#f-outputZenon-status')!.textContent ?? ''));
    assert.equal(await page.locator('#f-outputPath').isDisabled(), true, 'the file field gives way to the ID');
    await page.fill('#f-outputZenon', '999');
    await page.waitForFunction(() => document.querySelector('#f-outputZenon-status')!.className === 'warn');
    await page.fill('#f-outputZenon', '');
    await page.waitForFunction(() => !(document.querySelector('#f-outputPath') as HTMLInputElement).disabled);
  } finally {
    await browser.close();
  }
});
