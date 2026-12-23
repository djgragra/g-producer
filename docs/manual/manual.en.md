# G-Producer: user manual

## What G-Producer does

G-Producer assembles several audio files into **one WAV file**, with overlap. The typical use in radio: an opening with a bed, a voice (the part that changes at every run) entering on top of it, and a closing jingle. You build the **show once**, with the fixed pieces and a mark where the voice enters; afterwards only the voice file changes, and the finished file is made in seconds.

It works on its own: you do not need any playout system. It runs from the command line (no window, no questions, so another program can launch it) and from a web page on your own computer.

> **Not a certified instrument.** G-Producer is free software provided as is. Always listen to what it makes before it goes on air.

### What you need

- A computer with Windows, macOS or Linux.
- **ffmpeg** (and ffprobe) installed. G-Producer does not include it, so you keep control of the version. `g-producer doctor` tells you whether it is found and has what is needed.
- Your audio files: WAV, MP3, FLAC and the other formats ffmpeg reads.

## Install and first start

1. Download the installer for your system from the release page: `G-Producer-Setup-{v}.exe` (Windows), `G-Producer-{v}-arm64.dmg` (Mac with Apple silicon), `G-Producer-{v}-x64.dmg` (Intel Mac) or `G-Producer-{v}.AppImage` (Linux). Check the file against `SHA256SUMS.txt`.
2. Install it the usual way (on a Mac, drag the app to Applications; on Linux, make the AppImage executable and run it).
3. Install ffmpeg if you do not have it. The page shows a notice until it is found.
4. Open **G-Producer**. It is a normal window with a tray icon (Open, Quit). Your shows are kept in your own user folder. Closing the window keeps the program running in the tray, so the automatic start keeps working; use the tray icon to quit. In **Settings** you can start it at login, keep the computer awake, and check for updates: a new version is only downloaded when you click, checked against its SHA-256, and installed when you choose *Close and install*.

The command-line program (`G-Producer-CLI-{v}-<system>`, one file, no window) is for servers and for programs that launch G-Producer; it is described under *The command line*. `g-producer doctor` prints the ffmpeg version and a line for every filter that is needed.

### First start warnings

The installer and the program have no paid signature. **Windows** may show "Windows protected your PC": choose *More info*, then *Run anyway*. **macOS**: the program is signed ad hoc; if it says it cannot be opened, open *System Settings → Privacy & Security* and choose *Open Anyway*. **Linux**: if needed, `chmod +x g-producer`.

### Installing ffmpeg

G-Producer calls ffmpeg as an external program and does not ship it. Install it once:

- **Windows:** open PowerShell and run `winget install Gyan.FFmpeg`, then close G-Producer completely (also from the tray icon) and start it again. Or unzip a Windows build (for example from gyan.dev or the BtbN builds) a folder of your choice and choose its `bin` folder in *Settings → General → ffmpeg*.
- **macOS:** `brew install ffmpeg`.
- **Linux:** `sudo apt install ffmpeg` (or the package of your distribution).

To check it, open *Settings → General → ffmpeg* and press **Test**: it shows the version and where it is. ffmpeg **4.3 or newer** is needed; an ffmpeg older than 4.4 works too (the audio is summed in a compatible way, with the same result). Tried versions: 4.3.1 and 6.1.1 (automatic tests), 9.1 (by hand, Windows). If another program has put an older copy of ffmpeg where the system finds it first, choose the right one in the same place: nothing is uninstalled.

## How a production is built

A **show** (in the page) lists **elements** in playing order. Every element is one audio file with a **type**:

| Type | What it is | What happens |
|---|---|---|
| Opening + Bed | one file: an opening, then its bed | plays from the start; **CUT OUT** is the mark where the next element (the voice) enters; from there the file goes on as a bed, lower, under the voice |
| Vox | the voice, usually a different file at every run | enters at the mark; its start and end are measured automatically (silence at the start and end is left out) |
| Element | a fixed piece: jingle, closing | enters when the previous element hands off |
| Bed | music under the voices | starts with the first voice, lower than normal, and fades out when the last voice ends; it can repeat if the file is shorter |
| Free | a piece you place yourself | plays whole from the start you choose (*Starts at*, or drag its bar on the timeline); it takes no part in the hand-offs and the result lasts at least until it ends. On an Element, *Start earlier / later* moves it from where the previous one hands off (the ones after it follow); dragging its bar does the same |

