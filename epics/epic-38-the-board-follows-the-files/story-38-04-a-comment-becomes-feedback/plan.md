# Story 38-04 — Plan

## Implementation Context

- **Execution mode**: STRICT — writes text from an external service into
  files that agents read and act on.
- **Likely files**: `bin/lib/board-watch.js` (new: one pass, look-back,
  `seenComments`, the append, the reply), `bin/lib/trello.js` (board comment
  actions, card comment post), `bin/lib/board.js` (state fields
  `lastPollDate`, `seenComments`, `acknowledged`), `bin/ai-flow.js`
  (`board watch`), `docs/board.md`, `docs/rules-and-limits.md`,
  `CHANGELOG.md`, tests `test/board-watch.test.js` (new) with
  `test/fixtures/fake-trello.js` (comment actions with dates).
- **Shared identifiers**: `Human feedback` (heading), `board:<id>` (marker),
  `seenComments`, `lastPollDate`.
- **Search anchors**: `storyPartPath` and `storyWorktree` in
  `story-brief.js`; `maskSecrets` and `secretPatternsOf` in `todo.js`;
  `oneLine` in `notify.js`; `watch` in the prototype
  (`~/.local/bin/flow-trello`, outside the repository: read for the
  look-back and seen-ids logic only).
- **Scout pre-step**: no.
- **Areas to avoid**: `## Review findings` (human feedback is its own
  section, so `review capture` and the round parser are untouched);
  `board-sync.js` (38-02's file).
- **Validation focus**: counted once under every loss (state, late delivery,
  second pass), the comment stays data, nothing written on `--dry-run`.

## Decisions

- **Its own section, the findings' shape.** `## Human feedback` uses the
  review finding's line (`- [ ] P<n> …`), so a reader that counts P-levels
  can count it; it is not a `### Round` under `## Review findings` because a
  human comment is not a review round and must not change `review capture`'s
  verdict rules.
- **The action id is written in the file**, not only in the state: the file
  is the truth, so "counted once" survives a lost state, a second machine,
  or a restored worktree.
- **Default P2**: a human comment is a request until its author says it
  blocks (`P1:`); `next` (38-05) ranks every open one anyway.
- **Username, not full name** (epic A4).
- **Reply after the write**: a reply without a recorded line would tell the
  reviewer something false.

## Test Plan

The fake Trello serves `GET /boards/:id/actions?filter=commentCard&since=…`
from an in-memory list with dates and honours `since`; `POST
/cards/:id/actions/comments` appends a reply. Fixture repository with one
single-file story and one three-file story (feedback goes to `plan.md`), one
of them in a linked worktree. Time is injected through the state's
`lastPollDate` (no clock mocking). Scan of every written line for the secret
fixture and the bidi character.

## Acceptance Traceability

- 1 → `test/board-watch.test.js::a comment becomes one feedback line and one reply`
- 2 → `test/board-watch.test.js::a second pass changes nothing`
- 3 → `test/board-watch.test.js::a lost state does not duplicate a line`
- 4 → `test/board-watch.test.js::a late comment inside the look-back is recorded once`
- 5 → `test/board-watch.test.js::a leading P1 sets the severity`
- 6 → `test/board-watch.test.js::bot comments and non-story cards write nothing`
- 7 → `test/board-watch.test.js::a story in a worktree gets the line there`
- 8 → `test/board-watch.test.js::a secret is masked and the line is one clean line`
- 9 → `test/board-watch.test.js::dry-run writes nothing anywhere`

## Commands

```bash
npm test
```
