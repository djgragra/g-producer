# G-Producer

Assembles audio elements (an opening, a bed, a voice, a jingle) into **one WAV file** with overlap, for radio.
Build a show once from the fixed elements; afterwards only the voice file changes. Runs from the command line
(no window, no prompts), as a service or inside a container, and from a web interface on your own computer. Version 26.12.5.

- Site: <https://onairgarage.com/tools/g-producer/> (published by the site after the release) · Author: Graziano Melzi · OnAir Garage · License: MIT
- Systems and what has been run: see [Systems](#systems-and-what-has-been-run)

## Install

Download the installer for your system from the release page (`G-Producer-Setup-<version>.exe`, `G-Producer-<version>-arm64.dmg`,
`G-Producer-<version>-x64.dmg`, `G-Producer-<version>.AppImage`) and check it against `SHA256SUMS.txt`. It is a desktop app: a
window, a tray icon, start at login, a guided update (nothing is downloaded or installed without a click). It needs **ffmpeg** and
ffprobe installed on the computer (not included). There is no paid signature: on Windows choose *More info → Run anyway*; on macOS
(signed ad hoc) *System Settings → Privacy & Security → Open Anyway*. For servers and for programs that launch G-Producer there is
also a single command-line program with no window (`G-Producer-CLI-<version>-<system>`). The user manual (English, Italiano,
Español) is attached to each release as a PDF.

Develop: `npm ci`, `npm test` (use `xvfb-run -a npm test` on Linux for the window tests), `npm run desktop` to open the app,
`npm run dist` to build the installer of your system.

## What it does

A show lists elements in playing order. Types:

| Type | Behaviour |
|---|---|
| `opening-bed` | one file = an opening followed by its bed. Its **CUT OUT** is the mark where the voice enters; from there it goes on as a bed under the voice |
| `vox` | the voice, usually a different file every run (a **slot**). Start and end are measured automatically (leading and trailing silence removed) |
| `element` | a fixed piece (jingle, closing) that enters when the previous element hands off |
| `bed` | a music bed under the voices; optional `loop` when shorter than the voices |

Each element enters when the previous one hands off: **delay of element k = sum of the CUT OUT points of the
previous ones**; total length = last hand-off + 100 ms. A bed plays at an adjustable level under the voice
(default −12 dB) and fades out so that it ends exactly when the last voice ends (default 0.3 s). Details and the
formulas: [`docs/ENGINE.md`](docs/ENGINE.md).

## Use

From a package use `g-producer`; from a clone of this repository use `npm start --` instead (see "Run locally").

```bash
# one-off, from a configuration file (a file of shows)
g-producer run --config config.json --recipe evening-news --input vox=/data/in/today.wav --out-dir /data/out

# the way another program launches it: a job file in, a result file out
g-producer run --job job.json --result result.json

g-producer serve --config config.json    # the web interface: open http://127.0.0.1:4710/
g-producer watch --config config.json    # no window: starts shows by themselves when their watched files are updated
g-producer doctor        # is ffmpeg there, and does it have what is needed
g-producer --help
```

The full interface for launching programs (job and result files, exit codes, error codes, interruption) is in
[`docs/CLI-CONTRACT.md`](docs/CLI-CONTRACT.md). Example of a configuration:

```json
{
  "schemaVersion": 1,
  "productions": [
    {
      "id": "evening-news", "name": "Evening news", "output": { "path": "out/evening-news.wav" },
      "elements": [
        { "type": "opening-bed", "media": "samples/opening-bed.wav", "points": { "cutOutMs": 5000 } },
        { "type": "vox", "slot": "vox" },
        { "type": "element", "media": "samples/closing.wav", "points": { "cutOutMs": 3000 } }
      ]
    }
  ]
}
```

A configuration never holds a password or a token (such a field is refused): use environment variables.

## Options of a show

All optional; with none of them a show behaves as the original tool did. In the page they are under **Options**.

| Option | Default | What it does |
|---|---|---|
| `underGainDb` | −12 | extra attenuation of a bed while a voice is on top |
| `fadeOutMs` / `duckRampMs` | 300 / 300 | bed fade-out (it ends with the last voice) and the ramp down at the entry mark |
| `endGapMs` | 100 | silence after the last element |
| `applyCutIn` | off | play fixed elements from their CUT IN |
| `anchor` | `cutOut` | `mix`: the next element enters at the previous one's MIX; the previous is stopped at its CUT OUT |
| `crossfadeMs` | 0 | equal-power cross-fade between elements; the total length does not change |
| `duckHoldMs` | 0 | the base of an opening+bed keeps full level this long after the voice has entered, then ducks; the total length does not change |
| `openingCrossfadeMs` | 0 | the voice after an opening+bed fades in over this time while the base ducks; the total length does not change |
| `guardClip` | `warn` | `warn` above −0.1 dBTP, `limit` (limiter at −0.1 dBFS) or `off` |
| `loudnessTargetLufs` | off | EBU R128 normalisation of the final mix (two passes), with `truePeakDb` (−1) and `loudnessRange` (11) |

## The web interface

`g-producer serve --config config.json` starts a small server on this computer (127.0.0.1, port 4710, or
`--port`) and the page shows your shows: add, edit, reorder elements, see the **timeline** of what will happen,
**Test** (makes a file you can listen to in the page), **Generate**, **Copy downloader command** and **Save**. Each element has a
**waveform** with draggable CUT IN, MIX and CUT OUT, and a button that suggests them from the silence. English, Italiano,
Español; dark, light or follow the system. Nothing is sent anywhere. By default only this computer can open it. **Settings → General → Network access** (off, with a
password) lets other computers of your local network open the same page in their browser: the sound of *Test* plays on the
computer you are using. Local network only, no encryption: for the internet put it behind a reverse proxy with HTTPS (inside a
container use the command line instead).

## Systems and what has been run

| System | Status |
|---|---|
| Linux | **run**: tests and builds pass (Node.js 22, ffmpeg 6.1.1, a cloud container). Primary target, including containers (a `Dockerfile` is provided) |
| Windows | **CI green** (Node 22, ffmpeg from Chocolatey): typecheck, build, `doctor` and the tests pass, including the in-process robustness tests (cancel file, timeout, replaced input, lock). The tests that send a real SIGTERM are POSIX only. The web interface is not tested in a browser there. Not run by hand |
| macOS | **CI green** (all tests, including robustness). Not run by hand; the web interface is not tested in a browser there |
| Single-file program | built and started by the CI on Linux, Windows and macOS (Apple silicon and Intel); run by hand only on Linux |
| Docker image | **CI green**: the image builds and `doctor` runs inside it. A real job inside the container is not yet tested |

**Typical duration.** An assembly of a few minutes of audio takes seconds. Measured once on synthetic audio (3
inputs, stereo 48 kHz, 4-core container): an 11-minute result in about 3.4 s. **Parallel runs:** yes; separate
runs on different output files do not interfere, two runs on the same output file are serialised (`OUTPUT_LOCKED`);
four 11-minute assemblies at once took about 3.8 s in total on 4 cores.

## Requirements

For the packaged program: only ffmpeg. To run from the source: Node.js 22.18 or later and `ffmpeg` / `ffprobe` on the PATH (or `FFMPEG_PATH` / `FFPROBE_PATH`, or `ffmpeg.path` in
the configuration, or *Settings → General → ffmpeg*). ffmpeg is not bundled: **4.3 or newer** (older than 4.4 works through a compatible mix, same result). Tested: 4.3.1, 6.1.1 (automatic tests) and 9.1 (by hand, Windows). Install it once: Windows `winget install Gyan.FFmpeg` (then restart G-Producer), macOS `brew install ffmpeg`, Linux `sudo apt install ffmpeg`.

## Not validated

- The web interface in any browser but Chromium on Linux (the browser test needs Playwright and is skipped on the CI runners); a render inside the container; manual use on Windows and macOS; any ffmpeg version other than 4.3.1, 6.1.1, 9.1 and the ones installed by the CI runners.
- The level of the bed (−12 dB) and the fade by ear on real programme material (only measured on synthetic tones).
- Voice silence detection on real speech with room noise (tested on clean synthetic tones).
- Loudness normalisation and the limiter on real programme material (tested on synthetic tones: the result lands within 1 LU of the target); the waveform on long real files.
- Any playout system: the Zenon Media adapter finds an item's file from its ID, chosen on the element's card (step M4a), and its file rule was checked on a real archive. Reading the stored cue points and the name from Zenon Media's database (M4b, read-only, with a user the Zenon Media administrator creates for it) is built and tested against a stand-in server; the full link to a real Zenon Media server is the owner's first test.
- Output identical across different ffmpeg versions (not promised).

## Run locally

```bash
npm install
npm test           # unit, golden, end-to-end (synthetic audio generated by ffmpeg) and robustness tests
npm run typecheck
npm start -- --help      # runs the TypeScript directly (Node 22.18+)
npm run build            # compiles to dist/ (bin/g-producer.js runs it)
npm run build:sea        # the single-file program in build/ (then: node scripts/smoke-sea.mjs build/g-producer)
```

Try the Zenon Media IDs without Zenon Media: `npm run try:zenon` builds a fictitious archive (synthetic tones in the `Sounds/GG/GG/GG/GG/GG.wav`
layout), a show that uses three IDs, and opens the interface on it (needs ffmpeg). `-- --ask-folder` leaves the folder out, to
try the first-time *Browse…* step; `-- --no-serve` only builds the folder, to point the desktop app at it.

## Structure

`src/core` pure model, validation, planner, command builder (no I/O) · `src/app` the run service, the show store and safe
file handling · `src/ffmpeg` ffmpeg/ffprobe · `src/adapters` source adapters · `src/cli` the command line ·
`src/server` the local server · `web/` the interface (plain HTML, CSS and JavaScript, no framework, no CDN) ·
`docs/` specification, architecture, engine, CLI contract, decisions, `docs/manual/` user manual (3 languages), `docs/screenshots/` ·
`scripts/` build of the single-file program, release checks · `assets/` icon · `test/` tests.

## Credits

Dependencies at run time: none (the program embeds Node.js, MIT). Development and packaging: TypeScript, `@types/node`,
esbuild and postject (Apache-2.0 / MIT). Tip-jar picture: OnAir Garage. Uses the user's own ffmpeg (LGPL/GPL, depending on the
build).

## Italiano (breve)

G-Producer monta più elementi audio (sigla con base, voce, jingle) in un unico file WAV con sovrapposizione. Si
prepara una volta lo show con gli elementi fissi; poi cambia solo il file della voce. Si usa da riga di comando,
senza finestre né domande, anche come servizio o in un container. Versione beta 0.1.0, non rilasciata. Stato di
lavoro: `RIPRENDI-QUI.md`.
