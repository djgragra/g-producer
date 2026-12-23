// Choosing a Zenon ID in the interface: the server side (folder, lookup, saving a recipe) and, where Playwright is
// installed, the page itself. Fictitious IDs and a temporary folder only.

import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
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
let configPath: string;
let server: RunningServer;
let base: string;
let browser: any;

before(async () => {
  fx = makeFixture();
  root = mkdtempSync(join(tmpdir(), 'g-producer-zenon-ui-'));
  mkdirSync(join(root, 'Sounds', '00', '00', '12', '34'), { recursive: true });
  copyFileSync(join(fx.samples, 'vox.wav'), join(root, 'Sounds', '00', '00', '12', '34', '56.wav'));
  for (const [id, file] of [['42', 'e0.wav'], ['7', 'closing.wav']] as const) {
    mkdirSync(join(root, 'Sounds', '00', '00', '00', '00'), { recursive: true });
    copyFileSync(join(fx.samples, file), join(root, 'Sounds', '00', '00', '00', '00', `${id.padStart(2, '0')}.wav`));
  }
  configPath = join(fx.dir, 'zenon-ui-config.json');
  copyFileSync(fx.config, configPath);
  server = await startServer({ configPath, port: 0 });
  base = server.url.replace(/\/$/, '');
  if (!skip) browser = await playwright.chromium.launch();
});
after(async () => {
  await browser?.close();
  await server.close();
});

const headers = { 'Content-Type': 'application/json', 'X-G-Producer': '1' };
const api = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(base + path, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: res.status, body: (await res.json().catch(() => null)) as any };
};

test('api: before the folder is set, a lookup says so; the folder is checked and saved with the recipes', async () => {
  assert.equal((await api('GET', '/api/state')).body.zenon, null);
  assert.deepEqual((await api('GET', '/api/zenon/item?id=123456')).body, { configured: false });

  assert.equal((await api('PUT', '/api/zenon', { root: 'relative/path' })).status, 400, 'a relative path is refused');
  assert.equal((await api('PUT', '/api/zenon', { root: join(root, 'nope') })).body.error.code, 'INPUT_MISSING');
  const saved = await api('PUT', '/api/zenon', { root });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.hasSounds, true);
  assert.deepEqual(saved.body.zenon, { name: 'zenon', root });
  assert.equal((await api('GET', '/api/state')).body.zenon.root, root);
  const config = JSON.parse(readFileSync(configPath, 'utf8'));
  assert.deepEqual(config.adapters, [{ type: 'zenon', name: 'zenon', options: { root } }]);
  assert.ok(config.productions.length > 0, 'the recipes are untouched');
});

test('api: lookup by ID finds the file, reports a missing one and refuses a bad ID', async () => {
  const found = (await api('GET', '/api/zenon/item?id=123456')).body;
  assert.equal(found.exists, true);
  assert.ok(Math.abs(found.durationMs - 7200) < 80, `the proposed element comes with its length: ${found.durationMs}`);
  assert.equal(found.path, join(root, 'Sounds', '00', '00', '12', '34', '56.wav'));
  assert.equal((await api('GET', '/api/zenon/item?id=999')).body.exists, false);
  for (const bad of ['', 'abc', '../1', '12345678901']) {
    const r = (await api('GET', `/api/zenon/item?id=${encodeURIComponent(bad)}`)).body;
    assert.equal(r.valid, false, bad);
    assert.equal(r.path, undefined);
  }
});

test('api: a recipe with a Zenon ID, alone (voice) or with a typed CUT OUT (fixed element), is saved and previewed', async () => {
  const recipe = {
    id: 'zid', name: 'By ID',
    elements: [
      { type: 'vox', ref: { source: 'zenon', item: '123456' } },
      { type: 'element', ref: { source: 'zenon', item: '123456' }, points: { cutOutMs: 1500 } },
    ],
  };
  const saved = await api('PUT', '/api/recipes/zid', recipe);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const preview = await api('POST', '/api/preview', { production: recipe });
  assert.equal(preview.body.status, 'ok', JSON.stringify(preview.body));
  assert.ok(preview.body.plan.totalMs > 7000, `total ${preview.body.plan.totalMs}`);
});

