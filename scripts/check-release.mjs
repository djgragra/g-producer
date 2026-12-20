// Decides, for the release workflow, whether a release is asked for and whether it is allowed.
// Inputs (environment): RELEASE_VERSION (the workflow input, may be empty), PACKAGE_VERSION, REF (github.ref),
// LATEST_RELEASE (version of the latest non-beta release, empty if none), TAG_EXISTS ("true" or "false"),
// CHANGELOG (path). Prints `release=true|false`, `prerelease=true|false` for $GITHUB_OUTPUT. Exit 1 with a reason when refused.
import { appendFileSync, readFileSync } from 'node:fs';

const env = process.env;
const asked = (env.RELEASE_VERSION ?? '').trim();
const pkg = (env.PACKAGE_VERSION ?? '').trim();
const out = (k, v) => {
  console.log(`${k}=${v}`);
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `${k}=${v}\n`);
};
const refuse = (why) => {
  console.error(`REFUSED: ${why}`);
  process.exit(1);
};
const tuple = (v) => v.split('.').map(Number);
const newer = (a, b) => {
  const [x, y] = [tuple(a), tuple(b)];
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
};

out('version', pkg);
if (asked === '') {
  out('release', 'false');
  out('prerelease', 'false');
  console.log('No release_version given: this run only builds.');
  process.exit(0);
}
if (!/^\d+\.\d+\.\d+$/.test(asked)) refuse(`"${asked}" is not a version like 26.12.1 or 0.4.0`);
if (env.REF !== 'refs/heads/main') refuse(`a release is made from main, this run is on ${env.REF}`);
if (asked !== pkg) refuse(`release_version ${asked} is not the version in package.json (${pkg})`);
if (env.TAG_EXISTS === 'true') refuse(`the tag v${asked} already exists`);
const beta = /^0\./.test(asked);
if (!beta && env.LATEST_RELEASE && !newer(asked, env.LATEST_RELEASE)) refuse(`${asked} is not higher than the latest release ${env.LATEST_RELEASE}`);
if (!beta && !/^\d{2}\.\d{1,2}\.\d+$/.test(asked)) refuse('a public version is YY.M.N (year, month, number), for example 26.12.1');
const changelog = readFileSync(env.CHANGELOG ?? 'CHANGELOG.md', 'utf8');
if (!new RegExp(`^## ${asked.replaceAll('.', '\\.')}\\b`, 'm').test(changelog)) refuse(`CHANGELOG.md has no section "## ${asked}"`);
out('release', 'true');
out('prerelease', beta ? 'true' : 'false');
