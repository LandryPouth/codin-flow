# Story 19-15 — A favorite project goes first, in turn

## User Value

The maintainer works on one project at a time and lets the others run in the
background. With 19-03's fair queue, a heavy run of the project they are
waiting on takes a ticket behind three background runs and starts 40–60
minutes later. After this story, they can name one project the favorite: its
heavy runs go ahead of the others, a few in a row, without ever shutting the
others out and without stopping anything already running.

Accepted by the maintainer on 2026-12-01 (vault proposal
`heavy-favorite-project`). Depends on 19-03 (slots, tickets, `ai-flow
machine`, the user global config).

## Requirements

- **Off by default.** With no favorite, 19-03's ticket order is unchanged:
  the lowest live ticket gets the next slot.
- **The project** is the main checkout of a git repository; a linked worktree
  counts as its project (`git rev-parse --git-common-dir`). A directory
  outside a repository is its own project. Each ticket records its project.
- **Weighted, never exclusive.** When a slot frees and the favorite has a run
  waiting, the favorite's lowest ticket gets it, up to
  `heavy.favoriteStreak` slots in a row (user global config, default 2,
  a positive integer). After that many, the lowest ticket of another project
  gets the next slot, then the count starts again. The count only grows on
  grants made while another project had a run waiting: alone in the queue,
  the favorite is not held back.
- **A long wait wins.** A run of another project that has waited at least
  `heavy.turnAfterMinutes` (user global config, default 20, about one suite
  on the maintainer's machine) gets the next slot, before the favorite,
  whatever the count. Among several, the lowest ticket first. This is not
  19-03's `heavy.maxWaitMinutes` (default 30, the wait after which a run
  gives up with `machine busy`); `turnAfterMinutes` must stay below it, and a
  value at or above it is refused with a notice and the default used.
- **Only the order changes.** The favorite takes the next slot that frees;
  19-03's start conditions (ceiling, memory, load) still decide when a slot
  is free. A running command is never interrupted, paused, reniced or
  signalled to make room for the favorite.
- **Set and cleared by the human.** `ai-flow machine favorite <dir>` records
  the project of `<dir>` as `heavy.favorite` in the user global config and
  prints it; `ai-flow machine favorite none` clears it. Editing the config
  does the same. Nothing in the tool sets a favorite on its own (no verify,
  land or driver writes it). A `<dir>` that does not exist is refused with
  exit 1; a favorite whose directory has since gone is ignored with a notice.
- **Shown.** `ai-flow machine` prints `favorite: <project> (2 in a row, turn
  after 20 min)` or `favorite: none (first come, first served)`, and marks the
  favorite's waiters; `--json` carries `favorite`, `streak`, `turnAfterMinutes`
  and the current count. `ai-flow rules` shows both keys with their source.
- **Waiting says why.** A run passed over for the favorite prints, in 19-03's
  one-line-per-minute notice, `favorite <project> first (1 of 2)`.

## Acceptance Criteria

- [ ] Given no favorite and waiters A1, B1, A2 (tickets in that order), when
      slots free one at a time, then they start A1, B1, A2.
- [ ] Given favorite F and waiters O1, F1, F2, F3 (tickets in that order) with
      `favoriteStreak` 2, when slots free one at a time, then they start F1,
      F2, O1, F3.
- [ ] Given favorite F with no run waiting and waiters O1, O2, then they start
      O1, O2; given F alone with F1, F2, F3 waiting, then all three start in
      order with no other project's turn in between.
- [ ] Given favorite F mid-streak and O1 waiting for 20 minutes (injected
      clock), when a slot frees, then O1 starts before F's next run.
- [ ] Given another project's run holding the only slot and a favorite run
      arriving, then the holder runs to its end and receives no signal, and
      the favorite starts after it.
- [ ] Given `ai-flow machine favorite <a worktree of P>`, then the user config
      names P's main checkout and `ai-flow machine` prints `favorite: P (2 in
      a row, turn after 20 min)`; given `ai-flow machine favorite none`, then
      it prints `favorite: none (first come, first served)`; given a missing
      directory, then exit 1 and the config is unchanged.
- [ ] Given `heavy.turnAfterMinutes: 30` with `heavy.maxWaitMinutes: 30`, then
      a notice names both keys and 20 is used; `ai-flow rules` shows
      `heavy.favoriteStreak` and `heavy.turnAfterMinutes` with their source.

## Edge Cases

- The favorite's last run ends while O1 waits: the count is kept until a
  grant goes to another project, so O1 still gets its turn after the streak.
- A dead waiter's ticket (19-03) is dropped before the favorite rule runs.
- Two waiters of the same non-favorite project: its lowest ticket takes the
  turn.

## Out of Scope

- More than one favorite, or a priority per project.
- Starting, stopping or pausing other projects' runs (19-03, 19-12).
- Who may run `ai-flow machine favorite` (the guard is not asked to refuse
  it).
