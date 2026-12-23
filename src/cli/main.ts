// The command line (docs/CLI-CONTRACT.md). Headless: no window, no prompt, stdin never read.

import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { loadConfig } from '../app/config.ts';
import { runRequest, writeResultFile } from '../app/run.ts';
import type { ResultJson, RunRequest } from '../app/run.ts';
import { formatCommand } from '../core/command.ts';
import type { ShellKind } from '../core/command.ts';
import { EXIT_CODES, ProducerError } from '../core/errors.ts';
import { validateJob } from '../core/validate.ts';
import { createDeps } from '../compose.ts';
import { ZenonDbStore } from '../server/zenon-db-store.ts';
import { checkCapabilities, FfmpegToolchain, missingFeatures, OPTIONAL_FEATURES } from '../ffmpeg/toolchain.ts';
import { Watcher } from '../app/watcher.ts';
import { AlertService } from '../app/alerts.ts';
import { realDeps } from '../app/notify.ts';
import { NotificationStore } from '../app/notify-settings.ts';
import { startServer } from '../server/server.ts';
import type { Sealer } from '../app/secrets.ts';
import { APP_MESSAGES, appLanguage, defaultConfigPath, ensureConfig, fill, openInBrowser } from './app-mode.ts';
import { CONTRACT_VERSIONS, VERSION } from '../version.ts';

const VALUE_FLAGS = new Set(['port', 'host', 'job', 'config', 'recipe', 'id', 'input', 'out-dir', 'out-name', 'result', 'cancel-file', 'shell', 'timeout']);
const BOOL_FLAGS = new Set(['no-watch', 'no-open', 'dry-run', 'json', 'verbose', 'log-json', 'help', 'version', 'hash-inputs']);

interface Parsed {
  command: string | null;
  values: Map<string, string[]>;
  flags: Set<string>;
  positional: string[];
}

function parseArgs(argv: string[]): Parsed {
  const parsed: Parsed = { command: null, values: new Map(), flags: new Set(), positional: [] };
  let index = 0;
  const first = argv[0];
  if (first !== undefined && !first.startsWith('-')) {
    parsed.command = first;
    index = 1;
  }
  for (; index < argv.length; index++) {
    const arg = argv[index] as string;
    if (arg === '-v') {
      parsed.flags.add('verbose');
    } else if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      const name = eq >= 0 ? arg.slice(2, eq) : arg.slice(2);
      if (BOOL_FLAGS.has(name)) {
        parsed.flags.add(name);
      } else if (VALUE_FLAGS.has(name)) {
        const value: string | undefined = eq >= 0 ? arg.slice(eq + 1) : argv[++index];
        if (value === undefined) throw new ProducerError('JOB_INVALID', `Option --${name} needs a value`);
        parsed.values.set(name, [...(parsed.values.get(name) ?? []), value]);
      } else {
        throw new ProducerError('JOB_INVALID', `Unknown option ${arg}`);
      }
    } else {
      parsed.positional.push(arg);
    }
  }
  return parsed;
}

const HELP = `g-producer ${VERSION}: assembles audio elements into one WAV file.

Job mode (for programs that launch it):
  g-producer run --job <job.json> [--result <file|->] [--config <file>] [--cancel-file <path>]

Simple mode:
  g-producer run --config <file> (--recipe <id|name> | --id <outputId>) [--input <slot>=<file> ...] [<file>]
                 [--out-dir <dir>] [--out-name <name.wav>] [--result <file|->] [--timeout <s>] [--dry-run]

Other commands:
  g-producer test      --config <file> (--recipe <x> | --id <x>) [--input <slot>=<file> ...]
  g-producer print-cmd --config <file> (--recipe <x> | --id <x>) [--input ...] [--shell posix|cmd|powershell]
  g-producer validate  --job <job.json> | --config <file>
  g-producer list      --config <file>
  g-producer serve     --config <file> [--port <n>]       the web interface, on this machine only
  g-producer app       [--config <file>] [--port <n>] [--no-open]
                       the same, for people: keeps the shows in your user folder and opens the page in your browser.
                       Running g-producer with nothing else in a terminal (or a double click) does this.
  g-producer watch     --config <file>                    starts shows by themselves when their watched files are updated
                       (no window; for a station PC or a service). serve and app do it too unless --no-watch.
  g-producer doctor    [--config <file>] [--json]
  g-producer --version [--json]

Options: -v (details on stderr), --log-json, --hash-inputs.  Exit codes: 0 ok, 10 input, 20 render,
30 environment, 40 adapter, 50 interrupted, 1 internal.  Contract: docs/CLI-CONTRACT.md`;

