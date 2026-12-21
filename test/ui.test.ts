// The interface in a real browser. Skipped where Playwright is not installed (the CI runners do not have it yet).
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { startServer } from '../src/server/server.ts';
import type { RunningServer } from '../src/server/server.ts';
import { VERSION } from '../src/version.ts';
import { makeFixture } from './e2e-helpers.ts';

let playwright: any = null;
try {
  playwright = createRequire(import.meta.url)('playwright');
} catch {
  playwright = null;
}
const skip = playwright ? false : 'Playwright is not installed';

let server: RunningServer;
let browser: any;
const fx = skip ? null : makeFixture();

before(async () => {
  if (skip || !fx) return;
  server = await startServer({ configPath: fx.config, port: 0, watch: { pollMs: 100, settleMs: 300 } });
  browser = await playwright.chromium.launch();
});
after(async () => {
  await browser?.close();
  await server?.close();
});

test('the interface: edit, timeline, test render, save, languages, help', { skip }, async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1400 } });
  const problems: string[] = [];
  page.on('console', (m: any) => ['error', 'warning'].includes(m.type()) && problems.push(m.text()));
  page.on('pageerror', (e: Error) => problems.push(e.message));
  await page.goto(`${server.url}#shows`);
  await page.waitForSelector('#recipe-list button');
  assert.equal(await page.getAttribute('html', 'lang'), 'en', 'opens in English');
  await page.waitForSelector('.tl-lane'); // the recipe has a default voice file, so the timeline is there at once
  await page.fill('.slot-row input', join(fx!.samples, 'vox.wav')); // and a file for this run replaces it
  await page.waitForSelector('.tl-lane');
  assert.match(await page.textContent('.tl-total'), /00:11\.1/);
  // zoom: the lanes stretch and scroll sideways, the labels stay, "fit" comes back
  const width = async () => page.evaluate(() => (document.querySelector('.tl-inner') as HTMLElement).getBoundingClientRect().width);
  const fit = await width();
  assert.equal(await page.isDisabled('#tl-zoom-out'), true);
  await page.click('#tl-zoom-in');
  await page.click('#tl-zoom-in');
  assert.ok((await width()) > fit * 2, 'two steps of zoom more than double the width');
  assert.match(await page.textContent('#tl-zoom-level'), /^×2\.25$/);
  assert.equal(await page.evaluate(() => (document.querySelector('.tl-scroll') as HTMLElement).scrollWidth > (document.querySelector('.tl-scroll') as HTMLElement).clientWidth), true);
  await page.click('#tl-zoom-fit');
  assert.ok(Math.abs((await width()) - fit) < 2);
  assert.match(await page.textContent('.element[data-type="vox"] .measured'), /00:00\.5\d\d → 00:06\.[45]\d\d/);

  await page.click('#btn-test');
  await page.waitForSelector('#result audio', { timeout: 20000 });
  assert.match(await page.textContent('#result'), /Done/);

  await page.click('#options summary');
  await page.fill('#opt-underGainDb', '-9');
  assert.equal(await page.textContent('.badge'), 'unsaved');
  await page.click('#btn-save');
  await page.waitForFunction(() => !document.querySelector('.badge'));
  const saved = await (await fetch(server.url + 'api/recipes')).json();
  assert.equal(saved.recipes.find((r: any) => r.id === 'demo-news').options.underGainDb, -9);

  await page.click('#settings-btn');
  await page.waitForSelector('#settings[open]');
  await page.selectOption('#lang', 'it');
  await page.click('#settings-close');
  await page.waitForFunction(() => document.documentElement.lang === 'it');
  assert.equal(await page.textContent('#btn-generate'), 'Genera');
  assert.equal(await page.getAttribute('#tip-btn', 'href'), 'https://onairgarage.com/it/support/');
  await page.reload();
  await page.waitForSelector('#recipe-list button');
  assert.equal(await page.getAttribute('html', 'lang'), 'it', 'the language is remembered');

  assert.equal(await page.isVisible('#tip-btn'), false, 'the tip box is not on the main page');
  await page.click('#settings-btn');
  await page.waitForSelector('#settings[open]');
  assert.equal(await page.isVisible('#tip-btn'), false, 'not on the first tab either');
  assert.equal(await page.isVisible('#tab-updates'), false, 'updates exist only in the desktop app');
  await page.click('#tab-help');
  assert.equal(await page.isVisible('#tip-btn'), true, 'it is in Help & About');
  assert.ok((await page.textContent('#help-body')).includes(VERSION), 'the help page shows the version');
  assert.deepEqual(problems, [], 'no console errors or CSP violations');
  await page.close();
});

