# Changelog

## 26.12.6 — 2026-12-31

- **Open G-Producer from another computer of the network** (optional, off by default): *Settings → General → Network access*. You choose a port and a password (at least 8 characters, kept only as a hash); the other computer opens the address shown there in its browser and logs in. The sound of *Test* plays on the computer you are using, which a remote-desktop session often does not carry. Local network only: the page does not encrypt the password. The network settings and the ffmpeg path can only be changed from the computer where G-Producer runs. Each address has a *Copy* button and a *Save shortcut* button, which saves a `G-Producer.url` file to put on the other computer's desktop (a double click opens the page).
- **A shortcut can open the app on a file of shows**: `G-Producer.exe /config=config.json` (also `--config=…`), with the folder of the file as *Start in*. If the file is missing the app says so and does not start.
- **New show, step 3**: with Zenon Media set up, the output is a *Zenon Media ID* first and a file second (the ID output existed only on the show's page). The word "null" that appeared in the guided window when the voice was an ID is gone.
- **Copy CMD, Copy support info and Copy (address) work**: the desktop app refused every permission to its page, writing to the clipboard included, so nothing was copied.
- **The installed app answers a downloader**: `G-Producer run …` makes a show with no window, also while the app is open, so the separate command-line program is no longer needed on that computer.
- **Copy CMD is now *Copy downloader command***: it copies G-Producer's own `run` line for the saved show, with `{filepath}` for the new file. Before it copied the ffmpeg call, whose times fit only the voice of that moment.

## 26.12.5 — 2026-12-22

- **The "still running" message can be switched off.** The message shown when the window goes into the tray now has a *Don't show this message again* tick and appears at every close until it is ticked (before, once). *Settings → General* has a switch that brings it back.

## 26.12.4 — 2026-12-22

- **Closing the window with the X now says that the app is still running.** A message (once) explains that G-Producer stays in the system tray, how to open it again and how to quit it, as in the other OnAir Garage apps. Before it was a system notice that Windows often hides.
- **Settings in the same order as in every OnAir Garage app**: General, Alerts, Categories, Updates, Backup, Help & About. *Categories* is now a tab of its own, and *Name of this installation* is in General (it is still the name at the start of every alert).
- **Zenon Media database**: if the server is given by a name this computer cannot resolve, the message now says so and asks for the numeric address (a name that works elsewhere may not be known to this PC); the manual says it too.

## 26.12.3 — 2026-12-21

- **The release now carries the desktop app and its installers**, as decided on 1 December: `G-Producer-Setup-<version>.exe` (Windows), `G-Producer-<version>-arm64.dmg` and `-x64.dmg` (Mac), `G-Producer-<version>.AppImage` (Linux). 26.12.1 and 26.12.2 only had the command-line program, which opens the page in the browser. That program is still published, as `G-Producer-CLI-<version>-<system>`, for servers.
- The release workflow builds each installer, starts the packaged app and checks that its window shows the interface before anything is published.
- The app can update itself from this version on (*Settings → Updates*), which the command-line program cannot.

## 26.12.2 — 2026-12-21

- **Save into Zenon Media by ID**: with Zenon Media switched on, the show's output can be a *Zenon Media ID* (next to *Output file*). The item must already exist: the finished WAV replaces its file and a copy of the original is kept next to it (`<id>.wav.bak-<date>-<time>`). An item that is not a WAV, an unknown ID or a missing Zenon Media folder are refused with a clear message and nothing is changed. Works from the page, the command line and the automatic start. A *Test* never touches the item.
- **Settings**: *Alerts* has its own tab (General, Alerts, Updates, Backup, Help & About), as in the other apps.
- **Help & About**: a link to the manual (PDF) of this version in the language of the page, and a *Check for updates* button in the desktop app.
- The zoomed-timeline test no longer fails at random.

## 26.12.1 — 2026-12-20

First public release. G-Producer assembles audio files into one WAV file, with overlap, for radio: an opening with a bed, a
voice that changes at every run, a closing jingle. It starts empty: no recipes, no accounts.

- **Zenon Media (first step)**: optional: set Zenon Media's folder in *Settings → General* and every element offers *Zenon Media ID* next to *File*; without it nothing about Zenon Media is shown. The file is found by the ID (the card says if it exists) and a voice is measured from the audio; a fixed element plays the whole file unless you set a CUT OUT. The folder of Zenon Media is also in *Settings → General*, and the file found by an ID is shown with its length. *New show* accepts Zenon Media IDs for any part. The folder can be chosen with *Browse…* and changed later. 
- **Zenon Media database (optional, read-only)**: in *Settings → General → Zenon Media* give the server, the database and a read-only user; G-Producer then reads each item's stored Cut In, Cut Out, Mix and name, so fixed elements overlap as in Zenon Media (the card shows what was read). The password is sealed with the computer's keystore, or taken from `G_PRODUCER_ZENON_DB_PASSWORD` for runs without a window. The manual explains how to ask for the read-only user. Adds one run-time library (`tedious`).
- **Any audio format from Zenon Media**: an ID is looked up as WAV first, then MP3, FLAC, M4A, AIFF, OGG, Opus, AAC, WMA; the card shows which file was found. When Zenon Media is configured, *Zenon Media ID* is the first choice and the default for new elements (voices stay files). Points read from the database are no longer overridden by the wizard.
- **Zoomable timeline**: − / + / Fit buttons and Ctrl/Cmd + wheel (×1 to ×40), the ruler adapts; repeated warnings are shown once with a count.
- **Free element and moving elements**: a new type, *Free*, plays whole from any start you choose (*Starts at*, or drag its bar on the timeline) and takes no part in the hand-offs; an *Element* can start earlier or later than the hand-off of the previous one (*Start earlier / later*, or drag its bar). Recipes: `type: "free"` with `startsAt`, and `offsetMs` on an element.
- **Dashboard**: a first page with the number of shows, runs, success rate, failures, audio produced, runs per day (14 days), a table per show and the latest failures, from the history of real runs (now the last 200 per show, with the length of the audio made). The page opens on it when there is a history; `#shows` in the address opens the editor.
- **Playhead on the timeline**: press **Space** to listen from the playhead and Space again to stop (if the show changed since the last listening, it is made again first); click the timeline or the ruler to put the playhead; it follows the sound and, when zoomed, the view follows it. Moving an element no longer sends the zoomed view back to the start.
- **Recipes** of typed elements (opening with bed, voice, element, bed). Each element enters when the previous one hands off;
  a bed plays lower under the voice (−12 dB to start, adjustable) and fades out so that it ends with the last voice.
- **Slots**: the voice file is replaced at every run (`--input vox=file.wav`); its start and end are measured automatically.
- **Command line** with no window and no questions: simple mode (placeholders work), job and result files, distinct exit
  codes with stable error codes, safe writes inside the output folder, clean stop, idempotent output, parallel runs on
  different files.
- **A local web page** in English, Italiano and Español (dark, light or system theme): recipes, timeline drawn from the
  real plan, waveform with draggable CUT IN, MIX and CUT OUT, suggestions from silence, Test with listening, Generate,
  Copy CMD, Save.
- **Optional**: CUT IN and MIX of fixed elements, cross-fade (length unchanged), peak check or limiter, EBU R128 loudness.
- **Timeline shows every file whole**: from where it starts, solid up to the point where the next element enters and striped after it (the rest of the file keeps playing under the next element), also for a third element. A failed render now shows what ffmpeg itself said, and an ffmpeg older than 4.4 is recognised and explained (with how to install a recent one).
- **Choose the ffmpeg to use** (*Settings → General → ffmpeg*): shows the one in use and its version, lets you pick the folder (or file) of another one, checks that it runs and is recent enough before saving it, and warns at the top of the page when the one in use is too old. Useful when the system finds an older copy first.
- **Works with older ffmpeg** (4.3 and later, tested with 4.3.1): without `amix normalize` the audio is summed with `amerge` + `pan`, with the same samples (a test compares the two). *Settings → General → ffmpeg* has a **Test** button that shows the version, where it is and which way it mixes, and the manual has an installation guide for Windows, macOS and Linux.
- **Overlap at full level** (both off by default, length unchanged): *Opening tail at full level* (`duckHoldMs`) keeps the base of an opening with a bed at full level under the first words before it ducks; *Voice fade-in after an opening* (`openingCrossfadeMs`) fades the voice in while the base ducks.
- **Automatic start**: a recipe can be started by itself when files are updated (`trigger` in the recipe): as soon as one
  file is updated, when all of them have been, or when a number of them have. A file counts as updated when it has stopped
  changing for a few seconds; files already there at launch start nothing. Works while the page is open, or with
  `g-producer watch` (no window, for a station PC); the page shows the state and the last runs. The recipes file is read
  again when it changes.
- **Listening**: the Play button on a waveform listens to that element's own file; clicking the waveform plays from there; after a Test a cursor on the timeline follows the audio, and clicking a track moves it. The timeline shows dashed lines where each element starts and says it in a sentence when an opening with a bed hands over to the next element.
- **New show, reworked**: it starts with *Custom*; parts can be added, moved, changed and removed in every template; files can be dropped on a part; the output step takes a new file name (*Save as*) instead of requiring an existing file; every *Browse…* opens in the last folder used.
- **Categories**: a free-text field on each show; the list is grouped with a coloured dot and a count and can be filtered; *Settings → General → Categories* sets colours, renames (a name that exists merges) and deletes (asks where the shows go). Part of the backup.
- **Alerts**: a show can say how often it is made (several times a day, daily, weekly, every N days; nothing = no alarm). G-Producer tells you, once, when a montage fails or a show does not run when expected (and, if you want, when it works again), by a desktop notice, Telegram or email (one message, all in Bcc, encrypted login required). Every real run is remembered whoever started it (page, automatic start, command line). Tokens and passwords are stored encrypted with the system keystore, and headless runs read them from the environment. Works in the app, `serve` and `watch`.
- **E-mail through nodemailer**, the same library as the other OnAir Garage apps (the only run-time dependency), with the same rules: one message, everybody in Bcc, encrypted login required.
- **New show**: a guided way to make a recipe in three steps (what, files, output), already saved and working.
- **Timeline**: drag the end of a jingle or opening to move the hand-off point (arrow keys too); sticky action bar;
  refreshed look.
- **Choosing the files to watch** is one switch per element, "Add files…" picks many at once and files can be dropped on
  the card (app); three large choices for when it starts; the wait time is under Advanced.
- **Desktop app**: a real window with a tray icon (Open, Quit); closing the window keeps it running in the tray so the
  automatic start keeps working; start at login and keep-awake options; one instance; the window remembers its size and place.
  Native file dialogs; files can be dropped on the automatic-start card. Settings: General, Updates, Backup, Help & About.
- **Guided update**: checks the project's releases, shows what is new, downloads only when you click, checks the SHA-256 and
  offers "Close and install" (refused while a file is being made, asks first when files are watched).
- **Backup**: export and import of the recipes and settings (replace everything, or add only the missing recipes).
- **Opens with a double click**: running the program with nothing else starts the page, opens the browser and keeps the
  recipes in the user's own folder; the page says when ffmpeg is missing.
- An installer per system (Windows, macOS Apple silicon and Intel, Linux), a command-line program without a window for
  servers, and a user manual in three languages. ffmpeg is
  not included. Not yet tried on real programme material; no playout system is supported yet.

## 0.4.0 — 2026-11-30 (beta, not released)

Hand-over work: what is needed to publish, none of it changes how a recipe sounds.

- **One program per system.** `npm run build:sea` builds a single file (Node's single-executable support) that holds the
  command line, the local server and the web interface: `g-producer` (`g-producer.exe` on Windows). Nothing to install
  except ffmpeg. A smoke test starts the program and checks that it serves its embedded interface.
- **Release workflow** (`Build installers`): runs by hand on `main`; builds the four programs (Windows, macOS Apple
  silicon, macOS Intel, Linux), the three manual PDFs, the checksums, and, only when given a version that matches
  `package.json` and `CHANGELOG.md`, publishes the release (a version starting with `0.` is a pre-release). The version
  rules are in `scripts/check-release.mjs`, with tests.
- **User manual** in English, Italiano and Español (`docs/manual/`, PDFs built with headless Chrome), with a test that
  keeps the three in step.
- Icon (`assets/icon.svg`, `assets/icon.png`, also the page's icon), four screenshots with invented data.
- CI now runs the interface test in a real browser on Linux, Windows and macOS, and builds and checks the single-file
  program on four systems.
- The waveform is drawn relative to the loudest peak of the file (it used to saturate on loud audio).
- The test that forbids the names of the original tool and of calling programs no longer contains those names itself.

## 0.3.0 — 2026-11-29 (beta, not released)

All of it is opt-in: with the default options a production comes out exactly as in 0.2.

- **CUT IN and MIX of fixed elements** (`applyCutIn`, `anchor: "mix"`): a fixed element can play from its CUT IN, and
  the next element can enter at the previous one's MIX (the previous one is then stopped at its CUT OUT). The total
  length is the latest end of everything.
- **Cross-fade** (`crossfadeMs`): equal-power fade between consecutive elements; the next element still enters where it
  always did, so the total length does not change. Not applied after an opening+bed (its bed ducks under the voice).
- **Peak check** (`guardClip`): the result's true peak and loudness are measured and shown; a warning above -0.1 dBTP,
  or a limiter at -0.1 dBFS (`limit`).
- **Loudness normalisation to EBU R128** (`loudnessTargetLufs`, `truePeakDb`, `loudnessRange`): two passes on the final
  mix, linear; the result lands on the target within 1 LU in the tests.
- **Waveform in the page** with draggable CUT IN, MIX and CUT OUT, and **suggestions from silence** (dashed markers and
  "Use as CUT IN / CUT OUT" buttons; nothing is applied by itself).
- The page shows the new options (loudness switch with its numbers), cross-fade spans on the timeline, and the peak and
  loudness of the result.
- New in the result file: `audio` (`integratedLufs`, `truePeakDb`) when measured. New warnings: `PEAK_TOO_HIGH`,
  `MIX_MISSING`, `CUT_IN_NOT_APPLIED`, `LOUDNESS_SKIPPED_SILENT`.

## 0.2.0 — 2026-11-29 (beta, not released)

The web interface. `g-producer serve --config config.json` opens it on this machine only.

- Recipes: list, search, add, duplicate, remove, save (the configuration file is written atomically, with one backup
  per session; an id that already exists is refused, never overwritten).
- Elements with the original's controls: type menu (Opening + Bed, Vox, Element, Bed), file with a browser for the
  folders of this computer, level and level-under-voice sliders in dB, CUT OUT, voice points (measured automatically,
  whole file or typed), bed options, move up/down, remove.
- A live timeline drawn from the real plan: the opening, the bed ducking under the voice and fading out as the voice
  ends, the voice (with its measured start and end), the closing element and the final silence.
- **Test** (renders a file you can listen to in the page), **Generate**, **Copy CMD** (for the shell of your system),
  **Save**. They use the recipe as it is in the editor.
- English, Italiano, Español (English at first start, the choice is remembered), dark/light/system theme, Help & About
  with *Copy support info*, and the tip box at the bottom of the page.
- Safety of the local server: loopback only, Host check, a custom header for every change, same-origin only, strict
  Content-Security-Policy (no inline script or style), no external address, no runtime dependency.
- Fix found by the tests: saving a new recipe with an id that already existed replaced the old one.
- The run service can take a recipe in line, and the dry run returns what was measured and planned.
- Robustness tests now run on every system (in-process, with ffmpeg slowed by `-re`); a cancel file that exists before
  the start stops the run.

## 0.1.0 — 2026-11-29 (beta, not released)

First working engine and command line. Starts empty: no recipes, no accounts, no network.

- Typed elements: `opening-bed`, `vox`, `element`, `bed`. The foreground elements enter one after the other by the
  verified rule (next start = sum of the previous CUT OUT points); beds play under the voices at an adjustable level
  (default −12 dB, 0.3 s ramp) and fade out, finishing exactly when the last voice ends (default 0.3 s).
- Slots: the voice file can be replaced at run time (`--input vox=file.wav`); its start and end are measured
  automatically (leading silence removed).
- Command line: `run` (job mode with `job.json` / `result.json`, and simple mode with placeholders), `test`,
  `print-cmd`, `validate`, `list`, `doctor`. Exit codes 0/10/20/30/40/50/1 with stable error codes.
- Safe by construction: renders in a temporary folder inside the output folder, checks the file, then renames; a
  lock per output file; stops cleanly on SIGTERM or a cancel file; refuses a configuration that contains secrets.
- Source adapter `points-json`. ffmpeg is an external dependency.
