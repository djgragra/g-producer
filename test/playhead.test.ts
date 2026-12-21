// The playhead: Space plays and stops from where it is, a click puts it, and moving an element keeps the zoomed view.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';
import { startServer } from '../src/server/server.ts';
import type { RunningServer } from '../src/server/server.ts';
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
  browser = await playwright.chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
});
after(async () => {
  await browser?.close();
  await server?.close();
});

test('Space plays from the playhead and stops; a click on the timeline moves the playhead', { skip }, async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  const problems: string[] = [];
  page.on('pageerror', (e: Error) => problems.push(e.message));
  await page.goto(`${server.url}#shows`);
  await page.waitForSelector('.tl-lane');
  // a click puts the playhead (no listening yet)
  const track = await page.$('.tl-track');
  const box = await track!.boundingBox();
  await page.mouse.click(box!.x + box!.width * 0.5, box!.y + box!.height / 2);
  assert.equal(await page.isVisible('.tl-cursor'), true);
  const leftBefore = await page.$eval('.tl-track .tl-cursor', (e: HTMLElement) => parseFloat(e.style.left));
  assert.ok(Math.abs(leftBefore - 50) < 2);
  // Space: the listening is made, then it plays from the playhead
  await page.keyboard.press('Space');
  await page.waitForSelector('#result audio', { timeout: 30000 });
  await page.waitForFunction(() => { const a = document.querySelector('#result audio') as HTMLAudioElement; return a && !a.paused && a.currentTime > 5; }, null, { timeout: 15000 });
  // Space again stops it where it is
  await page.keyboard.press('Space');
  assert.equal(await page.$eval('#result audio', (a: HTMLAudioElement) => a.paused), true);
  assert.deepEqual(problems, []);
  await page.close();
});

test('moving an element on the zoomed timeline keeps the view where it was', { skip }, async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  await page.goto(`${server.url}#shows`);
  await page.waitForSelector('.tl-lane');
  for (let i = 0; i < 5; i++) await page.click('#tl-zoom-in');
  // wait until the zoom has really widened the timeline, or there is nothing to scroll yet
  await page.waitForFunction(() => { const s = document.querySelector('.tl-scroll') as HTMLElement; return s.scrollWidth > s.clientWidth + 200; });
  await page.waitForTimeout(600); // the timeline may still redraw once after loading, which would reset the scroll
  await page.evaluate(() => { const s = document.querySelector('.tl-scroll') as HTMLElement; s.scrollLeft = s.scrollWidth; });
  const before = await page.$eval('.tl-scroll', (s: HTMLElement) => s.scrollLeft);
  assert.ok(before > 100);
  await page.focus('.tl-movable');
  await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(3000);
  const after = await page.$eval('.tl-scroll', (s: HTMLElement) => s.scrollLeft);
  assert.ok(after > before * 0.5, `view kept (was ${before}, now ${after})`);
  await page.close();
});
