# CLI CONTRACT (contract version 1)

Status: proposal, pending owner approval. Date: 2026-11-29. Related: `SPEC.md` §4.4, `ARCHITECTURE.md` §8–9.

This is the stable interface for **any program that launches G-Producer**: a portal, a download manager, a
playout script, a service. G-Producer knows nothing about its callers (`DECISIONS.md` D-040): the contract
describes files, arguments and exit codes, never a particular program. Everything here is a design commitment for
M1; it is tested before the first beta, and each claim about a system or a speed is marked as measured or not.

## 1. Principles

1. **First-class CLI.** No window, no prompt, no wait for input, no dependency on an open desktop session. It
   runs as a service or from a process with no user logged in. stdin is never read (ffmpeg gets `-nostdin`).
2. **Files in, files out.** A job is a JSON file; the result is a JSON file. Paths are passed as arguments; no
   command line to interpret.
3. **Distinct exit codes and machine-readable errors** (a stable `code` string besides the text).
4. **Idempotent and safe.** Same job + same input bytes + same recipe → the same output. Written to a temporary
   file, then renamed. Never writes outside the output folder; leaves nothing half-written on failure.
5. **Interruptible.** A termination signal stops it cleanly and removes partial files.
6. **Recipes by name or ID**, saved in the configuration, called by the job. No machine-bound paths in a recipe.
7. **Simple mode** with placeholders keeps working (section 8).
8. **Declared in the README:** systems, typical duration, parallel runs (section 10).

## 2. Commands

```
g-producer run --job <job.json> [--result <result.json>] [--config <config.json>] [--cancel-file <path>]
g-producer run --config <config.json> (--recipe <id|name> | --id <outputId>) [--input <slot>=<file> ...]
               [--out-dir <dir>] [--out-name <file.wav>] [--result <result.json>] [--dry-run]
g-producer validate --job <job.json> | --config <config.json>
g-producer doctor [--config <config.json>]
g-producer --version
```

- Job mode takes **no other input than the job file**, plus the optional `--result`, `--config`, `--cancel-file`.
- Configuration precedence: `--config` argument, then `config` in the job, then the `G_PRODUCER_CONFIG`
  environment variable. No search in the user's home or the current directory (no hidden state).
- All human-readable logging goes to **stderr** (`--log-json` for one JSON object per line); **stdout stays empty**
  in job mode. The result is the JSON file; with `--result -` it is written to stdout instead.

## 3. The job file (`job.json`)

```json
{
  "contract": 1,
  "jobId": "job-0001",
  "recipe": "demo-news",
  "inputs": [ { "slot": "vox", "path": "/data/in/vox.wav" } ],
  "outputDir": "/data/out/job-0001",
  "outputName": "demo-news.wav",
  "params": { "options": { "fadeOutMs": 300, "underGainDb": -12 } },
  "config": "/etc/g-producer/config.json",
  "timeoutSec": 600
}
```

