# SPEC: what G-Producer does

Status: draft for owner approval (phase 1, no code yet). Date: 2026-11-29.
Related: `ENGINE.md` (how the numbers are computed), `ARCHITECTURE.md` (core + adapters), `CLI-CONTRACT.md` (how other programs launch it), `DECISIONS.md`.

## 1. Purpose

G-Producer assembles **audio elements into one WAV file**, with overlap, for radio use: typically an opening with
a bed, a voice (the part that changes at every run) on top of it, and a closing jingle. A production is built
**once** from the fixed elements (openings, beds, jingles) with a mark where the voices will enter; afterwards only
the voice files change. The result is a ready-to-air file. The model is in `ENGINE.md` §5.

It works **on its own** (points typed in, or read from a JSON file). Playout systems are supported through
adapters (`ARCHITECTURE.md`); the first and only one planned is Zenon.

It is a clean-room reimplementation of the behaviour of an existing radio tool (`DECISIONS.md` D-001).

## 2. Glossary

| Term | Meaning |
|---|---|
| Production | a named recipe: elements, one output file, options (built once, reused). The CLI contract calls it a **recipe** |
| Element | one audio file in a production, with type, level and points |
| Type | `opening-bed`, `vox`, `element`, `bed` (`ENGINE.md` §5) |
| Slot | a named element whose file is replaced at run time (typically the voice) |
| Bed | music played under the voices, at a lower level, fading out when the last voice ends |
| CUT IN / MIX / CUT OUT | cue points of an element, in milliseconds from the start of its file |
| Output ID | identifier of the assembled file (opaque string, optional); the playout system creates it; used by `run --id` and by output adapters |
| Adapter | a plugin implementing a port: a source of points, or an output sink |
| Sidecar | optional text file next to the WAV, written by an output adapter |
| Resolved production | a production with all points and file paths made concrete |

## 3. Observed behaviour of the original (reference, not a design)

