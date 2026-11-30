# Story 35-04 — A removed worktree leaves Herdr

## Status: in-progress

## User Value

A worktree that no longer exists is no longer shown. Story 35-01 closes the
Herdr workspace when `ai-flow worktree remove` or `land` removes the worktree,
but a worktree can disappear by other routes: `git worktree remove`, a script, a
deleted folder, or `git worktree prune`. Its workspace then stays in the sidebar
as a dead entry, labelled `(deleted)`. A removed worktree means its workspace
leaves the sidebar, whoever removed it.

## Implementation Context

- Observed 2026-11-29: after a run of landings, three story workspaces
  (`story-31-04`, `story-26-09`, `story-29-08`) stayed open on worktrees deleted
  by a landing script that called `git worktree remove` directly. Separately,
  281 test-fixture workspaces (`repo (deleted)`, `story-01-02`…) were left open
  by tests run without the test env guard.
- `herdr worktree list --cwd <repo>` returns each worktree Herdr knows, with
  `open_workspace_id`; `herdr workspace list` gives `worktree.checkout_path`
  and `is_linked_worktree`.
- Likely files: `bin/lib/herdr.js` (a `herdrCloseGone({ root, env })`),
  `bin/lib/worktree.js` (`collectWorktrees` or its callers),
  `test/herdr.test.js`.
- Execution mode STANDARD (it closes workspaces; the same safeguards as 35-01).
  Scout: no. Avoid: any change outside Herdr; any call when `HERDR_ENV` is not
  `1`; stdout under `--json`.

## Acceptance Criteria

- [x] Given `HERDR_ENV=1` and a workspace open on a linked worktree of this
      repository whose path no longer exists and that `git worktree list` no
      longer lists (or lists as prunable), when any `ai-flow` command that reads
      the worktrees runs (`worktree list`, `worktree add`, `status`, `next`,
      `land`, `remove`), then that workspace is closed and one line on stderr
      names it.
- [x] Given such a workspace runs an agent, or the command runs from it, when
      the command runs, then it is left open and the reason is printed on stderr,
      as in 35-01.
- [x] Given a workspace on the primary checkout, on another repository, or on a
      worktree that still exists, when the command runs, then it is never closed.
- [x] Given no `HERDR_ENV=1`, `AI_FLOW_HERDR=0`, a missing binary, or a failing
      or garbled `herdr`, when the command runs, then the command behaves as
      before, and its output and exit code are unchanged.
- [x] Given the reconciliation runs on every read, when nothing is gone, then it
      costs one `herdr workspace list` call at most per command for the reads,
      plus one right before `remove` / `land` actually removes a worktree, and
      none outside Herdr.

## Commands

```bash
npm test
```

## Result

`herdrCloseGone({ root, commonDir, entries, env })` in `bin/lib/herdr.js`
reads `herdr workspace list` and closes each workspace whose `worktree` object
links it to this repository (`repo_key` is git's common dir, or `repo_root` the
primary checkout), with `is_linked_worktree: true`, whose `checkout_path` no
longer exists and that git does not still list live (a `prunable` entry, which
`parseWorktreesFrom` now records, or no entry at all once pruned). Never
closed: a workspace with no `worktree` object, `root`, git's first entry (the
primary checkout), a path that exists, a path git still lists live (a locked
worktree on a missing disk). The 35-01 safeguards are shared
(`closeUnlessBusy`): the workspace the command runs from, and one with an agent
(`agent_status` `working`/`busy`, or an agent pane), are kept, with the reason
on stderr. `worktree.js` calls it from `parseWorktrees` (`worktree list`,
`remove`, `land`), `collectWorktrees` (`status`, `next`) and `showInHerdr`
(`add`, `place`), once per process and repository. Outside Herdr nothing runs,
not even git.

Why `workspace list`: checked read-only against the real Herdr on 2026-11-30,
`herdr worktree list --cwd <root>` mirrors git (each entry with git's
`is_prunable`), so a worktree removed by plain `git worktree remove` drops out
of it while its workspace stays open. `herdr workspace list` lists every
workspace, with an optional `worktree` object (`checkout_path`,
`is_linked_worktree`, `repo_key`, `repo_root`); the fake in
`test/herdr.test.js` answers in that shape. `herdrCloseWorktree` (35-01) now
lists afresh right before it closes (review round 1: a `land` can wait minutes
for its lock and the verify, and a restarted Herdr reuses ids), so a command
makes one `herdr workspace list` for its reads, plus one when `remove` / `land`
actually removes a worktree (criterion 5 reworded to match); the cache is also
forgotten after an open or a close. A failed `pane list` keeps the workspace
open; a `checkout_path` that is not absolute is ignored; the once-per-process
guard is checked before the git calls of a read.

