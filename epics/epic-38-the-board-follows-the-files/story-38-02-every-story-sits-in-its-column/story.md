# Story 38-02 — Every story sits in its column

STANDARD.

## Why

38-01 syncs one story on request. The board is only worth reading when every
story is on it, in the column its real state says, without anyone moving a
card — and when running the sync ten times gives the same board as running it
once. The prototype moved each card because the orchestrator remembered to.

## Implementation Context

- **Likely files**: `bin/lib/board-sync.js` (whole-project projection, PR
  states), `bin/lib/board.js`, `bin/lib/worktree.js` (one best-effort call
  after a successful `place`/`add` and `land`, beside `story.landed`),
  `bin/lib/ship.js` (one call after the PR is created or updated),
  `docs/board.md`, `docs/rules-and-limits.md`, `CHANGELOG.md`, tests
  `test/board-sync.test.js` (new), with `test/fixtures/fake-trello.js` and
  `test/fixtures/fake-gh`.
- **Search anchors**: `story.landed` in `worktree.js` (where land notifies),
  `attachToPr` in `ship.js`, `notify-runner.js` (the bounded call),
  `landedFields` in `status.js`.
- **Scout pre-step**: no.
- **Areas to avoid**: `status.js`'s model (read it), land's merge logic
  (only append after success), `ship`'s PR body writer.

## Acceptance criteria

- [ ] Given a board and stories in every state, when `ai-flow board sync`
      runs, then each story has one card, in the column of this table, labelled
      with its epic (`E38`):

      | status model | PR (one `gh pr list --state all` per sync) | column |
      |---|---|---|
      | `planned` | — | To do |
      | `in-progress`, `stale`, `blocked` (plus a `blocked` label) | — | In progress |
      | `verified`, or `done` with a green proof | none | Verified |
      | any | open, head branch = the story's branch | PR open |
      | any | merged, or `landed` in the status model | To validate — you |

- [ ] Given that board, when `board sync` runs again with nothing changed, then
      the fake Trello receives no write (reads only).
- [ ] Given `gh` missing or the origin not on GitHub, when `board sync` runs,
      then stories stop at Verified, one line says PR columns need `gh`, and the
      exit code is 0.
- [ ] Given a card a human created on the board (no `NN-MM · ` prefix, not in
      the state), and a story removed from the files since the last sync, when
      `board sync` runs, then neither card is changed, and over the whole test
      file the fake Trello saw no `DELETE` and no `closed=true`.
- [ ] Given a human moved a story card to another list since the last sync and
      the story's state did not change, when `board sync` runs, then the card
      stays where the human put it; and given the story's state then changes,
      when it runs again, then the card moves to the new column.
- [ ] Given a card in Done, when its story's proof goes stale, then `sync`
      leaves it in Done and prints one line naming the story and the reason.
- [ ] Given a project with a board, when `ai-flow worktree place`, `ship` or
      `worktree land` succeeds, then that story is synced once; given the fake
      Trello hangs or fails, then the command's output and exit code are the
      same as without a board and one `board.failed` line is appended to
      `$XDG_STATE_HOME/coding-flow/board.log`. Given a project without a board,
      no request is made.
- [ ] Given `board sync --dry-run --json`, then it prints the whole desired
      board (every card with its column) and sends nothing.
- [ ] Given a board made by the maintainer's prototype (`flow-trello`), whose
      story cards are named `NN-MM · <title>` and its epic cards `ENN · <name>`,
      once 38-07 has adopted it, when `board sync` runs, then those cards are
      matched by their prefix and updated in place (column, description,
      checklist), never duplicated; a prototype card outside the model (a
      human action without an `ai-flow todo` id, an archived card) is left
      untouched and reported once.

## Notes

- The bounded call reuses notify's shape (`spawnSync` of a runner, 10 s, the
  process group killed), so a hung Trello never holds a land.
- The story's branch is the story directory name, the convention `worktree
  place` and `ship` already use; a story with no PR is matched by nothing.
- Respecting a human move: the state records, per card, the column written at
  the last sync; a card is moved only when the derived column differs from
  that record, never because the card is elsewhere.

## Commands

```bash
npm test
```

## Result
