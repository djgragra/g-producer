import { spawn, spawnSync } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
export const CLI = join(ROOT, 'src/cli/bin.ts');

export interface Run {
  code: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
}

export function runCli(args: string[], options: { cwd?: string; onSpawn?: (child: ChildProcess) => void } = {}): Promise<Run> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...args], { cwd: options.cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (c: string) => (stdout += c));
    child.stderr.setEncoding('utf8').on('data', (c: string) => (stderr += c));
    options.onSpawn?.(child);
    child.on('close', (code, signal) => resolve({ code, signal, stdout, stderr }));
  });
}

export function ffmpeg(args: string[]): void {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', ...args], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`ffmpeg ${args.join(' ')} failed: ${r.stderr}`);
}

export function ffprobeDurationMs(path: string): number {
  const r = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path], { encoding: 'utf8' });
  return Math.round(Number(r.stdout.trim()) * 1000);
}

/** Mean level (dB) of one frequency band over a time range of a file. */
export function bandLevel(path: string, fromS: number, toS: number, hz: number): number {
  const r = spawnSync(
    'ffmpeg',
    ['-hide_banner', '-v', 'info', '-ss', String(fromS), '-to', String(toS), '-i', path, '-af', `bandpass=f=${hz}:width_type=h:width=60,volumedetect`, '-f', 'null', '-'],
    { encoding: 'utf8' },
  );
  const m = /mean_volume: (-?[\d.]+|-inf) dB/.exec(r.stderr);
  if (!m?.[1]) throw new Error(`no level for ${path}: ${r.stderr}`);
  return m[1] === '-inf' ? -200 : Number(m[1]);
}

export interface Fixture {
  dir: string;
  config: string;
  samples: string;
  newOut(): string;
}

/** Synthetic audio (never committed) and a configuration covering every structure. */
export function makeFixture(extra: { ffmpegPath?: string } = {}): Fixture {
  const dir = mkdtempSync(join(tmpdir(), 'g-producer-test-fixture-'));
  const samples = join(dir, 'samples');
  mkdirSync(samples);
  ffmpeg(['-f', 'lavfi', '-i', 'sine=f=200:d=20:sample_rate=48000', '-ac', '2', join(samples, 'opening-bed.wav')]);
  // voice: 0.5 s silence + 6 s tone + 0.7 s silence (mono, 44.1 kHz: forces conversions)
  ffmpeg(['-f', 'lavfi', '-i', 'sine=f=1000:d=6:sample_rate=44100', '-af', 'adelay=500:all=1,apad=pad_dur=0.7', '-ac', '1', join(samples, 'vox.wav')]);
  ffmpeg(['-f', 'lavfi', '-i', 'sine=f=1000:d=5:sample_rate=48000', '-ac', '2', join(samples, 'vox2.wav')]);
  ffmpeg(['-f', 'lavfi', '-i', 'sine=f=2000:d=4:sample_rate=48000', '-ac', '2', join(samples, 'closing.wav')]);
  ffmpeg(['-f', 'lavfi', '-i', 'sine=f=300:d=3:sample_rate=48000', '-ac', '2', join(samples, 'short-bed.wav')]);
  ffmpeg(['-f', 'lavfi', '-i', 'sine=f=400:d=9:sample_rate=48000', '-ac', '2', join(samples, 'e0.wav')]);
  ffmpeg(['-f', 'lavfi', '-i', 'sine=f=500:d=20:sample_rate=44100', '-ac', '1', join(samples, 'e1.wav')]);
  ffmpeg(['-f', 'lavfi', '-i', 'sine=f=600:d=5:sample_rate=48000', '-ac', '2', join(samples, 'e2.wav')]);
  writeFileSync(join(samples, 'not-audio.wav'), 'this is not audio');
  const config = {
    schemaVersion: 1,
    ...(extra.ffmpegPath ? { ffmpeg: { path: extra.ffmpegPath } } : {}),
    productions: [
      {
        id: 'demo-news', name: 'Demo bulletin', outputId: 'demo-001', output: { path: 'out/demo-news.wav' },
        elements: [
          { type: 'opening-bed', media: 'samples/opening-bed.wav', points: { cutOutMs: 3000 } },
          { type: 'vox', slot: 'vox', media: 'samples/vox.wav' },
          { type: 'element', media: 'samples/closing.wav', points: { cutOutMs: 2000 } },
        ],
      },
      {
        id: 'demo-seq', name: 'Demo sequence',
        elements: [
          { type: 'element', media: 'samples/e0.wav', points: { cutOutMs: 4200 } },
          { type: 'element', media: 'samples/e1.wav', points: { cutOutMs: 6000 } },
          { type: 'element', media: 'samples/e2.wav', points: { cutOutMs: 2000 } },
        ],
      },
      {
        id: 'demo-bed', name: 'Demo bed',
        elements: [
          { type: 'vox', slot: 'v1', media: 'samples/vox.wav' },
          { type: 'vox', slot: 'v2', media: 'samples/vox2.wav', points: { mode: 'whole-file' } },
          { type: 'bed', media: 'samples/short-bed.wav', loop: true },
        ],
      },
      {
        id: 'demo-nodefault', name: 'No default file',
        elements: [{ type: 'vox', slot: 'vox' }, { type: 'element', media: 'samples/closing.wav', points: { cutOutMs: 2000 } }],
      },
      { id: 'demo-one', name: 'Demo single', elements: [{ type: 'element', media: 'samples/e0.wav', points: { cutOutMs: 3000 } }] },
    ],
  };
  const configPath = join(dir, 'config.json');
  writeFileSync(configPath, JSON.stringify(config, null, 2));
  let n = 0;
  return {
    dir,
    config: configPath,
    samples,
    newOut() {
      const out = join(dir, `out-${++n}`);
      mkdirSync(out);
      return out;
    },
  };
}

/** A wrapper that delays only the render (not the probes), to test interruption. POSIX only. */
export function slowFfmpeg(seconds: number): string {
  const dir = mkdtempSync(join(tmpdir(), 'g-producer-test-slow-'));
  const real = spawnSync('sh', ['-c', 'command -v ffmpeg'], { encoding: 'utf8' }).stdout.trim();
  const realProbe = spawnSync('sh', ['-c', 'command -v ffprobe'], { encoding: 'utf8' }).stdout.trim();
  const script = join(dir, 'ffmpeg');
  writeFileSync(
    script,
    `#!/bin/sh
for a in "$@"; do
  if [ "$a" = "-filter_complex" ]; then
    sleep ${seconds} </dev/null >/dev/null 2>&1 &
    wait $!
  fi
done
exec "${real}" "$@"
`,
  );
  chmodSync(script, 0o755);
  symlinkSync(realProbe, join(dir, 'ffprobe'));
  return script;
}

export async function waitFor(condition: () => boolean, timeoutMs = 8000): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error('timed out waiting for a condition');
    await new Promise((r) => setTimeout(r, 25));
  }
}

export const hasTemp = (dir: string): boolean => readdirSync(dir).some((n) => n.startsWith('.g-producer-tmp-'));
export const readResult = (path: string): any => JSON.parse(readFileSync(path, 'utf8'));
export const exists = existsSync;