test('a new recipe starts valid and the timeline explains what is missing', { skip }, async () => {
  const page = await browser.newPage();
  await page.goto(`${server.url}#shows`);
  await page.waitForSelector('#recipe-list button');
  await page.click('#add-recipe');
  assert.equal(await page.inputValue('#f-name'), 'New show');
  await page.waitForSelector('.tl-msg');
  assert.ok((await page.textContent('#timeline')).length > 0);
  await page.close();
});

test('opening the waveform of an automatic voice leaves the recipe valid: Test still works', { skip }, async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1400 } });
  const bodies: string[] = [];
  page.on('request', (r: any) => r.method() !== 'GET' && bodies.push(r.postData() ?? ''));
  await page.goto(`${server.url}#shows`);
  await page.waitForSelector('.tl-lane');
  await page.click('.element[data-type="vox"] details.wave summary');
  await page.waitForSelector('.element[data-type="vox"] details.wave canvas');
  await page.fill('#opt-underGainDb', '-9').catch(() => {}); // any edit makes the page send the recipe again
  await page.click('#btn-test');
  await page.waitForSelector('#result audio', { timeout: 20000 });
  assert.doesNotMatch(await page.textContent('#result'), /not valid|Unknown field/);
  assert.ok(bodies.length > 0, 'the page sent the recipe');
  assert.ok(bodies.every((b) => !b.includes('__')), 'no internal key leaves the page');
  await page.close();
});

test('listening: a file can be played from its waveform and the Test result moves a cursor on the timeline', { skip }, async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1400 } });
  const problems: string[] = [];
  page.on('console', (m: any) => ['error', 'warning'].includes(m.type()) && problems.push(m.text()));
  await page.goto(`${server.url}#shows`);
  await page.waitForSelector('.tl-lane');
  await page.click('.element[data-type="vox"] details.wave summary');
  await page.waitForSelector('.element[data-type="vox"] details.wave canvas[data-ready="true"]');
  const requested: string[] = [];
  page.on('request', (r: any) => r.url().includes('/api/listen') && requested.push(r.method()));
  await page.click('.element[data-type="vox"] button.play');
  await page.waitForFunction(() => /■/.test(document.querySelector('.element[data-type="vox"] button.play')?.textContent ?? ''));
  assert.ok(requested.includes('POST'), 'the page asked for an address to play');
  await page.click('.element[data-type="vox"] button.play');
  await page.waitForFunction(() => /▶/.test(document.querySelector('.element[data-type="vox"] button.play')?.textContent ?? ''));

  assert.equal(await page.locator('.tl-cursor:visible').count(), 0, 'no cursor before a Test');
  await page.click('#btn-test');
  await page.waitForSelector('#result audio', { timeout: 20000 });
  await page.evaluate(() => {
    const audio = document.querySelector('#result audio') as HTMLAudioElement;
    audio.currentTime = 2;
  });
  await page.waitForFunction(() => document.querySelectorAll('.tl-cursor:not([hidden])').length > 0);
  assert.deepEqual(problems.filter((p) => !/play\(\)|NotAllowed|interrupted|aborted/i.test(p)), []);
  await page.close();
});

