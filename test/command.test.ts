// The line given to a downloader, and the arguments by which the installed app answers it.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { headlessArgs } from '../src/desktop/args.ts';
import { runCommand } from '../web/command.js';

const spec = { program: ['\\\\demo server\\app\\G-Producer.exe'], config: '\\\\demo server\\a b\\config.json', recipe: 'news-full', slots: ['voice'] };

test('the downloader line starts G-Producer on the show, with the placeholder for the new file', () => {
  assert.equal(runCommand(spec, 'cmd'), '"\\\\demo server\\app\\G-Producer.exe" run --config "\\\\demo server\\a b\\config.json" --recipe news-full --input voice="{filepath}"');
  assert.ok(runCommand(spec, 'powershell').startsWith("& '\\\\demo server"));
  assert.ok(runCommand({ ...spec, program: ['/opt/g'], config: "/a/o'k.json" }, 'posix').includes("'/a/o'\\''k.json'"));
});

test('without a changing file there is no --input; extra files are left to fill in', () => {
  assert.ok(!runCommand({ ...spec, slots: [] }, 'cmd').includes('--input'));
  assert.match(runCommand({ ...spec, slots: ['voice', 'voice2'] }, 'cmd'), /voice="\{filepath\}" --input voice2="<file 2>"$/);
});

test('the installed app recognises a headless command, and only that', () => {
  assert.deepEqual(headlessArgs(['G-Producer.exe', 'run', '--recipe', 'x']), ['run', '--recipe', 'x']);
  assert.deepEqual(headlessArgs(['electron', '.', 'list', '--config', 'c.json']), ['list', '--config', 'c.json']);
  assert.equal(headlessArgs(['G-Producer.exe']), null);
  assert.equal(headlessArgs(['G-Producer.exe', '--hidden']), null);
  assert.equal(headlessArgs(['G-Producer.exe', '/config=run']), null);
});
