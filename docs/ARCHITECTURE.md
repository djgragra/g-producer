# ARCHITECTURE: core + adapters

Status: draft for owner approval (phase 1, no code yet). Date: 2026-11-29.

## 1. Principles

1. **The engine lives on its own.** With no playout system installed, G-Producer is complete and useful:
   points typed by hand or read from a JSON file are enough.
2. **Integrations are plugins behind ports.** The core defines small interfaces (ports). A playout system is
   supported by writing an adapter that implements them. Adding one never touches the core.
3. **Pure core, impure edges.** Planning and command building are pure functions on plain data. Only the
   runner (process, disk) and the adapters (databases, files) do I/O.
4. **CLI and web interface are separate from the engine.** They are *drivers*: they build a request, call the
   same application service, and render the result. Neither contains audio logic.
5. **No secrets in files.** Adapters that need credentials receive them from environment variables or the
   operating system's keystore, referenced by name in the config. The config schema rejects inline secrets.
6. **Legacy-compatible by default** (`ENGINE.md`), every improvement opt-in.

## 2. Layers

```
 ┌────────────────────────── drivers (how it is started) ──────────────────────────┐
 │  CLI            local HTTP API + web UI            folder watcher (later)       │
 └───────────────────────────────────┬─────────────────────────────────────────────┘
                                     │  calls
 ┌───────────────────────────────────▼─────────────────────────────────────────────┐
 │ application service  (core)   run / dry-run / validate / test                    │
 │   resolve points ─► plan ─► build command ─► execute ─► finalise ─► notify sinks │
 └──────┬──────────────────┬──────────────────┬───────────────────┬────────────────┘
        │ port             │ port             │ port              │ port
   PointSource        MediaToolchain      OutputSink        ProductionStore
        │                  │                  │                   │
  adapters:           infrastructure:     adapters:           infrastructure:
  inline (manual)     ffmpeg/ffprobe      zenon-sidecar       config.json files
  json-points         (runner, probe,     (later: others)     (read/write, atomic)
  zenon (later)        peaks, silence)
  (later: others)
```

**Dependency rule (enforced by `test/arch.test.ts`):**
`core` imports only itself (and `node:path`, `node:crypto`); `app` imports `core` only; `adapters` import `core` only. Adapters import only
`core`'s public port types. Drivers import `core` and the composition root. The composition root is the only
place that knows which adapters exist.

## 3. Repository layout (as built in M1: one package, folders; D-042)

```
src/
  core/       model, validation, planner, command builder, error codes, port types: pure, no I/O
  app/        the run service (resolve, plan, render, verify, result), configuration loader, safe files
  ffmpeg/     MediaToolchain implementation (locate, probe, silence detection, render)
  adapters/   source adapters: points-json (more later, each in its own file)
  cli/        the command line (main.ts, bin.ts)
  server/     the local HTTP server behind the web interface (a driver, like cli/)
  compose.ts  composition root: the only place that knows which adapters exist
test/         unit, golden, end-to-end (synthetic audio) and robustness tests; arch.test.ts enforces the rule
web/         the interface: index.html, app.js, style.css, time.js, i18n/{en,it,es}.json, assets/
docs/  bin/  Dockerfile  .github/
```

`src/server` (the local server) and `web/` (the interface, plain files) exist since 0.2.0. Planned: `src/adapters/zenon` (M4).

Language: Node.js + TypeScript (D-024). The examples below are contract sketches; the real types are in `src/core`.

## 4. Ports (contract sketches, not code)

```
// What the core knows about an element before it is concrete
ElementRef   = { source: string, item: string }           // "points-json" + "intro-a": opaque to the core
ElementSpec  = { type, slot?, media?, gainDb, underGainDb, points? , ref? , muteWindows? }   // points XOR ref (ENGINE §1)

// Port 1: where cue points (and optionally the file location) come from
PointSource {
  id: string
  resolve(ref: ElementRef, ctx: RunContext): Promise<ResolvedElementData>
}
ResolvedElementData = { media?: string, points: { cutInMs, mixMs, cutOutMs }, durationMs?: number }

// Port 2: what happens after a production has been rendered (or has failed)
OutputSink {
  id: string
  onSuccess(result: RunResult, ctx: RunContext): Promise<SinkReport>
  onFailure?(error: RunError, ctx: RunContext): Promise<void>
}
RunResult = { production, outputPath, totalMs, plan, warnings[], ffmpegVersion }
SinkReport = { artifacts: [{ path, description }], warnings[] }     // e.g. the sidecar text file

// Port 3: the media toolchain (ffmpeg today)
MediaToolchain {
  locate(): ToolchainInfo
  probe(path): Promise<{ durationMs, sampleRate, channels }>
  render(command: Argv, onProgress): Promise<void>
  peaks(path, bins): Promise<Peaks>            // optional capability
  detectSilence(path, params): Promise<SilenceMap>   // optional capability
  measureLoudness(path): Promise<Loudness>           // optional capability
}

// Port 3b (optional, from an adapter): where the final file of a production must be written
OutputLocator { locate(production, ctx): Promise<string> }      // default: production.output.path

// Port 4: where productions are stored
ProductionStore { list(), get(id), save(production), remove(id) }   // atomic writes
```