test('M3 in the page: options reveal CUT IN and MIX, the waveform has draggable points, silence suggestions, loudness switch', { skip }, async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1600 } });
  const problems: string[] = [];
  page.on('console', (m: any) => ['error', 'warning'].includes(m.type()) && problems.push(m.text()));
  page.on('pageerror', (e: Error) => problems.push(e.message));
  await page.goto(`${server.url}#shows`);
  await page.waitForSelector('#recipe-list button');
  await page.waitForSelector('.tl-lane');

  const fieldsOf = (n: number) => page.$$eval(`.element:nth-child(${n}) .field label`, (labels: Element[]) => labels.map((l) => l.textContent));
  assert.ok(!(await fieldsOf(1)).some((l: string) => /CUT IN/.test(l)), 'no CUT IN field by default (the engine ignores it, as the original)');
  await page.click('#options summary');
  await page.check('#opt-applyCutIn');
  await page.selectOption('#opt-anchor', 'mix');
  const labels = (await fieldsOf(1)).join('|');
  assert.match(labels, /CUT IN/);
  assert.match(labels, /MIX/);
  assert.match(labels, /CUT OUT/);

  // waveform of the first element (a 20 s tone): drag CUT OUT from 3 s to about the middle
  await page.click('.element:nth-child(1) .wave summary');
  await page.waitForSelector('.element:nth-child(1) .wave-canvas[data-ready]');
  const box = await (await page.$('.element:nth-child(1) .wave-canvas'))!.boundingBox();
  assert.ok(box && box.width > 200);
  const startX = box!.x + (3000 / 20000) * box!.width;
  await page.mouse.move(startX, box!.y + 40);
  await page.mouse.down();
  await page.mouse.move(box!.x + box!.width * 0.5, box!.y + 40, { steps: 6 });
  await page.mouse.up();
  const cutOut = await page.$eval('.element:nth-child(1) .field:last-child input', (i: HTMLInputElement) => i.value);
  const [mm, ss] = cutOut.split(':');
  const seconds = Number(mm) * 60 + Number(ss);
  assert.ok(Math.abs(seconds - 10) < 0.6, `CUT OUT moved to about 10 s, got ${cutOut}`);
  assert.equal(await page.textContent('.badge'), 'unsaved');

  // silence suggestion on the closing element (a 4 s tone): "Use as CUT OUT" puts about 4 s
  await page.click('.element:nth-child(3) .wave summary');
  await page.waitForSelector('.element:nth-child(3) .wave-canvas[data-ready]');
  await page.click('.element:nth-child(3) .wave button:has-text("Suggest from silence")');
  await page.waitForSelector('.element:nth-child(3) .wave-suggest button');
  await page.click('.element:nth-child(3) .wave-suggest button:has-text("Use as CUT OUT")');
  const closing = await page.$eval('.element:nth-child(3) .field:last-child input', (i: HTMLInputElement) => i.value);
  assert.match(closing, /^00:0[34]\./, `CUT OUT of the closing element is about 4 s, got ${closing}`);

  // loudness switch shows its three numbers; save keeps everything
  await page.check('#opt-loudness');
  await page.waitForSelector('#opt-loudnessTargetLufs');
  await page.fill('#opt-crossfadeMs', '400');
  await page.click('#btn-save');
  await page.waitForFunction(() => !document.querySelector('.badge'));
  const saved = (await (await fetch(server.url + 'api/recipes')).json()).recipes.find((r: any) => r.id === 'demo-news');
  assert.equal(saved.options.applyCutIn, true);
  assert.equal(saved.options.anchor, 'mix');
  assert.equal(saved.options.crossfadeMs, 400);
  assert.equal(saved.options.loudnessTargetLufs, -23);
  assert.ok(Math.abs(saved.elements[0].points.cutOutMs - 10000) < 600);
  await page.screenshot({ path: process.env.G_PRODUCER_SHOT ?? '/dev/null' }).catch(() => undefined);
  assert.deepEqual(problems, [], 'no console errors or CSP violations');
  await page.close();
});

test('a missing ffmpeg is said on the page itself, not only in Help', { skip }, async () => {
  const bogus = makeFixture({ ffmpegPath: '/no/such/ffmpeg' });
  const other = await startServer({ configPath: bogus.config, port: 0 });
  try {
    const page = await browser.newPage();
    await page.goto(`${other.url}#shows`);
    await page.waitForSelector('#banner:not([hidden])');
    assert.match(await page.textContent('#banner'), /ffmpeg not found/);
    await page.close();
  } finally {
    await other.close();
  }
});

