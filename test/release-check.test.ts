// scripts/check-release.mjs: who may release what (docs: lifecycle, "Fare una release").
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const dir = mkdtempSync(join(tmpdir(), 'g-producer-release-'));
const changelog = join(dir, 'CHANGELOG.md');
writeFileSync(changelog, '# Changelog\n\n## 26.12.1 — 2026-12-20\n- first\n\n## 0.4.0 — 2026-11-30 (beta)\n- beta\n');

function check(env: Record<string, string>) {
  const r = spawnSync(process.execPath, [join(root, 'scripts/check-release.mjs')], { encoding: 'utf8', env: { PATH: process.env.PATH ?? '', CHANGELOG: changelog, REF: 'refs/heads/main', TAG_EXISTS: 'false', LATEST_RELEASE: '', ...env } });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

test('no version given: only a build', () => {
  const r = check({ RELEASE_VERSION: '', PACKAGE_VERSION: '0.4.0' });
  assert.equal(r.code, 0);
  assert.match(r.out, /release=false/);
});

test('a beta and a public version that match package.json and the changelog are allowed', () => {
  const beta = check({ RELEASE_VERSION: '0.4.0', PACKAGE_VERSION: '0.4.0' });
  assert.equal(beta.code, 0, beta.err);
  assert.match(beta.out, /release=true/);
  assert.match(beta.out, /prerelease=true/);
  const pub = check({ RELEASE_VERSION: '26.12.1', PACKAGE_VERSION: '26.12.1', LATEST_RELEASE: '26.11.4' });
  assert.equal(pub.code, 0, pub.err);
  assert.match(pub.out, /prerelease=false/);
});

test('refused: wrong branch, other version than package.json, existing tag, not higher, no changelog section, bad format', () => {
  const base = { RELEASE_VERSION: '26.12.1', PACKAGE_VERSION: '26.12.1' };
  assert.match(check({ ...base, REF: 'refs/heads/other' }).err, /made from main/);
  assert.match(check({ ...base, PACKAGE_VERSION: '26.12.2' }).err, /not the version in package\.json/);
  assert.match(check({ ...base, TAG_EXISTS: 'true' }).err, /already exists/);
  assert.match(check({ ...base, LATEST_RELEASE: '26.12.1' }).err, /not higher/);
  assert.match(check({ RELEASE_VERSION: '26.12.9', PACKAGE_VERSION: '26.12.9' }).err, /no section/);
  assert.match(check({ RELEASE_VERSION: 'v1', PACKAGE_VERSION: 'v1' }).err, /not a version/);
  assert.match(check({ RELEASE_VERSION: '1.2.3', PACKAGE_VERSION: '1.2.3' }).err, /YY\.M\.N|no section/);
  for (const bad of [{ ...base, REF: 'refs/heads/other' }, { ...base, TAG_EXISTS: 'true' }]) assert.equal(check(bad).code, 1);
});
