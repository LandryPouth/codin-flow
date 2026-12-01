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
- **D2 — the records' lock lives in the git common dir**
  (`coding-flow/serve/records.lock`, one for the whole repository since
  review round 1 — it was one per checkout), not next to the record: a held lock never
  shows in `git status` nor blocks a removal, and serve's own cleanup after its
  worktree is gone never recreates the directory (a checkout that is no longer
  a git checkout is skipped).
- **D3 — stop reads, signals, then clears**: the record is read, every
  verified group gets SIGTERM at once and one 10 s grace covers them all
  (round 1: it was 10 s each, serially), SIGKILL goes to what still runs, all
  outside the lock; then the records read are removed under the lock, so
  serve's own exit handler is never blocked for 10 s. The stop never throws
  or exits: it runs inside land's lock (lock-exit check). Round 2: only the
  records it read are cleared (P3-1: a serve recorded during the grace keeps
  its record), and a checkout with no record file is not touched — no lock,
  no directory (P3-4).
- **D4 — ports held by a live record are skipped, and a pick is a
  reservation** (round 1, P2-1: the first version read the records without a
  lock and two serves started together got the same port): "free" is a bind
  on 127.0.0.1 *and* no live record of the repository on it. The record check
  and a reservation (serve's own pid, `reserved: true`) happen under the
  repository-wide lock of D2; the child's record replaces the reservation.
  The bind probe stays outside the lock (it is async; `withFileLock` is
  sync): two serves that both see the port bindable are decided by the
  reservation. A remove during the spawn window signals serve's pid alone.
  Round 2 (P3-3): the forward handlers are installed before the reservation,
  so that signal never kills serve with a reservation and no child; one that
  arrives before the spawn starts nothing (serve drops its reservation and
  exits 128 + signal), one after goes to the child's group.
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

- **D10 — no start time, no signal** (round 1, P1-1): a start time missing
  on either side (no `ps`, an old record) is never a match: the record is
  `foreign`, reported with the reason, never signalled. `ps` runs with
  `LC_ALL=C TZ=UTC` (P2-3). On Linux a group whose processes are all zombies
  counts as gone (`/proc/<pid>/stat` pgrp and state), so a stopped server is
  not reported as killed.
- **D12 — round 2 hardening** (P3-2, P3-5, P3-6, P3-7): a child whose record
  cannot be written gets SIGTERM and serve exits 1 (an unrecorded server could
  never be stopped by remove or land); every record write drops entries whose
  pid is dead, and `--list` shows `reserved` (text and JSON); a bind refused
  with `EACCES` is named, for `--port` and in the full-range error, never
  "taken"; the dirty check also skips an untracked `.coding-flow/` that holds
  only the record (where `info/exclude` could not be written). Test ports
  moved below 32768 (serve 20000-29999, worktree 30000-32759; this machine's
  ephemeral range is 44620-48715), and the fixture's `killGroup` only kills a
  group whose leader still has the start time it had.
- **D13 — round 3 hardening** (P3-1 … P3-7): a record write goes to
  `worktree-processes.json.<pid>.tmp` and is renamed over the record, and the
  stop reads the record under the records lock (a write is never seen half
  done; without a lock — not a git checkout — it reads without one). A child
  whose record cannot be written gets SIGTERM, then SIGKILL to its group after
  `stopGraceMs()`. When a reservation is still running after the grace, the
  stop re-reads the record under the lock and kills, before serve, every live
  record that appeared on the reservation's port since the read (its server,
  recorded meanwhile), then clears it: killing serve never orphans its
  server. Windows limits now say a reservation never holds its port there and
  `--list` reads `not running`. Tests never hang: `{ timeout: 30000 }` on the
  process tests, `startServe.ready` gives `{ code: null, timedOut: true }`.