### The rule that places the elements

Each element enters when the previous one hands off. With the default settings, **the delay of element k is the sum of the CUT OUT points of the elements before it**, and the file lasts until the end of the last element plus 100 ms. The part of a file that goes on after its CUT OUT keeps playing under the next element: that is the overlap.

> Example: an opening with a bed (CUT OUT at 5 s) and a voice of 10 s. The voice enters at 5 s, the file lasts 15.1 s. Add a closing jingle with a CUT OUT of 3 s: it enters when the voice ends, at 15 s, and the file lasts 18.1 s.

### Beds and voices

Under a voice, a bed goes down by the **level under a voice** (−12 dB to start with; adjust it by ear) in 0.3 s. When the last voice ends, the bed fades out and the fade **finishes exactly when the voice finishes** (0.3 s by default). A bed never makes the file longer.

### Slots: the file that changes

Give an element a **slot name** (for example `vox`) and its file can be replaced every time you run the show, from the page or with `--input vox=file.wav`. The file written in the show is the default. An element with no file at all is a slot that must be filled at run time.

## The web page

Start it by double-clicking the program, or with `g-producer serve --config config.json` to use a configuration file of your choice. It listens only on your own computer. It is shown in English, Italiano or Español (it opens in English and remembers your choice) with a dark, light or system theme.

- **Shows** (left): search, **Add**, **Duplicate**, **Remove**. A show you changed and did not save is marked *unsaved*.
- **New show…** (top left): the guided creation in three steps. It starts with **Custom**, so you are not tied to a pattern; the other starts are a jingle with bed and voice, a jingle voice and closing, a voice on a bed. Then the parts: add, move and remove them as you like, and give each a file (**Browse…**, or drag files from your computer onto the part; for jingles and elements in Zenon Media choose **Zenon Media ID** and type the ID — the folder of Zenon Media is asked once). Browse opens in the last folder you used. Last, the output file: **Browse…** lets you type a new name (you do not need an existing file), and say whether it should start by itself when the voice file is updated. It makes a show that is already saved and working; **Blank** starts from an empty show.
- **Show**: name, id, output ID (optional: some playout systems assign one), **how often it is made** (for the alarm, see Alerts), **category** (see below) and the output file (**Browse…** also lets you type a new file name). With Zenon Media switched on, the output can be a **Zenon Media ID** instead of a file: the item must already exist, the finished WAV replaces its file and a copy of the original is kept next to it (named like `42.wav.bak-20261221-101500`, so the archive does not list it). An item that is not a WAV is refused and nothing is changed.
- **Elements**: for each one, the type, the file (**Browse…** lists the folders of your computer), the slot name, the **level** and, for beds, the **level under a voice**, the CUT OUT and the voice points. Move elements with the arrows.
- **Timeline**: drawn from the real plan. It shows when each element enters, the bed under the voice and its fade, the measured start and end of the voice, and the final silence. **Drag the end of a jingle or an opening** to move where the next element enters (the arrow keys work too, 0.1 s; with Shift 1 s). It updates as you type; it explains what is missing when it cannot be drawn. Dashed lines mark where each element starts to play. With a bed under a voice, the opening plays at full level until its CUT OUT, then the rest of it continues as the bed under the voice. After a Test or when you listen, a cursor shows the position; click a track to move it.
- **Waveform** (open it on an element): drag **CUT IN**, **MIX** and **CUT OUT** with the mouse. **Suggest from silence** proposes the start and end of the sound with dashed markers and two buttons; nothing changes until you click one.
- **Make the file**: **Test** makes a file you can listen to in the page (it is not saved in the output folder); **Generate** writes the real file; **Copy downloader command** copies the line a downloader can run for the saved show; **Save** stores the show. Test and Generate use what you see, saved or not.
- **Help & About** shows the version, the system and ffmpeg, and *Copy support info* (no file names, no settings).