| Field | Rules |
|---|---|
| `contract` | integer, required; `1`. A higher major than the program supports → `JOB_CONTRACT_UNSUPPORTED` |
| `jobId` | required, 1–64 chars of `[A-Za-z0-9._-]`; echoed in the result; used in temporary names |
| `recipe` | required; the **recipe id** (the production's local id), or its **name** if unambiguous |
| `inputs[]` | `slot` = the **role** of the file (a slot name of the recipe) and `path`. A recipe slot with a default file may be omitted; a slot without default and without input → `SLOT_MISSING`. Unknown slot → `SLOT_UNKNOWN`. Paths are read-only |
| `outputDir` | required; must exist and be writable (never created). **Every file the engine writes goes here** |
| `outputName` | optional; a plain file name ending `.wav` (no separators, no `..`, no drive letters). Default `<recipeId>.wav` |
| `params.options` | optional overrides of the recipe options (`endGapMs`, `fadeOutMs`, `duckRampMs`, …); unknown key → error |
| `config` | optional path of the configuration holding the recipes |
| `timeoutSec` | optional, default 600; exceeded → `RENDER_TIMEOUT` |

Unknown top-level fields are **rejected** (`JOB_INVALID`): silently ignoring a misspelt field hides mistakes; the
`contract` number is how the format grows. Within a major version only optional fields are added.

## 4. The result file (`result.json`)

Always written, also on failure (atomic: temporary name + rename), at `--result`, or by default
`<outputDir>/<jobId>.result.json` when `outputDir` is valid.

```json
{
  "contract": 1,
  "jobId": "job-0001",
  "status": "ok",
  "recipe": { "id": "demo-news", "digest": "sha256:…" },
  "inputs": [ { "slot": "vox", "path": "/data/in/vox.wav", "sizeBytes": 1920044, "mtimeMs": 1790000000000 } ],
  "outputs": [ { "name": "demo-news.wav", "path": "/data/out/job-0001/demo-news.wav", "kind": "audio",
                 "sizeBytes": 2899244, "sha256": "…", "durationMs": 15100 } ],
  "plan": { "totalMs": 15100, "delaysMs": [0, 5000] },
  "audio": { "integratedLufs": -23.1, "truePeakDb": -3.4 },
  "elapsedMs": 2310,
  "warnings": [ { "code": "VOX_LEADING_SILENCE_TRIMMED", "message": "…", "params": { "ms": 420 } } ],
  "error": null,
  "engine": { "version": "0.1.0", "ffmpeg": "6.1.1" }
}
```

On failure: `status` is the category (section 5), `outputs` is `[]`, and
`"error": { "code": "INPUT_MISSING", "message": "…", "params": { "slot": "vox" }, "retryable": false }`.
`message` is English text for humans; **callers must branch on `code`**, never on the text.

`durationMs` is **measured with ffprobe on the finished file**, not copied from the plan; the run fails with
`RENDER_OUTPUT_INVALID` if it differs from `plan.totalMs` by more than 2 ms or the file is not valid audio.
`audio` (optional, additive) holds the integrated loudness and the true peak of the finished file when they were measured
(the clip guard is on by default, or a loudness target is set); a peak above the limit also adds the warning
`PEAK_TOO_HIGH`. `recipe.digest` is a hash of the resolved recipe (so a caller can tell that a recipe changed between runs);
`inputs[]` carries each input's size and modification time (and `sha256` when the job sets `params.hashInputs`),
which is the key a caller can use to decide whether a result still belongs to the current file.

## 5. Exit codes and error codes

| Exit | `status` | Meaning | Error codes (`error.code`) | Retry? |
|---|---|---|---|---|
| 0 | `ok` | finished, output verified | – | – |
| 10 | `input-error` | the job, the recipe or an input file is wrong | `JOB_INVALID`, `JOB_CONTRACT_UNSUPPORTED`, `CONFIG_INVALID`, `RECIPE_NOT_FOUND`, `RECIPE_AMBIGUOUS`, `SLOT_UNKNOWN`, `SLOT_MISSING`, `INPUT_MISSING`, `INPUT_UNREADABLE`, `INPUT_NOT_AUDIO`, `OUTPUT_NAME_INVALID`, `OUTPUT_ITEM_NOT_FOUND`, `OUTPUT_ITEM_FORMAT`, `INPUT_CHANGED_DURING_RUN` | no (the last one: yes, with the new file) |
| 20 | `render-error` | the assembly failed | `RENDER_FFMPEG_FAILED`, `RENDER_TIMEOUT`, `RENDER_OUTPUT_INVALID` | maybe |
| 30 | `environment-error` | the machine cannot do it now | `FFMPEG_MISSING`, `FFMPEG_TOO_OLD`, `OUTPUT_DIR_MISSING`, `OUTPUT_ITEM_SOURCE_MISSING`, `OUTPUT_DIR_NOT_WRITABLE`, `DISK_FULL`, `OUTPUT_LOCKED` | after fixing / waiting |
| 40 | `adapter-error` | a source or output adapter failed (source: before rendering; output sink: after, the finished audio is kept and listed in `outputs`) | `SOURCE_ADAPTER_FAILED`, `SINK_FAILED` | depends |
| 50 | `interrupted` | stopped by a signal or the cancel file; nothing left behind | `INTERRUPTED` | yes |
| 1 | `internal-error` | a bug; the result file is still attempted | `INTERNAL` | no |

Codes are **stable**; new ones may be added in later versions (callers treat an unknown code of a known category
by its exit code). Usage errors of the command line itself (unknown flag) exit `10` with `JOB_INVALID`.

## 6. Files, idempotency, safety

- **Where it writes.** Only inside `outputDir`: a private temporary folder `.g-producer-tmp-<jobId>-<random>/`
  holds the render and the result; each finished file is **renamed** into place (same filesystem → atomic), then the
  temporary folder is removed. On any failure or interruption the temporary folder is removed; `outputDir` never
  contains a half file. (The only write outside `outputDir` is an explicit `--result` path chosen by the caller.)
- **Idempotent.** Re-running the same job over the same input bytes and recipe produces the same file. Checked on
  ffmpeg 6.1.1: two renders gave the same SHA-256. The engine adds ffmpeg's bit-exact flags (`-fflags +bitexact`,
  `-flags:a +bitexact`, `-map_metadata -1`) so the file carries no encoder/version tag; identical output across
  *different* ffmpeg versions is **not** promised (resampling can change), the version is in `engine.ffmpeg`.
  An existing output of the same name is replaced atomically.
- **Input changed during the run.** Size and mtime of every input are read before the render and again before the
  rename; if they differ, nothing is published and the job ends with `INPUT_CHANGED_DURING_RUN` (exit 10).
