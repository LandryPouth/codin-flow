# Story 35-02 — Tasks

- [x] Discovery: `releaseWorktree` and its callers, `withFileLock`, how
      `config.js` reads and validates keys, 24-01's serve notes.
- [x] `serve.js`: port choice (flag, range, stable slot, probe), env and
      tokens, spawn in a process group, signal forwarding, readiness, URL line,
      all-interfaces warning, record write/remove under the lock.
- [x] Stop on `worktree remove` / `land` through `releaseWorktree`, with the
      pid reuse check and SIGKILL after 10 s; report each stop.
- [x] `ai-flow serve --list [--json]`.
- [x] Point 24-01 at this story for its *Servers* requirement (done in the
      plan, 2026-11-28) and 25-01 at `bin/lib/serve.js` from here.
- [x] Docs (`serve`, `serve.ports`, tokens) in `docs/rules-and-limits.md`;
      CHANGELOG `[Unreleased]`.
- [ ] `ai-flow verify --story <this story>` and the STRICT review.

## Result

- `bin/lib/serve.js` (new): port choice (`--port`, `serve.ports` range from
  the checkout's sha1 slot, next free with wrap, live records skipped), env
  `PORT`/`HOST`/`HOSTNAME` and `{port}`/`{host}` tokens, spawn in its own
  process group, SIGINT/SIGTERM/SIGHUP forwarded, readiness by TCP connect
  (250 ms, 60 s), `serve: http://127.0.0.1:<port>` on stderr, the Linux
  all-interfaces warning from `/proc/net/tcp*`, the record under a lock in the
  git common dir, `--list [--json]`, `--dry-run`.
- `bin/lib/worktree.js`: `releaseWorktree` stops the recorded servers first
  (remove, land, autoland), each reported on stderr; the dry runs of remove
  and land count them; `realDirtyLines` skips the record.
- `serve.ports` registered (`ai-flow rules serve.ports`), CLI usage, help,
  README, `docs/rules-and-limits.md` (Part 1 rows, env vars; Part 2 rows
  updated), CHANGELOG `[Unreleased]`. 24-01's tasks point here; 25-01's plan
  already names `bin/lib/serve.js`.
- Tests: `test/serve.test.js` (12), `test/worktree.test.js` (+4), shared
  fixture `test/fixtures/serve-fixture` (no `.js`: node --test would run it).
  The process tests skip on Windows (process groups); the all-interfaces one
  runs on Linux only.
- Review round 1 fixes: start time missing → never signalled; port pick
  and reservation under one repository lock; one grace for all servers;
  zombie groups count as gone; `ps` under `LC_ALL=C TZ=UTC`; Windows, daemons
  and 127.0.0.1-only checks documented as limits; `gitCommonDir` quiet.
  Tests: `test/serve.test.js` 13 (+1), `test/worktree.test.js` +1.
- Review round 2 fixes: the stop clears only what it read and skips a
  checkout with no record; signal handlers before the reservation; an
  unrecordable server is stopped (exit 1); dead records dropped on write;
  `reserved` in `--list`; `EACCES` named; untracked `.coding-flow/` holding
  only the record is not dirty; test ports below 32768, guarded `killGroup`.
  Tests: `test/serve.test.js` 16 (+3), `test/worktree.test.js` 49 (+3).
- Review round 3 fixes: atomic record writes and a locked read in the stop;
  an unrecordable server is SIGKILLed after the grace; a server recorded on a
  stubborn reservation's port is killed with it; Windows limits completed;
  process tests carry a 30 s timeout and never hang.
  Tests: `test/serve.test.js` 18 (+2), `test/worktree.test.js` 52 (+3).
- Not done here: `ai-flow verify --story` and the STRICT review (the run's
  orchestrator).

### Rollback Notes

Revert the story's commits: `bin/lib/serve.js` goes, `releaseWorktree` no
longer stops anything. A repository that ran `serve` keeps one
`/.coding-flow/worktree-processes.json` line in `.git/info/exclude` (harmless;
delete it by hand) and any record file left by a killed serve (delete it).
