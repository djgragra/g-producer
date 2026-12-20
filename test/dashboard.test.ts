// The Dashboard: statistics from the run history, and the page that shows them.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { dashboardStats } from '../src/app/runlog.ts';
import { RUNLOG_FILE } from '../src/app/runlog.ts';
import { startServer } from '../src/server/server.ts';
import type { RunningServer } from '../src/server/server.ts';
import { makeFixture } from './e2e-helpers.ts';

let playwright: any = null;
try {
  playwright = createRequire(import.meta.url)('playwright');
} catch {
  playwright = null;
}

const NOW = new Date(2026, 11, 20, 12, 0, 0);
const at = (daysAgo: number): string => new Date(2026, 11, 20 - daysAgo, 9, 0, 0).toISOString();

test('statistics count runs per day, per show, and keep the latest failures', () => {
  const s = dashboardStats(
    { a: [{ at: at(0), ok: true, error: null, message: null, audioMs: 60000 }, { at: at(0), ok: false, error: 'RENDER_FAILED', message: 'x' }, { at: at(30), ok: true, error: null, message: null, audioMs: 1000 }], b: [{ at: at(1), ok: true, error: null, message: null }] },
    NOW,
  );
  assert.equal(s.days.length, 14);
  assert.deepEqual(s.days.at(-1), { day: '2026-12-20', ok: 1, failed: 1 });
  assert.deepEqual(s.days.at(-2), { day: '2026-12-19', ok: 1, failed: 0 });
  assert.deepEqual(s.totals, { runs: 4, ok: 3, failed: 1, audioMs: 61000 });
  assert.equal(s.shows[0]?.id, 'a');
  assert.equal(s.shows[0]?.lastOk, true);
  assert.equal(s.recentFailures[0]?.error, 'RENDER_FAILED');
});

const skip = playwright ? false : 'Playwright is not installed';
let server: RunningServer;
let browser: any;
const fx = skip ? null : makeFixture();
before(async () => {
  if (skip || !fx) return;
  const first = (JSON.parse((await import('node:fs')).readFileSync(fx.config, 'utf8')).productions[0] as { id: string }).id;
  const stamp = new Date().toISOString();
  writeFileSync(join(dirname(fx.config), RUNLOG_FILE), JSON.stringify({ [first]: [{ at: stamp, ok: true, error: null, message: null, audioMs: 90000 }, { at: stamp, ok: false, error: 'RENDER_FAILED', message: 'boom' }] }));
  server = await startServer({ configPath: fx.config, port: 0, watch: { pollMs: 100, settleMs: 300 } });
  browser = await playwright.chromium.launch();
});
after(async () => {
  await browser?.close();
  await server?.close();
});

test('the page opens on the Dashboard when there is a history, and switches to the editor', { skip }, async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  const problems: string[] = [];
  page.on('pageerror', (e: Error) => problems.push(e.message));
  await page.goto(server.url);
  await page.waitForSelector('#dashboard .dash-tile');
  assert.equal(await page.isVisible('#editor'), false);
  assert.match(await page.textContent('#dashboard .dash-tiles'), /50%/);
  assert.equal(await page.locator('.dash-col').count(), 14);
  assert.match(await page.textContent('.dash-fails'), /boom|RENDER|render/i);
  await page.click('.dash-table button.link');
  await page.waitForSelector('#editor', { state: 'visible' });
  assert.equal(await page.isVisible('#dashboard'), false);
  await page.click('#dash-btn');
  await page.waitForSelector('#dashboard .dash-tile');
  // from the Dashboard, a click on any show (even the one already selected) opens it
  await page.click('#recipe-list button');
  await page.waitForSelector('#editor', { state: 'visible' });
  assert.equal(await page.isVisible('#dashboard'), false);
  assert.deepEqual(problems, []);
  await page.close();
});
