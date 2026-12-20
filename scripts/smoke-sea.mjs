// Starts the single-file program and checks that it runs and serves its embedded web interface.
// Usage: node scripts/smoke-sea.mjs <path of the program>
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const exe = process.argv[2];
if (!exe) throw new Error('usage: node scripts/smoke-sea.mjs <program>');
const fail = (message) => {
  console.error(`SMOKE FAILED: ${message}`);
  process.exit(1);
};

const version = spawnSync(exe, ['--version', '--json'], { encoding: 'utf8' });
if (version.status !== 0) fail(`--version exited ${version.status}: ${version.stderr}`);
const info = JSON.parse(version.stdout);
if (!info.engine || !info.contracts?.includes(1)) fail(`unexpected --version: ${version.stdout}`);
console.log('version', info.engine);

const dir = mkdtempSync(join(tmpdir(), 'g-producer-smoke-'));
const config = join(dir, 'config.json');
writeFileSync(config, JSON.stringify({ schemaVersion: 1, productions: [] }));
const list = spawnSync(exe, ['list', '--config', config], { encoding: 'utf8' });
if (list.status !== 0) fail(`list exited ${list.status}: ${list.stderr}`);

const child = spawn(exe, ['serve', '--config', config, '--port', '0'], { stdio: ['ignore', 'ignore', 'pipe'] });
const url = await new Promise((resolve, reject) => {
  let text = '';
  const timer = setTimeout(() => reject(new Error(`no address after 15 s: ${text}`)), 15000);
  child.stderr.on('data', (chunk) => {
    text += chunk;
    const m = /interface is at (http:\/\/\S+)/.exec(text);
    if (m) {
      clearTimeout(timer);
      resolve(m[1]);
    }
  });
  child.on('exit', (code) => reject(new Error(`serve exited early (${code}): ${text}`)));
}).catch((error) => fail(error.message));

try {
  for (const [path, type] of [['', 'text/html'], ['app.js', 'javascript'], ['style.css', 'text/css'], ['i18n/it.json', 'json'], ['assets/icon.png', 'image/png'], ['assets/tip-jar-sm.webp', 'image/webp']]) {
    const res = await fetch(url + path);
    if (res.status !== 200) fail(`${path || '/'} gave ${res.status}`);
    if (!(res.headers.get('content-type') ?? '').includes(type)) fail(`${path || '/'} has type ${res.headers.get('content-type')}`);
    if ((await res.arrayBuffer()).byteLength < 100) fail(`${path || '/'} is empty`);
  }
  const state = await (await fetch(`${url}api/state`)).json();
  if (state.version !== info.engine) fail('state version differs');
  const missing = await fetch(`${url}nope.txt`);
  if (missing.status !== 404) fail('a missing file is not 404');
  console.log('served the embedded interface at', url);
} finally {
  child.kill();
}
// app mode (what a double click does), with its own home so that nothing of the user's is touched
const home = mkdtempSync(join(tmpdir(), 'g-producer-smoke-home-'));
const app = spawn(exe, ['app', '--port', '0', '--no-open'], { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, HOME: home, USERPROFILE: home, APPDATA: join(home, 'AppData'), XDG_CONFIG_HOME: join(home, '.config'), LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8' } });
const appUrl = await new Promise((resolve, reject) => {
  let text = '';
  const timer = setTimeout(() => reject(new Error(`app mode gave no address: ${text}`)), 15000);
  app.stderr.on('data', (chunk) => {
    text += chunk;
    const m = /(http:\/\/127\.0\.0\.1:\d+\/)/.exec(text);
    if (m) {
      clearTimeout(timer);
      resolve(m[1]);
    }
  });
  app.on('exit', (code) => reject(new Error(`app mode exited early (${code}): ${text}`)));
}).catch((error) => fail(error.message));
try {
  const page = await fetch(appUrl);
  if (page.status !== 200) fail(`app mode page gave ${page.status}`);
  console.log('app mode served the page at', appUrl);
} finally {
  app.kill();
}
console.log('SMOKE OK');