**Playhead.** On the timeline, click anywhere (or on the ruler) to put the playhead, then press **Space** to listen from there and **Space** again to stop. If the show has changed since the last listening, G-Producer makes it again first. While it plays the playhead moves, and a zoomed timeline follows it.

**Dashboard.** The *Dashboard* button (top of the list) shows how the shows have been running: how many there are, runs, success rate, failures, audio produced, runs per day over the last 14 days, a table per show (click a name to open it) and the latest failures. Only real runs count (Generate, automatic start, command line), not tests; the last 200 runs of each show are kept. When there is a history, the page opens on the Dashboard.

### Categories

A category is a free text on a show: a kind of production, a station, anything. Type it in the **Category** field of the show (the ones already in use are suggested). The list groups the shows by category, with a coloured dot and a count, and a menu above the list filters on one. In **Settings → Categories** each one has a colour (automatic and stable, or the one you choose), **Rename** (a name that already exists merges the two) and **Delete** (it asks where its shows go: another category or none; a show is never deleted). Categories travel with the backup and never change the audio.

## Options of a show

All options are optional. With none of them, a show behaves like the tool it replaces. In the page they are under **Options**.

| Option | Default | What it does |
|---|---|---|
| Level of the bed under a voice (`underGainDb`) | −12 dB | how much lower a bed plays while a voice is on top |
| Bed fade-out (`fadeOutMs`) | 300 ms | length of the fade; it ends when the last voice ends |
| Ramp down of the bed (`duckRampMs`) | 300 ms | how fast the bed goes down when the voice enters |
| Silence at the end (`endGapMs`) | 100 ms | silence after the last element |
| Play fixed elements from their CUT IN (`applyCutIn`) | off | start a file from its CUT IN instead of its first sample |
| The next element enters at (`anchor`) | CUT OUT | with MIX, the next element enters at the MIX point and the previous one is stopped at its CUT OUT |
| Cross-fade (`crossfadeMs`) | 0 | fade between two elements; the length of the file does not change |
| Opening tail at full level (`duckHoldMs`) | 0 | the base of an opening with a bed stays at full level under the first words for this long, then ducks; the length does not change |
| Voice fade-in after an opening (`openingCrossfadeMs`) | 0 | the voice that follows an opening with a bed fades in over this time while the base ducks; the length does not change |
| Peaks (`guardClip`) | warn | warn above −0.1 dBTP, limit at −0.1 dBFS, or do not check |
| Loudness (`loudnessTargetLufs`) | off | EBU R128 normalisation of the final mix in two passes (typical: −23 LUFS, true peak −1 dBTP) |

## The configuration file

A show is saved in a JSON configuration file (the page writes it for you; it keeps one backup of the previous version). The smallest useful one:

```
{
  "schemaVersion": 1,
  "productions": [
    {
      "id": "evening-news", "name": "Evening news",
      "output": { "path": "out/evening-news.wav" },
      "elements": [
        { "type": "opening-bed", "media": "samples/opening-bed.wav", "points": { "cutOutMs": 5000 } },
        { "type": "vox", "slot": "vox" },
        { "type": "element", "media": "samples/closing.wav", "points": { "cutOutMs": 3000 } }
      ]
    }
  ]
}
```

Relative paths are relative to the folder of the configuration file. A configuration never holds a password or a token: a field that looks like a secret is refused. Times are in milliseconds.

## The command line

```
g-producer run --config config.json --recipe evening-news --input vox=/audio/today.wav --out-dir /audio/out
g-producer run --job job.json --result result.json
g-producer test --config config.json --recipe evening-news
g-producer validate --config config.json
g-producer doctor
```

- `--recipe` takes the show id or name; `--id` takes the output ID. A bare file at the end is the file of the show's only slot.
- A program that substitutes its own placeholders before starting G-Producer (for example `{filepath}`) works without changes: the arguments are plain text and no shell is involved.
- **Exit codes**: 0 done · 10 a problem with the request or a file · 20 the assembly failed · 30 the machine cannot do it now (ffmpeg missing, folder not writable, output in use) · 40 a source or output adapter failed · 50 stopped · 1 internal error. Every failure also has a stable error code (`INPUT_MISSING`, …) in the result file.

