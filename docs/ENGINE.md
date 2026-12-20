# ENGINE: how an audio production is computed

Status: draft for owner approval (phase 1, no code yet). Date: 2026-11-29.

This document is the **normative description of the engine's behaviour**. It is derived only from observed
behaviour of an existing tool (clean room, see `DECISIONS.md` D-001). Everything not marked *verified* is a
proposal or an assumption and is listed in section 10.

## 1. Model (v2, typed elements)

All times are **integer milliseconds** (`ms`), measured from the start of the element's own file unless stated
otherwise. Levels are in **dB** (0 dB = unchanged).

```
Production
  id            local identifier (slug), unique in the config
  name          human name (also the title written by output adapters)
  outputId      external identifier of the assembled file (opaque string, optional; used by output adapters and
                by `run --id`)
  elements[]    Elements in playing order (no fixed limit; a soft warning above 8)
  output        { path, sampleRate, channels, codec }   WAV file; defaults in section 6
  options       { endGapMs = 100, fadeOutMs = 300, duckRampMs = 300, underGainDb = -12, ... }   (all adjustable)
  extensions    { <adapterId>: <opaque object> }         read only by that adapter, never by the core

Element
  type          "opening-bed" | "vox" | "element" | "bed"        (section 5)
  slot          optional name; a slot's media can be replaced at run time (`--input <slot>=<file>`)
  media         path of the audio file (the default, for a slot)
  gainDb        overall level, default 0
  underGainDb   extra attenuation (dB, <= 0) while a voice is on top (types opening-bed and bed): the level is
                `gainDb + underGainDb`. Default = `options.underGainDb` (-12 dB), adjustable per production and per
                element (a slider in the interface, `params.options` in a job)
  points        { cutInMs, mixMs, cutOutMs }   inline or resolved from a PointSource; for `vox` also
                { mode: "auto" | "whole-file" | "manual" } (default auto, section 5)
  muteWindows[] optional low-level [{ fromMs, toMs }] on the output timeline (advanced, off by default)
```

A **resolved production** has a concrete `media` path and concrete points for every element. The planner and
the command builder only ever see resolved productions: they are pure functions and never touch a playout
system, a database or the disk. (For slots and `auto` voices the *application service* measures the file before
planning; the planner still receives numbers.)

The four types come from the original's *Type* menu (Opening + Bed, Vox, Element, Bed). How the original treated
them is not known; the semantics below are **new**, designed with the owner (2026-11-29).

## 2. The sequencing rule (verified on the original)

This is the rule by which each *foreground* element enters (section 5). Verified on 2,100 out of 2,100 real commands of the original tool (observation by the owner; the corpus is not
in this repository, see section 8 for how it is used without being published).

For elements `0 … N-1` in playing order, with `cutOut[i]` the CUT OUT point of element `i`:

```
delay[0] = 0
delay[k] = delay[k-1] + cutOut[k-1]            = Σ cutOut[0..k-1]        (k ≥ 1)
total    = delay[N-1] + cutOut[N-1] + endGap   = Σ cutOut[0..N-1] + endGap
```

- `endGap` = 100 ms.
- Each element is one ffmpeg input; element `k` is delayed with `adelay` by `delay[k]`.
- The N delayed streams are summed with `amix=inputs=N:normalize=0` (no automatic level scaling).
- The output length is forced with `-t total` (seconds).
- **MIX does not take part in the delay. CUT IN is not applied** (no `-ss`, no `atrim`): the element is played
  from its first sample. The overlap has **no fade**.

Consequences worth stating, because the golden tests rely on them:

1. `total` is simply the sum of all CUT OUT points plus 100 ms; the "last delay + last CUT OUT" form and the
   "sum" form are the same number.
2. Elements are **not trimmed**. Element `k-1` keeps playing after element `k` has started if its file is longer
   than its CUT OUT: that tail is the overlap (for example a jingle tail under the first words of a bulletin).
3. Because of `-t`, the tail of the **last** element beyond its CUT OUT + `endGap` is cut off.
4. If an element's file is **shorter** than its CUT OUT, the next element still starts at `delay[k]`: a gap of
   silence results. The engine warns (section 7), it does not "fix" it in legacy mode.

