# Working on this app

This repository is built under the OnAir Garage standard, which lives in a private repository:
`djgragra/garage-hub`. At the start of every chat attach it with `add_repo` (`access: push`), then read
`CLAUDE.md`, `lifecycle.md` and `apps/STANDARD.md` there and follow them. Run `node scripts/status.mjs`
in the hub and keep this app's file `state/app-<slug>.md` up to date.

Answer the owner in Italian. Never ask for or write passwords, tokens or keys.

# Project rules (G-Producer)

G-Producer assembles several audio elements into one WAV file with overlap (for example a jingle in front of a
news bulletin). It is a clean-room reimplementation of a behaviour observed in an existing radio tool.

1. **Where to start.** Read `RIPRENDI-QUI.md` first (current state, open decisions, next step; the owner works
   from several devices), then `docs/DECISIONS.md`, `docs/SPEC.md`, `docs/ARCHITECTURE.md`, `docs/ENGINE.md`.
2. **Clean room.** Never copy, decompile or paraphrase code or text of the original tool. The only input is
   the behaviour documented in `docs/ENGINE.md`. The original product is not named in this repository.
3. **The engine lives on its own.** `src/core` knows no playout system and imports no adapter. Every
   integration (Zenon today, others later) is an adapter behind a port (`docs/ARCHITECTURE.md`). A change that
   makes the core mention a playout is wrong, whatever the reason.
4. **The verified formula stays exact.** The sequencing rule and the legacy "only elements, no bed" case must
   reproduce the verified formula (`docs/ENGINE.md`, sections 2 and 5.4); the typed model (beds, slots) is the default
   for new productions.
5. **No secrets, no real data.** No passwords, tokens, keys; no real paths, IDs, station or company names in
   code, examples, tests, screenshots or commit history. Fixtures are fictitious (`demo-001`, `samples/…`).
6. **Tests first for the numbers.** Delays and total duration are covered by golden tests that apply the
   formula; a change to the engine without them passing is not done.
7. **No caller is named.** Nothing in code, docs, tests or config names a program that launches G-Producer; the
   CLI contract (`docs/CLI-CONTRACT.md`) is the only coupling and must stay headless: no window, no prompt.
8. **Phase gate.** No code is written until the owner has approved the documents (see `RIPRENDI-QUI.md`).
9. **End of every session.** Update `RIPRENDI-QUI.md`, then the hub state file, commit and push.

Code, comments, commit messages and docs are in English; `RIPRENDI-QUI.md` is in Italian.
