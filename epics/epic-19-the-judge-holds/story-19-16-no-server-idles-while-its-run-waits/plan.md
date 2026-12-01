# Story 19-16 — Plan

## Implementation Context

- **Execution mode**: STANDARD.
- **Likely files**: `bin/lib/heavy.js` (19-03: `--serve`, start after the
  grant, stop before the release), `bin/lib/serve.js` (35-02: start, wait for
  the port, stop, reused, not changed in behaviour), `bin/lib/machine.js`
  (19-03: the idle-server line), `bin/lib/rules-registry.js`
  (`heavy.servers`), `docs/rules-and-limits.md`, `bin/lib/usage.js`; tests
  `test/heavy-serve.test.js` (new), `test/machine.test.js` (19-03).
- **Search anchors**: `worktree-processes.json`, `serve.ports`, `{port}`,
  `/proc/net/tcp`, `re-entrant`.
- **Scout pre-step**: no.
- **Areas to avoid**: the guard; 35-02's own behaviour (its tests stay
  unchanged).

## Technical Notes

- The interim rule is the maintainer's global rule `~/.claude/rules/heavy.md`:
  no server (API, web, test database) running while a run waits for the slot;
  take the slot first, start the servers inside the same `heavy` command,
  test, stop them at once (`heavy bash -c 'start-servers; run-e2e; rc=$?;
  stop-servers; exit $rc'`). `~/.local/bin/heavy` does not start servers
  itself. This story replaces both for servers; removing them is the
  maintainer's job, outside this repository.
- 35-02 already reads `/proc/net/tcp*` for its `0.0.0.0` warning and stops
  recorded processes on `worktree remove`/`land`; reuse both. If 19-14 has
  landed, its `/proc` reader (`proc-load.js`) gives the `cwd` per pid.
- "Same checkout" is the waiting run's checkout (primary or worktree): both
  19-03's slot files and 35-02's records name it; there is no machine-wide
  session id to match on.

## Decisions

- **Separate story, not grown into 19-14** (2026-12-01): 19-14 already holds
  9 criteria over three outcomes (lanes, load attribution, ETA); servers that
  follow the slot are a fourth outcome, with their own failure paths.
- **The run declares, the tool starts**: a server started by the agent before
  `ai-flow heavy` cannot be held back by the queue; declaring it lets the
  queue start it at the right time and stop it after.
- **`ai-flow machine` warns, it never stops**: same rule as 19-03, 19-12 and
  19-14 — another session's processes are not touched.
- **Servers stop before the slot is released**, so the next run does not
  start into memory the previous run's servers still hold.

## Test Plan

A fixture server (a node script that writes a marker, listens on `$PORT`,
records signals) and a fixture command under `mktemp -d`; a slot held by a
child process to make the run wait; injected readiness timeout; SIGTERM to
`ai-flow heavy`; a fake `/proc` tree plus a `worktree-processes.json` record
for the `ai-flow machine` line.

## Acceptance Traceability

- 1, 2, 3, 4, 5, 6 → `test/heavy-serve.test.js`
- 7 → `test/machine.test.js`

## Commands

```bash
npm test
```
