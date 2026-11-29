# Story 35-04 — A removed worktree leaves Herdr

## Status: planned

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

- [ ] Given `HERDR_ENV=1` and a workspace open on a linked worktree of this
      repository whose path no longer exists and that `git worktree list` no
      longer lists (or lists as prunable), when any `ai-flow` command that reads
      the worktrees runs (`worktree list`, `worktree add`, `status`, `next`,
      `land`, `remove`), then that workspace is closed and one line on stderr
      names it.
- [ ] Given such a workspace runs an agent, or the command runs from it, when
      the command runs, then it is left open and the reason is printed on stderr,
      as in 35-01.
- [ ] Given a workspace on the primary checkout, on another repository, or on a
      worktree that still exists, when the command runs, then it is never closed.
- [ ] Given no `HERDR_ENV=1`, `AI_FLOW_HERDR=0`, a missing binary, or a failing
      or garbled `herdr`, when the command runs, then the command behaves as
      before, and its output and exit code are unchanged.
- [ ] Given the reconciliation runs on every read, when nothing is gone, then it
      costs one `herdr worktree list` call at most per command, and none outside
      Herdr.

## Commands

```bash
npm test
```

## Result