### Job and result files

For programs that launch G-Producer: `job.json` holds the show, the input files with their slot, the output folder and name, and the contract version (1); `result.json` returns the status, the files made (with size, SHA-256 and the measured duration), the plan, the warnings and, when measured, the peak and loudness. The full description is in `docs/CLI-CONTRACT.md` in the repository.

## In a radio station

How to set it up on the PC of a station, with a downloader or another program, or on its own.

### Install it once

Put the program in a folder of its own, and the shows file next to it (`config.json`). Make the shows with the page: start it with `g-producer app --config <folder>/config.json` (or double-click and use the file it creates), add the shows, set their **output file** to the folder your playout system reads, listen with **Test**, **Save**. From then on the shows are used by the page, the command line and the automatic start alike.

With the desktop app, a **shortcut** can open it on a file of shows: set the target to `G-Producer.exe /config=config.json` and put the folder of the file in *Start in*. A name without a folder is looked for in that folder, and if the file is not there the app says so and does not start. Without `/config=` the app uses the shows of the person who runs it.

> **Advice.** Use full paths for the files the downloader writes and for the output, and make sure the user that runs G-Producer can read the first and write the second.

### Start it from a downloader or any other program

With the installed app you need nothing else: open the show, save it and press **Copy downloader command**. The line starts the same `G-Producer` program without a window (also while the app is open), with the paths of this computer already filled in and `{filepath}` where the downloader puts the new file. The element that receives it must be a **File** (not a Zenon Media ID). Paste it on the computer where G-Producer is installed.

At the end of a download, let the downloader run the command below. The downloader replaces `{filepath}` with the file it has just downloaded (the exact name of that placeholder depends on the program), and G-Producer puts it in the slot of the voice and makes the file. The exit code is 0 when the file is ready; a downloader that can stop on an error will stop on any other number. For programs that want a result file, use the job and result files described above.

```
g-producer run --config <folder>/config.json --recipe news --input vox={filepath}
g-producer watch --config <folder>/config.json
```

### Start it by itself when files are updated