Rules for ports:

- A port method receives and returns **plain data** (no framework objects), so an adapter can live in another
  process or language later.
- Adapters declare `kind`, a **config schema** and a `create(options, env)` factory. The core never reads an
  adapter's options: they travel in `extensions.<adapterId>` and in the `adapters[]` list of the config.
- An adapter failing must **not** corrupt the audio result: a `PointSource` failure aborts *before* rendering;
  an `OutputSink` failure is reported after a successful render (the WAV stays), with a distinct exit code.
- Unknown adapters named in the config are an error at start, not at run time.

## 5. Application service: one run

1. Load the production (by `--id` or `--recipe`) from the store; validate (`ENGINE.md`, section 7).
2. Apply slot overrides (`--input`). For each element with a `ref`, call the matching `PointSource.resolve`; merge
   with inline points.
3. Probe the media files (duration, format) and **measure the automatic points of voices** (`MediaToolchain.detectSilence`).
   Result: a **resolved production** (all numbers concrete); add warnings.
4. **Plan**: pure function → delays, total, per-element filter parameters.
5. **Build** the argv array (pure) and, for dry-run / "Copy CMD", the display string.
6. **Execute** ffmpeg on `<output>.partial.wav` (progress events, timeout, lock); on success rename.
7. Call every configured `OutputSink`; collect artifacts and warnings.
8. Return a `RunResult` (JSON-serialisable; it is the `result.json` of the CLI contract and the API reply).

Dry-run stops after step 5. **Test** = steps 1–6 into a temporary file, no sinks, real output untouched.

## 6. Configuration and secrets

