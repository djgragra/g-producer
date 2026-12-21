// Validation of the configuration and of job files. Reports ALL problems, not the first (docs/ENGINE.md section 7).

import { ProducerError } from './errors.ts';
import { DEFAULT_OPTIONS, ELEMENT_TYPES } from './types.ts';
import type { ConfigSpec, ElementSpec, Options, ProductionSpec } from './types.ts';

export interface Problem {
  level: 'error' | 'warning';
  path: string;
  message: string;
}

type Obj = Record<string, unknown>;

function isObj(value: unknown): value is Obj {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const SECRET_KEY = /(password|passwd|secret|token|apikey|api_key|privatekey|private_key)/i;

/** Fields whose name looks like a secret are rejected, unless they hold the NAME of an environment variable. */
function scanSecrets(value: unknown, path: string, problems: Problem[]): void {
  if (Array.isArray(value)) {
    value.forEach((item, i) => scanSecrets(item, `${path}[${i}]`, problems));
  } else if (isObj(value)) {
    for (const [key, inner] of Object.entries(value)) {
      if (SECRET_KEY.test(key) && !/Env$/.test(key)) {
        problems.push({
          level: 'error',
          path: `${path}.${key}`,
          message: `Field "${key}" looks like a secret. Secrets never go in a configuration file: use a field ending in "Env" that names an environment variable.`,
        });
      }
      scanSecrets(inner, `${path}.${key}`, problems);
    }
  }
}

function checkKeys(obj: Obj, allowed: readonly string[], path: string, problems: Problem[]): void {
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) problems.push({ level: 'error', path: `${path}.${key}`, message: `Unknown field "${key}"` });
  }
}

function intIn(value: unknown, min: number, max: number, path: string, problems: Problem[]): boolean {
  if (typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max) return true;
  problems.push({ level: 'error', path, message: `Must be an integer between ${min} and ${max}` });
  return false;
}

function numIn(value: unknown, min: number, max: number, path: string, problems: Problem[]): boolean {
  if (typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max) return true;
  problems.push({ level: 'error', path, message: `Must be a number between ${min} and ${max}` });
  return false;
}

function str(value: unknown, path: string, problems: Problem[], pattern?: RegExp): value is string {
  if (typeof value === 'string' && value !== '' && (!pattern || pattern.test(value))) return true;
  problems.push({
    level: 'error',
    path,
    message: pattern ? `Must be a non-empty string matching ${pattern}` : 'Must be a non-empty string',
  });
  return false;
}

const ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;
const SLOT_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;
export const OPTION_KEYS = Object.keys(DEFAULT_OPTIONS);

export function validateOptions(raw: unknown, path: string, problems: Problem[]): Partial<Options> {
  if (!isObj(raw)) {
    problems.push({ level: 'error', path, message: 'Must be an object' });
    return {};
  }
  checkKeys(raw, OPTION_KEYS, path, problems);
  const out: Record<string, unknown> = {};
  const rules: Record<string, [number, number, boolean]> = {
    endGapMs: [0, 60000, true],
    fadeOutMs: [0, 60000, true],
    duckRampMs: [0, 60000, true],
    underGainDb: [-60, 0, false],
    silenceThresholdDb: [-120, 0, false],
    silenceMinMs: [1, 60000, true],
    crossfadeMs: [0, 10000, true],
    duckHoldMs: [0, 60000, true],
    openingCrossfadeMs: [0, 10000, true],
    truePeakDb: [-9, 0, false],
    loudnessRange: [1, 20, false],
  };
  for (const key of OPTION_KEYS) {
    if (!(key in raw)) continue;
    const value = raw[key];
    const where = `${path}.${key}`;
    if (key === 'applyCutIn') {
      if (typeof value === 'boolean') out[key] = value;
      else problems.push({ level: 'error', path: where, message: 'Must be true or false' });
    } else if (key === 'anchor') {
      if (value === 'cutOut' || value === 'mix') out[key] = value;
      else problems.push({ level: 'error', path: where, message: 'Must be cutOut or mix' });
    } else if (key === 'guardClip') {
      if (value === 'off' || value === 'warn' || value === 'limit') out[key] = value;
      else problems.push({ level: 'error', path: where, message: 'Must be off, warn or limit' });
    } else if (key === 'loudnessTargetLufs') {
      if (value === null || numIn(value, -50, 0, where, problems)) out[key] = value;
    } else {
      const [min, max, integer] = rules[key] as [number, number, boolean];
      const ok = integer ? intIn(value, min, max, where, problems) : numIn(value, min, max, where, problems);
      if (ok) out[key] = value;
    }
  }
  return out as Partial<Options>;
}

