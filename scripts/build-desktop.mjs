// Builds the desktop shell: the main process (with the server and the engine inside) as one CommonJS file, and the bridge.
// Usage: node scripts/build-desktop.mjs   (writes build/desktop/main.cjs and build/desktop/preload.cjs)
import { build } from 'esbuild';
import { azureStub } from './esbuild-stubs.mjs';
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'build', 'desktop');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

await build({
  entryPoints: [join(root, 'desktop/main.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  outfile: join(out, 'main.cjs'),
  external: ['electron'],
  // the web folder is found next to the bundle: <app>/build/desktop/main.cjs -> <app>/web/
  define: { 'import.meta.url': '__importMetaUrl' },
  banner: { js: "const __importMetaUrl = require('node:url').pathToFileURL(__filename).href;" },
  plugins: [azureStub],
  legalComments: 'none',
  logLevel: 'warning',
});
copyFileSync(join(root, 'desktop/preload.cjs'), join(out, 'preload.cjs'));
console.log('desktop shell built in build/desktop');