test('automatic start in the page: set it up, save, and the recipe starts by itself when the files are updated', { skip }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'g-producer-ui-watch-'));
  const out = join(dir, 'out');
  mkdirSync(out);
  const a = join(dir, 'a.wav');
  const b = join(dir, 'b.wav');
  copyFileSync(join(fx!.samples, 'vox.wav'), a);
  copyFileSync(join(fx!.samples, 'vox.wav'), b);
  const page = await browser.newPage({ viewport: { width: 1280, height: 1600 } });
  const problems: string[] = [];
  page.on('console', (m: any) => ['error', 'warning'].includes(m.type()) && problems.push(m.text()));
  await page.goto(`${server.url}#shows`);
  await page.waitForSelector('#recipe-list button');
  await page.click('#recipe-list button:has-text("Demo bed")');
  await page.waitForSelector('#trig-enable');
  await page.fill('#f-outputPath', join(out, 'demo-bed.wav'));
  // the two voices of the show point to the files a downloader keeps updated
  const files = page.locator('#element-list input[id^="file-"]');
  await files.nth(0).fill(a);
  await files.nth(1).fill(b);
  await files.nth(1).blur();
  // one switch per element: the voice is the quickest; the second one is a click away
  await page.check('#trig-enable');
  assert.equal(await page.isChecked('#trig-el-0'), true, 'the first voice is watched from the start');
  await page.check('#trig-el-1');
  await page.check('#trig-start-all');
  await page.click('#btn-save');
  await page.waitForFunction(() => !document.querySelector('.badge'));
  const saved = (await (await fetch(server.url + 'api/recipes')).json()).recipes.find((r: any) => r.id === 'demo-bed');
  assert.deepEqual(saved.trigger, { watch: [{ path: a, slot: 'v1' }, { path: b, slot: 'v2' }], start: 'all' });

  // one file updated: the page says 1 of 2
  copyFileSync(join(fx!.samples, 'vox2.wav'), a);
  await page.waitForFunction(() => /1 of 2/.test(document.querySelector('#trigger-status')?.textContent ?? ''), undefined, { timeout: 20000 });
  assert.equal(existsSync(join(out, 'demo-bed.wav')), false, 'one of two does not start it');
  // the other one: it starts by itself and the page shows the finished run
  copyFileSync(join(fx!.samples, 'closing.wav'), b);
  await page.waitForSelector('#trigger-status li.ok', { timeout: 30000 });
  assert.equal(existsSync(join(out, 'demo-bed.wav')), true);
  assert.deepEqual(problems, []);
  await page.close();
});

test('automatic start: several files added at once from the picker get a slot, and one can be removed', { skip }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'g-producer-ui-pick-'));
  const a = join(dir, 'one.wav');
  const b = join(dir, 'two.wav');
  copyFileSync(join(fx!.samples, 'vox.wav'), a);
  copyFileSync(join(fx!.samples, 'vox.wav'), b);
  const page = await browser.newPage({ viewport: { width: 1280, height: 1600 } });
  await page.goto(`${server.url}#shows`);
  await page.waitForSelector('#recipe-list button');
  await page.click('#recipe-list button:has-text("Demo bed")');
  await page.locator('#element-list input[id^="file-"]').nth(0).fill(a);
  // the recipe may carry an automatic start saved by an earlier test: start from a clean one
  if (await page.isChecked('#trig-enable')) await page.uncheck('#trig-enable');
  await page.check('#trig-enable');
  await page.click('#trig-add');
  await page.waitForSelector('#browser[open]');
  assert.match(await page.textContent('#browser-path'), new RegExp(dir.replace(/[\\/]/g, '.')), 'the picker opens where the files are');
  await page.click('#browser-all');
  assert.match(await page.textContent('#browser-count'), /2/);
  await page.click('#browser-ok');
  await page.waitForSelector('#trig-slot-0');
  assert.equal(await page.locator('#trigger-box .watch-list li.on').count(), 2, 'the voice plus the other file');
  await page.selectOption('#trig-slot-0', 'v2');
  await page.click('#trigger-box button.icon');
  await page.waitForSelector('#trig-slot-0', { state: 'detached' });
  await page.close();
});

