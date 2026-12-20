import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

function files(dir: string, ext: RegExp, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist' || name === '.git') continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) files(path, ext, out);
    else if (ext.test(name)) out.push(path);
  }
  return out;
}

function importsOf(file: string): string[] {
  const text = readFileSync(file, 'utf8');
  return [...text.matchAll(/(?:import|export)[^'"]*?from\s+['"]([^'"]+)['"]/g)].map((m) => m[1] as string);
}

test('dependency rule: core imports only core (and pure node modules); app never imports adapters or drivers', () => {
  const allowedNode = new Set(['node:path', 'node:crypto']);
  for (const file of files(join(root, 'src/core'), /\.ts$/)) {
    for (const spec of importsOf(file)) {
      if (spec.startsWith('node:')) assert.ok(allowedNode.has(spec), `${relative(root, file)} imports ${spec}`);
      else assert.ok(spec.startsWith('./'), `${relative(root, file)} imports ${spec}: the core may only import itself`);
    }
  }
  for (const file of files(join(root, 'src/app'), /\.ts$/)) {
    for (const spec of importsOf(file)) {
      assert.ok(!/adapters|ffmpeg\/|cli\/|compose/.test(spec), `${relative(root, file)} imports ${spec}`);
    }
  }
  for (const file of files(join(root, 'src/adapters'), /\.ts$/)) {
    for (const spec of importsOf(file)) {
      assert.ok(!/cli\/|compose|\.\.\/app\//.test(spec), `${relative(root, file)} imports ${spec}`);
    }
  }
});

test('the core names no playout system and no calling program', () => {
  for (const file of files(join(root, 'src/core'), /\.ts$/)) {
    const text = readFileSync(file, 'utf8');
    assert.ok(!/zenon|uploader|downloader/i.test(text), `${relative(root, file)} mentions a playout or a caller`);
  }
});

// The names to forbid are built from pieces, so that this file does not contain them itself.
const CALLERS = new RegExp(['g-up', 'loader|g-down', 'loader'].join(''), 'i');
const ORIGINAL = new RegExp(['news ?', 'maker|bv ?', 'news|minus', 'Zenon'].join(''), 'i');

test('hygiene: no caller, no original product, no real-looking paths or addresses in code, docs and tests', () => {
  const hits: string[] = [];
  for (const file of [...files(root, /\.(ts|md|json|js|yml)$/)]) {
    if (/package-lock\.json$/.test(file)) continue;
    const text = readFileSync(file, 'utf8').replaceAll('hello@onairgarage.com', '')
      // reserved example domains (RFC 2606) are fictitious by definition
      .replace(/[A-Za-z0-9._%+-]+@(?:example\.(?:com|org|net)|[A-Za-z0-9.-]+\.example)\b/gi, '');
    const checks: [RegExp, string][] = [
      [CALLERS, 'names a calling program'],
      [ORIGINAL, 'names the original product'],
      [/\b[A-Za-z]:\\\\?[A-Za-z]/, 'drive letter path'],
      [/\\\\[A-Za-z0-9_-]+\\[A-Za-z0-9_$-]+/, 'UNC path'],
      [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/, 'e-mail address'],
    ];
    for (const [re, label] of checks) if (re.test(text)) hits.push(`${relative(root, file)}: ${label}`);
  }
  assert.deepEqual(hits, []);
});
