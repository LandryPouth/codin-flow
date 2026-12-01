# Story 39-01 — Removing a landed worktree keeps its proof

Execution mode: STANDARD (deletes a worktree; moves files between checkouts).

## Why

binah-shelf, 2026-12-01: `ai-flow worktree remove` on a story already merged
refused, because the worktree held untracked `.coding-flow/runs/*` logs (that
project does not gitignore them). The guard rightly blocks an agent copying them
into the main checkout, so `--force` — deleting the proof logs — was the only
way out.

Anchors: `bin/lib/worktree.js` `realDirtyLines` (~453), `worktreeRemove` (~495),
the land cleanup (~701).

## Acceptance criteria

- [ ] Given a worktree whose only uncommitted paths are untracked files under
      `.coding-flow/runs/`, when `ai-flow worktree remove <name>` runs, then
      those files are moved into the primary checkout's `.coding-flow/runs/`
      (created when missing), the worktree is removed, and the output names how
      many logs moved; no `--force` is needed.
- [ ] Given a log whose name already exists in the primary checkout's
      `runs/`, then neither file is overwritten: the moved one gets a suffix,
      and both remain.
- [ ] Given any other uncommitted change in the worktree (tracked or untracked,
      outside `.coding-flow/runs/`), then `remove` still refuses as today and
      moves nothing.
- [ ] Given `--dry-run`, then it lists the logs it would move and moves nothing.
- [ ] Given `worktree land` (its cleanup step), then the same move happens
      before its `git worktree remove`.

## Out of scope

- Making `.coding-flow/runs/` ignored or tracked in user projects.

## Commands

```
npm test
```

## Result