const stamp = (): string => new Date().toISOString().replace('T', ' ').slice(0, 19);
const stamped = (message: string): void => {
  process.stderr.write(`${stamp()} ${message}\n`);
};

function one(parsed: Parsed, name: string): string | undefined {
  return parsed.values.get(name)?.[0];
}

function parseInputs(parsed: Parsed): { slot: string; path: string }[] {
  return (parsed.values.get('input') ?? []).map((value) => {
    const eq = value.indexOf('=');
    if (eq <= 0 || eq === value.length - 1) throw new ProducerError('JOB_INVALID', `--input needs <slot>=<file>, got "${value}"`);
    return { slot: value.slice(0, eq), path: value.slice(eq + 1) };
  });
}

function makeLogger(parsed: Parsed): (message: string) => void {
  const verbose = parsed.flags.has('verbose');
  const json = parsed.flags.has('log-json');
  return (message) => {
    if (!verbose && !json) return;
    process.stderr.write(json ? `${JSON.stringify({ level: 'info', msg: message })}\n` : `${message}\n`);
  };
}

async function output(text: string): Promise<void> {
  await new Promise<void>((done) => process.stdout.write(text, () => done()));
}

async function emit(parsed: Parsed, outcome: Awaited<ReturnType<typeof runRequest>>): Promise<number> {
  const result: ResultJson = outcome.result;
  if (outcome.resultFile) {
    try {
      await writeResultFile(outcome);
    } catch (error) {
      process.stderr.write(`warning: cannot write the result file ${outcome.resultFile}: ${(error as Error).message}\n`);
    }
  }
  const toStdout = one(parsed, 'result') === '-';
  if (toStdout) await output(`${JSON.stringify(result, null, 2)}\n`);
  if (result.error) process.stderr.write(`error ${result.error.code}: ${result.error.message}\n`);
  for (const warning of result.warnings) process.stderr.write(`warning ${warning.code}: ${warning.message}\n`);
  return outcome.exitCode;
}

/** `sealer`: given by the desktop app, so that a headless run reads the passwords sealed there (Zenon Media database). */
export async function main(argv: string[], options: { sealer?: Sealer } = {}): Promise<void> {
  // A reader that closes the pipe early (`| head`) is not an error of ours.
  for (const stream of [process.stdout, process.stderr]) {
    stream.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code !== 'EPIPE') throw error;
    });
  }
  const stop = new AbortController();
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGBREAK'] as const) {
    process.on(signal, () => stop.abort());
  }
  try {
    process.exitCode = await dispatch(argv, stop.signal, options.sealer ?? null);
  } catch (error) {
    const failure = error instanceof ProducerError ? error : new ProducerError('INTERNAL', `Unexpected error: ${(error as Error).stack ?? String(error)}`);
    process.stderr.write(`error ${failure.code}: ${failure.message}\n`);
    process.exitCode = EXIT_CODES[failure.category];
  }
}

