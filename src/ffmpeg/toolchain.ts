// MediaToolchain implementation on top of ffmpeg and ffprobe, started with argument arrays (never a shell).

import { spawn } from 'node:child_process';
import { access, constants } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { ProducerError } from '../core/errors.ts';
import type { MediaToolchain, PeaksInfo, ProbeInfo, RenderOptions, SilenceInfo, ToolchainInfo } from '../core/ports.ts';
import type { AudioAnalysis, LoudnormMeasure } from '../core/types.ts';

interface Captured {
  code: number | null;
  stdout: string;
  stderr: string;
  spawnError?: NodeJS.ErrnoException;
}

function capture(program: string, args: readonly string[], signal?: AbortSignal): Promise<Captured> {
  return new Promise((resolve) => {
    const child = spawn(program, [...args], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, signal });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk));
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk));
    child.on('error', (error: NodeJS.ErrnoException) => resolve({ code: null, stdout, stderr, spawnError: error }));
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

export interface ToolchainConfig {
  /** `ffmpeg.path` from the configuration, if any. */
  ffmpegPath?: string | null;
  env?: NodeJS.ProcessEnv;
}

export class FfmpegToolchain implements MediaToolchain {
  private cached: Promise<ToolchainInfo> | null = null;
  private readonly config: ToolchainConfig;

  constructor(config: ToolchainConfig = {}) {
    this.config = config;
  }

  /** Order: configuration, FFMPEG_PATH / FFPROBE_PATH, then the PATH. */
  info(): Promise<ToolchainInfo> {
    this.cached ??= this.locate();
    return this.cached;
  }

  private async locate(): Promise<ToolchainInfo> {
    const env = this.config.env ?? process.env;
    const ffmpegPath = this.config.ffmpegPath || env.FFMPEG_PATH || 'ffmpeg';
    let ffprobePath = env.FFPROBE_PATH || '';
    if (!ffprobePath) {
      const name = basename(ffmpegPath);
      const probeName = name.replace(/ffmpeg/i, (m) => (m === m.toUpperCase() ? 'FFPROBE' : 'ffprobe'));
      ffprobePath = name === ffmpegPath ? 'ffprobe' : join(dirname(ffmpegPath), probeName);
    }
    const version = await capture(ffmpegPath, ['-version']);
    if (version.spawnError || version.code !== 0) {
      throw new ProducerError('FFMPEG_MISSING', `ffmpeg was not found or does not run (${ffmpegPath})`, { path: ffmpegPath });
    }
    const match = /ffmpeg version (\S+)/.exec(version.stdout);
    const probeCheck = await capture(ffprobePath, ['-version']);
    if (probeCheck.spawnError || probeCheck.code !== 0) {
      throw new ProducerError('FFMPEG_MISSING', `ffprobe was not found or does not run (${ffprobePath})`, { path: ffprobePath });
    }
    return { ffmpegPath, ffprobePath, ffmpegVersion: match?.[1] ?? 'unknown' };
  }

  private amixNormalize: boolean | null = null;

  /** Does this ffmpeg know `amix normalize` (4.4 and later)? If not, the mix is built the older way (same result). */
  async supportsAmixNormalize(): Promise<boolean> {
    if (this.amixNormalize === null) {
      const { ffmpegPath } = await this.info();
      const help = await capture(ffmpegPath, ['-hide_banner', '-h', 'filter=amix']);
      this.amixNormalize = /\bnormalize\b/.test(help.stdout);
    }
    return this.amixNormalize;
  }

