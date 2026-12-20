// Builds the single-file program (Node SEA): bundle -> blob with the web interface inside -> copy of node with the blob.
// Usage: node scripts/build-sea.mjs   (writes build/g-producer, or build/g-producer.exe on Windows)
import { build } from 'esbuild';
import { azureStub } from './esbuild-stubs.mjs';
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inject } from 'postject';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'build');
const work = join(out, 'sea');
rmSync(out, { recursive: true, force: true });
mkdirSync(work, { recursive: true });

// 1. one CommonJS file (the SEA main script must be CommonJS)
await build({
  entryPoints: [join(root, 'src/cli/bin.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  outfile: join(work, 'main.cjs'),
  external: ['node:sea'],
  define: { 'import.meta.url': '__importMetaUrl' },
  banner: { js: "const __importMetaUrl = require('node:url').pathToFileURL(__filename).href;" },
  plugins: [azureStub],
  legalComments: 'none',
  logLevel: 'warning',
});

// 2. the web interface goes inside as assets (`web/<path>`)
const assets = {};
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path);
    else if (!name.endsWith('.d.ts')) assets[`web/${relative(join(root, 'web'), path).split(sep).join('/')}`] = path;
  }
};
walk(join(root, 'web'));
writeFileSync(
  join(work, 'sea-config.json'),
  JSON.stringify({ main: join(work, 'main.cjs'), output: join(work, 'sea-prep.blob'), disableExperimentalSEAWarning: true, assets }, null, 2),
);
let run = spawnSync(process.execPath, ['--experimental-sea-config', join(work, 'sea-config.json')], { stdio: 'inherit' });
if (run.status !== 0) process.exit(run.status ?? 1);

// 3. a copy of this node with the blob injected
const exe = join(out, process.platform === 'win32' ? 'g-producer.exe' : 'g-producer');
copyFileSync(process.execPath, exe);
if (process.platform === 'darwin') spawnSync('codesign', ['--remove-signature', exe], { stdio: 'inherit' });
await inject(exe, 'NODE_SEA_BLOB', readFileSync(join(work, 'sea-prep.blob')), {
  sentinelFuse: 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2',
  ...(process.platform === 'darwin' ? { machoSegmentName: 'NODE_SEA' } : {}),
});
if (process.platform === 'darwin') {
  // ad hoc signature: without a valid one an Apple silicon Mac says the program is damaged
  run = spawnSync('codesign', ['--force', '--sign', '-', exe], { stdio: 'inherit' });
  if (run.status !== 0) process.exit(run.status ?? 1);
}
if (process.platform !== 'win32') chmodSync(exe, 0o755);
console.log(`built ${exe} (${(statSync(exe).size / 1e6).toFixed(0)} MB)`);
