// Ports: the interfaces through which the core talks to the world (docs/ARCHITECTURE.md section 4).
// Types only. The core knows no playout system: every integration implements these.

import type { AudioAnalysis, ElementRef, LoudnormMeasure, PointsResolution } from './types.ts';

/** Where cue points (and optionally the file location) come from. */
export interface PointSource {
  readonly id: string;
  resolve(ref: ElementRef): Promise<PointsResolution>;
  /** Where the file of an existing item is (or would be), when the source can say; used to save a result into an item. */
  locate?(item: string): Promise<{ path: string; exists: boolean }>;
}

export interface ProbeInfo {
  durationMs: number;
  sampleRate: number;
  channels: number;
  /** The title stored in the file's own tags, when there is one. */
  title?: string;
}

export interface SilenceInfo {
  /** End of the leading silence (0 when the file starts with sound). */
  leadingEndMs: number;
  /** Start of the trailing silence, or null when the file ends with sound. */
  trailingStartMs: number | null;
  /** True when the whole file is silent. */
  allSilent: boolean;
}

export interface ToolchainInfo {
  ffmpegPath: string;
  ffprobePath: string;
  ffmpegVersion: string;
}

export interface RenderOptions {
  signal: AbortSignal;
  timeoutMs: number;
  onProgress?: (outTimeMs: number) => void;
}

export interface PeaksInfo {
  durationMs: number;
  /** Peak magnitude per bin, 0..1. */
  peaks: number[];
}

/** The media toolchain (ffmpeg and ffprobe today). */
export interface MediaToolchain {
  info(): Promise<ToolchainInfo>;
  /** False for an ffmpeg older than 4.4: the mix is then summed another way (same result). Absent = true. */
  supportsAmixNormalize?(): Promise<boolean>;
  probe(path: string): Promise<ProbeInfo>;
  detectSilence(path: string, thresholdDb: number, minMs: number): Promise<SilenceInfo>;
  render(args: readonly string[], options: RenderOptions): Promise<void>;
  /** Integrated loudness and true peak of a file (EBU R128). */
  analyze(path: string): Promise<AudioAnalysis>;
  /** First pass of a two-pass loudness normalisation. */
  measureLoudnorm(path: string, targetLufs: number, truePeakDb: number, loudnessRange: number): Promise<LoudnormMeasure>;
  /** Peak envelope for drawing a waveform. */
  peaks(path: string, bins: number): Promise<PeaksInfo>;
}