### Worked examples (fictitious values, these are the first golden tests)

| Case | cutOut (ms) | delays (ms) | total (ms) | `-t` |
|---|---|---|---|---|
| 2 elements | 4200, 61000 | 0, 4200 | 65300 | `65.300` |
| 3 elements | 4200, 61000, 8000 | 0, 4200, 65200 | 73300 | `73.300` |
| 2 elements, zero first | 0, 30000 | 0, 0 | 30100 | `30.100` |
| 3 elements, 1 ms values | 1, 1, 1 | 0, 1, 2 | 103 | `0.103` |

## 3. Experiment run during phase 1 (ffmpeg 6.1.1, synthetic sine files)

Not real data. Purpose: check that the *command structure* implied by the formula behaves as stated.

| Check | Result |
|---|---|
| 3 inputs, `adelay=D:all=1`, `amix=inputs=3:normalize=0`, `-t 73.300`, cutOut 4200/61000/8000 | output duration `73.300000` s |
| Same graph without `-t`, last element 12 s long | `77.200000` s = last delay 65.2 s + 12 s: **`-t` is what truncates the last tail** |
| `volume=0:enable='between(t,2,5)'` on an input | mean level −24.1 dB before the window, −50.1 dB inside it, signal back after it: the window is a hard mute on the output timeline |
| `adelay` option `all`, `amix` option `normalize` | present in 6.1.1; the **minimum versions are not verified** (section 10) |

Second experiment (same synthetic setup) for the new model: a bed at 0 dB until t = 5 s, ramp over 0.3 s to −12 dB
with a `volume` expression (`eval=frame`), hold, then a linear fade to silence from t = 15 s over 2 s:

| Segment of the bed alone | Mean level |
|---|---|
| before the marker (1–4 s) | −24.1 dB |
| under the voice (5.4–14.9 s) | −36.1 dB (= −12 dB) |
| during the fade (16.0–16.2 s) | −42.9 dB |
| after the fade (17.2–17.9 s) | −91 dB (silence) |

`aloop=loop=-1:size=2147483647,atrim=0:11` turned a 4 s bed into 11.0 s. A three-input mix of
opening+bed, voice (entering at 5 s) and a finale element (at 15 s) rendered 18.1 s, as the formulas below predict.

## 4. Command construction

The command is built as an **argv array**, never as a shell string (no quoting problems, no injection through
file names). A shell-quoted string is produced only for display ("Copy CMD").

Shape (illustrative, not a byte-for-byte copy of the original; paths are fictitious):

```
ffmpeg -nostdin -hide_banner -loglevel error -progress pipe:1
  -i samples/jingle.wav -i samples/bulletin.wav -i samples/outro.wav
  -filter_complex
    "[0:a]aformat=sample_rates=48000:channel_layouts=stereo,volume=1.0,adelay=0:all=1[a0];
     [1:a]aformat=sample_rates=48000:channel_layouts=stereo,volume=1.0,adelay=4200:all=1[a1];
     [2:a]aformat=sample_rates=48000:channel_layouts=stereo,volume=1.0,adelay=65200:all=1[a2];
     [a0][a1][a2]amix=inputs=3:normalize=0:duration=longest[mix];[mix]apad=whole_dur=73.300[out]"
  -map "[out]" -t 73.300 -map_metadata -1 -fflags +bitexact -flags:a +bitexact -c:a pcm_s16le <tmp>/out.wav
```

Decisions behind it:

- **One explicit `aformat` per input** so that mixed sample rates and mono/stereo inputs are converted
  deterministically instead of by whatever ffmpeg auto-inserts. Output format defaults: section 6.
- **`adelay=D:all=1`** applies the delay to every channel without knowing the channel count.
- **`apad=whole_dur=<total>`** after the mix guarantees the planned length when every input ends early (for
  example a voice as the last element, which has no tail for `-t` to cut); `-t` then cuts to exactly the total.