async function dispatch(argv: string[], signal: AbortSignal, sealer: Sealer | null): Promise<number> {
  const parsed = parseArgs(argv);
  const log = makeLogger(parsed);

  if (parsed.flags.has('version') || parsed.command === 'version') {
    await output(parsed.flags.has('json') ? `${JSON.stringify({ engine: VERSION, contracts: CONTRACT_VERSIONS })}\n` : `${VERSION}\n`);
    return 0;
  }
  // A double click (or a bare `g-producer` in a terminal) opens the interface. Without a console (a service, a pipe) a bare
  // call still prints the help and exits with an error, as before.
  const bare = parsed.command === null && parsed.flags.size === 0 && parsed.positional.length === 0;
  if (parsed.command === 'app' || (bare && process.stdout.isTTY && process.stdin.isTTY)) return appMode(parsed, signal, parsed.command === null);
  if (parsed.flags.has('help') || parsed.command === null || parsed.command === 'help') {
    await output(`${HELP}\n`);
    return parsed.command === null && !parsed.flags.has('help') ? EXIT_CODES['input-error'] : 0;
  }

  const configPath = (): string => {
    const value = one(parsed, 'config') ?? process.env.G_PRODUCER_CONFIG;
    if (!value) throw new ProducerError('JOB_INVALID', 'No configuration: give --config <file> (or set G_PRODUCER_CONFIG)');
    return value;
  };

  switch (parsed.command) {
    case 'run':
    case 'test':
    case 'print-cmd':
      return runLike(parsed, log, signal, configPath, sealer);

    case 'validate': {
      const jobFile = one(parsed, 'job');
      if (jobFile) {
        const job = validateJob(await readJson(jobFile));
        await output(`job ${job.jobId}: ok\n`);
        return 0;
      }
      const loaded = await loadConfig(configPath());
      for (const warning of loaded.warnings) process.stderr.write(`warning ${warning.path}: ${warning.message}\n`);
      await output(`configuration ${loaded.path}: ok (${loaded.config.productions.length} shows)\n`);
      return 0;
    }

    case 'list': {
      const loaded = await loadConfig(configPath());
      for (const p of loaded.config.productions) {
        const slots = p.elements.map((e) => e.slot).filter((s) => s !== undefined);
        await output(`${p.id}\t${p.name}\t${p.outputId ?? ''}\t${slots.join(',')}\n`);
      }
      return 0;
    }

    case 'serve': {
      const port = one(parsed, 'port') === undefined ? 4710 : Number(one(parsed, 'port'));
      if (!Number.isInteger(port) || port < 0 || port > 65535) throw new ProducerError('JOB_INVALID', '--port must be a number from 0 to 65535');
      const running = await startServer({ configPath: configPath(), port, watch: !parsed.flags.has('no-watch'), log: stamped, ...(one(parsed, 'host') !== undefined ? { host: one(parsed, 'host') as string } : {}) });
      process.stderr.write(`G-Producer ${VERSION}: the interface is at ${running.url}  (Ctrl+C to stop)\n`);
      await new Promise<void>((done) => {
        const end = (): void => done();
        if (signal.aborted) end();
        else signal.addEventListener('abort', end, { once: true });
      });
      await running.close();
      return 0;
    }

    case 'watch': {
      const watcher = new Watcher(configPath(), createDeps(log, { zenonDb: () => new ZenonDbStore(configPath()).lookup() }), { log: stamped });
      await watcher.start();
      // the alerts (failed, not run for a while) work here too; secrets come from the environment (G_PRODUCER_TELEGRAM_TOKEN, G_PRODUCER_SMTP_PASSWORD)
      const alerts = new AlertService({ configPath: configPath(), notifications: new NotificationStore(configPath()), deps: realDeps(), log: stamped });
      alerts.start();
      process.stderr.write(`${stamp()} G-Producer ${VERSION}: watching (Ctrl+C to stop)\n`);
      await new Promise<void>((done) => {
        if (signal.aborted) done();
        else signal.addEventListener('abort', () => done(), { once: true });
      });
      watcher.stop();
      alerts.stop();
      await watcher.idle();
      return 0;
    }

    case 'doctor':
      return doctor(parsed);

    default:
      throw new ProducerError('JOB_INVALID', `Unknown command "${parsed.command}". Try --help`);
  }
}

async function readJson(path: string): Promise<unknown> {
  let text: string;
  try {
    text = await readFile(resolve(path), 'utf8');
  } catch (error) {
    throw new ProducerError('JOB_INVALID', `Cannot read ${path}: ${(error as Error).message}`);
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new ProducerError('JOB_INVALID', `${path} is not valid JSON: ${(error as Error).message}`);
  }
}

