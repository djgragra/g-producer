// Data model of G-Producer (docs/ENGINE.md section 1). Plain data only: no I/O, no playout knowledge.

export type ElementType = 'opening-bed' | 'vox' | 'element' | 'bed' | 'free';
export const ELEMENT_TYPES: readonly ElementType[] = ['opening-bed', 'vox', 'element', 'bed', 'free'];

export type PointsMode = 'auto' | 'whole-file' | 'manual';

export interface PointsSpec {
  cutInMs?: number;
  mixMs?: number;
  cutOutMs?: number;
  mode?: PointsMode;
  tailPadMs?: number;
}

/** Reference to points held by a PointSource adapter. Opaque to the core. */
export interface ElementRef {
  source: string;
  item: string;
}

export interface ElementSpec {
  type: ElementType;
  /** Name under which the file can be replaced at run time (`--input <slot>=<file>`). */
  slot?: string;
  media?: string;
  /** Overall level in dB, 0 = unchanged. */
  gainDb?: number;
  /** Extra attenuation (dB, <= 0) applied while a voice is on top: level = gainDb + underGainDb. */
  underGainDb?: number;
  points?: PointsSpec;
  ref?: ElementRef;
  /** `element` only: moves its start (ms, negative = earlier, positive = later) from where the previous element hands off. */
  offsetMs?: number;
  /** `bed`: where the bed starts. `free`: where it starts, in ms from the start of the result (default 0). */
  startsAt?: 'first-vox' | number;
  /** `bed` only: where its range ends. */
  endsAt?: 'last-vox' | 'foreground-end';
  /** `bed` only: repeat the file when it is shorter than its range. */
  loop?: boolean;
}

export type Anchor = 'cutOut' | 'mix';
export type GuardClip = 'off' | 'warn' | 'limit';

export interface Options {
  endGapMs: number;
  fadeOutMs: number;
  duckRampMs: number;
  underGainDb: number;
  silenceThresholdDb: number;
  silenceMinMs: number;
  /** Play fixed elements from their CUT IN (a voice always is). */
  applyCutIn: boolean;
  /** Which point of an element lets the next one in: its CUT OUT (as the original) or its MIX. */
  anchor: Anchor;
  /** Length of the cross-fade at each junction between elements; 0 = none (as the original). */
  crossfadeMs: number;
  /** How long the base of an opening+bed stays at full level after the voice has entered, before it ducks; 0 = ducks at the entry mark. */
  duckHoldMs: number;
  /** Fade-in of the voice that follows an opening+bed, over this time (the bed ducks as usual); 0 = none. */
  openingCrossfadeMs: number;
  /** Peak check of the result: warn above -0.1 dBFS, or put a limiter on the mix. */
  guardClip: GuardClip;
  /** EBU R128 target for the final mix, in LUFS; null = no normalisation. */
  loudnessTargetLufs: number | null;
  truePeakDb: number;
  loudnessRange: number;
}

export const DEFAULT_OPTIONS: Readonly<Options> = {
  endGapMs: 100,
  fadeOutMs: 300,
  duckRampMs: 300,
  underGainDb: -12,
  silenceThresholdDb: -50,
  silenceMinMs: 100,
  applyCutIn: false,
  anchor: 'cutOut',
  crossfadeMs: 0,
  duckHoldMs: 0,
  openingCrossfadeMs: 0,
  guardClip: 'warn',
  loudnessTargetLufs: null,
  truePeakDb: -1,
  loudnessRange: 11,
};

export interface OutputSpec {
  path?: string;
  /** ID of an item that already exists in the playout source: the finished file replaces that item's file (a copy of the original is kept next to it). */
  item?: string;
  sampleRate?: number;
  channels?: 1 | 2;
}

/** A file whose update can start the production. `slot` says which slot of the recipe receives that file. */
export interface TriggerWatch {
  path: string;
  slot?: string;
}

