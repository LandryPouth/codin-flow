# Story 19-15 — Plan

## Implementation Context

- **Execution mode**: STANDARD.
- **Likely files**: `bin/lib/heavy.js` (19-03: the grant order, the project on
  each ticket, the waiting notice), `bin/lib/machine.js` (19-03: the
  `favorite` subcommand, the favorite line and `--json` fields),
  `bin/lib/machine-config.js` (`heavy.favorite`, `heavy.favoriteStreak`,
  `heavy.turnAfterMinutes`), `bin/lib/rules-registry.js`,
  `docs/rules-and-limits.md`, `bin/lib/usage.js`; tests
  `test/heavy-favorite.test.js` (new), `test/machine.test.js` (19-03).
- **Search anchors**: `ticket`, `maxWaitMinutes`, `machine-config`,
  `git-common-dir`.
- **Scout pre-step**: no.
- **Areas to avoid**: the guard; 19-03's start conditions (this story only
  orders the waiters).

## Technical Notes

- The interim stand-in already does this: `~/.local/bin/heavy --favorite
  <dir>|none` (2 slots in a row, `HEAVY_FAVORITE_STREAK`; a project waiting
  20 minutes, `HEAVY_MAX_WAIT=1200`, gets the next slot; `heavy --status`
  shows the favorite). Its project rule (`git rev-parse --git-common-dir`,
  worktrees count as their project) is the one this story keeps. This story
  replaces it; removing the script is the maintainer's job, outside this
  repository.
- The grant order is a pure function of (waiters with project and ticket and
  start of wait, favorite, streak setting, current count, clock): test it
  directly, then once with child processes for the no-signal criterion.
- The count lives beside the slots (`$XDG_CACHE_HOME/coding-flow/heavy/`),
  written under 19-03's lock; a missing or corrupt count file reads as 0.

## Decisions

- **Weighted, not strict** (maintainer, 2026-12-01). "The favorite first
  until its queue is empty" starves every other project: a 4-agent run nearly
  always has a verify, a land or a pre-push queued, so its queue is never
  empty and the other projects' runs would wait until they give up
  (`machine busy`, 30 min). A streak of N, then one turn for someone else,
  bounds the delay of another project to N runs of the favorite; the long-wait
  rule bounds it in time as well.
- **A long wait beats the streak**: 20 minutes is about one suite on the
  maintainer's WSL machine (13–19 min alone, 2026-11-30); a project that has
  waited that long has already let one favorite run through.
- **Separate story, not grown into 19-03** (2026-12-01): 19-03 keeps its 11
  criteria ("split, not grown"); the favorite is a second outcome (whose run
  goes next), on top of the queue 19-03 builds.
- **The human sets it**: the favorite reflects what the maintainer is looking
  at, which no tool knows; an agent picking its own project as favorite would
  turn a weight into a land grab.

## Test Plan

Pure grant-order tests with injected waiters, clock and settings (no
favorite, streak, favorite absent, favorite alone, long wait, dead waiter,
count kept across an empty queue); `ai-flow machine favorite` on throwaway
repos with a linked worktree and an `XDG_CONFIG_HOME` under `mktemp -d`;
config validation (`turnAfterMinutes` ≥ `maxWaitMinutes`); one contention
test with child processes where the holder records any signal it receives.

## Acceptance Traceability

- 1, 2, 3, 4 → `test/heavy-favorite.test.js` (pure order, injected clock)
- 5 → `test/heavy-favorite.test.js` (child processes)
- 6 → `test/machine.test.js`
- 7 → `test/heavy-favorite.test.js`, `test/rules-registry.test.js`

## Commands

```bash
npm test
```