test('guided new show: three steps make a saved recipe with its automatic start; the end of the opening moves on the timeline', { skip }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'g-producer-ui-wizard-'));
  const out = join(dir, 'show.wav');
  const page = await browser.newPage({ viewport: { width: 1280, height: 1600 } });
  const problems: string[] = [];
  page.on('console', (m: any) => ['error', 'warning'].includes(m.type()) && problems.push(m.text()));
  await page.goto(`${server.url}#shows`);
  await page.waitForSelector('#recipe-list button');
  await page.click('#wizard-btn');
  await page.waitForSelector('#wizard[open]');
  assert.equal(await page.isDisabled('#wiz-next'), true, 'a name is needed first');
  await page.fill('#wiz-name', 'Morning news');
  await page.click('#wiz-tpl-bulletin');
  await page.click('#wiz-next');
  assert.equal(await page.isDisabled('#wiz-next'), true, 'every part needs a file');
  await page.fill('#wiz-file-0', join(fx!.samples, 'e0.wav'));
  await page.fill('#wiz-file-1', join(fx!.samples, 'vox.wav'));
  await page.fill('#wiz-file-2', join(fx!.samples, 'closing.wav'));
  await page.click('#wiz-next');
  await page.fill('#wiz-output', out);
  assert.equal(await page.isChecked('#wiz-auto'), true);
  await page.click('#wiz-create');
  await page.waitForFunction(() => !document.querySelector('#wizard[open]') && !document.querySelector('.badge'));
  const saved = (await (await fetch(server.url + 'api/recipes')).json()).recipes.find((r: any) => r.id === 'morning-news');
  assert.ok(saved, 'saved at once');
  assert.deepEqual(saved.elements.map((e: any) => e.type), ['opening-bed', 'vox', 'element']);
  assert.equal(saved.elements[1].slot, 'voice');
  assert.deepEqual(saved.trigger, { watch: [{ path: join(fx!.samples, 'vox.wav'), slot: 'voice' }], start: 'any' });
  assert.equal(saved.output.path, out);

  // the hand-off of the opening: arrow keys on the timeline move it by 100 ms and the page keeps it
  await page.waitForSelector('.tl-handle');
  const before = saved.elements[0].points.cutOutMs;
  await page.focus('.tl-handle');
  await page.keyboard.press('ArrowLeft');
  await page.waitForFunction(() => document.querySelector('.badge'));
  await page.click('#btn-save');
  await page.waitForFunction(() => !document.querySelector('.badge'));
  const moved = (await (await fetch(server.url + 'api/recipes')).json()).recipes.find((r: any) => r.id === 'morning-news');
  assert.equal(moved.elements[0].points.cutOutMs, before - 100);
  assert.deepEqual(problems, []);
  await page.close();
});