- **Render into a private temporary folder inside the output folder, then rename** on success
  (`CLI-CONTRACT.md` §6); `-y` applies only to the temporary name. A missing output folder is an error, never created
  silently. The bit-exact flags make two identical runs give the same bytes and keep the encoder version out of the
  file (checked on ffmpeg 6.1.1: two runs, same SHA-256).
- `-t` is printed in seconds with exactly 3 decimals (`total` is an integer number of ms).
- The tests compare **numbers** (delays, total), and check the structure of the graph. They do not compare the
  command with the exact string of the original (`DECISIONS.md` D-006).
- Progress comes from `-progress pipe:1` (machine-readable), which feeds the CLI and the web interface.

## 5. Element types and the bed layer (new model)

Idea (owner, 2026-11-29): a production is built **once** from fixed elements (openings, beds, jingles) with a
mark that says where the variable elements (voices) will enter; afterwards only the voice files change.

### 5.1 Two layers

- **Foreground sequence**: elements of type `opening-bed`, `vox`, `element`, in order. Each one enters when the
  previous one hands off, by the verified rule of section 2 (`delay[k] = delay[k-1] + handoff[k-1]`, handoff =
  CUT OUT by default).
- **Bed layer**: the "bed" part of an `opening-bed`, and every element of type `bed`. A bed plays **under** the
  voices at its `underGainDb`, and fades out when the last voice ends.

### 5.2 The four types

| Type | Role | Behaviour |
|---|---|---|
| `opening-bed` | foreground item, usually first | One file = an opening followed by its bed. Starts at 0 at `gainDb`. **CUT OUT is the entry mark**: the next foreground element (the voice) enters there. From the mark the file goes on as a bed at `underGainDb` (ramp `duckRampMs`), until the bed range ends (below) |
| `vox` | foreground, variable | A voice, usually a different file at every run (a slot). Enters at the previous element's handoff, at `gainDb`. Its points are **measured automatically** by default (5.3). Its CUT OUT (end of the voice) is the handoff to the next element |
| `element` | foreground, fixed | A one-shot piece: jingle, stinger, closing. Enters at the previous handoff, at `gainDb`; not trimmed (as in the original) |
| `bed` | bed layer only | A music bed. Starts with the **first `vox`** by default (`startsAt: "first-vox"`) or at an explicit offset; plays at `underGainDb` from its start; optional `loop` (`aloop`) when shorter than its range |

**Bed range:** from the bed's start to the end of the **last `vox`** (default `endsAt: "last-vox"`; alternative
`"foreground-end"`). The bed fades out over `fadeOutMs` (default **300 ms**) and the fade **ends exactly at the end of
the range**: the bed stops with the voice, but softly (owner, 2026-11-29; an earlier draft had the fade start at the
end of the voice). The fade therefore starts `fadeOutMs` before the end of the range, shortened for a very short
voice, and the bed is silent from then on. This replaces the hard mute window of the original. If a bed file is shorter
than its range and `loop` is off, it simply ends earlier (warning).

### 5.3 Automatic points for a voice

`points.mode`:

- `auto` (default for `vox`): CUT IN = start of the first audible sample, CUT OUT = end of the last audible sample,
  measured with `silencedetect` (default −50 dB, min 100 ms, both configurable). `tailPadMs` (default 0) is added
  to CUT OUT. The leading silence is removed (`applyCutIn` is on for auto voices).
- `whole-file`: CUT IN = 0, CUT OUT = file duration.
- `manual`: the typed points.

Silence-based points are a *measurement the user can see and override*, never a hidden guess.

### 5.4 Formulas (all integer ms)

With foreground elements `f_0 … f_{n-1}`, `len_k = cutOut_k − cutIn_k` (cutIn counts only when applied, else 0)
and `handoff_k = len_k` (anchor `cutOut`):

```
delay[0] = 0
delay[k] = delay[k-1] + handoff[k-1]
fgEnd    = delay[n-1] + len[n-1]
bedStart = 0 for the bed part of an opening-bed; delay[first vox] for a `bed` (default)
bedEnd   = delay[last vox] + len[last vox]                       (endsAt "last-vox")
total    = fgEnd + endGap                 (a bed never outlasts the last voice: its fade ends at bedEnd)
```