In the page, open the show and switch on **Automatic start**: you see the elements of the show, each with a **Watch** switch (the voice is already on), and **Change…** to pick another file. **Add files…** opens the picker with tick boxes to choose many at once (handy for a downloader's folder), and in the app you can also drop files on the card. Each file can go into a slot, and choose when it starts: **as soon as one file is updated**, **when all of them have been updated**, or **when a number of them have**. A file counts as updated when it has stopped changing for a few seconds (5 by default), so a file that is still being copied or downloaded does not start anything. Files that are already there when it starts do not start anything either. The second command above (`g-producer watch`) does the same with no window: use it on a station PC. It reads the shows file again by itself when it changes.

### Keep it running

The automatic start works while G-Producer is open, or while `g-producer watch` runs. To have it always on: on **Windows**, put a shortcut to `g-producer watch --config <folder>/config.json` in the Startup folder (Win+R, then `shell:startup`), or create a task in Task Scheduler that runs at log on; for a PC with nobody logged in, use a service wrapper. On **Linux**, a systemd service with that command. On **macOS**, a login item or a launchd job. Output files are written whole and renamed, so a playout system never sees a half file.

### Zenon Media and other playout systems

G-Producer works on its own, with any playout system: you choose the files with **Browse…** and it writes a plain WAV file into a folder, which the playout system can import. **Zenon Media is optional.** If you use it, set Zenon Media's folder (the one that contains `Sounds`) in **Settings → General**; from then on every element offers **Zenon Media ID** next to **File**, and you type the ID instead of choosing the file. You can change or remove the folder there at any time; without it nothing about Zenon Media is shown. It only reads from it. Next to the found file the card shows its length. The card says whether the file was found. A voice is measured automatically as usual; for an opening or a fixed element the whole file plays unless you type a CUT OUT (or drag it on the waveform). The rule that finds the file from the ID was checked on a real archive. The points stored inside Zenon Media (and the name) are read from its database when you set that up: see the next section.

### Reading the points from the Zenon Media database (optional)

With this on, G-Producer reads from the Zenon Media database the Cut In, Cut Out and Mix stored for each ID, and the item's name, and uses them in place of measuring the file: a jingle or a fixed element overlaps as it does in Zenon Media. Zenon Media's Mix is the length of the overlap before the Cut Out; G-Producer turns it into the mix point (Cut Out minus Mix). An item with no Cut Out stored plays whole. Points typed in the show always win. It only reads: one SELECT for each item, nothing is ever written.

1. **Ask for a new read-only user.** Ask whoever looks after the Zenon Media server to create a new user that can only read, for G-Producer. Never use Zenon Media's own user or an administrator: G-Producer must not be able to change anything. Tell them what you need: the server's name or address and port (usually 1433), the name of the Zenon Media database, and a user name with its password. Ask for the password in person or by phone, not by e-mail.
2. **What they have to do.** In SQL Server (for example with Management Studio, as an administrator), with a name and password of their choice. The server must also accept SQL Server logins (mixed mode) and this computer must be able to reach its port:

```
CREATE LOGIN [g_producer_read] WITH PASSWORD = '<password chosen by them>';
USE [<the Zenon Media database>];
CREATE USER [g_producer_read] FOR LOGIN [g_producer_read];
ALTER ROLE [db_datareader] ADD MEMBER [g_producer_read];
```

3. **Set it up in G-Producer.** In **Settings → General → Zenon Media** (it appears once the folder is set) fill in server (write its numeric address, like `192.168.x.y`, rather than its name: a name that works on another computer may not be known to this one), port, database (and the instance, only if the server has one), user and password. Press **Test connection**: it says whether it connected or what is wrong. Then switch on **Read the points from the Zenon Media database** and press **Save**.
4. **Where the password goes.** It is saved sealed with the computer's keystore, in a file next to the configuration, not in the shows file, so a backup never carries it; on another computer it must be typed again. For `g-producer watch` and runs without a window, set `G_PRODUCER_ZENON_DB_PASSWORD` in the environment: it is used and never written to a file.
5. **Check with an item you know.** Type its ID: under it the card shows the name and the points read from Zenon Media. Compare them with what you see in Zenon Media.

If something is wrong the messages say so: "did not answer" (address, port, firewall, or this computer cannot reach the server), "does not know that server name" (use the numeric address), "refused the user name or the password", "may not read the items" (the user lacks read access). If the database is switched on and cannot be reached, a montage that uses a Zenon Media ID stops with a clear error, instead of quietly sounding different. Switch it off in the same place and G-Producer goes back to measuring the file.

### Opening it from another computer (optional)

G-Producer can be opened from other computers of your local network, in their browser. It is useful when the program runs on the station PC and you work from your desk: the page, the timeline and the waveform are the same, and **the sound of Test plays on the computer you are using**, which a remote-desktop session often does not carry. The files, the folders you browse and the finished audio stay on the computer where G-Producer runs.

1. On the computer where G-Producer runs, open **Settings → General → Network access**.
2. Choose a **password** (at least 8 characters), tick **Allow access from other computers** and press **Save**. The port is 4710 unless you change it. The addresses to use are shown below the button.
3. On the other computer, open one of those addresses in the browser and type the password. After about 12 hours of use you are asked again.
4. If the page does not open, allow G-Producer (or the port) in the firewall of the station PC. Windows asks the first time.
5. The addresses shown use the name of the computer and its numeric address: both work from any computer of the network. The field *Another name this computer already has* does **not** create a name: it only tells G-Producer to accept one that your network already knows (for example an alias made by whoever looks after the DNS, or a line in the `hosts` file of the other computer). If the name does not exist, use the computer's name or its address.

**Read this first.** It is meant for a trusted local network, never for the internet: the page does not encrypt, so the password travels in clear on the network, and whoever has it can read the folders of the station PC and create audio files there. Five wrong passwords lock that address for a minute. The settings can only be changed from the computer where G-Producer runs: from another computer you can only log out. To close the access, untick the box and save: every session ends at once. Several people can use it, but a show saved by two people at the same time keeps the last save.

## Alerts

G-Producer can tell you when a montage fails or does not run when it should. It works in the app, in `g-producer serve` and in `g-producer watch`, which is the one to leave running on a station PC; every run of a show, from the page, from the automatic start or from the command line, is remembered, so a downloader that calls `g-producer run` is covered too.

### When a show is expected

In the show, **How often is this show made?** chooses *Several times a day* (every N hours), *Every day*, *Every week* or *Every N days*. If you choose nothing there is no alarm for that show. A show counts as late after its period plus a margin (a fifth of the period, between 30 minutes and 12 hours); a show just set up is counted from that moment, not from the past. The page says the last good run and when it will count as late. You are told once, and again only after a good run.

### Where the alerts go

In **Settings → Alerts** choose what you want to know (a montage failed, did not run when expected, works again) and after how many failures in a row. Channels: a notice on this computer (app only), **Telegram** (a bot token and one or more chat IDs, each with a note) and **email** (an SMTP server, one message to everybody, all in Bcc; with a user name the connection must be encrypted). Every message starts with `[G-Producer]`, or `[G-Producer · name]` if you name the installation, and each channel has **Send test**. A message that cannot be sent is tried again right away, after 10 seconds and after 60 seconds, and again at the next look if it never arrived. Tokens and passwords are stored encrypted with the keystore of the computer; on another computer they must be typed again. For `g-producer watch` and other runs without a window, set `G_PRODUCER_TELEGRAM_TOKEN` and `G_PRODUCER_SMTP_PASSWORD` in the environment: they are used and never written to a file.

## Safety of the files

- The file is made in a private temporary folder **inside the output folder**, checked, then renamed. If anything goes wrong, nothing is left half done and the previous file is untouched.
- A missing output folder is never created.
- Two runs on the same output file are not allowed at the same time: the second ends with `OUTPUT_LOCKED`. Runs on different files can go in parallel.
- If a file changes while the assembly is running, nothing is published (`INPUT_CHANGED_DURING_RUN`) and you try again.
- To stop a run: Ctrl+C or SIGTERM, or create the file named by `--cancel-file` (this works on Windows too). Everything is cleaned up.
- The page is only reachable from your computer and refuses requests from other sites.

## Limits and what has not been tested

- It has been tried on **Linux** with ffmpeg 6.1.1 and with synthetic audio, and by automatic tests on Windows and macOS. The level of the bed, the fades, the cross-fade, the limiter and the loudness have **not been listened to on real programme material** by the author: listen before you rely on them.
- Silence detection has been tested on clean tones, not on speech with background noise.
- The page has been tried in Chromium on Linux only.
- No playout system is supported yet; the design for one is described in the repository.
- A file that is free to download is not necessarily free to broadcast. The rights are yours to check.

## Troubleshooting

| Message | What to do |
|---|---|
| `FFMPEG_MISSING` | install ffmpeg, or set its path in the configuration (`"ffmpeg": { "path": "…" }`) or in `FFMPEG_PATH` |
| `FFMPEG_TOO_OLD` / a line MISSING in `doctor` | ffmpeg 4.3 or newer is needed: install a recent one and, if the system finds an older copy first (for example one that comes with another program), choose the right one in *Settings → General → ffmpeg* |
| `SLOT_MISSING` | give the file for that slot: `--input slot=file` or fill it in the page |
| `INPUT_NOT_AUDIO` | the file is not audio, is empty, or is silent |
| `OUTPUT_DIR_MISSING` / `OUTPUT_DIR_NOT_WRITABLE` | the output folder must exist and be writable; it is never created for you |
| `OUTPUT_LOCKED` | another run is making the same file; wait and try again |
| *The result peaks at … dBTP* | the mix is too loud: lower a level, or choose *Limit* in Peaks |
| The bed is too loud or too soft | change *Level of the bed under a voice* and listen with **Test** |
| The page does not open | use the address printed by `serve`; the page only listens on your own computer |

## Privacy and licence

The page talks only to the G-Producer program on your computer. Nothing is sent anywhere. The only address it can open is the support page of OnAir Garage, when you click the tip box. G-Producer is free software under the MIT licence.

Author: Graziano Melzi · OnAir Garage · onairgarage.com · hello@onairgarage.com. Version {v}.
