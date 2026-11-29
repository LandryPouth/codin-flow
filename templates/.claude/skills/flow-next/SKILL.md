---
name: flow-next
description: Rank the current project state into the one command worth running right now — a blocked story, a "done" claim with no captured verify behind it, stale proof, a proven story with unshipped work, or a planned story with no worktree yet. Read-only, no side effects, scoped to the checkout it runs from. Use when you don't know what to do next. Wraps `ai-flow next`.
---

# Next

## Overview

`status` describes; `next` decides. From the same proof-derived state as
`/flow-status`, it ranks one recommendation, highest priority first:

1. **blocked** — a story marked blocked: a human call, not a command.
2. **unproven** — the file claims `done`/`verified` with no captured green verify
   (or the last one failed). A written status is not proof, and never reaches
   `ready-to-ship` on its own.
3. **stale** — a captured green verify, but the code changed since.
4. **ready-to-ship** — proven, with unshipped work (commits or a dirty tree) on its
   branch or worktree.
5. **planned** — nothing started, no worktree.

## Command

```bash
ai-flow next
```

> If bare `ai-flow` is not on `PATH`, use `npx @landry_pouth/coding-flow next`.

`--all` prints the whole ranked queue; `--json` is machine-readable.

## Behavior

- **We need you** comes first: when anything waits on a human (`## Human to-do`
  items, `## Needs you` questions, `Owner: human` stories), `next` prints that
  block above the recommendation — `before: deploy` first, at most 5 lines plus a
  count. Report it verbatim, before the recommendation. Never run
  `ai-flow todo done` or `ai-flow todo drop` for the maintainer: only they tick,
  or set aside, what only they can do.
- **Ideas** come last, and only when no story has a command to run: at most
  three lines the repository itself names (an unchecked roadmap line, a deferred
  criterion, an unconfirmed assumption, a "Later" item of a landed epic, a
  declared code marker), each with its id, size and kind, then
  `ai-flow idea plan <id>`. Report them as they are, with their source; never
  plan, park or kill one for the maintainer — `idea plan` hands the idea to
  `/flow-plan`, which still asks.
- Read-only: it never verifies, commits, ships or creates a worktree — it names the
  command that would.
- Scoped to the checkout it runs from, like `git status`: with several worktrees
  open, each answers for itself. Run it again after switching.

## Verification

- [ ] `ai-flow next` ran: the recommendation is its output, not your reading of the
      project.
- [ ] A We need you block, when printed, was reported verbatim before the
      recommendation.
- [ ] The tier and the reason it ranked there were reported, not only the command.
- [ ] The recommended command was **not** run without asking first.
- [ ] An Ideas block, when printed, was reported with each idea's source, and no
      `ai-flow idea` command was run without asking.

## Output

The top recommendation (or the queue with `--all`): what it is, why it ranked there,
and the exact command to run. Ask before running it yourself — `next` recommends, it
does not act.
