# Story 35-02 — Plan

## Implementation Context

- **Execution mode**: STRICT — stops processes on remove and land.
- **Likely files**: `bin/lib/serve.js` (new; the module 24-01's plan named),
  `bin/lib/worktree.js` (`releaseWorktree`, called by `worktreeRemove` and
  `landCleanup`), `bin/lib/config.js` (`serve.ports`), `bin/ai-flow.js`
  (`serve` command), `docs/rules-and-limits.md`, `CHANGELOG.md`, tests
  `test/serve.test.js` (new), `test/worktree.test.js`.
- **Shared identifiers**: `serve.ports`, `worktree-processes.json`,
  `{port}`, `{host}`, `releaseWorktree`.
- **Search anchors**: `releaseWorktree`, `withFileLock`, `worktreeDest`,
  24-01's *Security* and *Technical Notes* (pid reuse check).
- **Scout pre-step**: no — `releaseWorktree` is already the single place
  remove and land go through before git deletes the directory (35-01).
- **Areas to avoid**: the rest of 24-01 (deps, env copy, land `--wait`,
  `--epic`, branch policy); the land's merge logic; 35-01's Herdr calls.
- **Validation focus**: pid reuse, process-group stop, port stability.

## Technical Notes

- Slot = a stable hash (sha1 of the checkout's real path) mod the range size;
  probe from the slot upwards, wrapping once.
- Pid reuse check (24-01's note): `/proc/<pid>/stat` start time and
  `/proc/<pid>/cwd` on Linux; `ps -o lstart=` and recorded cwd elsewhere.
- The child is spawned in its own process group (`detached: true`), and serve
  forwards SIGINT/SIGTERM to `-pid`; the stop on remove signals the group.
- Readiness: TCP connect to `127.0.0.1:<port>` every 250 ms, max 60 s; on
  timeout print one warning and keep running (a slow first compile is not an
  error).
- All-interfaces check: parse `/proc/net/tcp` and `/proc/net/tcp6` for a
  LISTEN row on the port with local address `00000000` or `::`.

## Decisions

- **Pulled out of 24-01** (maintainer, 2026-11-28): the maintainer now opens
  story apps from a phone and runs two stories at once; the `serve` wrapper,
  its record and the stop on remove/land ship here, early. 24-01 keeps deps,
  env copy, setup, land `--wait`, `--epic`, branch policy and Windows EBUSY.
- **Foreground only**: in Herdr or any terminal, the server runs in a pane the
  maintainer can read; detached serving is 25-01's need (`--detach` there).
- **Stable port per worktree**: the same story keeps the same URL across
  restarts, so a phone bookmark keeps working.
- **No Herdr pane integration**: herdr-mobile lists listening ports and opens
  them; a pane per server would add a call with no new capability.
- **Warn, never rewrite the command**: serve cannot know every tool's host
  flag; it gives env, tokens and a warning, and the project's script decides.

## Test Plan

Fixture `node` HTTP server script (reads `PORT`/`HOST`, can bind `0.0.0.0`
on a flag, can ignore SIGTERM, can exit at once); fixture repo with two
worktrees; a pid-reuse case by rewriting the record's start time; SIGINT sent
to the serve process in a test.

## Acceptance Traceability

- 1 → `test/serve.test.js::serve passes PORT and HOST, prints the URL and records the pid`
- 2 → `test/serve.test.js::the same worktree gets the same port`
- 3 → `test/serve.test.js::a taken slot moves to the next free port`
- 4 → `test/serve.test.js::port and host tokens are replaced in argv`
- 5 → `test/serve.test.js::a server on all interfaces gets one warning`
- 6 → `test/worktree.test.js::remove and land stop the worktree's served processes`
- 7 → `test/worktree.test.js::a reused pid is never signalled`
- 8 → `test/serve.test.js::serve --list shows both worktrees' servers`
- 9 → `test/serve.test.js::SIGINT removes the record`

## Commands

```bash
npm test
```
