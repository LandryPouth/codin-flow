# Story 38-03 — What waits for you shows its proof

FAST.

## Why

A person validating a story on the board needs the PR and the proof in the
card, not a link to a terminal. `ship` already writes the verify evidence into
the PR body between `<!-- coding-flow:evidence:start -->` and
`<!-- coding-flow:evidence:end -->`, and the `before: deploy` to-dos between
their own markers. The card copies those; recomputing them would let the card
and the PR disagree.

## Implementation Context

- **Likely files**: `bin/lib/board-sync.js` (a proof section in the card
  description, the PR attachment), `bin/lib/ship.js` (export
  `EVIDENCE_START`/`EVIDENCE_END` and the deploy markers, no behaviour
  change), `docs/board.md`, `CHANGELOG.md`, tests
  `test/board-sync.test.js`.
- **Search anchors**: `buildEvidenceBlock`, `upsertEvidenceBlock`,
  `DEPLOY_START` in `ship.js`; 38-02's `gh pr list` call (add `body` to its
  `--json` fields).
- **Scout pre-step**: no.
- **Areas to avoid**: `latestVerifyEvidence` and `.coding-flow/runs/` (the
  board never reads them); `ship`'s writing path.

## Acceptance criteria

- [ ] Given a story card in PR open or To validate — you, and a PR body with
      ship's evidence block, when `board sync` runs, then the card description
      has a section between `<!-- coding-flow:board:proof:start -->` and
      `<!-- coding-flow:board:proof:end -->` holding the PR URL and the block's
      Result, Coverage, Commit and When lines exactly as the PR body has them,
      and the PR URL is attached to the card once.
- [ ] Given the same PR body, when `board sync` runs again, then the card is
      not written; given `ship` refreshed the block (a new verify), then the
      next sync replaces only that section and keeps the rest of the
      description.
- [ ] Given a PR body with no evidence block, when `board sync` runs, then the
      section says no verify evidence is attached to the PR and names
      `ai-flow verify` then `ai-flow ship`.
- [ ] Given a PR body with a `before: deploy` block, then its lines are copied
      under the proof section.
- [ ] Given any `board sync`, then no verify runs and no file under
      `.coding-flow/runs/` is created or read by it (the fixture's runs
      directory is unchanged and the sync works with it removed).
- [ ] Given a story whose spec (or `story.md`) has acceptance criteria as
      `- [ ]` / `- [x]` lines, when `board sync` runs, then the card holds one
      checklist « Acceptance criteria » with one item per line, in the file's
      order, each ticked exactly when the file ticks it; a criterion edited in
      the file is updated on the card, never the other way (a human ticking an
      item on the card changes nothing in the file and is reported once).
- [ ] Given a card in To validate — you, and a story Result that has a
      `### How to check` part (or, failing that, the Result's first paragraph)
      and an optional `### Risks` part, then the card description carries
      them under « How to check » and « Risks », copied as written and
      bounded (2 000 characters each, cut with a `…` and a link to the file);
      `/flow-run` writes `### How to check` for a reader who never opens the
      code (one line added to the skill's Result template, its eval case
      updated).

## Notes

- A human's own text in the card description, outside the markers, is kept
  (same rule as `upsertEvidenceBlock` for the PR body).
- The evidence block's table of commands is not copied: the card links the
  PR, which has it.

## Commands

```bash
npm test
```

## Result