test('guided new show: it starts custom, parts can be added, moved, changed and removed, files can be dropped, the output is a new file (Save as) and Browse starts in the last folder', { skip }, async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1600 } });
  const problems: string[] = [];
  page.on('console', (m: any) => ['error', 'warning'].includes(m.type()) && problems.push(m.text()));
  await page.goto(`${server.url}#shows`);
  await page.evaluate((dir: string) => localStorage.setItem('gp.lastDir', dir), fx!.samples); // as if a file had been chosen there before
  await page.reload();
  await page.waitForSelector('#recipe-list button');
  await page.click('#wizard-btn');
  await page.waitForSelector('#wizard[open]');
  const firstCard = await page.locator('#wizard .choice.tpl').first().getAttribute('for');
  assert.equal(firstCard, 'wiz-tpl-custom', 'Custom is the first choice');
  assert.equal(await page.isChecked('#wiz-tpl-custom'), true, 'and it is the one selected, so nobody feels tied to a template');
  await page.fill('#wiz-name', 'Free show');
  await page.click('#wiz-next');
  assert.equal(await page.isVisible('#wiz-empty'), true);
  assert.equal(await page.isDisabled('#wiz-next'), true, 'at least one part is needed');

  for (let i = 0; i < 3; i++) await page.click('#wiz-add');
  assert.deepEqual(await page.$$eval('#wizard select[id^="wiz-type-"]', (els: any[]) => els.map((e) => e.value)), ['opening-bed', 'vox', 'element'], 'a new part is the opening, then the voice, then an element');

  // Browse starts in the last folder, and the next one too
  await page.click('#wiz-browse-0');
  await page.waitForSelector('#browser[open]');
  assert.equal(await page.textContent('#browser-path'), fx!.samples, 'the dialog starts in the remembered folder');
  await page.click('#browser-list button:has-text("e0.wav")');
  await page.waitForFunction(() => !document.querySelector('#browser[open]'));
  assert.match(await page.inputValue('#wiz-file-0'), /e0\.wav$/);
  await page.click('#wiz-browse-1');
  await page.waitForSelector('#browser[open]');
  assert.equal(await page.textContent('#browser-path'), fx!.samples, 'the next Browse starts where the last file was');
  await page.click('#browser-list button:has-text("vox.wav")');
  await page.waitForFunction(() => !document.querySelector('#browser[open]'));

  // drop: a plain browser has no path for a dropped file, the app has
  const drop = (target: string, names: string[]) =>
    page.evaluate(({ target, names }: any) => {
      const data = new DataTransfer();
      for (const name of names) data.items.add(new File(['x'], name, { type: 'audio/wav' }));
      document.querySelector(target)!.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
    }, { target, names });
  await drop('#wiz-drop', ['a.wav']);
  assert.match(await page.textContent('#wiz-error'), /Use Browse/);
  await page.evaluate(() => ((window as any).gp = { pathForFile: (f: File) => `/dropped/${f.name}` }));
  await drop('#wiz-drop', ['closing.wav', 'extra.wav']);
  assert.equal(await page.inputValue('#wiz-file-3'), '/dropped/closing.wav', 'a file dropped below adds a part');
  assert.equal(await page.inputValue('#wiz-file-4'), '/dropped/extra.wav');
  await drop('#wiz-row-2', ['jingle.wav']);
  assert.equal(await page.inputValue('#wiz-file-2'), '/dropped/jingle.wav', 'a file dropped on a part is that part\'s file');
  await page.evaluate(() => delete (window as any).gp);

  // move, change type, remove
  await page.click('#wiz-up-2'); // [opening, jingle, vox, closing, extra]
  assert.equal(await page.inputValue('#wiz-file-1'), '/dropped/jingle.wav');
  await page.selectOption('#wiz-type-1', 'element');
  await page.click('#wiz-remove-4'); // extra
  await page.click('#wiz-remove-3'); // closing
  assert.equal(await page.locator('#wizard .wiz-row').count(), 3);
  await page.fill('#wiz-file-1', join(fx!.samples, 'closing.wav'));
  await page.click('#wiz-down-1'); // [opening, vox, element]
  await page.click('#wiz-next');

  // the output is a new file: Save as in the page's browser (folder + name)
  await page.click('#wiz-output-browse');
  await page.waitForSelector('#browser[open]');
  assert.equal(await page.isVisible('#browser-name-row'), true);
  assert.equal(await page.isDisabled('#browser-ok'), false, 'a suggested name is there');
  await page.fill('#browser-name', 'free-show-out');
  await page.click('#browser-ok');
  await page.waitForFunction(() => !document.querySelector('#browser[open]'));
  assert.match(await page.inputValue('#wiz-output'), /free-show-out\.wav$/);
  await page.click('#wiz-create');
  await page.waitForFunction(() => !document.querySelector('#wizard[open]') && !document.querySelector('.badge'));
  const saved = (await (await fetch(server.url + 'api/recipes')).json()).recipes.find((r: any) => r.id === 'free-show');
  assert.deepEqual(saved.elements.map((e: any) => e.type), ['opening-bed', 'vox', 'element']);
  assert.match(saved.output.path, /free-show-out\.wav$/);
  assert.deepEqual(problems, []);
  await page.waitForSelector('.tl-lane');
  assert.ok((await page.locator('.tl-entry').count()) >= 3, 'a dashed line marks where each next element comes in, in every lane');
  assert.match(await page.textContent('.tl-explain'), /does not stop there: its last part goes on as a bed/);

  // the Output file of a show has a Browse of its own (Save as)
  await page.click('#f-outputBrowse');
  await page.waitForSelector('#browser[open]');
  assert.equal(await page.inputValue('#browser-name'), 'free-show-out.wav', 'it starts from the current file');
  await page.click('#browser-cancel');
  await page.close();
});