async function runLike(parsed: Parsed, log: (m: string) => void, signal: AbortSignal, configPath: () => string, sealer: Sealer | null): Promise<number> {
  const command = parsed.command as 'run' | 'test' | 'print-cmd';
  const deps = createDeps(log, { zenonDb: () => new ZenonDbStore(configPath(), sealer).lookup() });
  const jobFile = one(parsed, 'job');
  let request: RunRequest;

  if (jobFile) {
    if (command !== 'run') throw new ProducerError('JOB_INVALID', '--job is only for the run command');
    const job = validateJob(await readJson(jobFile));
    const base = dirname(resolve(jobFile));
    const cfgArg = one(parsed, 'config');
    const cfg = cfgArg ? resolve(cfgArg) : job.config ? resolve(base, job.config) : process.env.G_PRODUCER_CONFIG ? resolve(process.env.G_PRODUCER_CONFIG) : undefined;
    if (!cfg) throw new ProducerError('JOB_INVALID', 'No configuration: give --config, "config" in the job, or G_PRODUCER_CONFIG');
    request = {
      mode: 'run',
      jobId: job.jobId,
      configPath: cfg,
      recipe: job.recipe,
      inputs: job.inputs,
      outputDir: job.outputDir,
      ...(job.outputName !== undefined ? { outputName: job.outputName } : {}),
      ...(job.params?.options ? { options: job.params.options } : {}),
      ...(job.params?.hashInputs ? { hashInputs: true } : {}),
      ...(job.timeoutSec !== undefined ? { timeoutSec: job.timeoutSec } : {}),
    };
  } else {
    const recipe = one(parsed, 'recipe');
    const outputId = one(parsed, 'id');
    if ((recipe === undefined) === (outputId === undefined)) {
      throw new ProducerError('JOB_INVALID', 'Give exactly one of --recipe <id|name> or --id <outputId> (or use --job)');
    }
    if (parsed.positional.length > 1) throw new ProducerError('JOB_INVALID', 'At most one bare file argument is accepted');
    const timeout = one(parsed, 'timeout');
    const outDir = one(parsed, 'out-dir');
    const outName = one(parsed, 'out-name');
    request = {
      mode: command === 'test' ? 'test' : 'run',
      jobId: `run-${Date.now().toString(36)}`,
      configPath: resolve(configPath()),
      ...(recipe !== undefined ? { recipe } : {}),
      ...(outputId !== undefined ? { outputId } : {}),
      inputs: parseInputs(parsed),
      ...(outDir !== undefined ? { outputDir: outDir } : {}),
      ...(outName !== undefined ? { outputName: outName } : {}),
      ...(timeout !== undefined ? { timeoutSec: Number(timeout) } : {}),
      ...(parsed.positional[0] !== undefined ? { positionalInput: parsed.positional[0] } : {}),
    };
    if (request.timeoutSec !== undefined && !(request.timeoutSec >= 1)) throw new ProducerError('JOB_INVALID', '--timeout must be a number of seconds');
  }
  const resultArg = one(parsed, 'result');
  if (resultArg !== undefined) request.resultPath = resultArg;
  const cancel = one(parsed, 'cancel-file');
  if (cancel !== undefined) request.cancelFile = resolve(cancel);
  if (parsed.flags.has('hash-inputs')) request.hashInputs = true;
  if (command === 'print-cmd' || parsed.flags.has('dry-run')) request.dryRun = true;
  if (!jobFile && request.recipe !== undefined) request.resultBase = request.recipe;

  const outcome = await runRequest(request, deps, signal);

  if (command === 'print-cmd') {
    if (outcome.result.command) {
      const [program, ...args] = outcome.result.command;
      const shell = (one(parsed, 'shell') ?? (process.platform === 'win32' ? 'cmd' : 'posix')) as ShellKind;
      await output(`${formatCommand(program as string, args, shell)}\n`);
    }
    return emitQuiet(outcome);
  }
  if (request.dryRun && outcome.result.status === 'ok') {
    await output(`${JSON.stringify(outcome.result, null, 2)}\n`);
    return emitQuiet(outcome);
  }
  if (command === 'test' && outcome.result.status === 'ok') {
    await output(`${outcome.result.outputs[0]?.path ?? ''}\n`);
  }
  return emit(parsed, outcome);
}

