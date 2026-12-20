// Try G-Producer with Zenon IDs on this computer, with no Zenon and no real audio.
//   node scripts/try-zenon.mjs [folder] [--ask-folder] [--no-serve] [--port <n>]
// It builds a small FICTITIOUS Zenon archive (synthetic tones, in the same Sounds/GG/GG/GG/GG/GG.wav layout), a ready recipe that
// uses three IDs, and opens the web interface on it. Needs ffmpeg. Nothing outside the chosen folder is touched.
//   --ask-folder  leaves the Zenon folder out of the configuration, to try the first-time "Browse…" step yourself
//   --no-serve    only builds the folder (then use it from the desktop app: Settings are not needed, just Browse… to this folder)
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const portAt = args.indexOf('--port');
const port = portAt >= 0 ? Number(args[portAt + 1]) : 4710;
const positional = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--port');
const dir = resolve(positional[0] ?? join(tmpdir(), 'g-producer-zenon-demo'));
const archive = join(dir, 'zenon');
const cli = fileURLToPath(new URL('../src/cli/bin.ts', import.meta.url));

if (spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status !== 0) {
  console.error('ffmpeg is not installed or not on the PATH: install it first (it is the only requirement).');
  process.exit(1);
}

rmSync(dir, { recursive: true, force: true });
const wav = (id, filter, seconds) => {
  const padded = String(id).padStart(10, '0').match(/.{2}/g);
  const folder = join(archive, 'Sounds', ...padded.slice(0, -1));
  mkdirSync(folder, { recursive: true });
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', filter, '-t', String(seconds), '-ac', '2', '-ar', '48000', join(folder, `${padded.at(-1)}.wav`)], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.stderr}`);
};
// 42: an opening (a chord, 12 s); 123456: a "voice" (0.6 s of silence, 7 s of a wobbling tone, 0.8 s of silence); 7: a closing jingle (5 s)
wav(42, 'aevalsrc=0.25*sin(2*PI*220*t)+0.25*sin(2*PI*330*t):s=48000', 12);
wav(123456, 'aevalsrc=if(between(t\\,0.6\\,7.6)\\,0.5*sin(2*PI*(440+30*sin(2*PI*3*t))*t)\\,0):s=48000', 8.4);
wav(7, 'aevalsrc=0.4*sin(2*PI*660*t)*exp(-0.5*t):s=48000', 5);

const config = {
  schemaVersion: 1,
  ...(flag('--ask-folder') ? {} : { adapters: [{ type: 'zenon', name: 'zenon', options: { root: archive } }] }),
  productions: [
    {
      id: 'demo-zenon',
      name: 'Demo: three Zenon IDs',
      elements: [
        { type: 'opening-bed', ref: { source: 'zenon', item: '42' }, points: { cutOutMs: 4000 } },
        { type: 'vox', ref: { source: 'zenon', item: '123456' } },
        { type: 'element', ref: { source: 'zenon', item: '7' }, points: { cutOutMs: 4500 } },
      ],
    },
  ],
};
const configPath = join(dir, 'config.json');
writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`);

console.log(`\nDemo folder:   ${dir}`);
console.log(`Fake Zenon:    ${archive}   (IDs 42 = opening, 123456 = voice, 7 = closing jingle)`);
console.log(`Configuration: ${configPath}`);
if (flag('--no-serve')) {
  console.log('\nIn the desktop app: choose "Zenon ID" on an element, then Browse… and pick the "Fake Zenon" folder above.');
  process.exit(0);
}
console.log(`\nOpen http://127.0.0.1:${port}/   (Ctrl+C to stop)`);
console.log('Try: Test (listen), the timeline, the waveform of an element, a wrong ID (999), the folder with Browse…\n');
const child = spawn(process.execPath, [cli, 'serve', '--config', configPath, '--port', String(port)], { stdio: 'inherit' });
child.on('exit', (code) => process.exit(code ?? 0));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
