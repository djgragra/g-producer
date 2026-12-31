// The desktop app can be pointed at a configuration file by its shortcut, as the station tool it replaces is.

import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { configFromArgs } from '../src/desktop/args.ts';

const cwd = resolve('/shared/apps/G-Producer');

test('the four ways of naming the file are understood, relative names start from the working folder', () => {
  const expected = resolve(cwd, 'config.json');
  assert.equal(configFromArgs(['G-Producer.exe', '/config=config.json'], cwd), expected);
  assert.equal(configFromArgs(['G-Producer.exe', '--config=config.json'], cwd), expected);
  assert.equal(configFromArgs(['G-Producer.exe', '--config', 'config.json'], cwd), expected);
  assert.equal(configFromArgs(['G-Producer.exe', '/CONFIG', 'config.json'], cwd), expected);
  assert.equal(configFromArgs(['G-Producer.exe', '/config="config.json"'], cwd), expected);
});

test('an absolute name stays as it is; no name, an empty one or other arguments give null', () => {
  const abs = resolve('/data/shows.json');
  assert.equal(configFromArgs(['x', `--config=${abs}`], cwd), abs);
  assert.equal(configFromArgs(['G-Producer.exe'], cwd), null);
  assert.equal(configFromArgs(['G-Producer.exe', '--hidden'], cwd), null);
  assert.equal(configFromArgs(['G-Producer.exe', '--config='], cwd), null);
  assert.equal(configFromArgs(['G-Producer.exe', '--config'], cwd), null);
  assert.equal(configFromArgs(['G-Producer.exe', '--configuration=x'], cwd), null);
});
