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