function validateElement(raw: unknown, path: string, problems: Problem[]): ElementSpec | null {
  if (!isObj(raw)) {
    problems.push({ level: 'error', path, message: 'Must be an object' });
    return null;
  }
  checkKeys(raw, ['type', 'slot', 'media', 'gainDb', 'underGainDb', 'points', 'ref', 'startsAt', 'endsAt', 'loop', 'offsetMs'], path, problems);
  const type = raw.type;
  if (typeof type !== 'string' || !(ELEMENT_TYPES as readonly string[]).includes(type)) {
    problems.push({ level: 'error', path: `${path}.type`, message: `Must be one of ${ELEMENT_TYPES.join(', ')}` });
    return null;
  }
  if ('slot' in raw) str(raw.slot, `${path}.slot`, problems, SLOT_PATTERN);
  if ('media' in raw) str(raw.media, `${path}.media`, problems);
  if ('gainDb' in raw) numIn(raw.gainDb, -60, 12, `${path}.gainDb`, problems);
  if ('underGainDb' in raw) numIn(raw.underGainDb, -60, 0, `${path}.underGainDb`, problems);

  let hasManualPoint = false;
  if ('points' in raw) {
    const points = raw.points;
    if (!isObj(points)) {
      problems.push({ level: 'error', path: `${path}.points`, message: 'Must be an object' });
    } else {
      checkKeys(points, ['cutInMs', 'mixMs', 'cutOutMs', 'mode', 'tailPadMs'], `${path}.points`, problems);
      for (const key of ['cutInMs', 'mixMs', 'cutOutMs', 'tailPadMs']) {
        if (key in points) {
          intIn(points[key], 0, 86_400_000, `${path}.points.${key}`, problems);
          if (key !== 'tailPadMs') hasManualPoint = true;
        }
      }
      if ('mode' in points && !['auto', 'whole-file', 'manual'].includes(String(points.mode))) {
        problems.push({ level: 'error', path: `${path}.points.mode`, message: 'Must be auto, whole-file or manual' });
      }
      if (type !== 'vox' && 'mode' in points) {
        problems.push({ level: 'error', path: `${path}.points.mode`, message: 'Only a vox element has a points mode' });
      }
    }
  }
  if ('ref' in raw) {
    const ref = raw.ref;
    if (!isObj(ref)) {
      problems.push({ level: 'error', path: `${path}.ref`, message: 'Must be an object' });
    } else {
      checkKeys(ref, ['source', 'item'], `${path}.ref`, problems);
      str(ref.source, `${path}.ref.source`, problems);
      str(ref.item, `${path}.ref.item`, problems);
    }
  }
  if ('offsetMs' in raw) {
    if (type !== 'element') problems.push({ level: 'error', path: `${path}.offsetMs`, message: 'Only an element can be moved with offsetMs' });
    else intIn(raw.offsetMs, -3_600_000, 3_600_000, `${path}.offsetMs`, problems);
  }
  if (type === 'free') {
    if ('startsAt' in raw) intIn(raw.startsAt, 0, 86_400_000, `${path}.startsAt`, problems);
    for (const key of ['endsAt', 'loop']) {
      if (key in raw) problems.push({ level: 'error', path: `${path}.${key}`, message: 'Only a bed element has this field' });
    }
  } else if (type === 'bed') {
    if ('startsAt' in raw && raw.startsAt !== 'first-vox') intIn(raw.startsAt, 0, 86_400_000, `${path}.startsAt`, problems);
    if ('endsAt' in raw && !['last-vox', 'foreground-end'].includes(String(raw.endsAt))) {
      problems.push({ level: 'error', path: `${path}.endsAt`, message: 'Must be last-vox or foreground-end' });
    }
    if ('loop' in raw && typeof raw.loop !== 'boolean') {
      problems.push({ level: 'error', path: `${path}.loop`, message: 'Must be true or false' });
    }
  } else {
    for (const key of ['startsAt', 'endsAt', 'loop']) {
      if (key in raw) problems.push({ level: 'error', path: `${path}.${key}`, message: 'Only a bed or free element has this field' });
    }
  }
  if (type === 'bed' && 'points' in raw) {
    problems.push({ level: 'warning', path: `${path}.points`, message: 'A bed has no points; they are ignored' });
  }
  // Points that cannot be found anywhere else must be typed in: CUT OUT is the hand-off point.
  const needsCutOut = type === 'element' || type === 'opening-bed';
  const hasCutOut = isObj(raw.points) && 'cutOutMs' in raw.points;
  if (needsCutOut && !('ref' in raw) && !hasCutOut) {
    problems.push({ level: 'error', path: `${path}.points.cutOutMs`, message: `A ${type} element needs a CUT OUT (points.cutOutMs) or a ref` });
  }
  if (type === 'vox' && isObj(raw.points) && raw.points.mode === 'manual' && !hasCutOut && !('ref' in raw)) {
    problems.push({ level: 'error', path: `${path}.points.cutOutMs`, message: 'A manual vox needs points.cutOutMs' });
  }
  if (!('media' in raw) && !('slot' in raw) && !('ref' in raw)) {
    problems.push({ level: 'error', path, message: 'An element needs a media file, a slot or a ref' });
  }
  return raw as unknown as ElementSpec;
}

