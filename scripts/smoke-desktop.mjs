// Starts the packaged desktop app (the unpacked folder electron-builder leaves in release/) and checks that its window
// shows the interface and the bridge. Usage: node scripts/smoke-desktop.mjs <path-to-the-app-executable>
// Needs Playwright (only to drive the window): npm install --no-save playwright. On Linux run it under xvfb-run.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const exe = process.argv[2];
if (!exe) {
  console.error('usage: node scripts/smoke-desktop.mjs <app executable>');
  process.exit(2);
}
const { _electron } = createRequire(import.meta.url)('playwright');
const dir = mkdtempSync(join(tmpdir(), 'g-producer-smoke-'));
const config = join(dir, 'config.json');
writeFileSync(config, JSON.stringify({ schemaVersion: 1, productions: [{ id: 'smoke', name: 'Smoke', elements: [{ type: 'vox', slot: 'voice' }] }] }));

const app = await _electron.launch({
  executablePath: exe,
  args: process.platform === 'linux' ? ['--no-sandbox'] : [],
  env: { ...process.env, G_PRODUCER_USER_DATA: join(dir, 'ud'), G_PRODUCER_CONFIG: config },
});
let failed = false;
const check = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failed = true;
};
try {
  const page = await app.firstWindow();
  await page.waitForSelector('#recipe-list button', { timeout: 60000 });
  check((await page.title()) === 'G-Producer', 'the window shows the interface');
  check((await page.evaluate(() => window.gp?.desktop)) === true, 'the bridge is there');
  const state = await page.evaluate(() => window.gp.state());
  check(/^\d+\.\d+\.\d+$/.test(state.version), `version ${state.version}`);
  await page.click('#settings-btn');
  check((await page.locator('#settings-tabs button:visible').count()) === 4, 'Settings has four tabs');
} catch (error) {
  console.log(`FAIL ${error.message}`);
  failed = true;
} finally {
  await app.close().catch(() => undefined);
}
process.exit(failed ? 1 : 0);
