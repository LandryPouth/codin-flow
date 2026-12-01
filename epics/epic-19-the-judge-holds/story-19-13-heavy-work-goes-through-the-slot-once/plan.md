# Story 19-13 — Plan

## Implementation Context

- **Execution mode**: STRICT — guard (a new refusal on the Bash path) and
  verify's start (a reused proof).
- **Likely files**: `bin/lib/guard.js` (`decideBash`: a heavy-steering check
  after the destructive and write checks), `bin/lib/heavy-steering.js` (new:
  reads the project's scripts, `heavy.scripts`, the verify commands, the
  runner of `test`; pure, no slot access), `bin/lib/heavy.js` (19-03: keys,
  joining, the dropped request, the reused green), `bin/lib/harness.js`
  (verify's `--fresh`), `bin/lib/doctor.js` (advice-only line per
  platform), `bin/lib/rules-registry.js`, `docs/rules-and-limits.md`, the
  installed instructions for Codex/Gemini/Antigravity; tests
  `test/guard-heavy.test.js`, `test/heavy-dedup.test.js` (new).
- **Search anchors**: `decideBash`, `grantsPlanCommands` (a command-form
  refusal to copy), `strictestReading`, `currentTreeToken`,
  `policyFingerprint`, `tree-proved` / `proved.js` (31-05), `history.jsonl`.
- **Scout pre-step**: no.
- **Areas to avoid**: the guard's module graph — `heavy-steering.js` must not
  pull `heavy.js` or the harness onto the guard path (`test/guard.test.js`
  pins it); the guard never reads or takes a slot.

## Technical Notes

- Evidence, 2026-12-01 (maintainer's WSL machine, 8 cores): load 11–14 with
  the heavy slot empty. `pnpm test -- src/a.spec.ts -t name` loaded the whole
  Jest suite with 7 workers (the `--` reached Jest, which dropped the file);
  `pnpm test -- f1 f2` the same; `tsc --noEmit -p .` at ~320 % CPU. On
  2026-11-29 five heavy runs queued for two slots, some proving trees already
  superseded or equal to one already proved.
- The interim stand-in is the maintainer's `~/.local/bin/heavy` (flock on slot
  files) plus their global rule `~/.claude/rules/heavy.md`, which says in
  prose what this story's guard does mechanically ("never `pnpm test --
  <file>` with Jest"). When 19-03, 19-13 and 19-14 ship, both are removed by
  the maintainer, outside this repository.
- A key that joins must be computed before the ticket is taken: the tree token
  costs a `git write-tree` on an index copy (identity.js), cheap next to a
  suite.

## Decisions

- **Split from 19-03** (2026-12-01): 19-03 already has 11 criteria; steering
  and deduplication are new outcomes on top of its slot, so they get their own
  story instead of growing it.
- **The guard names the fix, it does not rewrite the command.** A hook that
  rewrote commands would run something the agent did not write.
- **The guard reads the project, not the machine.** Steering is a text
  decision on the command; whether the slot is free is `ai-flow heavy`'s job.
  The guard stays lock-free (19-03's "areas to avoid").
- **Claimed only where seen refusing** (decision 10): Claude Code and
  OpenCode. Elsewhere it is advice, said by `doctor`.
- **Reuse a green, never a red.** A green proof of the same tree under the
  same policy is the same proof (19-11's land reuse, 31-05's `proved`). A red
  is run again only through 19-02's retry, so noise is still told apart.
- **Drop verify, not `ai-flow heavy`.** A verify proves a tree; once the tree
  moved, its answer is about nothing. A wrapped command proves nothing, so it
  runs the tree it finds.

## Test Plan

Hook-shaped Bash inputs on throwaway projects (`mktemp -d`) with a
`package.json` per runner (Jest, Vitest, node --test), `heavy.scripts`,
compound commands and `cd`, the opt-out; the module-graph pin. Two and three
child processes asking with equal and different keys; a counter file proves
one run; a leader killed mid-run; a commit landing while a verify is queued
(injected clock and readers from 19-03); `--fresh`; `doctor` per platform.
Before the CHANGELOG claims the refusal, see it refuse once in a real Claude
Code session and a real OpenCode session (decision 10), and note it in
`## Result`.

## Acceptance Traceability

- 1, 2, 3, 4, 5 → `test/guard-heavy.test.js`
- 6 → `test/guard-heavy.test.js` (doctor per platform)
- 7, 8, 9 → `test/heavy-dedup.test.js`

## Commands

```bash
npm test
```
