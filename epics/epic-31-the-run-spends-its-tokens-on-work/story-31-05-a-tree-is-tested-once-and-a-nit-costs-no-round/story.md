# Story 31-05 — A tree is tested once, and a nit costs no round

## Status: in-progress

Added 2026-11-30 at the maintainer's request, from the binah-shelf run (epics 02 + 06):

- **The suite ran twice per fix round.** `verify` ran the full suite, then the project's
  pre-commit hook ran it again on exactly the same tree.
- **Minor findings each cost a full review round.** The maintainer's rule is that every
  finding gets fixed, P3 included. Each P3 fix then got a fresh reviewer and another suite.
  02-03 ran 6 rounds and 06-01 ran 4.

This repository already skips its own pre-push suite on a proved tree (19-11,
`scripts/tree-proved.js`), but that is not shipped: a project's hooks cannot use it.

## Execution mode

- Execution mode: STANDARD. Scout pre-step: no.

## Requirements

- **`ai-flow proved [--json] [--hook pre-push|pre-commit]`** exits 0 when the tree a hook
  is about to commit or push was already proved green by `verify`, and exits 1 otherwise.
  It prints why either way.
  - It reuses 19-11's judgement, which moves from `scripts/tree-proved.js` into `bin/lib`.
  - The script stays as a thin wrapper for this repository's hook.
  - **pre-push:** every pushed commit is HEAD, the working tree is clean, and the last
    verify for this tree token and policy fingerprint is green. These are today's rules.
  - **pre-commit:** the tree being committed (the index, with nothing unstaged in tracked
    files) has the same tree token as the last green verify under the same policy
    fingerprint.
  - A run file it cannot read is no proof (36-01).
- **A hook documented for projects.** `docs/` shows a pre-commit and a pre-push hook of the
  form `ai-flow proved --hook <name> || <project test command>`.
- **A `doctor` warning.** `doctor` warns when an installed git hook (`core.hooksPath`, or
  `.git/hooks`) runs the project's test command without `ai-flow proved`. It names the
  one-line fix. The warning never fails `doctor`.
- **A nit costs no round.**
  - **Verdict:** in `/flow-review`, the verdict depends only on P0, P1 and P2.
    - A round whose findings are all P3 is a PASS; the P3 findings are listed.
    - A round with a P2 that is recorded as a deliberate tradeoff in `## Decisions` is also
      a PASS.
  - **After a PASS** (`/flow-run`, review section):
    - every P3 is fixed, or recorded as declined with a reason;
    - `verify` runs once on the fixed tree;
    - no new review round is needed.
    - A fix that touches more than the P3 finding names, or touches behaviour, needs a new
      round.
  - **`ai-flow review capture`** accepts `--verdict pass` with `--p3 > 0` and no next round.
    19-09's rule ("a FAIL is cleared by a review round") still holds for P0, P1 and P2.
- **Skills:** the `templates/` files change, then `plugin sync`. Each skill changed also
  gets one eval prompt.

## Acceptance Criteria

- [ ] Given a green verify on the current tree and a clean worktree, when
      `ai-flow proved --hook pre-push` reads pre-push lines for HEAD, then it exits 0 and
      says "already proved"; given one more edit, then it exits 1 and says why.
- [ ] Given a green verify, then everything staged and nothing unstaged in tracked files,
      when `ai-flow proved --hook pre-commit` runs, then it exits 0; given an unstaged
      change, or a staged tree different from the proved one, then it exits 1.
- [ ] Given a red last verify on this tree, or an unreadable run file, then `proved` exits
      1 for both hooks.
- [ ] Given this repository's `.githooks/pre-push`, then it behaves exactly as before, and
      the existing tree-proved tests pass unchanged.
- [ ] Given a project whose pre-commit hook runs `npm test` without `ai-flow proved`, then
      `doctor` warns and names the fix; given a hook that calls `ai-flow proved` first,
      then it does not warn.
- [ ] Given a review round with only P3 findings, then `/flow-review` says PASS, and
      `review capture --verdict pass --p3 2` is accepted without a new round. Given a
      round with a P1, then FAIL as today.
- [ ] Given the flow-run and flow-review skills, then they state the after-PASS rule (fix
      or decline each P3, one verify, no new round unless the fix goes beyond the finding),
      and `plugin check` is in sync.

## Commands

```bash
npm test
```

## Result

### Rollback Notes