With **no bed**, `total = Σ len + endGap`: for `cutIn` not applied this is exactly the verified legacy formula
(`total = Σ cutOut + endGap`). The legacy behaviour is therefore the special case "only `element`s, no bed, no
auto points" (`mode: "sequence"`), and its golden tests stay valid.

### 5.5 Worked examples (fictitious, new golden tests)

| Case | Elements (cutOut / len in ms) | delays | bedEnd | total |
|---|---|---|---|---|
| Opening+Bed + Vox | ob 5000 · vox 10000 | 0, 5000 | 15000 | 15000 + 100 = **15100** |
| Opening+Bed + Vox + Element | ob 5000 · vox 10000 · el 3000 | 0, 5000, 15000 | 15000 | 18000 + 100 = **18100** |
| Bed + Vox + Vox | vox 8000 · vox 6000 · bed (starts with first vox) | 0, 8000 | 14000 | 14000 + 100 = **14100** |
| Only elements | el 4200 · el 61000 · el 8000 | 0, 4200, 65200 | n/a | **73300** (legacy) |

### 5.6 The original's mute window, for the record

The original muted the first element in a window `enable=between(t,a,b)` when a production had three elements. Its
rule was never recovered (the owner cannot extract it and expects the types to explain it: probably the bed of an
Opening + Bed being removed when the voice ends). The new model expresses that intent **explicitly** (fade-out at
the end of the last voice), so the old rule **no longer blocks anything**. `muteWindows` stays available as a
low-level field, off by default. If the owner ever wants exact reproduction of an old production, the rule can
still be verified later (the verification script of earlier drafts is optional now).

## 6. Options (defaults in the table; all implemented in 0.3.0)

With no bed, no auto voice and `cutIn` not applied, the defaults reproduce the verified formula exactly. Each option is independent and covered by its own tests.

| Option | Default | What it does | Effect on the formula |
|---|---|---|---|
| `fadeOutMs` | 300 | length of the fade-out of a bed; it ENDS at the end of the last voice | none |
| `underGainDb` | −12 | extra attenuation of a bed while a voice is on top (level = `gainDb + underGainDb`; adjustable; to be tuned by ear) | none |
| `duckRampMs` | 300 | ramp from `gainDb` to `underGainDb` at the entry mark | none |
| `endGapMs` | 100 | tail added after the last CUT OUT | `total = Σ cutOut + endGap` |
| `applyCutIn` | false | element played from `cutIn` (`atrim=start`, `asetpts`) and positions shifted by `−cutIn` | `delay[k] = delay[k-1] + (anchor[k-1] − cutIn[k-1])`; `total = delay[N-1] + (cutOut[N-1] − cutIn[N-1]) + endGap` |
| `anchor` | `cutOut` | which point of the previous element starts the next one: `cutOut` (legacy) or `mix` (the natural use of MIX in playout: next element enters at MIX; the previous one is trimmed at its CUT OUT) | with `mix`, the previous element is trimmed (`atrim=end`) and `total = max(element ends) + endGap` |
| `crossfadeMs` | 0 | fade-out of element `k-1` and fade-in of element `k` over `crossfadeMs` at the junction | **none**: the timeline is unchanged (see below) |
| `duckHoldMs` | 0 | the bed of an opening+bed keeps `gainDb` for this long after the voice has entered, then ramps down (`duckRampMs`); limited so that the ramp ends before the last voice does | **none** |
| `openingCrossfadeMs` | 0 | the voice after an opening+bed fades in (`qsin`) over this time; the bed ducks as usual and is not faded out | **none** |
| `muteWindows` | none | low-level mute on the output timeline (5.6) | none |
| `loudness` | off | EBU R128 normalisation of the final mix (below) | none |
| `guardClip` | warn | measure the peak of the result; warn above −0.1 dBFS (`normalize=0` can exceed 0 dBFS); optional `alimiter` | none |
| output format | 48 000 Hz, 2 ch, `pcm_s16le` | sample rate, channels, bit depth | none |