  async probe(path: string): Promise<ProbeInfo> {
    const { ffprobePath } = await this.info();
    const result = await capture(ffprobePath, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', path]);
    if (result.spawnError || result.code !== 0) {
      throw new ProducerError('INPUT_NOT_AUDIO', `ffprobe could not read ${path}`, { path, detail: result.stderr.slice(-300) });
    }
    let parsed: { streams?: { codec_type?: string; sample_rate?: string; channels?: number; duration?: string }[]; format?: { duration?: string; tags?: Record<string, string> } };
    try {
      parsed = JSON.parse(result.stdout);
    } catch {
      throw new ProducerError('INPUT_NOT_AUDIO', `ffprobe gave no usable answer for ${path}`, { path });
    }
    const audio = parsed.streams?.find((s) => s.codec_type === 'audio');
    if (!audio) throw new ProducerError('INPUT_NOT_AUDIO', `No audio stream in ${path}`, { path });
    const seconds = Number(parsed.format?.duration ?? audio.duration);
    if (!Number.isFinite(seconds) || seconds <= 0) {
      throw new ProducerError('INPUT_NOT_AUDIO', `Cannot determine the duration of ${path}`, { path });
    }
    const tagged = Object.entries(parsed.format?.tags ?? {}).find(([key]) => key.toLowerCase() === 'title')?.[1];
    const title = typeof tagged === 'string' ? tagged.trim().slice(0, 200) : '';
    return { durationMs: Math.round(seconds * 1000), sampleRate: Number(audio.sample_rate ?? 0), channels: audio.channels ?? 0, ...(title ? { title } : {}) };
  }

  async detectSilence(path: string, thresholdDb: number, minMs: number): Promise<SilenceInfo> {
    const { ffmpegPath } = await this.info();
    const probe = await this.probe(path);
    const filter = `silencedetect=noise=${thresholdDb}dB:d=${(minMs / 1000).toFixed(3)}`;
    const result = await capture(ffmpegPath, ['-nostdin', '-hide_banner', '-v', 'info', '-i', path, '-af', filter, '-f', 'null', '-']);
    if (result.spawnError || result.code !== 0) {
      throw new ProducerError('INPUT_NOT_AUDIO', `Silence detection failed on ${path}`, { path, detail: result.stderr.slice(-300) });
    }
    const intervals: { start: number; end: number | null }[] = [];
    for (const line of result.stderr.split(/\r?\n/)) {
      const start = /silence_start: (-?[\d.]+)/.exec(line);
      if (start?.[1] !== undefined) intervals.push({ start: Math.max(0, Number(start[1])), end: null });
      const end = /silence_end: (-?[\d.]+)/.exec(line);
      const last = intervals[intervals.length - 1];
      if (end?.[1] !== undefined && last) last.end = Number(end[1]);
    }
    const toMs = (seconds: number): number => Math.round(seconds * 1000);
    const first = intervals[0];
    const lastInterval = intervals[intervals.length - 1];
    const atStart = first !== undefined && toMs(first.start) <= 20;
    const allSilent = atStart && (first.end === null || toMs(first.end) >= probe.durationMs - 20);
    const leadingEndMs = atStart && first.end !== null && !allSilent ? toMs(first.end) : 0;
    let trailingStartMs: number | null = null;
    if (lastInterval && !allSilent) {
      const reachesEnd = lastInterval.end === null || toMs(lastInterval.end) >= probe.durationMs - 20;
      if (reachesEnd && !(atStart && lastInterval === first)) trailingStartMs = toMs(lastInterval.start);
    }
    return { leadingEndMs, trailingStartMs, allSilent };
  }

  async analyze(path: string): Promise<AudioAnalysis> {
    const { ffmpegPath } = await this.info();
    const result = await capture(ffmpegPath, ['-nostdin', '-hide_banner', '-nostats', '-i', path, '-filter_complex', 'ebur128=peak=true', '-f', 'null', '-']);
    if (result.spawnError || result.code !== 0) {
      throw new ProducerError('RENDER_OUTPUT_INVALID', `Level analysis failed on ${path}`, { path, detail: result.stderr.slice(-300) });
    }
    const summary = result.stderr.slice(result.stderr.lastIndexOf('Summary:'));
    const number = (re: RegExp): number | null => {
      const m = re.exec(summary);
      if (!m?.[1] || m[1] === '-inf') return null;
      const value = Number(m[1]);
      return Number.isFinite(value) ? value : null;
    };
    const lufs = number(/\bI:\s+(-?[\d.]+|-inf)\s+LUFS/);
    const peak = number(/\bPeak:\s+(-?[\d.]+|-inf)\s+dBFS/);
    // ebur128 reports -70 LUFS for silence
    return { integratedLufs: peak === null ? null : lufs, truePeakDb: peak };
  }

  async measureLoudnorm(path: string, targetLufs: number, truePeakDb: number, loudnessRange: number): Promise<LoudnormMeasure> {
    const { ffmpegPath } = await this.info();
    const filter = `loudnorm=I=${targetLufs}:TP=${truePeakDb}:LRA=${loudnessRange}:print_format=json`;
    const result = await capture(ffmpegPath, ['-nostdin', '-hide_banner', '-nostats', '-i', path, '-af', filter, '-f', 'null', '-']);
    const block = /\{[^{}]*"input_i"[^{}]*\}/s.exec(result.stderr);
    if (result.spawnError || result.code !== 0 || !block) {
      throw new ProducerError('RENDER_FFMPEG_FAILED', 'Loudness measurement failed', { detail: result.stderr.slice(-300) });
    }
    const data = JSON.parse(block[0]) as Record<string, string>;
    const read = (key: string): number => {
      const value = Number(data[key]);
      if (!Number.isFinite(value)) throw new ProducerError('RENDER_FFMPEG_FAILED', `Loudness measurement gave no usable ${key}`, { key });
      return value;
    };
    return { inputI: read('input_i'), inputTp: read('input_tp'), inputLra: read('input_lra'), inputThresh: read('input_thresh'), targetOffset: read('target_offset') };
  }

  async peaks(path: string, bins: number): Promise<PeaksInfo> {
    const { ffmpegPath } = await this.info();
    const { durationMs } = await this.probe(path);
    const rate = 8000;
    const total = Math.max(1, Math.round((durationMs / 1000) * rate));
    const bucket = Math.max(1, Math.ceil(total / bins));
    const peaks: number[] = [];
    await new Promise<void>((resolve, reject) => {
      const child = spawn(ffmpegPath, ['-nostdin', '-v', 'error', '-i', path, '-ac', '1', '-ar', String(rate), '-f', 'f32le', '-'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      let leftover: Buffer<ArrayBufferLike> = Buffer.alloc(0);
      let inBucket = 0;
      let max = 0;
      child.stdout.on('data', (chunk: Buffer) => {
        const data = leftover.length ? Buffer.concat([leftover, chunk]) : chunk;
        const usable = data.length - (data.length % 4);
        for (let offset = 0; offset < usable; offset += 4) {
          const value = Math.abs(data.readFloatLE(offset));
          if (value > max) max = value;
          if (++inBucket === bucket) {
            peaks.push(Math.min(1, Number(max.toFixed(3))));
            inBucket = 0;
            max = 0;
          }
        }
        leftover = data.subarray(usable);
      });
      child.on('error', reject);
      child.on('close', (code) => {
        if (inBucket > 0) peaks.push(Math.min(1, Number(max.toFixed(3))));
        if (code === 0) resolve();
        else reject(new ProducerError('INPUT_NOT_AUDIO', `Cannot read the audio of ${path}`, { path }));
      });
    });
    return { durationMs, peaks };
  }

  async render(args: readonly string[], options: RenderOptions): Promise<void> {
    const { ffmpegPath } = await this.info();
    const graceMs = 5000;
    await new Promise<void>((resolve, reject) => {
      const child = spawn(ffmpegPath, [...args], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      let stderr = '';
      let buffer = '';
      let settled = false;
      let killTimer: NodeJS.Timeout | null = null;
      let reason: 'abort' | 'timeout' | null = null;

      const stop = (why: 'abort' | 'timeout'): void => {
        if (reason) return;
        reason = why;
        child.kill('SIGTERM');
        killTimer = setTimeout(() => child.kill('SIGKILL'), graceMs);
        killTimer.unref();
      };
      const timeout = setTimeout(() => stop('timeout'), options.timeoutMs);
      timeout.unref();
      const onAbort = (): void => stop('abort');
      if (options.signal.aborted) onAbort();
      else options.signal.addEventListener('abort', onAbort, { once: true });

      const finish = (error?: Error): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        if (killTimer) clearTimeout(killTimer);
        options.signal.removeEventListener('abort', onAbort);
        if (error) reject(error);
        else resolve();
      };

      child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
        buffer += chunk;
        let newline = buffer.indexOf('\n');
        while (newline >= 0) {
          const line = buffer.slice(0, newline).trim();
          buffer = buffer.slice(newline + 1);
          const progress = /^out_time_us=(\d+)/.exec(line);
          if (progress?.[1] !== undefined && options.onProgress) options.onProgress(Math.round(Number(progress[1]) / 1000));
          newline = buffer.indexOf('\n');
        }
      });
      child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
        stderr = (stderr + chunk).slice(-4000);
      });
      child.on('error', (error) => finish(new ProducerError('FFMPEG_MISSING', `Cannot start ffmpeg: ${error.message}`, { path: ffmpegPath })));
      child.on('close', (code) => {
        if (reason === 'abort') return finish(new ProducerError('INTERRUPTED', 'Stopped before the end'));
        if (reason === 'timeout') return finish(new ProducerError('RENDER_TIMEOUT', 'The render took longer than the time limit', { timeoutMs: options.timeoutMs }));
        if (code !== 0) {
          return finish(classifyFfmpegFailure(stderr, code));
        }
        finish();
      });
    });
  }
}

