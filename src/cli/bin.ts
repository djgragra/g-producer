import { main } from './main.ts';

// No top-level await: the single-file build is CommonJS.
main(process.argv.slice(2)).catch((error: unknown) => {
  process.stderr.write(`error INTERNAL: ${(error as Error).stack ?? String(error)}\n`);
  process.exitCode = 1;
});
