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
- **D1 — the record is ignored through `info/exclude`** (implementer,
  2026-11-30): an untracked `.coding-flow/worktree-processes.json` would make
  `worktree remove` refuse (dirty), `git worktree remove` refuse (untracked)
  and `ship` commit it from a worktree. serve appends
  `/.coding-flow/worktree-processes.json` once to the repository's
  `info/exclude` (git's own file, not tracked, never a user file), and
  `realDirtyLines` also skips the path in case that write failed.
- **D2 — the record's lock lives in the git common dir**
  (`coding-flow/serve/<hash>.lock`), not next to the record: a held lock never
  shows in `git status` nor blocks a removal, and serve's own cleanup after its
  worktree is gone never recreates the directory (a checkout that is no longer
  a git checkout is skipped).
- **D3 — stop reads, signals, then clears**: the record is read, each process
  stopped outside the lock (up to 10 s each), then the file is removed under
  the lock, so serve's own exit handler is never blocked for 10 s. The stop
  never throws or exits: it runs inside land's lock (lock-exit check).
- **D4 — ports held by a live record are skipped too**: "free" is a bind on
  127.0.0.1 *and* no live recorded server of the repository on it, so two
  servers started at once never pick the same port before either binds.
- **D5 — the command is spawned without a shell, in its own session**
  (`detached: true`, so its pid is its process group): no quoting surprises;
  `npm run dev`, `pnpm dev`, `next dev` run as argv. Ctrl-C does not reach a
  child in another session, so serve forwards SIGINT, SIGTERM and SIGHUP.
  serve exits with the child's code, 128 + signal when a signal ended it, 127
  when the command cannot be run.
- **D6 — the command runs in the current directory; the port slot and the
  record belong to the checkout's git top level** (so `cd apps/web &&
  ai-flow serve -- pnpm dev` works in a monorepo, and remove/land find the
  record). serve needs a git checkout.
- **D7 — test knobs**: `CODING_FLOW_SERVE_STOP_MS` (SIGKILL grace) and
  `CODING_FLOW_SERVE_READY_MS` (readiness wait), documented in the env table;
  the defaults stay 10 s and 60 s.
- **D8 — `.coding-flow/` created by serve is removed with its last record**
  (only when empty): an empty `.coding-flow/` would otherwise become the
  project-root marker of a repository that never installed Coding Flow.
- **D9 — arguments after `--` are never ai-flow's**: the global `--help`
  check stops at `--` (`serve -- next dev --help` runs next's help), and serve
  is dispatched before the other modules load, like `guard`.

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
- Edge cases → `test/serve.test.js::a command that exits at once: serve says so, exits with its code, records nothing`, `test/serve.test.js::a taken --port exits non-zero naming the port; a full range names the range`, `test/serve.test.js::a port that never answers: one warning, and the server keeps running`, `test/worktree.test.js::a server that ignores SIGTERM is killed after the grace period, and reported`, `test/worktree.test.js::a record whose pid is dead is dropped silently`

## Commands

```bash
npm test
```

## Review rounds

### Round 1 — FAIL (lens: what serve can kill, leak or break that it should not)

- **P1-1 — where `ps` fails (Windows), the pid-reuse check matches any live process** (`serve.js:145-155, 172-174, 186`). `startTime: null` on both sides passes `null === null`; a stale record then signals an unrelated process. Fix: a missing/null start time on either side is never a match (`foreign`); get a real start time on Windows or say remove/land do not stop served processes there. Test (any OS): a record with `startTime: null` for a live pid is `foreign`.
- **P2-1 — D4 is false: two serves started together pick the same port** (reproduced). Fix: a repository-wide lock in the common dir; under it pick the port and write a reservation with serve's pid before spawning, then fill the child's pid. Closes the spawn→record window during a stop too.
- **P2-2 — Windows behaviour not documented honestly**: no detach, leader-only kill, no start-time check, `.cmd` tools (npm, pnpm, next) give 127 without a shell. Fix: implement (`shell` for `.cmd`, `taskkill /T /F`) or a Windows limit line in rules-and-limits and the CHANGELOG.
- **P2-3 — macOS start-time compare depends on locale/TZ** (`serve.js:151`). Fix: run `ps` with `LC_ALL=C TZ=UTC` both times.
- **P3 — zombie leader reads as alive** (`groupAlive` vs `isAlive`): check the leader with `isAlive` on Linux.
- **P3 — stubborn servers waited serially inside land's lock**: SIGTERM every verified group first, then wait once.
- **P3 — a daemonizing command's survivors are untracked**: one doc line.
- **P3 — readiness and free-port checks are 127.0.0.1-only; a pick→bind steal prints a wrong URL**: one doc line.
- **P3 — README and CHANGELOG overclaim the cwd check** (Linux only).
- **P3 — `gitCommonDir` leaks git stderr** (`placement-store.js:18`): ignore stderr.
