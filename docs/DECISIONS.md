# DECISIONS

Log of decisions. Status: **Accepted** (given in the brief or confirmed by the owner), **Proposed** (made by the
assistant, waiting for the owner's approval), **Open** (the owner must decide). On 2026-11-29 the owner approved the
documents and every proposal in sections B, B2 and B3 (D-004…D-041): they are all accepted, with the changes noted
in the rows (D-004 narrowed by D-033; D-012, D-014, D-015 superseded). Newest decisions are added at the
end of each section; nothing is deleted, a changed decision gets a new entry that supersedes the old one.

## A. Accepted (from the brief)

| Id | Date | Decision | Why |
|---|---|---|---|
| D-001 | 2026-11-29 | **Clean-room reimplementation.** No code or text of the original is copied, decompiled or paraphrased. The only input is the observed behaviour in `ENGINE.md`. The original product is not named in this repository. | Legal and ethical hygiene; the repository is meant to become public |
| D-002 | 2026-11-29 | **The engine is independent of any playout system.** Integrations are adapters behind ports; today only Zenon is planned. Defaults work without Zenon: points typed by hand or read from JSON. | Architectural priority of the brief |
| D-003 | 2026-11-29 | The repo `CLAUDE.md` is the hub pointer **plus** a short list of project rules (the pointer file alone would hold nothing project-specific). Deviation from "pointer only", requested by the owner. | The owner asked for a `CLAUDE.md`; the project rules are public-safe |
| D-007 | 2026-11-29 | **No secrets in the repository or in config files.** Adapters take credentials from environment variables or the OS keystore; the schema rejects secret-looking fields. | Brief constraint; the original kept credentials in clear text |
| D-008 | 2026-11-29 | **ffmpeg (and ffprobe) is an external dependency**, located at run time, not bundled. | Brief constraint; the licence of a build depends on how it was compiled, and the user keeps control of the version |
| D-009 | 2026-11-29 | CLI and web interface are separate from the engine (drivers over one application service). | Brief constraint |
| D-011 | 2026-11-29 | **Destination: OnAir Garage (onairgarage.com).** What form it takes is open (O-1). | Brief |
| D-021 | 2026-11-29 | **O-1: destination = downloadable app** (CLI + local web interface), downloadable from OnAir Garage; the same server is also the self-hosted form. A browser-only tool is not pursued now (the pure core keeps that door open). | Owner's answer |
| D-022 | 2026-11-29 | **O-2: sources in v1 = manual (inline points) + JSON points file.** | Owner's answer |
| D-023 | 2026-11-29 | **O-3: start mode in v1 = CLI only.** No watched folder. The local HTTP server is introduced in M2 *only* to serve the web interface (loopback, no public API promised). | Owner's answer; the web UI needs a local server |
| D-024 | 2026-11-29 | **O-4: Node.js (LTS) + TypeScript, no Electron in v1.** Single-file executable per system where practical. Systems: Windows yes, Linux yes, macOS yes (untested). | Owner's answer |
| D-025 | 2026-11-29 | **O-5: web interface after engine and CLI** (milestone M2). | Owner's answer |
| D-026 | 2026-11-29 | **O-6: UI and CLI messages in English, Italiano, Español** (hub standard); English and Italian complete from the start, Spanish translated from English before the first public release. | Owner's answer |

## B. Proposed by the assistant: **approved by the owner on 2026-11-29**

| Id | Decision | Reason |
|---|---|---|
| D-004 | **UNDER REVISION (2026-11-29):** the owner invited new and better logic, so the legacy formula becomes one *mode* kept for tests and fidelity, not necessarily the default model (see `RIPRENDI-QUI.md`, «Nuovo modello»). Original text: **Legacy-compatible by default, improvements opt-in.** With default options the engine reproduces the verified formula exactly; crossfade, MIX anchoring, CUT IN, loudness, mute windows are options. | Fidelity can be tested with golden tests; no surprise for a station that switches |
| D-005 | **All times are integer milliseconds** inside the engine; inputs may be `ms`, `s.ms` or `mm:ss.mmm`; fractions are rounded half up on entry. `-t` printed in seconds with 3 decimals. | Removes float drift; the formula is exact in integers |
| D-006 | **Golden tests assert numbers and graph structure, not the original's exact command string.** | The formula was verified, the byte layout of the string was not and has no value |
| D-010 | **Hub-standard items that apply** (and are therefore part of "done"): three UI languages (English default), dark/light/system theme, tip box in Help & About, backup of settings where there are settings, user manual in 3 languages as PDFs on the release, MIT licence, CHANGELOG, README with "Not validated", CI and dependabot, skill-guida `g-producer-guide`, card in the hub. | `apps/STANDARD.md`; listing them now avoids rework |
| D-012 | **SUPERSEDED by D-029** (2026-11-29). Was: **3-element mute window:** generic `muteWindows` field; **default off** until the rule is verified; then a named preset on by default only in the legacy-compatible profile. Verification script written in M1, data never in the repo. | Nothing is guessed; the owner has the corpus (`ENGINE.md` §5) |
| D-013 | **Crossfade implemented with `afade` on the unchanged `adelay`/`amix` timeline**; `acrossfade` evaluated in M3 as an alternative. | `acrossfade` shortens the result by the overlap and breaks the verified total |
| D-014 | **SUPERSEDED by D-027.** Was: `role` (0/1/2) is carried as an **opaque tag**; the engine does not interpret it until its meaning is known. | Unknown semantics |
| D-015 | **SUPERSEDED by D-028.** Was: Element count limited to 2–3 by a schema constant (the formula itself works for any N). | Matches what was observed; raising it later is trivial |
| D-016 | Adapters are **statically registered**; no loading of code named in a config file. | A config must not be executable |
| D-017 | Output defaults 48 kHz, stereo, `pcm_s16le`; every input is explicitly converted with `aformat`. Configurable. | Deterministic mixing; original format unknown (E-5) |
| D-018 | This is neither the hub's "desktop (Electron)" nor its "static PWA" category: it is a **local tool** (CLI + local server + web UI, optionally in a desktop shell). To be recorded under "Exceptions" in `apps/STANDARD.md` now that packaging is decided (D-021, D-024). The assistant will propose that hub change in a separate PR. | The hub says deviations are recorded, not hidden |
| D-019 | Documentation language: technical docs in English (repository becomes public, standard says so); `RIPRENDI-QUI.md` in Italian (owner's working file). | `apps/STANDARD.md` working rules |
| D-020 | Development phases and release numbering: betas `0.N.P` as private pre-releases; first public release takes `YY.M.N`. | `apps/STANDARD.md` |

## B2. New model, from the owner's answers of 2026-11-29: **approved by the owner on 2026-11-29**

The owner gave **freedom to use new and better logic** and answered four design questions: structures needed (all
four: Opening+Bed + Vox; + final Element; Bed + several Vox; only Elements), bed at the end of the voice
(**fade-out**), voice file (**fixed path + override from the command line**, points measured automatically),
existing productions (**start from scratch**, no importer). Described in `ENGINE.md` §5.

| Id | Decision | Reason |
|---|---|---|
| D-027 | **Typed elements:** `opening-bed`, `vox`, `element`, `bed` (the original's four types) with new, explicit semantics: foreground sequence by the verified rule, bed layer under the voices. Supersedes D-014. | Owner's description of fixed vs variable elements |
| D-028 | **No fixed element limit** (soft warning above 8). Supersedes D-015. | The structure "Bed + several Vox" needs it |
| D-029 | **The original's mute window is replaced by an explicit bed fade-out** (default **300 ms**, level `underGainDb` **−12 dB** under voices, ramp 300 ms; all three adjustable). **Values confirmed by the owner on 2026-11-29**: −12 dB is a starting point to be tried by ear; the fade is short (0.3 s) and it **ends exactly when the last voice ends**. `muteWindows` remains a low-level, off-by-default field. Supersedes D-012. | The rule was never recovered; the intent is clear |
| D-030 | **Slots:** a named element whose file is replaced at run time (`--input <slot>=<file>`); the project keeps a default path. | Owner's answer: fixed path + CLI override |
| D-031 | **Voices get automatic points** (`silencedetect`, −50 dB, 100 ms; leading silence removed, **confirmed by the owner**), shown and overridable; modes `auto` / `whole-file` / `manual`. | Voices change every run and have no hand-set points outside a playout system |
| D-032 | **Levels in dB** (`gainDb`, `underGainDb`); 0 dB = unchanged. | Owner's reading of the original's *Attenuation* slider |
| D-033 | **D-004 narrowed:** the legacy formula is the sequencing rule of the foreground and the whole behaviour of "only elements, no bed" productions (golden tests kept); the typed model is the default for new productions. | Owner invited new logic |
| D-034 | **No importer of the original's productions** in v1 (the owner recreates them once). | Owner's answer |
| D-035 | The Zenon adapter also provides the **output location** (`OutputLocator`): the final file goes where the output ID says; `test` writes elsewhere. File path rule: ID zero-padded to 10 digits in five 2-digit groups. | Facts F-5, F-7 |

## B3. CLI contract for launching programs (2026-11-29): **approved by the owner on 2026-11-29**

Requested by the team of a web portal that may one day launch G-Producer (the portal is not named here, D-040).
Described in `CLI-CONTRACT.md`.

| Id | Decision | Reason |
|---|---|---|
| D-036 | **Two CLI modes with one engine:** *job mode* (`run --job job.json`, result file) and *simple mode* (arguments with `--input slot=file`, placeholders substituted by the caller). Exit codes by category (0, 10, 20, 30, 40, 50, 1) plus stable `error.code` strings; supersedes the exit-code list of the first draft. | Cheap integration for any caller; a caller that checks only "zero or not" keeps working |
| D-037 | **Safe, idempotent writes:** render in a private temporary folder inside the output folder, ffprobe check, atomic rename, cleanup on failure/interrupt, lock per output file, stale-temp cleanup. Inputs are fingerprinted before and after; a change aborts with `INPUT_CHANGED_DURING_RUN`. | A file may be replaced while a render runs; ffmpeg killed by SIGTERM leaves a partial file (observed) |
| D-038 | **Bit-exact renders** (`-fflags +bitexact`, `-flags:a +bitexact`, `-map_metadata -1`). | Same job → same bytes; no encoder version in the file (two identical renders gave one SHA-256) |
| D-039 | **Interruption:** signals on Linux/macOS; on Windows Ctrl+C/Ctrl+Break and a portable **cancel file**; hard kills are cleaned up by the next run. | `TerminateProcess` cannot be caught |
| D-040 | **G-Producer knows nothing about its callers:** no program that launches it is named in code, docs, tests or config; the CLI contract is the only coupling. | Owner's requirement (separate projects) |
| D-041 | **Declared in the README, with status:** Linux (incl. container), Windows, macOS; typical duration (seconds; measured once); parallel runs allowed (same output serialised). "Tested" marks only after the M1 CI matrix runs. | Honest documentation (hub standard) |

## B4. Decisions taken while building M1 (2026-11-29)

| Id | Decision | Reason |
|---|---|---|
| D-042 | **One npm package with folders**, not separate packages: `src/core` (pure), `src/app` (run service, safe files), `src/ffmpeg`, `src/adapters`, `src/cli`, `src/compose.ts`. The dependency rule is enforced by a test (`test/arch.test.ts`). Split into packages later only if a second consumer needs it. | Simplest thing that keeps the boundary honest |
| D-043 | **The bed fade ENDS at the end of the last voice** (owner); the total length is therefore `fgEnd + endGap`, and `apad=whole_dur` guarantees the planned length when every input ends early. Supersedes the first draft of D-029 (fade after the voice). | Owner's answer; found while building: a voice as the last input has no tail for `-t` to cut |
| D-044 | **`underGainDb` is an extra attenuation**: level under a voice = `gainDb + underGainDb`. | Keeps a quiet bed quiet; one number to tune |
| D-045 | **Scope of M1 as built:** typed elements, slots, automatic voice points, beds with loop, `points-json`, the full CLI contract, doctor, tests. Not in M1: web interface (M2), crossfade, MIX anchoring, CUT IN for fixed elements, loudness (M3), Zenon (M4), `muteWindows`. Options outside this list are rejected as unknown. | Keeps the first beta small and honest |
| D-046 | **Node.js 22.18+ runs the TypeScript directly** (type stripping) for development and tests; `npm run build` compiles to `dist/` for use. Imports use `.ts` extensions (`rewriteRelativeImportExtensions`). | No build step in the test loop |

## B5. Decisions taken while building M2 (2026-11-29)

| Id | Decision | Reason |
|---|---|---|
| D-047 | **The interface is plain files** (HTML, CSS, JavaScript modules; no framework, no build step, no CDN) served by a **Node server without dependencies**. Strict CSP (`script-src 'self'`, no inline script or style), no `innerHTML`, no external address except the support page link; a test enforces these. | Hub standard (strict CSP, no CDN); nothing to keep up to date |
| D-048 | **The server listens on the local machine only** and refuses any other address. Guards: `Host` must be its own address (DNS rebinding), every change needs the custom header `X-G-Producer: 1` and a same-origin `Origin`. Remote use = reverse proxy that authenticates. Supersedes the "bind address plus token" idea of the first draft. | A local tool must not become a remote file browser by accident (the page can list the folders of the computer) |
| D-049 | **What you see is what runs:** Test and Generate use the recipe in the editor (sent in line), Save writes the configuration atomically with one backup per session, and a new recipe whose id exists is refused. Test renders into a temporary folder and serves the audio with range requests; only the last 5 renders are kept. | Avoids "I forgot to save"; found by tests: saving a new recipe with an existing id had overwritten the old one |
| D-050 | **M2 scope:** fixed elements show CUT OUT only (CUT IN and MIX are not used by the engine until M3); waveform and silence suggestions are deferred to M3. A new recipe is valid from the start: an element with no file becomes a slot named after its type. | Honest controls: nothing in the page that does not change the result |
| D-051 | **Standard items in the page:** English at first start, language and theme remembered in the browser (per-viewer convenience only), the three languages with a test that compares the keys, placeholders and the use of every text, the tip box at the bottom (texts and links of `apps/COMMON-FEATURES.md` §6, tested), Help & About with *Copy support info* (no file names, no settings). | Hub standard |
| D-052 | **Version 0.2.0** for M2 (betas are `0.N.P`). | `apps/STANDARD.md` |

## B6. Decisions taken while building M3 (2026-11-29)

| Id | Decision | Reason |
|---|---|---|
| D-053 | **All M3 options are opt-in and default to the original's behaviour** (`applyCutIn` off, `anchor: cutOut`, `crossfadeMs: 0`, `loudnessTargetLufs: null`). The one exception is `guardClip: warn`, which only measures and reports. | D-004: nothing changes for an existing recipe |
| D-054 | **General formula with CUT IN and MIX**: `handoff = anchor − start`, `end = cutOut − start`, `total = max(delay + end) + endGap`; with the defaults it is the verified formula (golden tests unchanged, plus new ones for each option and a property test). | `docs/ENGINE.md` §6 |
| D-055 | **Cross-fade with `afade` on the unchanged timeline** (D-013 confirmed by building it): equal-power curve, total and delays unchanged (property test), not after an opening+bed, no fade-out of a voice. | `acrossfade` would shorten the result |
| D-056 | **Loudness in two passes**, linear: float intermediate, `loudnorm` measured values, `aresample` back to the output rate, length forced with `apad` and `-t`. Reported result is measured again. | EBU R128; accuracy within 1 LU in the tests |
| D-057 | **The clip guard is on by default and only reports** (`warn`); `limit` is a choice. Result file gets an additive `audio` field. | A hot mix should never be a surprise |
| D-058 | **Waveform and silence suggestions are served by the local server** (peaks from ffmpeg at 8 kHz mono, cached) and drawn on a canvas; markers move the points of the element, nothing is applied without a click. A double click puts a missing point. | The page has no audio logic (D-009) |
| D-059 | **Version 0.3.0.** `IM-7` (folder watcher) is not built: it is not needed now. | `apps/STANDARD.md` betas |

## B7. Decisions taken while preparing the hand-over (M5, 2026-11-30)

| Id | Decision | Reason |
|---|---|---|
| D-060 | **Distribution: one single-file program per system** (Node single-executable, with the web interface inside) in an archive (`.zip` on Windows, `.tar.gz` elsewhere), plus three manual PDFs and `SHA256SUMS.txt`. **No installers** (it is a command-line / local-server tool). A deviation from `apps/STANDARD.md` ("Installer names", guided update), to be recorded under "Exceptions" there once the owner confirms. | D-018, D-024: CLI + local web UI; nothing to install except ffmpeg |
| D-061 | **No in-app update check**: the program contacts nothing; new versions come from the tool page / release page. | Privacy statement of the manual and Help page |
| D-062 | **Release only by hand, from `main`, with `release_version`** equal to `package.json` and a section of `CHANGELOG.md`; a version `0.N.P` is a pre-release; a public one is `YY.M.N` higher than the latest release; the tag is created by the workflow. Rules in `scripts/check-release.mjs` (tested). Without a version the workflow only builds. | `lifecycle.md`, "Fare una release" |
| D-063 | **CI proves what is claimed**: the interface test runs in a real browser on three systems (Playwright installed in CI, not a dependency) and the single-file program is built and started on four systems (Windows, macOS ×2, Linux). | Closes the "not tested on Windows/macOS" gaps |
| D-064 | **Signing**: macOS program signed ad hoc by the build script; Windows and Linux unsigned; the first-start warnings are in the manual. | `apps/STANDARD.md`, "Build and release" |
| D-065 | **(Done: 26.12.1, 2026-12-01.) The first public version number is chosen at release time** (`YY.M.N` of the month of release) by a release commit that renames the `CHANGELOG` heading and updates `package.json`, `src/version.ts`, the guide skill and the card; until then versions are betas `0.N.P`. | The month is not known before "pubblica" |

## B8. Found by the owner's first try (2026-12-01)

| Id | Decision | Reason |
|---|---|---|
| D-066 | **App mode:** `g-producer app`, and a bare `g-producer` in a console (a double click), start the local interface with a configuration in the user's own folder (created empty, never overwritten), open the default browser, keep the window open and say where the recipes are, in English, Italiano or Español by the system language; on an error in a double click the window waits for Enter. Without a console (a pipe, a service) a bare call still prints the help and exits 10, so the CLI contract is untouched. The page shows a banner when ffmpeg is missing. | A downloaded program that flashes and closes when double-clicked is not an app (the owner's first try on Windows) |

## B9. Version numbers after the first release (2026-12-01)

| Id | Decision | Reason |
|---|---|---|
| D-067 | **Versions are `YY.M.N`** (year, month, number of the release in that month): 26.12.1, 26.12.2, … and 27.1.1 in January. No letter suffixes (`26.12.1a`): `package.json` must be valid semver, and the in-app and workflow comparisons, the hub scripts and the tags all compare numbers. A fix released after 26.12.1 is 26.12.2. Until the first release is published, fixes stay inside 26.12.1. | `apps/STANDARD.md` ("Versions are `YY.M.N`"); `scripts/check-release.mjs` |

## B10. Owner's answers of 2026-12-01 (after trying the program)

| Id | Decision | Reason |
|---|---|---|
| D-068 | **Automatic start (watcher).** A recipe has an optional `trigger`: up to 20 files to watch (each may feed a slot), a rule (`any`, `all`, or a number) and a wait time (default 5 s). Files are polled (reliable on network folders), counted as updated when they stop changing, and files already there at launch start nothing. A retryable failure (a file changed during the run, an output in use) is tried again after a few seconds; a bad file is reported once and not retried. It runs inside the page process or headless (`watch`). The downloader route needs no new code: `run --input slot={filepath}` already works. | Owner: start by a file update, or after X files have been updated, with or without the downloader |
| D-069 | **Tip box in Help & About**, not on the main page (hub standard §6, as in the other apps). | Owner |
| D-070 | **Roadmap from the owner's answers** (order: station use first, then interface): (1) a more polished interface, (2) a guided way to create a show, (3) a more graphical timeline editor, (4) a real window instead of the browser. Zenon starts with ID → file by the path rule and points measured from the audio (no database); reading points from Zenon's database follows when the schema and a read-only access are available. Not done yet. | Owner's choices |
| D-071 | **Interface iteration 1** (done): watched files are chosen with one switch per element of the show, "Add files…" (picker with tick boxes, opening in the folder of the files already chosen), drag and drop on the card (needs the real path, so only in the desktop app) and three large start choices; guided **New show** in three steps (template, files, output + automatic start) that creates an already-saved recipe, measuring lengths on the server; the end of an opening or jingle on the timeline is draggable (and keyboard operable); sticky header, sidebar and action bar. Still plain HTML/CSS/JS, strict CSP, no `innerHTML`. | Owner's request of 1 Dec |
| D-072 | **Standalone desktop app: Electron** (owner's choice, 1 Dec). The window shows this same interface from the in-process local server (no second UI), with a preload bridge `window.gp` for native file dialogs and drop paths. The command line without a window stays for servers and callers. It brings the full OnAir Garage desktop standard: tray, start at login, keep awake, single instance, remembered window, installers, guided update, logs, backup, Settings tabs, ad hoc signature on macOS. This supersedes the exceptions of D-024/D-060/D-061 (no installer, no guided update, no Electron) once built. Built (D-073). | Owner's answer, hub `apps/STANDARD.md` |
| D-073 | **Desktop shell as built.** `desktop/main.ts` (bundled by esbuild to `build/desktop/main.cjs`) starts the same local server in process on a free port and shows it in a sandboxed window (context isolation, no Node in the page); `desktop/preload.cjs` exposes `window.gp` (native dialogs, dropped-file paths, settings, update, logs, support info) and the main process re-checks every call and only opens allow-listed addresses. Shared modules are copied with their `garage-common` headers (`updater`, `logs`, `support`, `backup`) in typed form; the update steps live in a testable state machine (`src/desktop/update-controller.ts`). Installers are built by electron-builder (`G-Producer-Setup-<V>.exe`, `-arm64.dmg`, `-x64.dmg`, `.AppImage`); the release also carries the single-file command-line program per system (`G-Producer-CLI-…`) for servers. The window loads the server, so the page is the same in the app and in a browser; the desktop-only parts (Updates tab, options of the computer, native dialogs) appear only where `window.gp` exists. | Hub `apps/STANDARD.md`, `apps/COMMON-FEATURES.md` |
| D-074 | **Zenon M4a: the file from the ID, points measured from the audio.** The `zenon` adapter returns only the media path (root from `options.root`, never in the repository); the engine's existing automatic mode measures the points. Reason: the database schema and the unit of the stored points are still unknown (E-8), and a measured point is always correct for the file actually played. IDs are validated as 1 to 10 digits so no path can escape the root. M4b (stored points) stays open. | Owner's go-ahead 2026-12-03 |
| D-075 | **Choosing a Zenon ID in the interface.** Each element card has *File | Zenon ID*; an ID element is saved as `ref` (no `media`, no slot). The Zenon folder is saved once in the configuration as the adapter `zenon` (`PUT /api/zenon`, absolute path, must exist; the server reports if "Sounds" is missing), and `GET /api/zenon/item?id=` says whether the file exists. **Typed points may now accompany a `ref`** (the earlier rule "points or ref, not both" is dropped; the run already gave typed points priority over the source's): needed because the Zenon adapter returns no points, so a fixed element needs its CUT OUT typed. An ID element is not a watched slot (no automatic start from it). | Owner's request 2026-12-03 |
| D-076 | **New show with Zenon IDs; the Italian word is "show", not "ricetta".** Each part of the guided creation is *File* or *Zenon ID*; a part by ID must be found before the step can continue, an opening or jingle gets its CUT OUT from the file's length (opening: at most 6 s, as before), a voice by ID is measured and, having no file to watch, offers no automatic start. The folder of Zenon is asked in the wizard if not yet set. In the Italian texts (interface, manual, README, program messages) a recipe is called "show"; code, JSON, `--recipe` and the English and Spanish texts are unchanged. | Owner's requests 2026-12-03 |
| D-077 | **Two ways to work, one word.** G-Producer works on its own (elements chosen with *Browse…*) or with Zenon (elements found from their ID, as the tool it replaces did). The Zenon folder, needed only for the second way, is set in *Settings → General* (also asked inline when an ID is first used); there is no built-in default path (unknown): empty means Zenon is not used. The file proposed for an ID is shown with its length. The word is **show** in all three languages of the interface, manual and program messages (supersedes the Italian-only part of D-076); code, JSON and `--recipe` keep *recipe*. | Owner's requests 2026-12-03 |
| D-078 | **An element chosen by ID with no CUT OUT plays the whole file.** The WAV files of the archive carry no metadata (checked on a real file: size = 44-byte header + the audio, no title, no markers), so name and stored points are not in the file; the original shows stored points that are NOT the whole file (an item of 05:39 showed Cut In 00:25, Cut Out 05:23, Mix 05:20, with Mix before Cut Out). So whole-file is only a fallback for when nothing better is known. Default: CUT IN 0, CUT OUT at the end of the file; a typed point always wins. Applies only to an element with a `ref`; a plain file still needs its CUT OUT. The real stored points and the name stay with M4b (database), or with measuring the audio if that turns out to reproduce them. | Real archive, 2026-12-03 |
| D-079 | **Autonomous first; Zenon is optional; the database step is parked.** The owner's call (2026-12-03): the program must work with any playout (users will often have cheaper systems), so the way that works everywhere (files chosen with *Browse…*, points typed, dragged or suggested from the silence) is the main one. Zenon stays as an optional extra: nothing about it is shown until its folder is set in *Settings → General*. M4b (name and stored points read from Zenon's SQL Server) is **not pursued for now**: it needs an account, a schema and a first runtime dependency (`tedious`), too heavy for a feature most users will not have. Findings kept: the path rule is right on a real archive; the files carry no metadata; the stored points are not measurable from the audio. The schema-exploration script was removed (it is in the git history). Other playouts get the same optional adapter treatment only if asked (`ARCHITECTURE.md` section 7.4). | Owner's decision 2026-12-03 |
| D-080 | **Trials build Windows only; the full set is for publishing.** The owner's rule (2026-12-04, after the free GitHub Actions minutes ran out: macOS minutes count ten times, Windows twice). *Build installers* without a release version builds the Windows installer only (`scripts/build-matrix.mjs`); with a release version it builds all four systems. *CI* is the light job described in D-083. | Owner, 2026-12-04 |
| D-081 | **Categories** follow the hub standard: a free-text `category` on each show (at most 60 characters), `settings.categoryColors`, a pure module (`src/app/categories.ts`, browser twin `web/categories.js`, a test keeps the two in step); rename merges, delete asks where the shows go; included in the backup. | Owner, 2026-12-04 |
| D-082 | **Alerts.** Per show an optional `expect` (`every` hours/days/weeks): nothing = no alarm. A show is late after its period plus a margin of a fifth of it (30 min to 12 h), counted from the last good run, or from when the expectation was first seen. Every real run (page, automatic start, command line) is recorded in `g-producer-runs.json` next to the configuration; test renders and dry runs are not runs. Failed (after N in a row, default 1) and late are on, recovered is off; each is said once and again only after a good run, and is remembered only once delivered (`alert-state.json`, never in a backup). Channels: desktop notice, Telegram, email; three tries (now, 10 s, 60 s); settings in `g-producer-notifications.json` with secrets sealed by the system keystore; headless runs read `G_PRODUCER_TELEGRAM_TOKEN` / `G_PRODUCER_SMTP_PASSWORD`. **Email: see D-085.** | Owner (request) + chat (details), 2026-12-04 |
| D-083 | **CI costs while the repository is private** (owner's rule, 2026-12-05, after the December usage showed CI on every push had used the free 2000 minutes: Windows counts x2, macOS x10). A pull request runs one Ubuntu job: install, typecheck, tests, build; no Windows, no macOS, no packaging, no container, no browser for the interface tests (they skip there). The full round (Ubuntu, Windows and macOS tests with the browser, the single-file program on three systems, the container) runs only by hand (*CI* > Run workflow > `full`) and, rebuilt, in *Build installers*; never on a pull request or on a push to `main`. Every workflow has `concurrency` with `cancel-in-progress`, `timeout-minutes` on every job and `cache: npm`; pull requests ignore `**.md` and `docs/**`; nothing is scheduled; Dependabot is monthly with at most 2 open pull requests. Estimate for a pull request run: one Ubuntu job of about 3.5 minutes = about 4 billable minutes (limit: 10). Few pushes: one draft pull request that grows, pushed at the end of a step. *Build installers* stays by hand. | Owner, 2026-12-05 |
| D-084 | **The playout product is called "Zenon Media" in every text the user reads** (interface in en/it/es, manuals, README, changelog). Owner's call (2026-12-05). Internal names stay short: `zenon` in code, i18n keys, adapter type and URLs, and in the internal documents. The tip-jar image comes from the OnAir Garage site (owner, 2026-12-05). | Owner, 2026-12-05 |
| D-085 | **E-mail alerts use nodemailer, like the other OnAir Garage apps.** The owner's call (2026-12-05): the small SMTP client written for D-082 is replaced by nodemailer (`src/app/smtp.ts` keeps the same `sendMail` and options; it is the only run-time dependency). Same rules as the other apps: one message, every recipient in Bcc (`To` is `undisclosed-recipients:;`, never the sender), TLS from the start or STARTTLS, and with a user name the connection must be encrypted (`requireTLS`: the password is never sent in clear text), timeouts 15/15/20 s, the EHLO name is `localhost` (never the name of the computer). A refused recipient is named; all refused is an error. | Owner (request) + chat, 2026-12-05 |
| D-086 | **Overlap at full level, two independent options (owner, 2026-12-09).** `duckHoldMs` (default 0): the bed of an opening+bed keeps full level for this long after the voice has entered, then ducks over `duckRampMs`. `openingCrossfadeMs` (default 0): the voice after an opening+bed fades in (`qsin`) while the bed ducks; the bed is never faded out. Both leave delays and total unchanged and are off by default (D-053). | The jingle tail under the first words at full level, as in the original, and a soft entrance of the voice, each on its own |
| D-087 | **Zenon M4b: points and name from the database (owner, 2026-12-20).** Optional, read-only, off until set up in Settings. Checked on a real archive (structure and one item): table `dbo.T_ROTATION`, key `NUM_ROTATION` = the number in the file name, `CUT_IN`/`CUT_OUT`/`MIX`/`INTRO`/`MASTER_LENGTH` in whole ms, `MIX` = overlap before the Cut Out (mix point = Cut Out − Mix; the real item matched the original's three values exactly). One parameterised `SELECT TOP 1` per item, 8 s timeouts, `readOnlyIntent`; a dedicated SQL user with `db_datareader` that the Zenon Media administrator creates (the manual says how); the password is sealed with the keystore (as the alert secrets) or comes from `G_PRODUCER_ZENON_DB_PASSWORD`, never in the shows file, a backup or the repository. Driver `tedious` (pure JavaScript, second run-time dependency; its Azure sign-in libraries are replaced by a stub in the bundles, `scripts/esbuild-stubs.mjs`, which keeps the desktop bundle at about +1.3 MB). A database that is on but unusable fails the run with a clear error (never a silent fallback to other audio); an item without a stored Cut Out plays whole; points typed in the show win. | The stored points are the ones the original uses, so the montage matches; read-only and a dedicated account keep the playout safe |

## C. Open questions: all answered on 2026-11-29

| Id | Question | Answer | Recorded as |
|---|---|---|---|
| O-1 | What does "destination OnAir Garage" mean? | downloadable app | D-021 |
| O-2 | Source of cue points in v1 | manual + JSON | D-022 |
| O-3 | How is it started? | CLI only in v1 (the local server arrives with the web UI in M2) | D-023 |
| O-4 | Language / runtime / packaging | Node.js + TypeScript, no Electron | D-024 |
| O-5 | Web interface: when | after engine and CLI | D-025 |
| O-6 | UI languages | EN + IT + ES | D-026 |

Still waiting for the owner: **approval of the documents** (phase gate) and the facts F-1…F-7 (section D).

### On O-4 (technology): the comparison shown to the owner

| Option | For | Against |
|---|---|---|
| **Node.js + TypeScript** | the core's pure planner can run unchanged in the browser (live timeline, future in-browser tool); one language across core, CLI, server, UI; shared hub modules (`garage-common`) are JavaScript; fast iteration by a chat | needs a runtime (mitigated by a single-file executable build); larger installers than Rust |
| **Rust** (core + CLI + embedded web UI) | a single small static binary, ideal for unattended servers; no runtime to install; very robust process handling | the UI is still web (JS); the core would need WASM to be reused in the browser; the shared JS modules cannot be reused; slower to evolve for a chat-maintained project |
| **Electron app** (as other OnAir Garage tools) | familiar installer and update flow of the standard | a heavy shell for a tool whose main use is unattended command line; the window is secondary |

Recommendation: **Node.js + TypeScript, no Electron in v1**; the tool ships as a CLI/server (single-file
executable per OS where practical) with a browser-based UI. A desktop shell can be added later without touching
the core. Rust remains a legitimate choice if the main priority is a zero-dependency server binary; it is not
recommended here because reuse in the browser and speed of evolution weigh more for this product.
Systems: Windows yes, Linux yes, macOS yes (untested until someone can run it).

## D. Facts to collect (not decisions)

Tracked in `RIPRENDI-QUI.md` (F-1…F-7, answered 2026-11-29, residual unknowns listed there): `--id` is the output
ID of the assembled file; the four element types are Opening + Bed, Vox, Element, Bed; volume is attenuation in dB;
Test renders a file not saved under its ID; sidecar = `ID;Title;CategoryId`; Zenon file path rule known, point
units and item lookup still unknown.
| D-088 | **The release carries the installers (owner, 2026-12-21).** 26.12.1 and 26.12.2 had shipped only the single-file program (D-060) although D-072 had replaced it with the desktop app: the release workflow was never moved over. From 26.12.3 a release holds the four installers (D-073 names) and the command-line program as `G-Producer-CLI-<version>-<system>`; the workflow starts each packaged app (`scripts/smoke-desktop.mjs`) before publishing. D-060's "no installers" is withdrawn. | Owner: "le app devono avere gli installer" |