test('settings: the tabs are General, Alerts, Backup, Help & About in a browser; backup exports and imports through the page', { skip }, async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  await page.goto(`${server.url}#shows`);
  await page.waitForSelector('#recipe-list button');
  await page.click('#settings-btn');
  assert.deepEqual(await page.locator('#settings-tabs button:visible').allTextContents(), ['General', 'Alerts', 'Categories', 'Backup', 'Help & About']);
  assert.match(await page.textContent('#desktop-box'), /desktop app/);
  await page.click('#tab-help');
  assert.match(await page.getAttribute('#help-body a[href*="Manual"]', 'href'), /\/releases\/download\/v[\d.]+\/G-Producer-Manual-(EN|IT|ES)-[\d.]+\.pdf$/);
  assert.equal(await page.locator('#help-check').isVisible(), false, 'no "check for updates" outside the desktop app');
  page.on('dialog', (d: any) => d.accept()); // "replace everything?"
  await page.click('#tab-backup');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#bk-export')]);
  assert.match(download.suggestedFilename(), /^g-producer-backup-\d{4}-\d{2}-\d{2}\.json$/);
  const path = await download.path();
  const file = JSON.parse(readFileSync(path, 'utf8'));
  assert.equal(file.app, 'g-producer');
  assert.ok(file.productions.length > 0);
  // a foreign file is refused with a message, nothing changes
  const foreign = join(mkdtempSync(join(tmpdir(), 'g-producer-ui-bk-')), 'x.json');
  writeFileSync(foreign, JSON.stringify({ app: 'other' }));
  await page.setInputFiles('#bk-file', foreign);
  await page.waitForFunction(() => /not a G-Producer backup/.test(document.querySelector('#toast')?.textContent ?? ''));
  // the real one, adding only the missing recipes: nothing new
  await page.check('#bk-mode-add');
  await page.setInputFiles('#bk-file', path);
  await page.waitForFunction(() => /Added 0 new shows/.test(document.querySelector('#toast')?.textContent ?? ''));
  await page.close();
});

test('categories: type one on a show, the list groups and filters, Settings renames and deletes', { skip }, async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1400 } });
  const problems: string[] = [];
  page.on('console', (m: any) => ['error', 'warning'].includes(m.type()) && problems.push(m.text()));
  page.on('pageerror', (e: Error) => problems.push(e.message));
  await page.goto(`${server.url}#shows`);
  await page.waitForSelector('#recipe-list button');
  assert.equal(await page.isHidden('#cat-filter'), true, 'no filter until a category exists');

  await page.fill('#f-category', 'Weekly');
  await page.click('#btn-save');
  await page.waitForFunction(() => !document.querySelector('.badge'));
  await page.waitForSelector('#recipe-list .cat-head');
  assert.match(await page.textContent('#recipe-list .cat-head'), /Weekly/);
  assert.equal(await page.isVisible('#cat-filter'), true);
  await page.selectOption('#cat-filter', 'Weekly');
  assert.ok((await page.$$('#recipe-list button')).length >= 1);
  await page.selectOption('#cat-filter', '');

  await page.click('#settings-btn');
  await page.click('#tab-categories');
  await page.waitForSelector('#cat-rows');
  assert.match(await page.textContent('#cat-rows'), /Weekly/);
  page.once('dialog', (d: any) => d.accept('Daily'));
  await page.click('#cat-rows .cat-rename');
  await page.waitForFunction(() => document.querySelector('#cat-rows strong')?.textContent === 'Daily');
  await page.click('#cat-rows .cat-delete');
  await page.click('#cat-rows .cat-confirm');
  await page.waitForSelector('#cat-empty');
  const after = await (await fetch(server.url + 'api/recipes')).json();
  assert.ok(after.recipes.every((r: any) => r.category === undefined));
  assert.deepEqual(problems, []);
  await page.close();
});