function validateTrigger(raw: unknown, path: string, slots: Set<string>, problems: Problem[]): void {
  if (!isObj(raw)) {
    problems.push({ level: 'error', path, message: 'Must be an object' });
    return;
  }
  checkKeys(raw, ['watch', 'start', 'settleSeconds'], path, problems);
  const watch = raw.watch;
  let count = 0;
  if (!Array.isArray(watch) || watch.length === 0 || watch.length > 20) {
    problems.push({ level: 'error', path: `${path}.watch`, message: 'Must be a list of 1 to 20 files' });
  } else {
    count = watch.length;
    watch.forEach((item: unknown, i: number) => {
      const where = `${path}.watch[${i}]`;
      if (!isObj(item)) {
        problems.push({ level: 'error', path: where, message: 'Must be an object' });
        return;
      }
      checkKeys(item, ['path', 'slot'], where, problems);
      str(item.path, `${where}.path`, problems);
      if ('slot' in item && (typeof item.slot !== 'string' || !slots.has(item.slot))) {
        problems.push({ level: 'error', path: `${where}.slot`, message: 'Must be the name of a slot of this recipe' });
      }
    });
  }
  if ('start' in raw && raw.start !== 'any' && raw.start !== 'all') {
    if (!intIn(raw.start, 1, Math.max(1, count), `${path}.start`, problems)) return;
  }
  if ('settleSeconds' in raw) intIn(raw.settleSeconds, 1, 3600, `${path}.settleSeconds`, problems);
}

function validateProduction(raw: unknown, path: string, problems: Problem[]): ProductionSpec | null {
  if (!isObj(raw)) {
    problems.push({ level: 'error', path, message: 'Must be an object' });
    return null;
  }
  checkKeys(raw, ['id', 'name', 'outputId', 'output', 'category', 'expect', 'elements', 'options', 'trigger', 'extensions'], path, problems);
  str(raw.id, `${path}.id`, problems, ID_PATTERN);
  str(raw.name, `${path}.name`, problems);
  if ('outputId' in raw) str(raw.outputId, `${path}.outputId`, problems);
  if ('expect' in raw) {
    const e = raw.expect;
    if (!isObj(e)) problems.push({ level: 'error', path: `${path}.expect`, message: 'Must be an object' });
    else {
      checkKeys(e, ['every', 'unit'], `${path}.expect`, problems);
      if (typeof e.every !== 'number' || !Number.isInteger(e.every) || e.every < 1 || e.every > 999) problems.push({ level: 'error', path: `${path}.expect.every`, message: 'A whole number from 1 to 999' });
      if (e.unit !== 'hours' && e.unit !== 'days' && e.unit !== 'weeks') problems.push({ level: 'error', path: `${path}.expect.unit`, message: 'hours, days or weeks' });
    }
  }
  if ('category' in raw && typeof raw.category === 'string' && raw.category.length > 60) problems.push({ level: 'error', path: `${path}.category`, message: 'At most 60 characters' });
  else if ('category' in raw && typeof raw.category !== 'string') problems.push({ level: 'error', path: `${path}.category`, message: 'Must be text' });
  if ('output' in raw) {
    const out = raw.output;
    if (!isObj(out)) {
      problems.push({ level: 'error', path: `${path}.output`, message: 'Must be an object' });
    } else {
      checkKeys(out, ['path', 'item', 'sampleRate', 'channels'], `${path}.output`, problems);
      if ('path' in out) str(out.path, `${path}.output.path`, problems);
      if ('item' in out) str(out.item, `${path}.output.item`, problems);
      if ('sampleRate' in out) intIn(out.sampleRate, 8000, 192000, `${path}.output.sampleRate`, problems);
      if ('channels' in out && out.channels !== 1 && out.channels !== 2) {
        problems.push({ level: 'error', path: `${path}.output.channels`, message: 'Must be 1 or 2' });
      }
    }
  }
  if ('options' in raw) validateOptions(raw.options, `${path}.options`, problems);
  if ('extensions' in raw && !isObj(raw.extensions)) {
    problems.push({ level: 'error', path: `${path}.extensions`, message: 'Must be an object' });
  }
  const elements = raw.elements;
  if (!Array.isArray(elements) || elements.length === 0) {
    problems.push({ level: 'error', path: `${path}.elements`, message: 'Must be a non-empty list' });
    return raw as unknown as ProductionSpec;
  }
  if (elements.length > 8) {
    problems.push({ level: 'warning', path: `${path}.elements`, message: 'More than 8 elements: check that this is intended' });
  }
  const slots = new Set<string>();
  const types: string[] = [];
  elements.forEach((element, i) => {
    const valid = validateElement(element, `${path}.elements[${i}]`, problems);
    if (valid) {
      types.push(valid.type);
      if (valid.slot !== undefined) {
        if (slots.has(valid.slot)) problems.push({ level: 'error', path: `${path}.elements[${i}].slot`, message: `Slot "${valid.slot}" is used twice` });
        slots.add(valid.slot);
      }
    }
  });
  if ('trigger' in raw) validateTrigger(raw.trigger, `${path}.trigger`, slots, problems);
  if (types.length > 0 && types.every((t) => t === 'bed' || t === 'free')) {
    problems.push({ level: 'error', path: `${path}.elements`, message: 'A production needs at least one element that is not a bed' });
  }
  if (types.includes('bed') && !types.includes('vox')) {
    problems.push({ level: 'error', path: `${path}.elements`, message: 'A bed needs at least one vox element to play under' });
  }
  return raw as unknown as ProductionSpec;
}