function emitQuiet(outcome: Awaited<ReturnType<typeof runRequest>>): number {
  if (outcome.result.error) process.stderr.write(`error ${outcome.result.error.code}: ${outcome.result.error.message}\n`);
  for (const warning of outcome.result.warnings) process.stderr.write(`warning ${warning.code}: ${warning.message}\n`);
  return outcome.exitCode;
}

async function doctor(parsed: Parsed): Promise<number> {
  let ffmpegPath: string | null = null;
  const cfg = one(parsed, 'config') ?? process.env.G_PRODUCER_CONFIG;
  if (cfg) ffmpegPath = (await loadConfig(cfg)).config.ffmpeg?.path ?? null;
  const toolchain = new FfmpegToolchain({ ffmpegPath });
  const info = await toolchain.info();
  const capabilities = await checkCapabilities(toolchain);
  const ok = missingFeatures(capabilities).length === 0;
  if (parsed.flags.has('json')) {
    await output(`${JSON.stringify({ engine: VERSION, contracts: CONTRACT_VERSIONS, ...info, capabilities, ok }, null, 2)}\n`);
  } else {
    await output(`g-producer ${VERSION}\nffmpeg ${info.ffmpegVersion} (${info.ffmpegPath})\nffprobe ${info.ffprobePath}\n`);
    for (const [name, present] of Object.entries(capabilities)) await output(`  ${present ? 'ok     ' : OPTIONAL_FEATURES.includes(name) ? 'older  ' : 'MISSING'} ${name}${present || !OPTIONAL_FEATURES.includes(name) ? '' : ' (not needed: the mix is summed another way)'}\n`);
  }
  if (!ok) {
    process.stderr.write('error FFMPEG_TOO_OLD: this ffmpeg lacks filters or options that g-producer needs\n');
    return EXIT_CODES['environment-error'];
  }
  return 0;
}

async function appMode(parsed: Parsed, signal: AbortSignal, byDoubleClick: boolean): Promise<number> {
  const messages = APP_MESSAGES[appLanguage()];
  const explicit = one(parsed, 'config') ?? process.env.G_PRODUCER_CONFIG;
  const config = explicit ?? defaultConfigPath();
  const portArg = one(parsed, 'port');
  try {
    if (!explicit) await ensureConfig(config);
    let running;
    try {
      running = await startServer({ configPath: config, port: portArg === undefined ? 4710 : Number(portArg), watch: !parsed.flags.has('no-watch'), log: stamped });
    } catch (error) {
      // the usual port is taken (another copy is running): take any free one
      if ((error as NodeJS.ErrnoException).code === 'EADDRINUSE' && portArg === undefined) running = await startServer({ configPath: config, port: 0, watch: !parsed.flags.has('no-watch'), log: stamped });
      else throw error;
    }
    const values = { v: VERSION, url: running.url, config };
    process.stderr.write(`\n${fill(messages.running, values)}\n${fill(messages.opens, values)}\n${fill(messages.recipes, values)}\n${fill(messages.keep, values)}\n\n`);
    if (!parsed.flags.has('no-open')) openInBrowser(running.url);
    await new Promise<void>((done) => {
      if (signal.aborted) done();
      else signal.addEventListener('abort', () => done(), { once: true });
    });
    await running.close();
    return 0;
  } catch (error) {
    const failure = error instanceof ProducerError ? error : new ProducerError('INTERNAL', `Unexpected error: ${(error as Error).message}`);
    process.stderr.write(`error ${failure.code}: ${failure.message}\n`);
    if (byDoubleClick) {
      // keep the window open so that the message can be read
      process.stderr.write(`${messages.press}\n`);
      await new Promise<void>((done) => {
        process.stdin.once('data', () => done());
      });
    }
    return EXIT_CODES[failure.category];
  }
}
