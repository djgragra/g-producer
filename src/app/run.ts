// The application service: one run of a recipe (docs/ARCHITECTURE.md section 5, docs/CLI-CONTRACT.md).
// resolve -> plan -> build -> render in a temporary folder -> verify -> rename -> result.

import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { access, constants, copyFile, mkdtemp, rename, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path';
import { buildFfmpegArgs, buildLoudnormArgs } from '../core/command.ts';
import { EXIT_CODES, ProducerError } from '../core/errors.ts';
import type { Status } from '../core/errors.ts';
import { plan as makePlan } from '../core/plan.ts';
import type { MediaToolchain, PointSource } from '../core/ports.ts';
import type {
  ConfigSpec,
  ElementSpec,
  Options,
  Plan,
  PlanItem,
  PointsResolution,
  ProductionSpec,
  ResolvedElement,
  ResolvedProduction,
  Warning,
} from '../core/types.ts';
import { describeProblems, isValidOutputName, validateConfig, withDefaults } from '../core/validate.ts';
import { VERSION } from '../version.ts';
import { loadConfig } from './config.ts';
import { recordRun } from './runlog.ts';
import { acquireLock, cleanStaleTemp, makeTempDir, sha256File, writeFileAtomic } from './safefs.ts';

export interface RunRequest {
  mode: 'run' | 'test';
  jobId: string;
  /** Base name of the default result file: `<resultBase ?? jobId>.result.json`. */
  resultBase?: string;
  configPath: string;
  recipe?: string;
  outputId?: string;
  inputs: { slot: string; path: string }[];
  outputDir?: string;
  outputName?: string;
  options?: Partial<Options>;
  hashInputs?: boolean;
  timeoutSec?: number;
  /** Explicit result path chosen by the caller (the only write allowed outside the output folder). */
  resultPath?: string;
  dryRun?: boolean;
  cancelFile?: string;
  /** A bare file argument: the input of the only slot of the recipe. */
  positionalInput?: string;
  /** A recipe given in line (the interface sends what is being edited) instead of one looked up in the configuration. */
  production?: ProductionSpec;
}

export interface ResultJson {
  contract: 1;
  jobId: string;
  status: Status;
  recipe: { id: string; digest: string } | null;
  inputs: { slot: string | null; path: string; sizeBytes: number; mtimeMs: number; sha256?: string }[];
  outputs: { name: string; path: string; kind: 'audio'; sizeBytes: number; sha256: string; durationMs: number }[];
  plan: { totalMs: number; delaysMs: number[] } | null;
  elapsedMs: number;
  warnings: Warning[];
  error: { code: string; message: string; params: Record<string, unknown>; retryable: boolean } | null;
  engine: { version: string; ffmpeg: string | null };
  /** Peak and loudness of the result, when they were measured (clip guard, loudness). */
  audio?: { integratedLufs: number | null; truePeakDb: number | null };
  dryRun?: boolean;
  command?: string[];
  /** Dry run only: what was measured and planned, for the interface's timeline. */
  preview?: {
    fgEndMs: number;
    items: PlanItem[];
    elements: { index: number; type: string; cutInMs: number; cutOutMs: number; durationMs: number }[];
  };
}

export interface Deps {
  createToolchain(ffmpegPath: string | null | undefined): MediaToolchain;
  createSources(config: ConfigSpec, baseDir: string): Map<string, PointSource>;
  log(message: string): void;
}

export interface RunOutcome {
  result: ResultJson;
  exitCode: number;
  /** Where the result file was written, if it was. */
  resultFile: string | null;
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

function findProduction(config: ConfigSpec, request: RunRequest): ProductionSpec {
  const all = config.productions;
  if (request.outputId !== undefined) {
    const matches = all.filter((p) => p.outputId === request.outputId);
    if (matches.length === 0) throw new ProducerError('RECIPE_NOT_FOUND', `No recipe has the output ID "${request.outputId}"`, { outputId: request.outputId });
    if (matches.length > 1) throw new ProducerError('RECIPE_AMBIGUOUS', `More than one recipe has the output ID "${request.outputId}"`, { outputId: request.outputId });
    return matches[0] as ProductionSpec;
  }
  const wanted = request.recipe ?? '';
  const byId = all.find((p) => p.id === wanted);
  if (byId) return byId;
  const byName = all.filter((p) => p.name === wanted);
  if (byName.length === 1) return byName[0] as ProductionSpec;
  if (byName.length > 1) throw new ProducerError('RECIPE_AMBIGUOUS', `More than one recipe is named "${wanted}": use its id`, { recipe: wanted });
  throw new ProducerError('RECIPE_NOT_FOUND', `No recipe with id or name "${wanted}"`, { recipe: wanted });
}

interface Fingerprint {
  slot: string | null;
  path: string;
  sizeBytes: number;
  mtimeMs: number;
  sha256?: string;
}

async function fingerprintOf(path: string, slot: string | null): Promise<Fingerprint> {
  let info;
  try {
    info = await stat(path);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') throw new ProducerError('INPUT_MISSING', `Input file not found: ${path}`, { path, slot });
    throw new ProducerError('INPUT_UNREADABLE', `Cannot read ${path}: ${(error as Error).message}`, { path, slot });
  }
  if (!info.isFile()) throw new ProducerError('INPUT_MISSING', `Not a file: ${path}`, { path, slot });
  try {
    await access(path, constants.R_OK);
  } catch {
    throw new ProducerError('INPUT_UNREADABLE', `Cannot read ${path}`, { path, slot });
  }
  return { slot, path, sizeBytes: info.size, mtimeMs: Math.round(info.mtimeMs) };
}

interface Resolved {
  production: ResolvedProduction;
  spec: ProductionSpec;
  fingerprints: Fingerprint[];
  warnings: Warning[];
}

async function resolveProduction(
  spec: ProductionSpec,
  request: RunRequest,
  configDir: string,
  sources: Map<string, PointSource>,
  toolchain: MediaToolchain,
  throwIfStopped: () => void,
): Promise<Resolved> {
  const options = withDefaults({ ...spec.options, ...request.options });
  const warnings: Warning[] = [];
  const fingerprints: Fingerprint[] = [];

  const slotNames = new Set(spec.elements.map((e) => e.slot).filter((s): s is string => s !== undefined));
  for (const input of request.inputs) {
    if (!slotNames.has(input.slot)) {
      throw new ProducerError('SLOT_UNKNOWN', `The recipe "${spec.id}" has no slot "${input.slot}"`, { slot: input.slot, slots: [...slotNames] });
    }
  }

  const elements: ResolvedElement[] = [];
  for (const [index, element] of spec.elements.entries()) {
    throwIfStopped();
    const override = element.slot === undefined ? undefined : request.inputs.find((i) => i.slot === element.slot);
    let fromSource: PointsResolution = {};
    if (element.ref) {
      const source = sources.get(element.ref.source);
      if (!source) throw new ProducerError('CONFIG_INVALID', `Element ${index} refers to an unknown adapter "${element.ref.source}"`, { adapter: element.ref.source });
      fromSource = await source.resolve(element.ref);
    }
    let mediaPath: string | undefined;
    if (override) mediaPath = resolve(override.path);
    else if (element.media !== undefined) mediaPath = isAbsolute(element.media) ? element.media : resolve(configDir, element.media);
    else mediaPath = fromSource.media;
    if (mediaPath === undefined) {
      throw element.slot !== undefined
        ? new ProducerError('SLOT_MISSING', `The slot "${element.slot}" has no file: pass --input ${element.slot}=<file>`, { slot: element.slot })
        : new ProducerError('CONFIG_INVALID', `Element ${index} has no media file`, { index });
    }
    fingerprints.push(await fingerprintOf(mediaPath, element.slot ?? null));
    const probe = await toolchain.probe(mediaPath);

    const gainDb = element.gainDb ?? 0;
    const underGainDb = element.underGainDb ?? options.underGainDb;
    let cutInMs = element.points?.cutInMs ?? fromSource.cutInMs ?? 0;
    const mixMs = element.points?.mixMs ?? fromSource.mixMs ?? null;
    let cutOutMs = element.points?.cutOutMs ?? fromSource.cutOutMs;

    if (element.type === 'vox') {
      const hasManual = cutOutMs !== undefined;
      const mode = element.points?.mode ?? (hasManual ? 'manual' : 'auto');
      if (mode === 'whole-file') {
        cutInMs = 0;
        cutOutMs = probe.durationMs;
      } else if (mode === 'auto') {
        const silence = await toolchain.detectSilence(mediaPath, options.silenceThresholdDb, options.silenceMinMs);
        if (silence.allSilent) {
          warnings.push({ code: 'VOX_SILENT', message: `The voice file ${basename(mediaPath)} is silent: the whole file is used`, params: { index } });
          cutInMs = 0;
          cutOutMs = probe.durationMs;
        } else {
          cutInMs = silence.leadingEndMs;
          cutOutMs = silence.trailingStartMs ?? probe.durationMs;
          const pad = element.points?.tailPadMs ?? 0;
          cutOutMs = Math.min(probe.durationMs, cutOutMs + pad);
          if (cutInMs > 0) {
            warnings.push({ code: 'VOX_LEADING_SILENCE_TRIMMED', message: `Leading silence of ${cutInMs} ms removed from the voice`, params: { index, ms: cutInMs } });
          }
        }
      }
      if (cutOutMs === undefined || cutOutMs <= cutInMs) {
        throw new ProducerError('INPUT_NOT_AUDIO', `The voice ${basename(mediaPath)} has no usable audio between its points`, { index, cutInMs, cutOutMs: cutOutMs ?? null });
      }
    } else if (element.type === 'bed') {
      cutInMs = 0;
      cutOutMs = 0;
    } else if (element.type === 'free') {
      // a free element plays whole unless points are typed; it never takes part in the hand-off chain
      cutOutMs = cutOutMs ?? probe.durationMs;
    } else if (cutOutMs === undefined && element.ref) {
      // an element found by its ID (Zenon) with no point typed and none given by the source: the whole file plays
      cutOutMs = probe.durationMs;
    } else if (cutOutMs === undefined) {
      throw new ProducerError('CONFIG_INVALID', `Element ${index} (${element.type}) has no CUT OUT`, { index });
    }

    elements.push({
      index,
      type: element.type,
      ...(element.slot !== undefined ? { slot: element.slot } : {}),
      mediaPath,
      gainDb,
      underGainDb,
      cutInMs,
      mixMs,
      cutOutMs: cutOutMs ?? 0,
      durationMs: probe.durationMs,
      loop: element.loop ?? false,
      offsetMs: element.offsetMs ?? 0,
      startsAt: element.startsAt ?? (element.type === 'free' ? 0 : 'first-vox'),
      endsAt: element.endsAt ?? 'last-vox',
    } satisfies ResolvedElement);
  }

  const production: ResolvedProduction = {
    id: spec.id,
    name: spec.name,
    ...(spec.outputId !== undefined ? { outputId: spec.outputId } : {}),
    options,
    sampleRate: spec.output?.sampleRate ?? 48000,
    channels: spec.output?.channels ?? 2,
    elements,
  };
  return { production, spec, fingerprints, warnings };
}

function emptyResult(request: RunRequest): ResultJson {
  return {
    contract: 1,
    jobId: request.jobId,
    status: 'ok',
    recipe: null,
    inputs: [],
    outputs: [],
    plan: null,
    elapsedMs: 0,
    warnings: [],
    error: null,
    engine: { version: VERSION, ffmpeg: null },
  };
}

/**
 * Runs a request and, for a real run (not a test render, not a dry run, not a stop by the user), keeps one line in the
 * history that the alerts read, whoever started it: the page, the automatic start or the command line.
 */
export async function runRequest(request: RunRequest, deps: Deps, external: AbortSignal): Promise<RunOutcome> {
  const outcome = await runRequestInner(request, deps, external);
  const result = outcome.result;
  if (request.mode === 'run' && !request.dryRun && result.status !== 'interrupted') {
    const id = result.recipe?.id ?? request.recipe ?? request.production?.id;
    if (id) {
      await recordRun(request.configPath, id, { at: new Date().toISOString(), ok: result.status === 'ok', error: result.error?.code ?? null, message: result.error ? result.error.message.split('\n')[0]?.slice(0, 300) ?? null : null, ...(result.outputs[0] ? { audioMs: result.outputs[0].durationMs } : {}) });
    }
  }
  return outcome;
}

async function runRequestInner(request: RunRequest, deps: Deps, external: AbortSignal): Promise<RunOutcome> {
  const startedAt = Date.now();
  const result = emptyResult(request);

  // Interruption: an external signal, or the cancel file appearing.
  const stop = new AbortController();
  const onExternal = (): void => stop.abort();
  if (external.aborted) stop.abort();
  else external.addEventListener('abort', onExternal, { once: true });
  // A cancel requested before the start is honoured too (and is testable on every system).
  if (request.cancelFile && existsSync(request.cancelFile)) stop.abort();
  const poll = request.cancelFile
    ? setInterval(() => {
        if (request.cancelFile && existsSync(request.cancelFile)) stop.abort();
      }, 250)
    : null;
  poll?.unref();
  const throwIfStopped = (): void => {
    if (stop.signal.aborted) throw new ProducerError('INTERRUPTED', 'Stopped before the end');
  };

  let outputDir: string | null = null;
  let tempDir: string | null = null;
  let releaseLock: (() => Promise<void>) | null = null;

  try {
    throwIfStopped();
    const loaded = await loadConfig(request.configPath);
    let spec: ProductionSpec;
    if (request.production) {
      const check = validateConfig({ schemaVersion: 1, productions: [request.production] });
      if (!check.config) throw new ProducerError('CONFIG_INVALID', `Invalid recipe:\n${describeProblems(check.problems)}`, { problems: check.problems });
      spec = request.production;
    } else {
      spec = findProduction(loaded.config, request);
    }
    result.recipe = { id: spec.id, digest: `sha256:${createHash('sha256').update(canonical(spec)).digest('hex')}` };

    const toolchain = deps.createToolchain(loaded.config.ffmpeg?.path);
    const info = await toolchain.info();
    // an ffmpeg older than 4.4 has no `amix normalize`: the same sum is made with amerge + pan
    const legacyMix = toolchain.supportsAmixNormalize ? !(await toolchain.supportsAmixNormalize()) : false;
    result.engine.ffmpeg = info.ffmpegVersion;
    const sources = deps.createSources(loaded.config, loaded.dir);

    // Where the output goes (validated before any work).
    let defaultPath = spec.output?.path ? (isAbsolute(spec.output.path) ? spec.output.path : resolve(loaded.dir, spec.output.path)) : null;
    // An item ID as the destination: the item must already exist, and its file (a .wav) is the one that is replaced.
    let replacesItem = false;
    const itemId = spec.output?.item?.trim();
    if (itemId) {
      const locator = [...sources.values()].find((source) => source.locate);
      if (!locator?.locate) {
        throw new ProducerError('OUTPUT_ITEM_SOURCE_MISSING', 'The output is an item ID, but no source that knows the items is set up', { item: itemId });
      }
      const found = await locator.locate(itemId);
      if (!found.exists) {
        throw new ProducerError('OUTPUT_ITEM_NOT_FOUND', `Item "${itemId}" has no file at ${found.path}: the item must already exist to be replaced`, { item: itemId });
      }
      if (extname(found.path).toLowerCase() !== '.wav') {
        throw new ProducerError('OUTPUT_ITEM_FORMAT', `Item "${itemId}" is a ${extname(found.path).slice(1).toUpperCase()} file: G-Producer writes WAV, so nothing was changed`, { item: itemId, extension: extname(found.path).slice(1) });
      }
      defaultPath = found.path;
      replacesItem = true;
    }
    const outputName = request.outputName ?? (defaultPath ? basename(defaultPath) : `${spec.id}.wav`);
    if (!isValidOutputName(outputName)) {
      throw new ProducerError('OUTPUT_NAME_INVALID', `"${outputName}" is not a plain .wav file name`, { outputName });
    }
    if (request.mode === 'test') {
      outputDir = await mkdtemp(join(tmpdir(), 'g-producer-test-'));
    } else if (request.outputDir !== undefined) {
      outputDir = resolve(request.outputDir);
    } else if (defaultPath) {
      outputDir = dirname(defaultPath);
    } else if (request.dryRun) {
      outputDir = '.';
    } else {
      throw new ProducerError('JOB_INVALID', 'No output folder: give outputDir (or --out-dir), or set output.path in the recipe', {});
    }
    if (!request.dryRun) {
      try {
        const info2 = await stat(outputDir);
        if (!info2.isDirectory()) throw new Error('not a folder');
      } catch {
        throw new ProducerError('OUTPUT_DIR_MISSING', `The output folder does not exist: ${outputDir}`, { outputDir });
      }
      try {
        await access(outputDir, constants.W_OK);
      } catch {
        throw new ProducerError('OUTPUT_DIR_NOT_WRITABLE', `The output folder is not writable: ${outputDir}`, { outputDir });
      }
    }

    if (request.positionalInput !== undefined) {
      const slots = spec.elements.map((e) => e.slot).filter((slot): slot is string => slot !== undefined);
      if (slots.length !== 1 || slots[0] === undefined) {
        throw new ProducerError('JOB_INVALID', `A bare file argument needs a recipe with exactly one slot (this one has ${slots.length}): use --input <slot>=<file>`, { slots });
      }
      request = { ...request, inputs: [...request.inputs, { slot: slots[0], path: request.positionalInput }] };
    }
    const resolved = await resolveProduction(spec, request, loaded.dir, sources, toolchain, throwIfStopped);
    result.inputs = resolved.fingerprints;
    result.warnings.push(...resolved.warnings);
    const plan: Plan = makePlan(resolved.production);
    result.warnings.push(...plan.warnings);
    result.plan = { totalMs: plan.totalMs, delaysMs: plan.foregroundDelaysMs };

    const finalPath = join(outputDir, outputName);
    if (resolved.production.elements.some((e) => resolve(e.mediaPath) === resolve(finalPath))) {
      throw new ProducerError('JOB_INVALID', 'The output file is one of the input files', { outputName });
    }

    if (request.dryRun) {
      result.dryRun = true;
      result.command = [info.ffmpegPath, ...buildFfmpegArgs(resolved.production, plan, { outputPath: finalPath, legacyMix })];
      result.preview = {
        fgEndMs: plan.fgEndMs,
        items: plan.items,
        elements: resolved.production.elements.map((e) => ({ index: e.index, type: e.type, cutInMs: e.cutInMs, cutOutMs: e.cutOutMs, durationMs: e.durationMs })),
      };
      return finish(result, 'ok', null, startedAt, outputDir, request, false);
    }

    throwIfStopped();
    await cleanStaleTemp(outputDir);
    releaseLock = await acquireLock(join(outputDir, `${outputName}.lock`));
    tempDir = await makeTempDir(outputDir, request.jobId);
    const options = resolved.production.options;
    const normalise = options.loudnessTargetLufs !== null;
    const tempOut = join(tempDir, normalise ? `mix-${outputName}` : outputName);
    // With a loudness pass the mix is written in float, so that the second pass is the only conversion.
    const args = buildFfmpegArgs(resolved.production, plan, { outputPath: tempOut, codec: normalise ? 'pcm_f32le' : 'pcm_s16le', legacyMix });
    deps.log(`render ${spec.id}: ${plan.totalMs} ms into ${tempOut}`);
    const renderOptions = {
      signal: stop.signal,
      timeoutMs: (request.timeoutSec ?? 600) * 1000,
      onProgress: (ms: number) => deps.log(`progress ${Math.min(100, Math.round((ms / plan.totalMs) * 100))}%`),
    };
    await toolchain.render(args, renderOptions);
    throwIfStopped();

    let rendered = tempOut;
    if (normalise && options.loudnessTargetLufs !== null) {
      const final = join(tempDir, outputName);
      const before = await toolchain.analyze(tempOut);
      let target: Parameters<typeof buildLoudnormArgs>[0]['target'] = null;
      if (before.truePeakDb === null) {
        result.warnings.push({ code: 'LOUDNESS_SKIPPED_SILENT', message: 'The result is silent: it was not normalised' });
      } else {
        const measure = await toolchain.measureLoudnorm(tempOut, options.loudnessTargetLufs, options.truePeakDb, options.loudnessRange);
        target = { lufs: options.loudnessTargetLufs, truePeakDb: options.truePeakDb, range: options.loudnessRange, measure };
        deps.log(`loudness: ${measure.inputI} LUFS measured, target ${options.loudnessTargetLufs}`);
      }
      throwIfStopped();
      await toolchain.render(buildLoudnormArgs({ inputPath: tempOut, outputPath: final, sampleRate: resolved.production.sampleRate, totalMs: plan.totalMs, target }), renderOptions);
      throwIfStopped();
      rendered = final;
    }

    // Peak and loudness of the result (the clip guard); reported, never hidden.
    if (options.guardClip !== 'off' || normalise) {
      const analysis = await toolchain.analyze(rendered);
      result.audio = analysis;
      const peak = analysis.truePeakDb;
      const limit = normalise ? options.truePeakDb + 0.5 : options.guardClip === 'limit' ? 0 : -0.1;
      if (peak !== null && peak > limit) {
        result.warnings.push({
          code: 'PEAK_TOO_HIGH',
          message: `The result peaks at ${peak} dBTP: it may distort`,
          params: { truePeakDb: peak, limitDb: limit },
        });
      }
    }

    // The output is checked before it is published.
    let outputProbe;
    try {
      outputProbe = await toolchain.probe(rendered);
    } catch {
      throw new ProducerError('RENDER_OUTPUT_INVALID', 'The rendered file cannot be read back', { outputName });
    }
    if (Math.abs(outputProbe.durationMs - plan.totalMs) > 2) {
      throw new ProducerError('RENDER_OUTPUT_INVALID', `The rendered file lasts ${outputProbe.durationMs} ms, expected ${plan.totalMs} ms`, {
        expectedMs: plan.totalMs,
        actualMs: outputProbe.durationMs,
      });
    }

    // Inputs must not have changed while rendering.
    for (const before of resolved.fingerprints) {
      const after = await fingerprintOf(before.path, before.slot).catch(() => null);
      if (!after || after.sizeBytes !== before.sizeBytes || after.mtimeMs !== before.mtimeMs) {
        throw new ProducerError('INPUT_CHANGED_DURING_RUN', `The file changed during the render: ${before.path}`, { path: before.path, slot: before.slot });
      }
    }
    if (request.hashInputs) {
      for (const fp of result.inputs) fp.sha256 = await sha256File(fp.path);
    }

    // The original of an item is kept next to it (not as .wav, so the archive never lists it) before it is replaced.
    if (replacesItem && request.mode !== 'test' && finalPath === defaultPath && existsSync(finalPath)) {
      const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*$/, '').replace('T', '-');
      await copyFile(finalPath, `${finalPath}.bak-${stamp}`);
    }
    await rename(rendered, finalPath);
    const info3 = await stat(finalPath);
    result.outputs.push({
      name: outputName,
      path: finalPath,
      kind: 'audio',
      sizeBytes: info3.size,
      sha256: await sha256File(finalPath),
      durationMs: outputProbe.durationMs,
    });
    return finish(result, 'ok', null, startedAt, outputDir, request, true);
  } catch (error) {
    let failure: ProducerError;
    if (error instanceof ProducerError) failure = error;
    else if (stop.signal.aborted) failure = new ProducerError('INTERRUPTED', 'Stopped before the end');
    else failure = new ProducerError('INTERNAL', `Unexpected error: ${(error as Error).stack ?? String(error)}`);
    return finish(result, failure.category, failure, startedAt, outputDir, request, true);
  } finally {
    if (poll) clearInterval(poll);
    external.removeEventListener('abort', onExternal);
    if (tempDir) await rm(tempDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => undefined);
    if (releaseLock) await releaseLock().catch(() => undefined);
  }
}

function finish(
  result: ResultJson,
  status: Status,
  error: ProducerError | null,
  startedAt: number,
  outputDir: string | null,
  request: RunRequest,
  writeResult: boolean,
): RunOutcome {
  result.status = status;
  result.elapsedMs = Date.now() - startedAt;
  if (error) {
    result.outputs = [];
    result.error = { code: error.code, message: error.message, params: error.params, retryable: error.retryable };
  }
  const target = request.resultPath ?? (writeResult && outputDir && request.mode === 'run' ? join(outputDir, `${request.resultBase ?? request.jobId}.result.json`) : null);
  return { result, exitCode: EXIT_CODES[status], resultFile: target && target !== '-' ? target : null };
}

/** Writes the result file atomically. Failure to write it never changes the exit code of the run. */
export async function writeResultFile(outcome: RunOutcome): Promise<void> {
  if (!outcome.resultFile) return;
  await writeFileAtomic(outcome.resultFile, `${JSON.stringify(outcome.result, null, 2)}\n`);
}
