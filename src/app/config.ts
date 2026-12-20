// Loads and validates the configuration file (the store of recipes).

import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { ProducerError } from '../core/errors.ts';
import type { ConfigSpec } from '../core/types.ts';
import { describeProblems, validateConfig } from '../core/validate.ts';
import type { Problem } from '../core/validate.ts';

export interface LoadedConfig {
  config: ConfigSpec;
  path: string;
  dir: string;
  warnings: Problem[];
}

export async function loadConfig(path: string): Promise<LoadedConfig> {
  const absolute = resolve(path);
  let text: string;
  try {
    text = await readFile(absolute, 'utf8');
  } catch (error) {
    throw new ProducerError('CONFIG_INVALID', `Cannot read the configuration ${absolute}: ${(error as Error).message}`, { path: absolute });
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new ProducerError('CONFIG_INVALID', `The configuration ${absolute} is not valid JSON: ${(error as Error).message}`, { path: absolute });
  }
  const { config, problems } = validateConfig(raw);
  if (!config) {
    throw new ProducerError('CONFIG_INVALID', `Invalid configuration ${absolute}:\n${describeProblems(problems)}`, { path: absolute, problems });
  }
  return { config, path: absolute, dir: dirname(absolute), warnings: problems.filter((p) => p.level === 'warning') };
}
