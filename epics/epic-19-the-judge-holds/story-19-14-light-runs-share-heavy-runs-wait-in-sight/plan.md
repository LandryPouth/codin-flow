# Story 19-14 — Plan

## Implementation Context

- **Execution mode**: STANDARD.
- **Likely files**: `bin/lib/runner-detect.js` (new: Jest / Vitest / node
  --test from `package.json`, the worker flag), `bin/lib/heavy.js` (19-03:
  heavy-lane cap, position and ETA in the waiting line),
  `bin/lib/light-run.js` (new: `ai-flow test`), `bin/lib/machine.js` (19-03:
  load attribution, position and ETA), `bin/lib/proc-load.js` (new: `/proc`
  sampling, injectable root), `bin/lib/machine-config.js`
  (`machine.lightWorkers`), `bin/lib/rules-registry.js`,
  `docs/rules-and-limits.md`, `bin/ai-flow.js`, `bin/lib/commands.js`,
  `bin/lib/usage.js`; tests `test/runner-detect.test.js`,
  `test/light-run.test.js`, `test/machine-load.test.js`,
  `test/heavy-eta.test.js` (new).
- **Search anchors**: `history.jsonl`, `availableParallelism`,
  `machine.reserve`, `slot`, `ai-flow machine`.
- **Scout pre-step**: no.
- **Areas to avoid**: the guard (19-13 owns its hint; this story only changes
  the hint's text once `ai-flow test` exists).

## Technical Notes

- Evidence, 2026-12-01: load 11–14 on 8 cores with the slot empty; Jest with 7
  workers for what an agent meant as one file; `tsc --noEmit -p .` at ~320 %
  CPU; nothing told the maintainer which project or worktree was loading the
  machine.
- Each runner starts a worker per core by default (`node --test` included):
  one suite fills the machine. That is why the heavy lane is one at a time and
  the light lane is capped at 1–2 workers.
- Worker flags to confirm against the installed versions (with `ctx7`):
  `node --test --test-concurrency` (Node ≥ 20.10), Jest `--maxWorkers`,
  Vitest `--maxWorkers` (v2+; older versions differ).
- `/proc/<pid>/stat` gives utime + stime and the start time;
  `/proc/<pid>/cwd` the directory; `/proc/<pid>/cmdline` the runner. Two
  samples one second apart give the CPU share. The tests point the reader at
  a fake `/proc` tree under `mktemp -d`.
- The interim stand-in is the maintainer's `~/.local/bin/heavy` plus their
  global rule `~/.claude/rules/heavy.md` (its heavy/light table is the
  two-lane rule in prose). When 19-03, 19-13 and 19-14 ship, both are removed
  by the maintainer, outside this repository.
- 2026-12-01: the global rule also forbids servers idling while a run waits
  (start them inside the `heavy` command, stop them at once). That part is
  story 19-16, not this one: this story keeps its 9 criteria.

## Decisions

- **Split from 19-12** (2026-12-01): 19-12 already has 8 criteria; lanes, load
  attribution and the ETA are a second outcome ("the machine is legible and
  light work is not queued"), so they get their own story.
- **The ETA is a median, never a promise**: shown as `~`, `unknown` without
  history; no model beyond the median of the last runs.
- **Attribution warns, it never acts**: same rule as 19-03 and 19-12 — never
  touch another session's processes.
- **The light lane takes no slot** but respects the memory reserve: a targeted
  file with one worker barely loads the cores, but memory kills are what
  bethl lost runs to.
- **A dropped filter is a failure, not a notice**: `ai-flow test` exits 1 when
  the runner ran more files than named, because a whole suite that passes
  looks like a targeted pass.

## Test Plan

`package.json` fixtures per runner under `mktemp -d` with a fake runner that
records its arguments; injected CPU count, reserve, memory reader and clock
(19-03's seams); a fake `/proc` tree with processes in and out of a slot
holder's tree; `history.jsonl` fixtures for the ETA, with and without rows;
two light runs as child processes while a slot is held.

## Acceptance Traceability

- 1, 2 → `test/runner-detect.test.js`
- 3, 4, 5 → `test/light-run.test.js`
- 6, 7 → `test/machine-load.test.js`
- 8, 9 → `test/heavy-eta.test.js`

## Commands

```bash
npm test
```
