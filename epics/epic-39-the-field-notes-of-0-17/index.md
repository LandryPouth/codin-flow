# Epic 39 — The field notes of 0.17

## Goal

The first project to run Coding Flow 0.17.0 day to day (binah-shelf, 2026-12-01)
hit three frictions, logged in its `docs/DOGFOODING.md`. Each one makes the agent
step around the tool: delete proof to clean up, hand-refresh a generated file,
or transcribe a reviewer's report. This epic removes the three detours. Bugs and
DX only, inside the freeze.

Planned on 2026-12-01 at the maintainer's request ("planifie maintenant"), from
the binah-shelf session's report.

## Scope

- In: `worktree remove` on a landed story keeping its run logs; `epics/INDEX.md`
  staying true across merges and through `upgrade`; `review capture` writing a
  read-only reviewer's findings into the story.
- Out: tracking `.coding-flow/runs/` in git; a new review flow; any change to what
  a verdict or a proof means.

Backbone: a story's review is recorded → its PR merges and the index follows →
its worktree is removed without losing its proof.

The stories touch disjoint files (`review.js` and the flow-review skill;
`epic-index.js`/`archive.js`/`upgrade`; `worktree.js`), so they can run in
parallel.

## Stories

1. [story-39-01-removing-a-landed-worktree-keeps-its-proof](story-39-01-removing-a-landed-worktree-keeps-its-proof/story.md) — run logs move to the primary checkout instead of blocking the removal *(STANDARD — deletes a worktree)*
2. [story-39-02-the-epic-index-follows-the-merges](story-39-02-the-epic-index-follows-the-merges/story.md) — no stale INDEX after a merge, none copied by `upgrade` *(STANDARD)*
3. [story-39-03-a-read-only-reviewer-hands-its-findings](story-39-03-a-read-only-reviewer-hands-its-findings/story.md) — `review capture --findings` writes the round into the story *(STANDARD)*

## Decisions

- **Move the logs, never drop them.** A run log is the proof of a story already
  merged; the tool moves it, so no agent has to copy files the guard rightly
  refuses, and `--force` keeps meaning "lose uncommitted work".
- **The tool writes, the reviewer reads.** A reviewer briefed read-only stays
  read-only; the orchestrator passes its report to `review capture`, which
  writes the `## Review findings` round in the format `story brief` reads.
- **The live section is derived, so it is recomputed, not merged.** Whoever
  writes `epics/INDEX.md` (upgrade, ship, doctor --fix) writes it from the epics
  on disk at that moment.

## Readiness

ready — each friction was seen in the field with its exact command; the files
are known.