- **D11 — Windows is documented, not implemented** (round 1, P2-2): it
  cannot be verified here (decision 10's rule). rules-and-limits and the
  CHANGELOG say what it means there: no detach, leader-only signal, no start
  time so remove/land never stop anything, `.cmd` shims exit 127 without a
  shell. No `shell` option was added.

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

### Round 1 — fixes (fresh implementer, 2026-11-30)

- P1-1 → D10; test `test/worktree.test.js::a record without a start time is never signalled` (no skip: any OS).
- P2-1 → D4/D2; test `test/serve.test.js::two serves started at once in one checkout get different ports` (failed 2 runs of 3 on the round-0 code, passed 5 of 5 after).
- P2-2 → D11, one limit in `docs/rules-and-limits.md` and the CHANGELOG.
- P2-3 → `ps` with `LC_ALL=C TZ=UTC` (D10).
- P3 zombie leader → `groupHasLiveMember` on Linux (D10).
- P3 serial waits → one grace for all (D3).
- P3 daemonizing survivors, P3 127.0.0.1-only checks and pick→bind steal → one line each in rules-and-limits (and the CHANGELOG limits).
- P3 cwd overclaim → README and CHANGELOG say "on Linux, cwd".
- P3 `gitCommonDir` stderr → ignored (`placement-store.js`).

### Round 2 — PASS (lens: the user's contract and the records lock)

No P0/P1/P2. Lock order land.lock → records lock only; contract matches spec and docs. P3s to fix before land:

- **P3-1 — the stop clears records written after it read them** (`serve.js:356`). Fix: clear only the pids read.
- **P3-2 — a failed record write leaves the server orphaned** (`serve.js:557`, throw in the Promise executor). Fix: catch, SIGTERM `-child.pid`, resolve 1.
- **P3-3 — a signal before the forward handlers exist orphans the child.** Fix: install handlers before `spawn`, buffer the signal until `child.pid`.
- **P3-4 — every remove/land touches serve's lock and dir even with no record; dry run always prints "recorded servers stopped: 0".** Fix: return early when no record file; print the line only when > 0.
- **P3-5 — dead records pile up; reservations look like servers in `--list`.** Fix: drop dead records on write; `reserved` in `--list` text and JSON.
- **P3-6 — EACCES reported as "port is taken"; privileged ports skipped silently.** Fix: name EACCES.
- **P3-7 — dirty-check fallback misses `?? .coding-flow/` when `info/exclude` could not be written.** Fix: skip `.coding-flow/` holding only the record.
- **P3-8 — test port ranges inside Linux's ephemeral range; `killGroup` may hit a reused group.** Fix: ranges below 32768; guard `killGroup`.

### Round 2 — fixes (fresh implementer, 2026-11-30)

Each behavioural fix has a test that failed on the round-1 code (checked on a
copy of HEAD with the new tests) and passes after.

- P3-1 → D3; `test/worktree.test.js::a stop clears only the records it read: a serve recorded meanwhile keeps its record`.
- P3-2 → D12; `test/serve.test.js::a server whose record cannot be written is stopped, and serve fails` (`superviseChild` exported for it).
- P3-3 → D4; no test (the window is one async gap before spawn, not reproducible without a hook).
- P3-4 → D3; `test/worktree.test.js::remove of a worktree that never served touches nothing of serve's` (no lock dir, no dry-run line).
- P3-5 → D12; `test/serve.test.js::dead records are dropped when serve writes; a reservation is listed as one`.
- P3-6 → D12; `test/serve.test.js::a port this user may not bind is named EACCES, not "taken"` (skips where port 1 is bindable).
- P3-7 → D12; `test/worktree.test.js::an untracked .coding-flow/ that holds only the record is not uncommitted work`.
- P3-8 → D12; test ranges and `killGroup` guard (test fixture only).

### Round 3 — PASS (lens: robustness of the round 1–2 code, tests under load)

No P0/P1/P2; 11 of 12 mutations caught; green 3× at load 32. Rounds 2 and 3 are the two consecutive clean rounds. P3s fixed before land, then a focused confirmation:

- **P3-1 — the stop reads records without the lock; writes truncate then write.** Fix: temp file + `renameSync` (or read under `withRecordsLock`).
- **P3-2 — some new tests hang instead of failing** (no `--test-timeout`). Fix: `{ timeout: 30000 }` on them; `startServe.ready` resolves `{ code: null, timedOut: true }` instead of awaiting the exit.
- **P3-3 — timing window in "clears only the records it read".** Fix: the writer signals a ready file before the stop, or `graceMs` ≈ 5 s.
- **P3-4 — the record-failure path never escalates.** Fix: SIGKILL `-child.pid` after `stopGraceMs()`.
- **P3-5 — a stop that read a reservation can orphan the child.** Fix: before SIGKILL, re-read and also kill a record that replaced the reservation.
- **P3-6 — no test for stopping a serve still reserving.** Add it.
- **P3-7 — docs overclaim on Windows** (no start time → reservations never count, `--list` says "not running"); stale comment at `serve.js:147-148`.

### Round 3 — fixes (fresh implementer, 2026-11-30)

The behavioural fixes each have a test that failed on the round-2 code (run on
a copy of HEAD with the new tests, only `writeRecords` exported) and passes
after.

- P3-1 → D13; `test/serve.test.js::a record write replaces the file whole: a reader never sees it half written`, `test/worktree.test.js::a stop reads the record under the records lock, never a half-written one`.
- P3-2 → D13; `{ timeout: 30000 }` on every process test of both files; `startServe.ready` resolves `{ code: null, timedOut: true }` (fixture).
- P3-3 → the writer of `a stop clears only the records it read…` writes a started file before the stop runs, appends 1 s later, grace 5 s.
- P3-4 → D13; `test/serve.test.js::an unrecordable server that ignores SIGTERM is killed after the grace`.
- P3-5 → D13; `test/worktree.test.js::a stubborn reservation whose server was recorded meanwhile: the server is killed too, never orphaned`.
- P3-6 → `test/worktree.test.js::stopping a serve that is still reserving its port leaves nothing running` (Linux: serve is held at the records lock, seen through `/proc/<pid>/wchan`; it passes on the round-2 code too — coverage, no fix).
- P3-7 → D11/D13; rules-and-limits and CHANGELOG Windows limits; the `lstart` comment in `processStartTime`.

### Confirmation of e64ecfb — CONFIRMED, two P3s fixed after

- A records-lock timeout inside `successorsOf` no longer skips the SIGKILL of the stubborn records (the read is caught, `[]`).
- A temp copy of the record left by a write that died before its rename is serve's, not work: the write is inside the try, a cleared record drops its stale temps, and `realDirtyLines` skips `worktree-processes.json.<pid>.tmp`. Test: "a temp copy of the record left by a crashed write is not uncommitted work".