export function validateConfig(raw: unknown): { config: ConfigSpec | null; problems: Problem[] } {
  const problems: Problem[] = [];
  scanSecrets(raw, '$', problems);
  if (!isObj(raw)) {
    problems.push({ level: 'error', path: '$', message: 'The configuration must be a JSON object' });
    return { config: null, problems };
  }
  checkKeys(raw, ['schemaVersion', 'ffmpeg', 'adapters', 'settings', 'productions'], '$', problems);
  if (raw.schemaVersion !== 1) problems.push({ level: 'error', path: '$.schemaVersion', message: 'Must be 1' });
  if ('ffmpeg' in raw) {
    const ff = raw.ffmpeg;
    if (!isObj(ff)) problems.push({ level: 'error', path: '$.ffmpeg', message: 'Must be an object' });
    else {
      checkKeys(ff, ['path'], '$.ffmpeg', problems);
      if ('path' in ff && ff.path !== null) str(ff.path, '$.ffmpeg.path', problems);
    }
  }
  if ('adapters' in raw) {
    if (!Array.isArray(raw.adapters)) problems.push({ level: 'error', path: '$.adapters', message: 'Must be a list' });
    else {
      const names = new Set<string>();
      raw.adapters.forEach((adapter: unknown, i: number) => {
        const path = `$.adapters[${i}]`;
        if (!isObj(adapter)) {
          problems.push({ level: 'error', path, message: 'Must be an object' });
          return;
        }
        checkKeys(adapter, ['type', 'name', 'options'], path, problems);
        str(adapter.type, `${path}.type`, problems);
        if (str(adapter.name, `${path}.name`, problems, ID_PATTERN)) {
          if (names.has(adapter.name)) problems.push({ level: 'error', path: `${path}.name`, message: `Adapter name "${adapter.name}" is used twice` });
          names.add(adapter.name);
        }
        if ('options' in adapter && !isObj(adapter.options)) problems.push({ level: 'error', path: `${path}.options`, message: 'Must be an object' });
      });
    }
  }
  if ('settings' in raw) {
    const settings = raw.settings;
    if (!isObj(settings)) problems.push({ level: 'error', path: '$.settings', message: 'Must be an object' });
    else {
      checkKeys(settings, ['categoryColors'], '$.settings', problems);
      const colors = settings.categoryColors;
      if (colors !== undefined && !isObj(colors)) problems.push({ level: 'error', path: '$.settings.categoryColors', message: 'Must be an object' });
      else if (isObj(colors)) {
        for (const [name, value] of Object.entries(colors)) {
          if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) problems.push({ level: 'warning', path: `$.settings.categoryColors.${name}`, message: 'Not #rrggbb: ignored' });
        }
      }
    }
  }
  if (!Array.isArray(raw.productions)) {
    problems.push({ level: 'error', path: '$.productions', message: 'Must be a list' });
  } else {
    const ids = new Set<string>();
    raw.productions.forEach((production: unknown, i: number) => {
      const valid = validateProduction(production, `$.productions[${i}]`, problems);
      if (valid && typeof valid.id === 'string') {
        if (ids.has(valid.id)) problems.push({ level: 'error', path: `$.productions[${i}].id`, message: `Production id "${valid.id}" is used twice` });
        ids.add(valid.id);
      }
    });
  }
  const hasError = problems.some((p) => p.level === 'error');
  return { config: hasError ? null : (raw as unknown as ConfigSpec), problems };
}