| Fact | Status |
|---|---|
| A production has a name, an output ID, 2 or 3 elements (role 0/1/2, volume) and a WAV output | observed |
| The original handles 47 productions | observed |
| Delay of element k = Σ CUT OUT of the previous elements; mix with `amix=inputs=N:normalize=0`; length `-t` = last delay + last CUT OUT + 100 ms | **verified on 2,100/2,100 real commands** |
| MIX does not govern the delay; CUT IN is not applied; the overlap has no fade | verified (same corpus) |
| With 3 elements the first element is muted in a window `enable=between(t,a,b)` | observed, rule **not verified** (`ENGINE.md` §5) |
| Points are read from the playout system's database | observed |
| Element types in the original: Opening + Bed, Vox, Element, Bed; they behave differently; level is an *Attenuation* slider (dB, owner's reading); the edit dialog shows ZenonId, name, file name, Cut In/Out/Mix, attenuation, type | observed (owner, 2026-11-29) |
| `--id 5807` = the ID of the assembled file (the union of the others); Test rendered it without saving under that ID | observed (owner) |
| Started from the command line at the end of a download by another program, with a config file and an item ID | observed |
| UI: list of productions; details (name, ID, output); element tabs with CUT IN/MIX/CUT OUT; move up/down; buttons Add, Remove, Add Element, Test, Generate, Copy CMD, Save | observed |
| Optional text file next to the WAV, one line `ID;Title;CategoryId`, for import into the playout system | observed |
| Config file kept credentials in clear text; a parameter of unknown role exists | **not replicated** |

## 4. Functional requirements

Priority: **M** must (v1), **S** should (v1 if cheap, else v1.x), **C** could (later).

### 4.1 Productions and elements

| Id | Requirement | Pri |
|---|---|---|
| FR-01 | Create, edit, duplicate, delete productions (name, local id, output ID, output path) | M |
| FR-02 | Any number of elements per production (soft warning above 8); add, remove, reorder (up/down). Typical structures: Opening+Bed + Vox · + final Element · Bed + several Vox · only Elements | M |
| FR-03 | Per element: **type** (`opening-bed`, `vox`, `element`, `bed`), media file, level `gainDb`, level under a voice `underGainDb` (dB), CUT IN, MIX, CUT OUT | M |
| FR-04 | Times accepted as `ms`, `s.ms` or `mm:ss.mmm` in input; stored as integer ms | M |
| FR-05 | An element's points are either typed inline or taken from a PointSource by reference | M |
| FR-06 | Optional low-level mute windows on the output timeline (off by default) | C |
| FR-08 | **Slots**: a named element (usually the voice) whose file can be replaced at run time with `--input <slot>=<file>`; the project stores a default path | M |
| FR-09 | **Beds**: opening+bed and bed play under the voices at `underGainDb` (ramp), fade out when the last voice ends, optional loop | M |
| FR-31 | **CLI contract**: job file / result file, distinct exit codes with stable error codes, idempotent atomic writes inside the output folder, clean interruption, parallel-safe (`CLI-CONTRACT.md`) | M |
| FR-30 | **Automatic points for a voice** (first/last audible sample, `silencedetect`), visible and overridable | M |
| FR-07 | Productions can be kept in the main config or one file each | S |

### 4.2 Generation

| Id | Requirement | Pri |
|---|---|---|
| FR-10 | Compute delays and total length with the verified formula; show them (read-only) before generating | M |
| FR-11 | Build the ffmpeg command as an argv array; show it as a copyable string ("Copy CMD", per-OS quoting) | M |
| FR-12 | **Generate**: render to `<name>.partial.wav`, rename on success; never leave a half file | M |
| FR-13 | **Test**: render to a temporary file, no sidecar, real output untouched | M |
| FR-14 | Dry run (validate + plan + command, no render) | M |
| FR-15 | Validation reports all problems with codes (`ENGINE.md` §7) | M |
| FR-16 | Progress reporting during render | S |
| FR-17 | Lock per output file; maximum run time; optional wait for inputs still being written | S |

### 4.3 Sources and outputs (adapters)

| Id | Requirement | Pri |
|---|---|---|
| FR-20 | Built-in sources: inline points; JSON points file | M |
| FR-21 | A source port that other adapters implement (`ARCHITECTURE.md` §4) | M |
| FR-22 | An output-sink port; the sidecar of Zenon is the first implementation (later phase) | M (port) / later (Zenon) |
| FR-23 | Zenon `PointSource` and sidecar, written against a documented gateway; **not** in v1 | later |

### 4.4 Command line

The full, stable interface for launching programs (job file in, result file out, exit codes, signals, simple mode
with placeholders) is **`CLI-CONTRACT.md`**. Summary:

```
g-producer run       --job <job.json> [--result <file>] [--config <file>] [--cancel-file <path>]    # job mode
g-producer run       --config <file> (--recipe <id|name> | --id <outputId>) [--input <slot>=<file> ...] [<file>]
                     [--out-dir <dir>] [--out-name <f.wav>] [--result <file>] [--dry-run]            # simple mode
g-producer test      --config <file> (--recipe … | --id …) [--input …]       # temporary render, nothing published
g-producer print-cmd --config <file> (--recipe … | --id …) [--shell posix|cmd|powershell]
g-producer validate  --job <job.json> | --config <file>
g-producer serve     --config <file> [--port <n>]                               # the web interface, this machine only
g-producer doctor    [--config <file>]                                          # ffmpeg found? filters present? adapters load?
g-producer list      --config <file>
g-producer --version [--json]
```

- *Recipe* is the contract's word for a **production**; `--id` selects the recipe whose `outputId` equals it (F-1).
- Equivalent of the original, which takes a config path and a playout item ID: `g-producer run --config
  config.json --id 5807`. Legacy-style switches (`/config=…`) are not supported.
- No window, no prompt, no stdin, no dependency on a desktop session; suitable for a service or a container.
- Exit codes: `0` ok · `10` input error · `20` render error · `30` environment error · `40` adapter error · `50`
  interrupted · `1` internal; every failure also carries a stable `error.code` in the result file
  (`CLI-CONTRACT.md` §5).
- Output is quiet by default (stderr only); `-v` for details; no colour when not a terminal.

### 4.5 Web interface (M2: built in 0.2.0, see DECISIONS D-047…D-051)

Maps one-to-one onto the original's layout, plus what the improvements need.

| Area | Content |
|---|---|
| Productions list | search, add, remove, duplicate; badges: invalid / has warnings |
| Production details | name, local id, output ID, output path (file picker limited to what the server may see), options |
| Element cards | like the original's edit dialog: file with a browser, **type** menu, slot name, level sliders (dB), CUT OUT, voice points (auto / whole file / typed); up/down; Add Element. CUT IN and MIX appear for fixed elements when the options `applyCutIn` / `anchor: mix` are on (0.3.0); the external ID belongs to the Zenon adapter (M4) |
| Timeline (read-only, live) | bars for each foreground element placed at its computed delay, the bed layer with its level and fade, markers for points, total length, gap warnings |
| Waveform | per element, opened on demand: peak envelope with draggable CUT IN / MIX / CUT OUT markers (built in 0.3.0); silence suggestions shown as dashed markers with "Use as CUT IN / CUT OUT" buttons |
| Buttons | Add, Remove, Add Element, **Test** (render + play in browser), **Generate**, **Copy CMD**, **Save** |
| Messages | all validation messages with codes; one place for run results and logs |

Quality rules: strict CSP, no inline scripts or styles, no CDN, system fonts, keyboard accessible, dark by default
with light / follow-system, English / Italiano / Español (English at first start, choice remembered), tip box in
Help & About (`DECISIONS.md` D-010 lists the hub-standard items that apply).

### 4.6 Improvements (all opt-in, `ENGINE.md` §6)

| Id | Improvement | Pri | Notes |
|---|---|---|---|
| IM-1 | True crossfade between foreground elements (`afade` on the unchanged timeline; `acrossfade` evaluated) | S (v1.x) | keeps the total |
| IM-2 | Use of the MIX point (`anchor: mix`) and of CUT IN (`applyCutIn`) for fixed elements | S (v1.x) | trims elements; beds and auto voices already use the new rules |
| IM-3 | EBU R128 normalisation of the final mix (two-pass `loudnorm`) | S (v1.x) | default −23 LUFS / −1 dBTP / LRA 11, configurable |
| IM-4 | Waveform preview with draggable points | C (v1.x/2) | needs the web interface |
| IM-5 | Silence detection to **suggest** CUT IN / CUT OUT of fixed elements (voices already have it, FR-30) | C (v1.x/2) | never automatic |
| IM-6 | Clip guard: report peak, warn above −0.1 dBFS, optional limiter | S | `normalize=0` can exceed 0 dBFS |
| IM-7 | Watcher driver: a recipe starts by itself when its watched files are updated (any / all / N of them, after the file stops changing) | built in 26.12.1 (owner's request, 2026-12-01) | `ARCHITECTURE.md` §8, manual chapter "In a radio station" |

## 5. Not to replicate

- The one configuration parameter of unknown role: not carried over; if a need
  appears, it will be specified as a named, documented option.
- Credentials in clear text in the config file; any password/token field in a config is rejected.
- Dependence on a playout system's database for the tool to start.
- The original's hard 2–3 element limit and its hard mute window (replaced by beds with a fade-out).
- Importing the original's existing productions: not planned (the owner recreates them once with the new model).
- Exact reproduction of the original's command string (the numbers are what matters).

## 6. Non-functional requirements

| Id | Requirement |
|---|---|
| NF-1 | **Built for anyone:** nothing of the author's machine in code, defaults, tests, docs or history; the tool reads its environment (ffmpeg, folders) at run time |
| NF-2 | **Independent core:** no import of an adapter or of a playout name inside `packages/core` (checked by a test) |
| NF-3 | **Safe files:** temporary name + rename; no half files; old output kept on failure; missing folders never created |
| NF-4 | **No secrets** in the repository, config files, logs or errors |
| NF-5 | **Determinism:** same input → same command and same numbers; golden tests on the formula |
| NF-6 | **ffmpeg external:** not bundled; located at run time; `doctor` explains what is missing |
| NF-7 | **Safe invocation:** argv arrays, never a shell string; file names cannot inject options or filters |
| NF-8 | **Platforms:** Windows, Linux, macOS (see below); long paths and spaces in paths work |
| NF-9 | **Performance:** a 3-element production of a few minutes renders in well under a minute on ordinary hardware (ffmpeg-bound); start-up of the CLI under one second |
| NF-10 | **Honest documentation:** README "Not validated" list; a result is "tested" only on the system it ran on |

**Systems** (hub standard asks which make sense): **Windows** yes (the original runs there and playout
automation usually does); **Linux** yes (servers, containers, the same code); **macOS** yes (no extra work), but
*untested* until the owner or a user can run it. Recorded in the state file; decision O-4 adds the packaging
view.

## 7. Milestones

| M | Content | Exit criterion |
|---|---|---|
| M0 | These documents | owner approves, open decisions answered |
| M1 | Core (typed elements, beds, slots, auto voice points) + CLI + inline and JSON sources + golden tests + `doctor` + safe files | formula golden tests green; renders synthetic fixtures; first **beta** `0.1.0` (pre-release, private). **Status 2026-11-29: code complete; CI green on Linux, Windows, macOS and the container build (51 tests; the 7 robustness tests are skipped on Windows); beta not published** |
| M2 | Local server + web interface (EN/IT/ES), Test/Generate/Copy CMD/Save, live timeline | covers every control of the original; end-to-end test with a browser. **Status 2026-11-29: built in 0.2.0 (75 tests, browser test on Chromium/Linux); waveform and CUT IN/MIX of fixed elements deferred to M3** |
| M3 | Improvements IM-1…IM-7 selected by the owner | each with tests; defaults unchanged. **Status 2026-11-29: IM-1…IM-6 built in 0.3.0 (97 tests); IM-7 (folder watcher) not planned now** |
| M4 | Zenon adapter + sidecar | needs the interface description (`ARCHITECTURE.md` §7.3); contract tests green |
| M5 | Hand-over: README, manual in 3 languages, packaging, card, skill, release `YY.M.N` | hub definition of done. **Status 2026-11-30: everything prepared except the release itself (0.4.0): manual and PDFs, icon, screenshots, single-file programs, release workflow, card and guide skill in review; the release needs the owner's "pubblica"** |

## 8. Definition of done for the first public release

The hub checklist (`apps/STANDARD.md`, "Definition of done") applies in full, plus: golden tests green; the corpus
check of `ENGINE.md` §8.4 run by the owner and its result recorded (no data in the repository); the examples of `ENGINE.md` §5.5 as golden tests; adapter recipe tested by a throw-away adapter in the test-kit.
