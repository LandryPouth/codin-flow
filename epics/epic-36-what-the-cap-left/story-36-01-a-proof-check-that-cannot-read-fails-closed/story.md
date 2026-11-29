# Story 36-01 — A proof check that cannot read fails closed

## Status: planned

## User Value

`worktree land` and the pre-push hook reuse a proof only when nothing says the
tree failed. Today, a run file they cannot read, or a check that throws, can go
unseen. Here, "cannot read" counts as "a run that did not pass".

## Implementation Context

- From 19-11 (the confirmation of its narrowed rule, 2026-11-29), in the story's
  `## Review findings`.
- Likely files: `bin/lib/audit.js` (`collectAll`, `entryFromRunFile`, ~233-270),
  `bin/lib/worktree.js` (`targetRanTree`, `reusableStoryProof`, ~1167),
  `scripts/tree-proved.js`, `test/proof-reuse-in-process.test.js`,
  `test/worktree-land-proof-reuse.test.js`, `test/pre-push-hook.test.js`.
- Execution mode STRICT. Scout: no.

## Acceptance Criteria

- [ ] Given a run file in `.coding-flow/runs/` that cannot be parsed and names
      the tree being landed, or whose tree cannot be told, when `worktree land`
      checks reuse, then it re-verifies; and when pre-push checks the tree, then
      it runs the suite.
- [ ] Given a ledger entry naming file X with one id, and a different file at X,
      when the runs are collected, then both are seen (neither hides the other).
- [ ] Given `targetRanTree` (or the collection it reads) throws after the
      fast-forward, when land runs, then the landing is rolled back to the
      pre-merge commit, as a red re-verify is, and the reason is printed.

## Commands

```bash
npm test
```

## Result
