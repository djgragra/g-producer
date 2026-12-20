// What a double click does: starts the interface, makes its own configuration, serves the page (docs/manual, "Install and first start").
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { defaultConfigPath } from '../src/cli/app-mode.ts';
import { CLI, runCli } from './e2e-helpers.ts';

function startApp(args: string[], env: NodeJS.ProcessEnv) {
  const child = spawn(process.execPath, [CLI, 'app', '--port', '0', '--no-open', ...args], { env: { ...process.env, ...env }, stdio: ['ignore', 'ignore', 'pipe'] });
  let text = '';
  const url = new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no address: ${text}`)), 15000);
    child.stderr.on('data', (c: Buffer) => {
      text += c;
      const m = /(http:\/\/127\.0\.0\.1:\d+\/)/.exec(text);
      if (m?.[1]) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
    child.on('exit', (code) => reject(new Error(`exited early (${code}): ${text}`)));
  });
  return { child, url, output: () => text };
}

test('app: makes its own configuration in the user folder, serves the page, says where the shows are, in the user language', async () => {
  const home = mkdtempSync(join(tmpdir(), 'g-producer-home-'));
  const env = { HOME: home, USERPROFILE: home, APPDATA: join(home, 'AppData'), XDG_CONFIG_HOME: join(home, '.config'), LANG: 'it_IT.UTF-8', LC_ALL: 'it_IT.UTF-8' };
  const expected = defaultConfigPath(process.platform, env, home);
  const { child, url, output } = startApp([], env);
  try {
    const address = await url;
    assert.ok(existsSync(expected), `configuration created at ${expected}`);
    assert.deepEqual(JSON.parse(readFileSync(expected, 'utf8')), { schemaVersion: 1, productions: [] });
    const page = await fetch(address);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /G-Producer/);
    assert.match(output(), /I tuoi show sono salvati in:/);
    assert.ok(output().includes(expected));
  } finally {
    child.kill();
  }
});

test('app: an existing configuration is used and left alone; a missing --config is an error, not a new file', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'g-producer-appcfg-'));
  const path = join(dir, 'mine.json');
  writeFileSync(path, JSON.stringify({ schemaVersion: 1, productions: [] }));
  const before = readFileSync(path, 'utf8');
  const { child, url } = startApp(['--config', path], { LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8' });
  try {
    await url;
    assert.equal(readFileSync(path, 'utf8'), before);
  } finally {
    child.kill();
  }
  const missing = join(dir, 'nope.json');
  const r = await runCli(['app', '--config', missing, '--port', '0', '--no-open']);
  assert.equal(r.code, 10);
  assert.match(r.stderr, /CONFIG_INVALID/);
  assert.equal(existsSync(missing), false);
});

test('a bare call with no console (a pipe, a service) still prints the help and fails, as before', async () => {
  const r = await runCli([]);
  assert.equal(r.code, 10);
  assert.match(r.stdout, /Job mode/);
});