One `config.json` (path given with `--config`, resolved relative paths are relative to the config's folder):

```
{
  "schemaVersion": 1,
  "ffmpeg": { "path": null },                         // null = auto-detect
  "adapters": [
    { "type": "points-json", "name": "demo-points", "options": { "file": "points.json" } }
  ],
  "productions": [
    {
      "id": "demo-news",
      "name": "Demo bulletin",
      "outputId": "demo-001",
      "output": { "path": "out/demo-news.wav" },
      "elements": [
        { "type": "opening-bed", "media": "samples/opening-bed.wav", "gainDb": 0, "underGainDb": -12,
          "points": { "cutOutMs": 5000 } },
        { "type": "vox", "slot": "vox", "media": "samples/vox.wav", "points": { "mode": "auto" } },
        { "type": "element", "media": "samples/closing.wav",
          "ref": { "source": "demo-points", "item": "closing" } }
      ],
      "options": {},
      "extensions": { "zenon-sidecar": { "categoryId": "demo-cat" } }
    }
  ]
}
```

- **Secrets never appear here.** An adapter that needs one declares an option such as `"passwordEnv":
  "ZENON_PWD"` (the *name* of an environment variable) or a keystore reference. A config containing a
  field whose name looks like a secret (`password`, `passwd`, `token`, `secret`, `apiKey`, `privateKey`; case-insensitive) fails validation with a message explaining the
  alternative. (The original tool kept credentials in clear text in its config: not replicated.)
- Productions may live in the main file or in a `productions/` folder (one file each) for easier versioning.
- The web UI reads and writes through `ProductionStore`; "Save" is an atomic write (temporary name + rename),
  keeps one backup of the previous file, and never rewrites an unchanged file.

## 7. Adapters

### 7.1 Built-in, independent of any playout

| Adapter | Kind | Role |
|---|---|---|
| `points-inline` | PointSource | the points are written in the production (typed in the UI or in the JSON). Always available |
| `points-json` | PointSource | looks an item up in a JSON file: `{ "<item>": { "media": "…", "cutInMs": …, "mixMs": …, "cutOutMs": … } }`; the file may be produced by any other program |

### 7.2 Zenon (first and only playout adapter today; **M4a and M4b implemented**)

**M4a (built, `src/adapters/zenon.ts`, type `zenon`):** `options.root` (required, the folder that contains `Sounds`) and `options.extension` (default `wav`). An element `{ "type": "vox", "ref": { "source": "<adapter name>", "item": "<ID>" } }` is resolved to the file by the path rule below; the ID must be 1 to 10 digits (anything else is refused, so an ID can never leave the root). The adapter returns **only the file**: the engine measures the points from the audio (silence at the start and end), exactly as for any file without typed points. A missing file is `SOURCE_ADAPTER_FAILED` naming the ID and the path. Tested with a fictitious tree. **M4b (not built):** the points stored in Zenon's database, which needs section 7.3.

**M4b (built, `src/adapters/zenon-db.ts`, D-087):** with the database set up in Settings, `resolve` also returns the item's stored
Cut In, Cut Out and Mix, read with one parameterised SELECT on `dbo.T_ROTATION` by `NUM_ROTATION` (the number in the file name), through
a read-only SQL Server account (driver `tedious`). Units are whole milliseconds; the table's MIX is the overlap before the Cut Out, so
the mix point is Cut Out minus Mix (0 = the Cut Out). No usable Cut Out = no points (the file plays whole). The connection lives in the
app's own file (`g-producer-zenon-db.json`, password sealed), never in the shows file or the repository; headless runs take the password
from `G_PRODUCER_ZENON_DB_PASSWORD`. A database that is switched on but unreachable fails the run with a clear error, never silently.
The gateway below stays as the design; the real implementation is the one above.

```
ZenonGateway {                                   // the only thing that knows how to talk to Zenon
  getItem(zenonId): Promise<{ id, title?, mediaPath, cutInMs, mixMs, cutOutMs }>
}
```

- `zenon` (PointSource) = `ZenonGateway` + mapping to `ResolvedElementData`. It is **read-only**; it never writes
  to Zenon's database.
- `zenon-sidecar` (OutputSink) writes the optional text file next to the WAV: **one line, three fields separated
  by `;`**: `ID;Title;CategoryId` (confirmed from a real sample, 2026-11-29: ASCII, no line terminator in the
  sample). ID = `outputId`, Title = production name or title template, CategoryId from
  `extensions.zenon-sidecar.categoryId`. Still unknown: encoding of accented titles, line ending, file name and
  extension, where the category comes from. The sink is written to a fixed, tested text format once known.
- **Location of the files.** A Zenon item's file lives at `<root>/Sounds/GG/GG/GG/GG/GG.wav`, where the ID,
  zero-padded to 10 digits, is split into five 2-digit groups (invented example: ID `123456` →
  `Sounds/00/00/12/34/56.wav`). `<root>` is a network folder given in the adapter's options, never in the
  repository. The adapter therefore also provides the **output location** (`OutputLocator`, below): the final
  file of a production is written where its `outputId` says, while `test` writes elsewhere.
- `ZenonGateway` has several possible implementations, chosen in the Zenon phase according to what exists:
  (a) read-only database account (credentials from environment/keystore), (b) an export file produced by
  Zenon, (c) an HTTP interface if one exists. Tests use a **fake gateway** with fictitious items; no real
  schema, ID or path ever enters the repository.

### 7.3 What the Zenon phase needs from the owner

A written description (or a sample export with fictitious/anonymised rows) of: how to fetch an item by ID (the
path rule is now known: §7.2); the unit of the three points (ms or seconds); how `outputId` and the category
relate to the import; encoding, line ending and name of the sidecar file. Without these the adapter stays a stub that fails with a clear
message.

### 7.4 How a new playout is added (the extension recipe)

1. Create `src/adapters/<name>.ts` exporting a factory for the adapter (as `points-json` does).
2. Implement `PointSource` and/or `OutputSink`.
3. Add tests for it (missing item, malformed data, no secrets in errors or logs). A shared contract test-kit for
   adapters is planned for the Zenon phase.
4. Register its `type` in `src/compose.ts`. **No other file changes**, in particular none in `core`.

Adapters are **statically registered** at build time in v1. Loading arbitrary code named in a config file is not
supported (it would make a config file executable); a plugin directory can be considered later with an explicit
owner decision.

## 8. Drivers

| Driver | v1? | Notes |
|---|---|---|
| CLI | yes | job mode (`run --job job.json`, result file, exit codes) and simple mode (`run --config c.json --id 5807`); the entry point for being started by any other program. Contract: `CLI-CONTRACT.md` |
| HTTP server + web UI | M2, built | binds to `127.0.0.1`; other computers of the network are let in only by the optional, password-protected second listener of D-089 (off by default; `--host` is still refused); checks the `Host` header, requires a custom header for every change and rejects foreign origins; strict CSP; no accounts. The API is internal to the page, not a promised interface (the CLI contract is) |
| Watcher | built | `g-producer watch` (headless) and, by default, inside `serve` / `app`. Polls the files named in a recipe's `trigger`, waits until each has stopped changing, counts the updated ones and runs the recipe through the same run service; state is in memory (files already there at launch start nothing); the recipes file is read again when it changes. | a dropped trigger file starts a production |

All drivers return the same `RunResult` / `RunError` JSON.

## 9. Cross-cutting

- **Safe files:** render into a private temporary folder **inside the output folder**, verify with ffprobe, then
  rename into place; never touch unchanged files; keep the old output if a run fails; never create a missing output
  folder; never write outside the output folder; remove partial files on failure and on interruption
  (`CLI-CONTRACT.md` §6–7).
- **No knowledge of callers:** nothing in the code or the docs names a program that launches G-Producer; the CLI
  contract is the only coupling.
- **Logging:** structured, levels, rotation by size; never logs a secret or an environment variable value;
  paths are logged because the user needs them (they are the user's own, nothing from a machine is hard-coded).
- **Built for anyone** (hub standard): nothing of the author's machine in code, defaults, tests or docs; the
  environment (ffmpeg, folders) is read at run time.
- **Internationalisation:** the engine returns error *codes* with parameters; text lives in the drivers
  (CLI messages and the web UI), in English, Italian and Spanish.
- **Packaging** (depends on O-1 and O-4): the same code runs as a command-line tool, as a self-hosted service
  and, if chosen, inside a desktop shell. The core must not assume any of them.
