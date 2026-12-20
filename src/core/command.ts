// Builds the ffmpeg argument array from a plan (pure). The program name is not part of the array.
// A shell-quoted string is produced only for display ("Copy CMD").

import { secondsArg } from './time.ts';
import type { BedShape, Plan, ResolvedProduction } from './types.ts';

function linear(db: number): string {
  return Math.pow(10, db / 20).toFixed(6);
}

function sec(ms: number): string {
  return secondsArg(ms);
}

/** Linear-gain expression of a bed over time `t` (seconds, local to the element), for `volume=eval=frame`. */
export function bedGainExpression(gainDb: number, bed: BedShape): string {
  const g0 = linear(gainDb);
  const u = linear(gainDb + bed.underGainDb);
  const fadeStart = sec(bed.fadeStartMs);
  const fadeEnd = sec(bed.fadeEndMs);
  const fadeSpan = sec(bed.fadeEndMs - bed.fadeStartMs);

  // Stages are chained from the last to the first: if(lt(t,X), stage, <next>)
  let expr = '0';
  if (bed.fadeEndMs > bed.fadeStartMs) {
    expr = `if(lt(t,${fadeEnd}),${u}*(${fadeEnd}-t)/${fadeSpan},0)`;
  }
  expr = `if(lt(t,${fadeStart}),${u},${expr})`;
  if (bed.fadeEndMs === bed.fadeStartMs) {
    expr = `if(lt(t,${fadeEnd}),${u},0)`;
  }
  if (bed.duckRampMs > 0) {
    const rampStart = sec(bed.duckStartMs);
    const rampEnd = sec(bed.duckStartMs + bed.duckRampMs);
    expr = `if(lt(t,${rampEnd}),${g0}+(${u}-${g0})*(t-${rampStart})/${sec(bed.duckRampMs)},${expr})`;
  }
  if (bed.duckStartMs > 0) {
    expr = `if(lt(t,${sec(bed.duckStartMs)}),${g0},${expr})`;
  }
  return expr;
}

export interface BuildOptions {
  /** Absolute path of the file to write. */
  outputPath: string;
  /** Print progress to stdout (machine readable). */
  progress?: boolean;
  /** Sample format of the file: float for the intermediate file of a loudness pass. */
  codec?: 'pcm_s16le' | 'pcm_f32le';
  /** ffmpeg before 4.4 has no `amix normalize=0`: sum the inputs with amerge + pan instead (the same sum, no scaling). */
  legacyMix?: boolean;
}

/** -0.1 dBFS as a linear limit for the limiter. */
export const LIMITER_LIMIT = Math.pow(10, -0.1 / 20).toFixed(6);