test('alerts: say how often a show is made, see when it counts as late, set up Telegram and email in Settings', { skip }, async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1600 } });
  const problems: string[] = [];
  page.on('console', (m: any) => ['error', 'warning'].includes(m.type()) && problems.push(m.text()));
  page.on('pageerror', (e: Error) => problems.push(e.message));
  await page.goto(`${server.url}#shows`);
  await page.waitForSelector('#recipe-list button');
  assert.equal(await page.inputValue('#f-expect'), 'none');
  assert.match(await page.textContent('#expect-status'), /no alarm/i);

  await page.selectOption('#f-expect', 'hours');
  await page.fill('#f-expect-n', '6');
  await page.click('#btn-save');
  await page.waitForFunction(() => !document.querySelector('.badge'));
  const id = await page.inputValue('#f-id');
  let saved = (await (await fetch(server.url + 'api/recipes')).json()).recipes.find((r: any) => r.id === id);
  assert.deepEqual(saved.expect, { every: 6, unit: 'hours' });
  await page.waitForFunction(() => /late after/i.test(document.getElementById('expect-status')!.textContent ?? ''));

  await page.selectOption('#f-expect', 'weekly');
  assert.equal(await page.isHidden('#f-expect-n'), true);
  await page.click('#btn-save');
  await page.waitForFunction(() => !document.querySelector('.badge'));
  saved = (await (await fetch(server.url + 'api/recipes')).json()).recipes.find((r: any) => r.id === id);
  assert.deepEqual(saved.expect, { every: 1, unit: 'weeks' });
  await page.selectOption('#f-expect', 'none');
  await page.click('#btn-save');
  await page.waitForFunction(() => !document.querySelector('.badge'));
  saved = (await (await fetch(server.url + 'api/recipes')).json()).recipes.find((r: any) => r.id === id);
  assert.equal(saved.expect, undefined, 'nothing selected: nothing saved');

  await page.click('#settings-btn');
  // the name of this installation is in General (apps/COMMON-FEATURES.md 5.3) and is kept with the alert settings
  await page.fill('#set-installation', 'Studio 2');
  await page.press('#set-installation', 'Tab');
  await page.waitForFunction(() => /Saved/.test(document.getElementById('set-installation-result')?.textContent ?? ''));
  await page.click('#tab-alerts');
  await page.waitForSelector('#al-tg-token');
  assert.equal(await page.getAttribute('#al-tg-token', 'type'), 'password');
  await page.click('#al-tg-token-eye');
  assert.equal(await page.getAttribute('#al-tg-token', 'type'), 'text');
  await page.fill('#al-tg-token', '123456:ABCDEFGHIJKLMNOPQRSTUVWX_-abc');
  await page.click('#al-tg-add');
  await page.fill('#al-tg-chat-0', '4242');
  await page.fill('#al-tg-note-0', 'tech');
  await page.check('#al-tg-enabled');
  await page.fill('#al-em-to', 'a@example.com, b@example.org');
  await page.click('#al-save');
  await page.waitForFunction(() => /Saved/.test(document.getElementById('al-save-result')?.textContent ?? ''));
  const back = await (await fetch(server.url + 'api/notifications')).json();
  assert.deepEqual(back.settings.telegram.recipients, [{ chatId: '4242', note: 'tech' }]);
  assert.deepEqual(back.settings.email.recipients, ['a@example.com', 'b@example.org']);
  assert.equal(back.settings.installation, 'Studio 2');
  assert.equal(back.settings.language, 'en');
  // a bad token is refused with a plain reason
  await page.fill('#al-tg-token', 'nope');
  await page.click('#al-save');
  await page.waitForFunction(() => /Not saved/.test(document.getElementById('al-save-result')?.textContent ?? ''));
  assert.match(await page.textContent('#al-save-result'), /bot token is not valid/);
  assert.deepEqual(problems.filter((p) => !/status of 400/.test(p)), [], 'the refused save is the only thing the console says');
  await page.close();
});

test('settings: the ffmpeg section shows the one in use; a wrong path says why and saves nothing', { skip }, async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1400 } });
  page.setDefaultTimeout(10000);
  await page.goto(`${server.url}#shows`);
  await page.waitForSelector('#recipe-list button');
  await page.click('#settings-btn');
  await page.waitForSelector('#settings[open]');
  assert.match(await page.textContent('#ffmpeg-status'), /^In use: .+ \(.+\)$/);
  assert.equal(await page.locator('#ffmpeg-reset').count(), 0, 'nothing chosen here: no way back to show');
  await page.fill('#ffmpeg-path', join(fx!.dir, 'does-not-exist'));
  await page.click('#ffmpeg-save');
  await page.waitForFunction(() => (document.querySelector('#ffmpeg-note')?.textContent ?? '') !== '');
  assert.match(await page.textContent('#ffmpeg-note'), /Not found|not found/i);
  assert.match(await page.textContent('#ffmpeg-status'), /^In use/);
  await page.locator('#ffmpeg-box').screenshot({ path: join(fx!.dir, 'ffmpeg-box.png') });
  await page.close();
});