**CUT IN and MIX (`applyCutIn`, `anchor`).** With `applyCutIn` a fixed element plays from its CUT IN (`atrim=start`,
`asetpts`); a voice always does. With `anchor: "mix"` the next element enters at the previous one's MIX (a missing MIX
falls back to CUT OUT, with a warning) and the previous element is stopped at its CUT OUT (`atrim=end`), except an
opening+bed whose bed continues. In general, for foreground elements in order:

```
start[k]   = cutIn[k] if (applyCutIn or voice) else 0
handoff[k] = (mix[k] if anchor = mix and it has one, else cutOut[k]) − start[k]      ≥ 0
end[k]     = cutOut[k] − start[k]                                                     ≥ 0
delay[k]   = delay[k-1] + handoff[k-1]
fgEnd      = max over k of (delay[k] + end[k])          total = fgEnd + endGap
```

With the defaults `handoff = end` and this is exactly the verified formula (golden tests unchanged). Overlap is by
design: with MIX the previous element may outlast the next one, which is why the total is the **latest** end.

**Cross-fade (`crossfadeMs`).** `acrossfade` joins two inputs and shortens the result by the overlap, which breaks the
verified timeline. The cross-fade is therefore made with `afade` (curve `qsin`, equal power) **on the unchanged
`adelay`/`amix` timeline**: the incoming element fades in over `span` from its own start, the outgoing one fades out
over the same `span` starting at its hand-off and is stopped at the end of the fade, so `total` and every delay stay as
without it (a property test checks this). `span = min(crossfadeMs, length of the incoming element)`. Not applied after
an opening+bed unless `openingCrossfadeMs` is set (its bed ducks under the voice instead; only the voice fades in) and no fade-out of a voice (it has no audio past its CUT OUT).

**Peaks (`guardClip`).** `normalize=0` can sum above 0 dBFS. `warn` (default): the finished file is measured with
`ebur128=peak=true` and a true peak above −0.1 dBTP adds `PEAK_TOO_HIGH`. `limit`: `alimiter=limit=0.988553` (−0.1 dBFS,
`level=disabled`) on the mix before the padding; it warns only above 0 dBTP. `off`: no measurement. The measured
integrated loudness and true peak are returned in the result (`audio`).

**Loudness (`loudnessTargetLufs`, `truePeakDb`, `loudnessRange`).** Off by default (`null`). When set, the mix is
rendered in 32-bit float, measured with `loudnorm` (first pass, `print_format=json`), then processed with the measured
values and `linear=true` into the final 16-bit file (`aresample` back to the output rate, because `loudnorm` works at
192 kHz; `apad` and `-t` keep the planned length). Typical values: −23 LUFS / −1 dBTP / LRA 11 (EBU R128) or −16 for
streaming. A silent result is not normalised (`LOUDNESS_SKIPPED_SILENT`). The warning limit for the peak is the true-peak
target + 0.5 dB. The length does not change; the file is measured again to report the result.

**Silence detection (suggestions only).** `silencedetect` (default threshold −50 dB, minimum 100 ms, both
configurable) proposes CUT IN = end of leading silence and CUT OUT = start of trailing silence. For a voice this is the
automatic mode; for fixed elements the page shows the proposal as dashed markers and two buttons, and the user always
confirms: the engine never rewrites the points of a fixed element by itself.

**Waveform preview.** Peaks are computed server-side by decoding the file with ffmpeg to mono 8 kHz float samples and
reducing them to N peak values (largest magnitude per bin), returned as JSON and cached by file path + size + mtime.
The browser only draws, and the same peaks carry the draggable CUT IN / MIX / CUT OUT markers.

## 7. Validation and error model

Validation runs before any ffmpeg call and reports **all** problems, not the first.