/** What an ffmpeg that exited with an error means: full disk, a version too old for the filters we use, or a plain failure. */
export function classifyFfmpegFailure(stderr: string, exitCode: number | null): ProducerError {
  const tail = stderr.slice(-800);
  if (/no space left/i.test(stderr)) return new ProducerError('DISK_FULL', 'The disk is full', { exitCode, stderrTail: tail });
  // `adelay all` needs ffmpeg 4.2 (the mix has a fallback for the missing `amix normalize` of 4.3 and older): an older one says "Option '...' not found" while building the graph
  const old = /Option '(normalize|all)' not found/.exec(stderr);
  if (old) {
    return new ProducerError('FFMPEG_TOO_OLD', `This ffmpeg is too old: it does not know the option "${old[1]}" (ffmpeg 4.3 or newer is needed)`, {
      option: old[1] ?? '',
      stderrTail: tail,
    });
  }
  return new ProducerError('RENDER_FFMPEG_FAILED', 'ffmpeg failed', { exitCode, stderrTail: tail });
}

export async function pathReadable(path: string): Promise<boolean> {
  try {
    await access(path, constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

/** The one option that has a fallback: older ffmpeg (before 4.4) has no `amix normalize`, so the mix is summed with amerge + pan. */
export const OPTIONAL_FEATURES: readonly string[] = ['amix option "normalize"'];

/** What an ffmpeg lacks of what the engine cannot do without (the optional ones do not count). */
export function missingFeatures(capabilities: Record<string, boolean>): string[] {
  return Object.entries(capabilities)
    .filter(([name, present]) => !present && !OPTIONAL_FEATURES.includes(name))
    .map(([name]) => name);
}

/** Facts for `doctor`: the filters and options the engine relies on. */
export async function checkCapabilities(toolchain: FfmpegToolchain): Promise<Record<string, boolean>> {
  const { ffmpegPath } = await toolchain.info();
  const filters = await capture(ffmpegPath, ['-hide_banner', '-filters']);
  const have = (name: string): boolean => new RegExp(`\\s${name}\\s`).test(filters.stdout);
  const adelay = await capture(ffmpegPath, ['-hide_banner', '-h', 'filter=adelay']);
  const amix = await capture(ffmpegPath, ['-hide_banner', '-h', 'filter=amix']);
  return {
    aformat: have('aformat'),
    adelay: have('adelay'),
    amix: have('amix'),
    volume: have('volume'),
    atrim: have('atrim'),
    asetpts: have('asetpts'),
    aloop: have('aloop'),
    apad: have('apad'),
    afade: have('afade'),
    alimiter: have('alimiter'),
    loudnorm: have('loudnorm'),
    ebur128: have('ebur128'),
    silencedetect: have('silencedetect'),
    'adelay option "all"': /\ball\b/.test(adelay.stdout),
    'amix option "normalize"': /\bnormalize\b/.test(amix.stdout),
  };
}