- **Output checked** with ffprobe before the rename (duration, valid WAV).
- **Locking.** One run per output file: a lock next to it (`<name>.lock`, removed on exit; a stale lock of a dead
  process is detected). A second run on the same output ends with `OUTPUT_LOCKED`.
- **Leftovers.** At start, temporary folders of dead runs in the same `outputDir` (older than 1 hour, not locked)
  are removed; this covers a process killed with no chance to clean up.
- **No shell, ever.** ffmpeg is started with an argument array; file names cannot inject options or filters; the
  engine only reads the paths named by the job and the recipe, and never follows a symlink at the final output name.
- **Recipes hold no machine-bound paths.** Media paths in a recipe are relative to the configuration's folder, or
  slots filled by the caller; the output folder is always the caller's.

## 7. Interruption

| Platform | How to stop it | Behaviour |
|---|---|---|
| Linux, macOS | `SIGTERM` (or `SIGINT`) | stop ffmpeg (`SIGTERM`, then `SIGKILL` after 5 s), remove the temporary folder and lock, write the result with `status: "interrupted"`, exit 50 |
| Windows | `Ctrl+C` / `Ctrl+Break` / console close, **or** the **cancel file** | same behaviour; `TerminateProcess` cannot be caught, so the portable way is `--cancel-file <path>`: when that file appears the run cancels as above (polled every 250 ms). A hard kill leaves a temporary folder that the next run removes |
| any | `--cancel-file` | usable everywhere, e.g. from a container where signals are awkward |

Observed on ffmpeg 6.1.1: a `SIGTERM` to ffmpeg alone exits with code 255 and **leaves a partial output file**,
which is why the engine renders into the temporary folder and not onto the final name.
If the file a job was made for is replaced while the render runs, the caller cancels (signal or cancel file) and
starts a new job; the old job's output never reaches `outputDir`.

## 8. Simple mode and placeholders

For programs that run commands with placeholders and no JSON (a download manager, a playout script):

```
g-producer run --config config.json --recipe demo-news --input vox={filepath} --out-dir {folder}
g-producer run --config config.json --id 5807 {filepath}
```

- The caller substitutes its placeholders **before** launching; G-Producer sees plain arguments (no shell, no
  interpretation). `--input slot=file` splits on the **first** `=`; a file name may contain any character.
- **One positional file** is accepted when the recipe has exactly one slot (`{filepath}` as the last argument).
- `--id <outputId>` selects the recipe whose output ID matches (the original's way); `--recipe` by id or name.
- Without `--out-dir` the output goes where the recipe says (a configured, caller-independent folder).
- The same engine, the same result (written to `--result`, or `<outDir>/<recipeId>.result.json`), the same exit
  codes. A caller that only checks "zero or not" keeps working.

## 9. Versioning

`contract` is an integer in job and result. Within version 1 only optional fields and new error codes are added.
A breaking change is version 2; the program keeps accepting version 1 jobs for at least one release cycle and says
so in the CHANGELOG. `g-producer --version --json` prints `{ "engine": "…", "contracts": [1] }`.

## 10. Declarations for the README (to be repeated there)

| Topic | Declaration | Status |
|---|---|---|
| **Systems** | Linux, Windows, macOS. The CLI is plain Node.js + ffmpeg: no window, no desktop service. **Linux is the primary target**, including containers (Docker): needs Node.js (or the single-file executable) and ffmpeg/ffprobe in the image, no graphical libraries, runs as a non-root user, needs write access only to `outputDir`, logs on stderr, no TTY | design commitment; M1 CI runs the tests on Linux, Windows and macOS and a container smoke test, and only then does each system get a "tested" mark. Today only the ffmpeg behaviour has been exercised, on Linux |
| **Typical duration** | an assembly of a few minutes of audio takes **seconds**. Measured (synthetic audio, 3 inputs, stereo 48 kHz, ordinary 4-core cloud container, ffmpeg 6.1.1): an 11-minute result in about **3.4 s**. Start-up and checks add well under a second. Loudness normalisation and automatic silence detection each add one extra pass over the audio | measured once, indicative; re-measured in M1 on the three systems and reported in the README with the hardware |
| **Parallel runs** | **Yes.** Each run is a separate process with its own temporary folder; runs on different output files do not interfere. Two runs on the **same** output file are serialised (`OUTPUT_LOCKED`). Measured: four 11-minute assemblies at once on 4 cores finished in about **3.8 s in total**. Advice: no more concurrent runs than CPU cores | measured once, indicative |
| **Running on the host instead of in a container** | the same binary runs on any host; a caller in a container can launch it on the host (for example over SSH or a small local service) with the same job and result files, provided both see the same input and output folders | design; to be documented with examples |

## 11. What this contract does not do

No scheduling, queueing, retry or knowledge of "which file is the right one": those belong to the caller. The
engine reports what happened (`INPUT_CHANGED_DURING_RUN`, `interrupted`, fingerprints of the inputs) so that the
caller can decide.