| Rule | Level |
|---|---|
| at least 1 foreground element; at least 1 `vox` if a `bed` is present; more than 8 elements | error / error / warning |
| a `slot` name is unique; every `--input` slot exists | error |
| `bed` with `startsAt`/`endsAt` but no `vox` to refer to | error |
| `cutOut` is an integer ≥ 0; `mix` ≥ 0; `cutIn` ≥ 0 | error |
| `applyCutIn` ⇒ `cutIn < cutOut` | error |
| `mix ≤ cutOut` | warning |
| `gainDb` in [−60, +12]; `underGainDb` in [−60, 0] | error outside, warning above 0 dB |
| media file exists and is readable | error |
| probed duration `<` `cutOut` (silence gap in the result) | warning |
| output folder exists and is writable | error |
| output file equals one of the input files | error |
| unknown fields, or fields whose name looks like a secret (`password`, `passwd`, `token`, `secret`, `apiKey`, `privateKey`) in the config | error |

Failure handling: ffmpeg is killed after a configurable maximum run time (default 10 minutes), the partial file
is removed, the previous output file (if any) is left untouched, the exit code distinguishes the cause
(`SPEC.md`, CLI). Two runs that target the same output file are serialised with a lock file next to it.

When the engine is started by another program at the end of a download, input files may still be growing: an
optional `waitForInputs` (timeout, "size stable for N ms") makes the run wait instead of failing (off by
default).

## 8. Test plan for the engine

1. **Golden tests on the formula**: a table of cases (section 2, plus generated ones) asserting the delays and the
   total. Property-based: for random valid `cutOut` lists, `total = Σ cutOut + endGap` and delays are the prefix
   sums.
2. **Structure tests** on the filter graph: N inputs, one `adelay` per input with the right value, `amix` with
   `inputs=N:normalize=0`, `-t` with 3 decimals, no `-ss`, no `atrim`/`afade` when the options are off.
3. **Bed layer and automatic points** (pure, then with synthetic audio): the examples of 5.5 as golden numbers; a bed
   is at `underGainDb` between the mark and the end of the last voice and silent after its fade; `auto` points on
   a synthetic voice with known leading/trailing silence give the known values; a looped short bed covers its range.
4. **Integration tests with synthetic audio** (generated by ffmpeg at test time, never committed): the rendered
   file has the duration of the formula within one sample; the first element is audible at 0, the second is
   audible from `delay[1]`; a mute window really silences its range. Skipped, with a visible notice, when ffmpeg
   is missing.
5. **Corpus check (optional, private, outside the repo):** a script that reads a local file of the owner's real commands
   and checks the formula and the mute-window hypotheses. The repository contains the script, never the data,
   and CI does not run it.
6. **Hygiene test:** fixtures and docs contain no drive letters, UNC paths, e-mail addresses or long numeric
   IDs that look real.

## 9. ffmpeg as an external dependency

ffmpeg and ffprobe are **not bundled** (licensing of the build varies; the user keeps control of the version).
The engine finds them in this order: path in the config, `FFMPEG_PATH` / `FFPROBE_PATH` environment variables,
`PATH`. `g-producer doctor` prints the version found and checks the filters and options used (`adelay` with
`all`, `amix` with `normalize`, plus `loudnorm`, `silencedetect`, `afade`, `alimiter` when those options are on).
The documented minimum version is fixed in phase 2 by testing against real binaries; until then the only
verified version is 6.1.1.

## 10. Unverified items

| # | Item | Why it matters |
|---|---|---|
| E-1 | Rule of the original's 3-element mute window (5.6) | only if exact reproduction of an old production is ever wanted |
| E-2 | Level unit of the original: owner says dB (slider "Attenuation"); not verified on the original | v2 uses dB regardless |
| E-3 | How the original treated the four types | the v2 semantics (section 5) are new and need owner approval |
| E-4 | Minimum ffmpeg version for `adelay all`, `amix normalize` | `doctor` and installation notes |
| E-5 | Original output format (sample rate, channels, bit depth) | v2 defaults to 48 kHz stereo 16-bit, configurable |
| E-6 | Exact text format of `-t` in the original | irrelevant to the result; numbers are compared |
| E-7 | Test button of the original | **resolved**: it rendered the assembled file but not under its ID, to listen; v2 `test` does the same (temporary file, no sink) |
| E-8 | Unit of the cue points that Zenon stores (ms or s) | Zenon adapter only |