export function describeProblems(problems: Problem[]): string {
  return problems.map((p) => `${p.level === 'error' ? 'error' : 'warning'} ${p.path}: ${p.message}`).join('\n');
}

// ---- job file --------------------------------------------------------------------------------------------

export interface Job {
  contract: 1;
  jobId: string;
  recipe: string;
  inputs: { slot: string; path: string }[];
  outputDir: string;
  outputName?: string;
  params?: { options?: Partial<Options>; hashInputs?: boolean };
  config?: string;
  timeoutSec?: number;
}

export function validateJob(raw: unknown): Job {
  const problems: Problem[] = [];
  if (!isObj(raw)) throw new ProducerError('JOB_INVALID', 'The job file must contain a JSON object');
  if (typeof raw.contract === 'number' && raw.contract > 1) {
    throw new ProducerError('JOB_CONTRACT_UNSUPPORTED', `Contract version ${raw.contract} is not supported (this program speaks 1)`, {
      contract: raw.contract,
    });
  }
  checkKeys(raw, ['contract', 'jobId', 'recipe', 'inputs', 'outputDir', 'outputName', 'params', 'config', 'timeoutSec'], '$', problems);
  if (raw.contract !== 1) problems.push({ level: 'error', path: '$.contract', message: 'Must be 1' });
  str(raw.jobId, '$.jobId', problems, ID_PATTERN);
  str(raw.recipe, '$.recipe', problems);
  str(raw.outputDir, '$.outputDir', problems);
  if ('outputName' in raw) str(raw.outputName, '$.outputName', problems);
  if ('config' in raw) str(raw.config, '$.config', problems);
  if ('timeoutSec' in raw) intIn(raw.timeoutSec, 1, 86_400, '$.timeoutSec', problems);
  if (!Array.isArray(raw.inputs)) {
    problems.push({ level: 'error', path: '$.inputs', message: 'Must be a list' });
  } else {
    raw.inputs.forEach((input: unknown, i: number) => {
      const path = `$.inputs[${i}]`;
      if (!isObj(input)) {
        problems.push({ level: 'error', path, message: 'Must be an object' });
        return;
      }
      checkKeys(input, ['slot', 'path'], path, problems);
      str(input.slot, `${path}.slot`, problems, SLOT_PATTERN);
      str(input.path, `${path}.path`, problems);
    });
  }
  if ('params' in raw) {
    const params = raw.params;
    if (!isObj(params)) problems.push({ level: 'error', path: '$.params', message: 'Must be an object' });
    else {
      checkKeys(params, ['options', 'hashInputs'], '$.params', problems);
      if ('options' in params) validateOptions(params.options, '$.params.options', problems);
      if ('hashInputs' in params && typeof params.hashInputs !== 'boolean') {
        problems.push({ level: 'error', path: '$.params.hashInputs', message: 'Must be true or false' });
      }
    }
  }
  scanSecrets(raw, '$', problems);
  if (problems.some((p) => p.level === 'error')) {
    throw new ProducerError('JOB_INVALID', `Invalid job:\n${describeProblems(problems)}`, { problems });
  }
  return raw as unknown as Job;
}

/** A plain file name ending in .wav: no separators, no drive, no control characters. */
export function isValidOutputName(name: string): boolean {
  return /^[^\\/:*?"<>|\u0000-\u001f]+\.wav$/i.test(name) && name !== '.wav' && !name.startsWith('.');
}

export function withDefaults(partial: Partial<Options> | undefined): Options {
  return { ...DEFAULT_OPTIONS, ...(partial ?? {}) };
}
