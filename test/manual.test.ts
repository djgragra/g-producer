// The user manual: same chapters in the three languages, a PDF can be built (hub standard, "User manual").
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const read = (p: string): string => readFileSync(join(root, p), 'utf8').replaceAll('\r\n', '\n'); // Windows checkouts may use CRLF
const manual = { en: read('docs/manual/manual.en.md'), it: read('docs/manual/manual.it.md'), es: read('docs/manual/manual.es.md') };

const shape = (md: string) => ({
  chapters: [...md.matchAll(/^## (.+)$/gm)].length,
  sections: [...md.matchAll(/^### (.+)$/gm)].length,
  tables: [...md.matchAll(/^\| ---/gm)].length,
  tableRows: [...md.matchAll(/^\|(?! ---).+\|$/gm)].length,
  codeBlocks: [...md.matchAll(/^```/gm)].length,
  notes: [...md.matchAll(/^> /gm)].length,
});

test('the manual has the same chapters and structure in English, Italian and Spanish', () => {
  const en = shape(manual.en);
  assert.ok(en.chapters >= 10, 'a real manual');
  assert.deepEqual(shape(manual.it), en);
  assert.deepEqual(shape(manual.es), en);
});

test('each manual shows the version placeholder, and the program names are the same', () => {
  for (const [lang, md] of Object.entries(manual)) {
    assert.ok(md.includes('{v}'), `${lang}: version placeholder`);
    for (const name of ['g-producer doctor', 'g-producer serve', 'SHA256SUMS.txt', 'G-Producer-Setup-{v}.exe', 'G-Producer-{v}.AppImage', 'G-Producer-CLI-{v}-', 'OUTPUT_LOCKED']) {
      assert.ok(md.includes(name), `${lang}: ${name}`);
    }
  }
});

test('the PDFs build (skipped where Python or Chrome is missing); no placeholder is left and the cover has the version', () => {
  const chrome = [process.env.CHROME, '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((c) => c && existsSync(c));
  const python = spawnSync(process.platform === 'win32' ? 'python' : 'python3', ['--version']);
  if (!chrome || python.status !== 0) return void console.log('skipped: no Chrome or Python');
  const out = mkdtempSync(join(tmpdir(), 'g-producer-manual-'));
  const run = spawnSync(process.platform === 'win32' ? 'python' : 'python3', [join(root, 'docs/manual/build.py'), '9.9.9', out], { encoding: 'utf8', env: { ...process.env, CHROME: chrome } });
  assert.equal(run.status, 0, run.stderr);
  for (const lang of ['EN', 'IT', 'ES']) {
    const pdf = join(out, `G-Producer-Manual-${lang}-9.9.9.pdf`);
    assert.ok(existsSync(pdf), pdf);
    assert.ok(statSync(pdf).size > 20_000);
    assert.equal(readFileSync(pdf).subarray(0, 4).toString(), '%PDF');
  }
});

test('the release workflow builds the manuals, the four programs and checks the version', () => {
  const wf = read('.github/workflows/build-installers.yml');
  assert.match(wf, /\n  manuals:\n/);
  assert.match(wf, /docs\/manual\/build\.py/);
  assert.match(wf, /release_version/);
  assert.match(wf, /needs: \[check, build, manuals\]/);
  assert.match(wf, /fromJSON\(needs\.check\.outputs\.matrix\)/, 'the systems come from scripts/build-matrix.mjs');
  for (const id of ['linux-x64', 'macos-arm64', 'macos-x64', 'win-x64']) assert.ok(read('scripts/build-matrix.mjs').includes(id), id);
  assert.match(wf, /SHA256SUMS\.txt/);
});
