# Story 19-03 — Plan

## Implementation Context

- **Execution mode**: STANDARD.
- **Likely files**: `bin/lib/heavy.js` (new: slots, tickets, gate,
  measurement, history), `bin/lib/machine.js` (new: `ai-flow machine`),
  `bin/lib/harness.js` (verify entry: heavy commands go through the gate),
  `bin/lib/machine-config.js` (user config keys, from 26-10),
  `bin/lib/rules-registry.js` + `docs/rules-and-limits.md` (keys and
  reference profiles), `bin/lib/doctor.js` (hook check), `bin/ai-flow.js`,
  `bin/lib/commands.js`, `bin/lib/usage.js`, `test/heavy.test.js`,
  `test/machine.test.js` (new).
- **Search anchors**: `withFileLock`, `LOCK_STALE_MS` (placement-store.js —
  the lock primitive to reuse), `toolError`, `machine-config`,
  `availableParallelism`, `verify.start`.
- **Scout pre-step**: no.
- **Areas to avoid**: the guard (must stay lock-free and fast).

## Technical Notes

- bethl bilan P1: "une file à l'échelle de la machine : un seul verify lourd à
  la fois tous checkouts confondus, démarrage conditionné à la mémoire libre".
- The interim stand-in is the maintainer run's scratchpad `heavy.sh`
  (`flock` on slot files, 1 slot since 2026-11-30). This story replaces it;
  the run switches to `ai-flow heavy` once it lands.
- Since 2026-11-30 the stand-in is machine-wide: `~/.local/bin/heavy` (one
  slot, every project and session) plus the maintainer's global rule
  `~/.claude/rules/heavy.md` (what is heavy, what is light). On shipping,
  this story with 19-13 and 19-14 replaces both; removing them is the
  maintainer's job, outside this repository.
- 2026-12-01: load 11–14 on 8 cores with the slot empty — agents ran
  `pnpm test -- <file>` (Jest dropped the filter and ran the whole suite with
  7 workers) and `tsc --noEmit -p .` (~320 % CPU) without the wrapper. A slot
  only some commands ask for does not hold the machine: 19-13 makes the guard
  steer heavy commands into it, 19-14 caps the workers per lane.
- 2026-12-01: the interim `~/.local/bin/heavy` gained `--favorite <dir>|none`
  (2 slots in a row, 20 min max wait) and the global rule now forbids servers
  idling while a run waits. Accepted for the tool the same day: 19-15 (the
  favorite) and 19-16 (servers after the grant) replace them, on top of this
  story; this story keeps its 11 criteria.
- 2026-11-30 measures on the maintainer's WSL machine (8 cores, 13 GB): one
  suite alone 13–19 min; two at once under load ~28 both passed 20 min.
  `node --test` runs a worker per core, so one suite already uses the
  machine; that is why load, not a count, is the second start condition.
- The test suite itself runs verify in temp repos: the re-entrant marker keeps
  `npm test` from deadlocking on its own slot.
- Peak RSS on Linux: sum `VmRSS` of the process group from `/proc/<pid>/status`
  every 2 s; cheap, no dependency.

## Decisions

- **Exhausted wait = tool error**, so a driver retries later instead of
  recording a red that says nothing about the code.
- **Room, not a number** (maintainer, 2026-11-30): a fixed slot count is
  wrong on every machine but the one it was tuned on. `maxConcurrent` is a
  ceiling; memory (measured peak) and load decide below it.
- **Tickets for fairness**: polling alone lets one checkout starve another.
- **Split, not grown** (2026-12-01): this story keeps its 11 criteria; the
  2026-12-01 lessons (guard steering, one proof per tree) are 19-13, and the
  lanes, load attribution and ETA are 19-14, so each stays one outcome.
- **No pausing of others**: an agent that writes code barely loads the
  machine; the suites, builds and dev servers do. Making those wait is the
  pause the maintainer did by hand.

## Test Plan

Injected memory reader, load reader, CPU count and clock; contention between
two and three child processes; stale pid takeover; ticket order; history
file bounded and tolerant of a bad row; `ai-flow heavy` exit codes; doctor
hook check on a throwaway repo.

## Acceptance Traceability

- 1, 2, 3 → `test/heavy.test.js`
- 4, 5, 6, 7 → `test/heavy.test.js` (injected readers)
- 8 → `test/heavy.test.js` (CLI)
- 9 → `test/doctor-hooks.test.js` or `test/heavy.test.js`
- 10 → `test/heavy.test.js`
- 11 → `test/machine.test.js`

## Commands

```bash
npm test
```
