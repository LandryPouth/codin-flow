# Story 19-12 — Plan

## Implementation Context

- **Execution mode**: STANDARD.
- **Likely files**: `bin/lib/heavy.js` (19-03: learned ceiling, reserve),
  `bin/lib/machine.js` (19-03: view; new `lease` / `release` / `renew`),
  `bin/lib/machine-lease.js` (new: lease files, share), 
  `bin/lib/machine-config.js`, `bin/lib/rules-registry.js`,
  `docs/rules-and-limits.md`, `docs/plans/autonomous-run.md` (the run takes
  leases), `test/machine-lease.test.js`, `test/heavy-learned.test.js` (new).
- **Search anchors**: `history.jsonl`, `maxConcurrent`, `withFileLock`,
  `machine-config`.
- **Scout pre-step**: no.
- **Areas to avoid**: the guard; verify's verdict path (this story only
  decides when things start).

## Technical Notes

- Depends on 19-03 (slots, history rows, `ai-flow machine`).
- The learning rule is additive increase / multiplicative-ish decrease (the
  TCP congestion idea): probe one level up only after evidence, step down
  at the first sign of harm. Cheap: a pass over ≤ 500 rows at each start.
- 2026-11-30, maintainer: "si un seul projet tourne, tous les agents sont sur
  lui, et quand on en ouvre un autre il s'ajuste" — the work-conserving fair
  share.
- Two Claude Code sessions share the account's usage limit: that is the
  second reason for a machine-wide agent budget, besides memory.
- The interim stand-in is the maintainer's `~/.local/bin/heavy` plus their
  global rule `~/.claude/rules/heavy.md` (which also caps agents at 4 per
  session by hand). On shipping, this story with 19-03, 19-13 and 19-14
  replaces both; removing them is the maintainer's job, outside this
  repository.
- 2026-12-01: load 11–14 on 8 cores with the heavy slot empty, from Jest and
  `tsc` runs started outside it. The reserve this story adds is what 19-14's
  heavy lane leaves free (its worker cap is CPUs − `machine.reserve.cores`).

## Decisions

- **Leases expire by renewal, not by pid**: subagents run inside the
  session's process, so a pid says nothing about an agent.
- **Never revoke**: shares converge as agents finish; killing work to
  rebalance would waste tokens and break the "never touch another
  session's processes" rule.
- **Split, not grown** (2026-12-01): this story keeps its 8 criteria; the two
  lanes, the load attribution and the queue ETA are 19-14.
- **Cooperative**: the tool cannot stop Claude Code spawning a subagent;
  the orchestrator asks first. Documented, not claimed as enforcement.

## Test Plan

Synthetic `history.jsonl` rows for the learning rule (good / timeout /
slowdown / foreign machine shape); injected load, CPU count, memory and
clock; two and three runs competing for leases in child processes; TTL
expiry; config precedence.

## Acceptance Traceability

- 1, 2, 3 → `test/heavy-learned.test.js`
- 4, 5, 6, 7 → `test/machine-lease.test.js`
- 8 → `test/machine-lease.test.js`

## Commands

```bash
npm test
```