test('api: the folder can be removed again', async () => {
  const gone = await api('DELETE', '/api/zenon');
  assert.equal(gone.body.zenon, null);
  assert.equal(JSON.parse(readFileSync(configPath, 'utf8')).adapters, undefined);
  await api('PUT', '/api/zenon', { root });
});

test('the page: Zenon is hidden until its folder is set; then choose "Zenon Media ID" on a voice, see the file found, save the show with a ref', { skip }, async () => {
  await api('DELETE', '/api/zenon'); // a new user, or anyone who does not use Zenon
  const page = await browser.newPage({ viewport: { width: 1280, height: 1600 } });
  const problems: string[] = [];
  page.on('console', (m: any) => ['error', 'warning'].includes(m.type()) && problems.push(m.text()));
  page.on('pageerror', (e: Error) => problems.push(e.message));
  await page.goto(server.url);
  await page.waitForSelector('#recipe-list button');
  const vox = '.element[data-type="vox"]';
  await page.waitForSelector(`${vox} input[id^="file-"]`);
  assert.equal(await page.locator('.seg').count(), 0, 'no mention of Zenon on the element card');
  await page.click('#wizard-btn');
  await page.waitForSelector('#wizard[open]');
  await page.fill('#wiz-name', 'x');
  await page.click('#wiz-tpl-jingle-voice');
  await page.click('#wiz-next');
  assert.equal(await page.locator('#wizard .seg').count(), 0, 'nor in the New show wizard');
  await page.click('#wiz-cancel');

  await api('PUT', '/api/zenon', { root }); // switched on (in the app this is Settings → General)
  await page.reload();
  await page.waitForSelector('#recipe-list button');
  await page.click(`${vox} .seg:has-text("Zenon Media ID")`);
  assert.match(await page.textContent(`${vox} .measured`), /Type the item's ID/);
  await page.fill(`${vox} input[inputmode="numeric"]`, '123456');
  await page.waitForFunction((sel: string) => /File found/.test(document.querySelector(sel)?.textContent ?? ''), `${vox} [role="status"]`);

  await page.fill(`${vox} input[inputmode="numeric"]`, '999');
  await page.waitForFunction((sel: string) => /No file for this ID/.test(document.querySelector(sel)?.textContent ?? ''), `${vox} [role="status"]`);
  await page.fill(`${vox} input[inputmode="numeric"]`, '123456');
  await page.waitForFunction((sel: string) => /File found/.test(document.querySelector(sel)?.textContent ?? ''), `${vox} [role="status"]`);

  await page.click('#btn-save');
  await page.waitForFunction(() => !document.querySelector('.badge'));
  const saved = (await (await fetch(server.url + 'api/recipes')).json()).recipes.find((r: any) => r.id === 'demo-news');
  const voice = saved.elements.find((e: any) => e.type === 'vox');
  assert.deepEqual(voice.ref, { source: 'zenon', item: '123456' });
  assert.equal(voice.slot, undefined, 'a Zenon element has no slot');
  assert.equal(voice.media, undefined);
  assert.deepEqual(problems, []);
  await page.close();
});

test('the page: Browse for the Zenon folder (in Settings) opens the page\'s own browser in folder mode, shows folders only, and saves the one chosen', { skip }, async () => {
  await api('DELETE', '/api/zenon');
  const page = await browser.newPage({ viewport: { width: 1280, height: 1600 } });
  const problems: string[] = [];
  page.on('console', (m: any) => ['error', 'warning'].includes(m.type()) && problems.push(m.text()));
  page.on('pageerror', (e: Error) => problems.push(e.message));
  await page.goto(server.url);
  await page.waitForSelector('#recipe-list button');
  await page.click('#settings-btn');
  await page.waitForSelector('#settings[open]');
  await page.fill('#zenon-box input[aria-label^="Zenon Media folder"]', root); // the dialog opens where the field points
  await page.click('#zenon-box .file-row button:has-text("Browse")');
  await page.waitForSelector('#browser[open]');
  assert.equal(await page.textContent('#browser-h'), 'Choose a folder');
  assert.equal(await page.textContent('#browser-path'), root);
  assert.deepEqual(await page.locator('#browser-list button').allTextContents(), ['📁 Sounds'], 'folders only');
  await page.click('#browser-list button:has-text("Sounds")'); // go in and come back up: the chosen folder is the one shown
  await page.waitForFunction((p: string) => document.querySelector('#browser-path')?.textContent === p + '/Sounds' || document.querySelector('#browser-path')?.textContent === p + '\\Sounds', root);
  await page.click('#browser-up');
  await page.waitForFunction((p: string) => document.querySelector('#browser-path')?.textContent === p, root);
  assert.equal(await page.isVisible('#browser-ok'), true);
  assert.equal(await page.textContent('#browser-ok'), 'Use this folder');
  await page.click('#browser-ok');
  await page.waitForFunction(() => !(document.querySelector('#browser') as HTMLDialogElement).open);
  await page.waitForSelector('#zenon-remove');
  assert.equal((await api('GET', '/api/state')).body.zenon.root, root);
  assert.equal(await page.inputValue('#zenon-box input[aria-label^="Zenon Media folder"]'), root, 'the saved folder stays in the field, to change it');
  assert.deepEqual(problems, []);

  // the same dialog is used for files: it must not stay in folder mode
  await page.click('#settings-close');
  await page.reload();
  await page.waitForSelector('#recipe-list button');
  await page.locator('#element-list button:has-text("Browse")').first().click();
  await page.waitForSelector('#browser[open]');
  assert.equal(await page.textContent('#browser-h'), 'Choose a file');
  assert.equal(await page.isVisible('#browser-ok'), false);
  await page.click('#browser-cancel');
  await page.close();
});

test('the page: New show with Zenon IDs (opening and closing by ID, voice as a file)', { skip }, async () => {
  await api('PUT', '/api/zenon', { root });
  const page = await browser.newPage({ viewport: { width: 1280, height: 1600 } });
  const problems: string[] = [];
  page.on('console', (m: any) => ['error', 'warning'].includes(m.type()) && problems.push(m.text()));
  page.on('pageerror', (e: Error) => problems.push(e.message));
  await page.goto(server.url);
  await page.waitForSelector('#recipe-list button');
  await page.click('#wizard-btn');
  await page.waitForSelector('#wizard[open]');
  await page.fill('#wiz-name', 'By IDs');
  await page.click('#wiz-tpl-bulletin');
  await page.click('#wiz-next');

  await page.click('#wiz-src-zenon-0'); // the opening, by ID
  await page.fill('#wiz-zid-0', '42');
  assert.equal(await page.isDisabled('#wiz-next'), true, 'the ID must be found first');
  await page.waitForFunction(() => /File found/.test(document.querySelector('#wiz-zstatus-0')?.textContent ?? ''));
  await page.fill('#wiz-file-1', join(fx.samples, 'vox.wav')); // the voice stays a file
  await page.click('#wiz-src-zenon-2'); // the closing jingle, by ID
  await page.fill('#wiz-zid-2', '999');
  await page.waitForFunction(() => /No file for this ID/.test(document.querySelector('#wiz-zstatus-2')?.textContent ?? ''));
  assert.equal(await page.isDisabled('#wiz-next'), true, 'a missing file blocks the step');
  await page.fill('#wiz-zid-2', '7');
  await page.waitForFunction(() => /File found/.test(document.querySelector('#wiz-zstatus-2')?.textContent ?? ''));
  assert.equal(await page.isDisabled('#wiz-next'), false);
  await page.click('#wiz-next');
  assert.equal(await page.isChecked('#wiz-auto'), true, 'the voice is a file, so it can start by itself');
  assert.match(await page.textContent('.wiz-summary'), /Zenon 42[\s\S]*vox\.wav[\s\S]*Zenon 7/);
  // with Zenon Media set up the output is an ID first, a file second; nothing is written as "null"
  assert.equal(await page.getAttribute('#wiz-out-zenon', 'aria-pressed'), 'true');
  assert.equal(await page.locator('#wiz-output').count(), 0);
  assert.doesNotMatch(await page.textContent('#wiz-body'), /null/);
  await page.fill('#wiz-output-id', '999');
  await page.waitForFunction(() => /no item with this ID/i.test(document.querySelector('#wiz-zout-status')?.textContent ?? ''));
  await page.fill('#wiz-output-id', '7');
  await page.waitForFunction(() => /Will replace/.test(document.querySelector('#wiz-zout-status')?.textContent ?? ''));
  await page.click('#wiz-out-file');
  await page.fill('#wiz-output', join(fx.dir, 'by-ids-out.wav'));
  await page.click('#wiz-create');
  await page.waitForFunction(() => !document.querySelector('#wizard[open]') && !document.querySelector('.badge'));
  const made = (await (await fetch(server.url + 'api/recipes')).json()).recipes.find((r: any) => r.id === 'by-ids');
  assert.deepEqual(made.elements[0], { type: 'opening-bed', ref: { source: 'zenon', item: '42' }, points: { cutOutMs: 6000 } });
  assert.equal(made.elements[1].slot, 'voice');
  assert.equal(made.elements[2].ref.item, '7');
  assert.ok(made.elements[2].points.cutOutMs >= 3900 && made.elements[2].points.cutOutMs <= 4100, `jingle length ${made.elements[2].points.cutOutMs}`);
  assert.equal(made.elements[2].media, undefined);
  assert.equal(made.trigger.watch.length, 1);
  assert.ok(await page.waitForSelector('.tl-lane'), 'the timeline is drawn from the IDs');
  assert.deepEqual(problems, []);

  // a voice by ID: nothing to watch, so no automatic start is offered
  await page.click('#wizard-btn');
  await page.waitForSelector('#wizard[open]');
  await page.fill('#wiz-name', 'Voice by ID');
  await page.click('#wiz-tpl-jingle-voice');
  await page.click('#wiz-next');
  await page.click('#wiz-src-zenon-0');
  await page.fill('#wiz-zid-0', '42');
  await page.click('#wiz-src-zenon-1');
  await page.fill('#wiz-zid-1', '123456');
  await page.waitForFunction(() => /File found/.test(document.querySelector('#wiz-zstatus-1')?.textContent ?? ''));
  await page.click('#wiz-next');
  assert.equal(await page.locator('#wiz-auto').count(), 0);
  await page.click('#wiz-create');
  await page.waitForFunction(() => !document.querySelector('#wizard[open]') && !document.querySelector('.badge'));
  const made2 = (await (await fetch(server.url + 'api/recipes')).json()).recipes.find((r: any) => r.id === 'voice-by-id');
  assert.deepEqual(made2.elements[1], { type: 'vox', ref: { source: 'zenon', item: '123456' } });
  assert.equal(made2.trigger, undefined);
  await page.close();
});

test('the page: the Zenon folder lives in Settings; set there, an element by ID finds its file, and it can be removed', { skip }, async () => {
  await api('DELETE', '/api/zenon');
  const page = await browser.newPage({ viewport: { width: 1280, height: 1600 } });
  const problems: string[] = [];
  page.on('console', (m: any) => ['error', 'warning'].includes(m.type()) && problems.push(m.text()));
  page.on('pageerror', (e: Error) => problems.push(e.message));
  await page.goto(server.url);
  await page.waitForSelector('#recipe-list button');
  await page.click('#settings-btn');
  await page.waitForSelector('#settings[open]');
  assert.match(await page.textContent('#zenon-box'), /contains “Sounds”/);
  assert.equal(await page.locator('#zenon-remove').count(), 0, 'nothing to remove yet');
  await page.fill('#zenon-box input[aria-label^="Zenon Media folder"]', root);
  await page.click('#zenon-box button:has-text("Save")');
  await page.waitForSelector('#zenon-remove');
  assert.equal((await api('GET', '/api/state')).body.zenon.root, root);
  await page.click('#settings-close');

  const vox = '.element[data-type="vox"]';
  await page.click(`${vox} .seg:has-text("Zenon Media ID")`);
  await page.fill(`${vox} input[inputmode="numeric"]`, '123456');
  await page.waitForFunction((sel: string) => /File found: .*56\.wav \(00:07\.\d+\)/.test(document.querySelector(sel)?.textContent ?? ''), `${vox} [role="status"]`);

  await page.click('#settings-btn');
  await page.click('#zenon-remove');
  await page.waitForFunction(() => !document.querySelector('#zenon-remove'));
  assert.equal((await api('GET', '/api/state')).body.zenon, null);
  assert.deepEqual(problems, []);
  await page.close();
});