/** Automatic start (docs/MANUAL, "In a radio station"): the production runs when its watched files are updated. */
export interface TriggerSpec {
  watch: TriggerWatch[];
  /** `any`: as soon as one file is updated; `all`: when every file has been updated; a number: when that many have. */
  start?: 'any' | 'all' | number;
  /** A file counts as updated when it has not changed for this many seconds (it may still be being written). */
  settleSeconds?: number;
}

/** "Every `every` hours / days / weeks": several times a day is a few hours, daily is 1 day, weekly is 1 week. */
export interface ExpectSpec {
  every: number;
  unit: 'hours' | 'days' | 'weeks';
}

export interface ProductionSpec {
  id: string;
  name: string;
  outputId?: string;
  output?: OutputSpec;
  /** Free text that groups shows in the list (empty or absent = no category). It never affects the audio. */
  category?: string;
  /** How often this show is supposed to be made. Absent = no alarm for it ("not run for a while" is never raised). */
  expect?: ExpectSpec;
  elements: ElementSpec[];
  options?: Partial<Options>;
  trigger?: TriggerSpec;
  extensions?: Record<string, unknown>;
}

export interface AdapterSpec {
  type: string;
  name: string;
  options?: Record<string, unknown>;
}

export interface ConfigSpec {
  schemaVersion: 1;
  ffmpeg?: { path?: string | null };
  adapters?: AdapterSpec[];
  /** Settings of the interface that are saved with the shows (and so with a backup). */
  settings?: { categoryColors?: Record<string, string> };
  productions: ProductionSpec[];
}

/** An element with concrete file and concrete points. */
export interface ResolvedElement {
  index: number;
  type: ElementType;
  slot?: string;
  mediaPath: string;
  gainDb: number;
  underGainDb: number;
  cutInMs: number;
  /** null when the element has no MIX point. */
  mixMs: number | null;
  cutOutMs: number;
  /** Probed duration of the file. */
  durationMs: number;
  loop: boolean;
  offsetMs: number;
  startsAt: 'first-vox' | number;
  endsAt: 'last-vox' | 'foreground-end';
}

export interface ResolvedProduction {
  id: string;
  name: string;
  outputId?: string;
  options: Options;
  sampleRate: number;
  channels: 1 | 2;
  elements: ResolvedElement[];
}

export interface Warning {
  code: string;
  message: string;
  params?: Record<string, unknown>;
}

/** Shape of the level of a bed, in ms measured from the start of the element's own (trimmed) stream. */
export interface BedShape {
  /** First level change: the voice enters here. 0 for a pure bed. */
  duckStartMs: number;
  duckRampMs: number;
  /** Final level (linear gain is derived from gainDb + underGainDb). */
  underGainDb: number;
  fadeStartMs: number;
  /** The bed is silent from here on: the end of the last voice. */
  fadeEndMs: number;
}

export interface PlanItem {
  index: number;
  type: ElementType;
  layer: 'foreground' | 'bed';
  delayMs: number;
  trimStartMs: number | null;
  trimEndMs: number | null;
  gainDb: number;
  bed: BedShape | null;
  /** Repeat the stream to cover this many ms (looped beds). */
  loopToMs: number | null;
  /** Cross-fade: this element fades in over this many ms from its start. */
  fadeInMs: number | null;
  /** Cross-fade: this element fades out starting `startMs` into its own stream, over `durMs`. */
  fadeOut: { startMs: number; durMs: number } | null;
}

export interface Plan {
  items: PlanItem[];
  /** Delay of each foreground element, in playing order. */
  foregroundDelaysMs: number[];
  fgEndMs: number;
  totalMs: number;
  warnings: Warning[];
}

export interface PointsResolution {
  media?: string;
  cutInMs?: number;
  mixMs?: number;
  cutOutMs?: number;
}

export interface AudioAnalysis {
  /** Integrated loudness in LUFS; null for silence. */
  integratedLufs: number | null;
  /** True peak in dBFS; null for silence. */
  truePeakDb: number | null;
}

export interface LoudnormMeasure {
  inputI: number;
  inputTp: number;
  inputLra: number;
  inputThresh: number;
  targetOffset: number;
}