export function buildFfmpegArgs(production: ResolvedProduction, plan: Plan, build: BuildOptions): string[] {
  const layout = production.channels === 1 ? 'mono' : 'stereo';
  const args: string[] = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-nostats'];
  if (build.progress !== false) args.push('-progress', 'pipe:1');

  const chains: string[] = [];
  const labels: string[] = [];
  production.elements.forEach((element, position) => {
    args.push('-i', element.mediaPath);
    const item = plan.items.find((candidate) => candidate.index === element.index);
    if (!item) throw new Error(`Plan has no item for element ${element.index}`);

    const legacy = build.legacyMix === true;
    const filters: string[] = [`aformat=sample_rates=${production.sampleRate}:channel_layouts=${layout}${legacy ? ':sample_fmts=fltp' : ''}`];
    if (item.trimStartMs !== null || item.trimEndMs !== null) {
      const parts: string[] = [];
      if (item.trimStartMs !== null) parts.push(`start=${sec(item.trimStartMs)}`);
      if (item.trimEndMs !== null) parts.push(`end=${sec(item.trimEndMs)}`);
      filters.push(`atrim=${parts.join(':')}`, 'asetpts=PTS-STARTPTS');
    }
    if (item.loopToMs !== null) {
      filters.push('aloop=loop=-1:size=2147483647', `atrim=end=${sec(item.loopToMs)}`, 'asetpts=PTS-STARTPTS');
    }
    if (item.bed) {
      filters.push(`volume='${bedGainExpression(item.gainDb, item.bed)}':eval=frame`);
    } else if (item.gainDb !== 0) {
      filters.push(`volume=${item.gainDb}dB`);
    }
    // qsin = equal-power cross-fade (docs/ENGINE.md section 6)
    if (item.fadeInMs !== null) filters.push(`afade=t=in:st=0:d=${sec(item.fadeInMs)}:curve=qsin`);
    if (item.fadeOut !== null) filters.push(`afade=t=out:st=${sec(item.fadeOut.startMs)}:d=${sec(item.fadeOut.durMs)}:curve=qsin`);
    filters.push(`adelay=${item.delayMs}:all=1`);
    // amerge ends with its shortest input: every input is padded to the planned length
    if (legacy) filters.push(`apad=whole_dur=${sec(plan.totalMs)}`);

    const label = `a${position}`;
    chains.push(`[${position}:a]${filters.join(',')}[${label}]`);
    labels.push(`[${label}]`);
  });

  // apad guarantees the planned length even when every input ends early (-t then cuts to exactly this length).
  const limiter = production.options.guardClip === 'limit' ? `alimiter=limit=${LIMITER_LIMIT}:level=disabled,` : '';
  const channels = production.channels === 1 ? 1 : 2;
  const mixer = build.legacyMix
    ? // channel c of input i is channel i*channels+c of the merged stream; the sums have gain 1, as amix normalize=0
      `${labels.join('')}amerge=inputs=${labels.length},pan=${layout}|${Array.from({ length: channels }, (_, c) => `c${c}=${labels.map((_, i) => `c${i * channels + c}`).join('+')}`).join('|')}`
    : `${labels.join('')}amix=inputs=${labels.length}:normalize=0:duration=longest`;
  const graph = `${chains.join(';')};${mixer}[mix];[mix]${limiter}apad=whole_dur=${sec(plan.totalMs)}[out]`;
  args.push(
    '-filter_complex',
    graph,
    '-map',
    '[out]',
    '-t',
    sec(plan.totalMs),
    '-map_metadata',
    '-1',
    '-fflags',
    '+bitexact',
    '-flags:a',
    '+bitexact',
    '-c:a',
    build.codec ?? 'pcm_s16le',
    '-y',
    build.outputPath,
  );
  return args;
}

export type ShellKind = 'posix' | 'cmd' | 'powershell';

export function formatCommand(program: string, args: readonly string[], shell: ShellKind = 'posix'): string {
  const quote = (value: string): string => {
    if (shell === 'posix') {
      return /^[A-Za-z0-9_@%+=:,./-]+$/.test(value) ? value : `'${value.replaceAll("'", `'\\''`)}'`;
    }
    if (shell === 'powershell') {
      return /^[A-Za-z0-9_@%+=:,./\\-]+$/.test(value) ? value : `'${value.replaceAll("'", "''")}'`;
    }
    return /^[A-Za-z0-9_@%+=:,./\\-]+$/.test(value) ? value : `"${value.replaceAll('"', '""')}"`;
  };
  return [program, ...args].map(quote).join(' ');
}

export interface LoudnormPass {
  inputPath: string;
  outputPath: string;
  sampleRate: number;
  totalMs: number;
  /** null: no normalisation, only convert the intermediate float file to the final format. */
  target: { lufs: number; truePeakDb: number; range: number; measure: import('./types.ts').LoudnormMeasure } | null;
}

/** Second pass: linear loudness normalisation with the values measured in the first pass (EBU R128). */
export function buildLoudnormArgs(pass: LoudnormPass): string[] {
  const filters: string[] = [];
  if (pass.target) {
    const { lufs, truePeakDb, range, measure } = pass.target;
    filters.push(
      `loudnorm=I=${lufs}:TP=${truePeakDb}:LRA=${range}:measured_I=${measure.inputI}:measured_TP=${measure.inputTp}:measured_LRA=${measure.inputLra}:measured_thresh=${measure.inputThresh}:offset=${measure.targetOffset}:linear=true:print_format=summary`,
    );
    // loudnorm works at 192 kHz internally
    filters.push(`aresample=${pass.sampleRate}`);
  }
  filters.push(`apad=whole_dur=${sec(pass.totalMs)}`);
  return [
    '-nostdin', '-hide_banner', '-loglevel', 'error', '-nostats',
    '-i', pass.inputPath,
    '-af', filters.join(','),
    '-t', sec(pass.totalMs),
    '-map_metadata', '-1', '-fflags', '+bitexact', '-flags:a', '+bitexact',
    '-c:a', 'pcm_s16le', '-y', pass.outputPath,
  ];
}