Assumption (unconfirmed): `checkout_path` survives the folder's removal in
`herdr workspace list` (the sidebar labels such a workspace `(deleted)`, so
Herdr still knows it, but the field was not seen on a deleted worktree). To
check by hand in a real Herdr, never from the suite.

Test isolation: `herdrActive` is false when `NODE_TEST_CONTEXT` is set, which
`node --test` sets and every child spawned with the test's env inherits, so a
test file run without `scripts/test-env-guard.js` from a Herdr pane cannot reach
the real Herdr. `test/herdr.test.js` hands its fake an env built from scratch.
Not covered: a test file run as a plain script (`node test/x.test.js`, no
`--test`) — the runner sets nothing then.

Tests: `test/herdr.test.js` 21 (14 new, including a worktree removed by plain
`git worktree remove` and pruned, closed through the CLI; the 35-01 tests answer
in the `workspace list` shape, and the add/remove call list now starts with the
reconciliation's list).

## Review findings

### Round 1 — PASS, no P0/P1 (fresh reviewer; lens: a wrong close, and the cost outside Herdr)

**Real Herdr check (orchestrator, 2026-11-30).** A throwaway worktree was opened in Herdr and its folder deleted. `herdr workspace list` still reported its `worktree.checkout_path` and `is_linked_worktree: true`. `ai-flow worktree list`, run from this branch, then printed `herdr: closed workspace wBX (… is gone)`, and the workspace was gone from Herdr. The assumption is now seen, not assumed.

The P2s are fixed before landing:

- [x] P2 — `land` reuses a list cached before the lock wait and the re-verify, which can take minutes. If Herdr restarts or ids are reused, the close may target a stale id. Forget the cache at the start of `herdrCloseWorktree` (or `releaseWorktree`). It costs one list, only on an actual remove. (fixed: bin/lib/herdr.js, test "the close of remove / land lists afresh, not from the read made minutes before"; criterion 5, docs/rules-and-limits.md and CHANGELOG reworded to "one list per read plus one right before an actual remove")
- [x] P2 — `existsSync`, the main "still exists" guard (`herdr.js:166`), is untested alone. Deleting it leaves all tests green. Add a test with a live directory missing from `entries` (or `entries: []`, as `showInHerdr`'s `allowFail` can give) that must not be closed. (fixed: test/herdr.test.js, test "a worktree folder that still exists is never closed, even when git lists nothing")
- [x] P2 — A failed `pane list` becomes `[]`, so an idle agent's workspace can be closed. When `pane list` fails, keep the workspace open. (fixed: bin/lib/herdr.js, test "when herdr pane list fails, the workspace is left open with the reason")
- [x] P3 — An unlocked worktree on an unmounted disk is prunable to git, so its workspace is closed. Document `git worktree lock` as the way to keep it. (fixed: docs/rules-and-limits.md, README.md, CHANGELOG.md; docs only)
- [x] P3 — An empty `checkout_path` resolves to the cwd. Require `path.isAbsolute`. (fixed: bin/lib/herdr.js, test "an empty or relative checkout_path is never taken for a gone worktree")
- [x] P3 — Inside Herdr, two extra git calls run per read after the once-per-process pass. Check the once-guard before the git calls. (fixed: bin/lib/herdr.js `herdrReconcilePending`, bin/lib/worktree.js, test "once a repository is reconciled, later reads make no extra git call for Herdr")

### Confirmation of the round 1 fixes — PASS (fresh reviewer)

A copy was mutated by reverting one fix at a time. Each of the five code fixes then fails its own test. The two changed tests still pin exact call sequences; they now expect one extra list on a real remove. The bound reads the same in the criterion, the rules doc and the CHANGELOG. A failed `pane list` keeps only gone candidates open, and prints nothing when nothing is gone.
