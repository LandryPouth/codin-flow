# Story 38-06 — Your prerequisites are the to-do list

STANDARD.

## Why

The prototype kept a "your actions" column filled by hand from the roadmap and
the `## Human to-do` lines. Coding Flow already collects every action only a
human can take (`ai-flow todo`, with ids, `before:` groups and secrets
masked), and `doctor` already flags one left in prose. The column and the
command must be the same list, or one of them lies.

**Decided: one way, from `ai-flow todo` to the board.** The files stay the
truth; a to-do is closed with `ai-flow todo done <id>` (or `drop`), never by a
drag on the board, because `before: deploy` items are repeated by `ship` and
`land` and a card moved by mistake must not silence them.

## Implementation Context

- **Likely files**: `bin/lib/board-sync.js` (a prerequisites pass in the
  whole-project sync), `bin/lib/todo.js` (read only: `collectTodos` and the
  payload `todo --json` prints), `docs/board.md`, `CHANGELOG.md`, tests
  `test/board-sync.test.js`.
- **Search anchors**: `collectTodos`, `todoId`, `GROUPS`/`groupOf`,
  `todoCommand` in `todo.js`; 38-02's per-card `lastColumn` record.
- **Scout pre-step**: no.
- **Areas to avoid**: `todo done`/`todo drop` writers and doctor's
  `todo_uncaptured` check (unchanged); story cards (38-02).

## Acceptance criteria

- [ ] Given open to-dos in several epics, when `ai-flow board sync` runs,
      then Your prerequisites holds exactly one card per item `ai-flow todo
      --json` lists as open (same ids), named `<text>`, labelled with its
      epic and with `before: deploy` / `before: next story` / `later` as in
      `todo`, and the description ends with `Done when: ai-flow todo done
      <id>`.
- [ ] Given that board, when `board sync` runs again with nothing changed,
      then the fake Trello receives no write.
- [ ] Given an item ticked with `ai-flow todo done <id>`, dropped, or
      reworded (its id changes), when `board sync` runs, then its old card is
      moved to Done with one `🤖 Closed in the files.` comment, and is not
      deleted; a reworded item gets a new card.
- [ ] Given a human moved an open item's card to Done, when `board sync`
      runs, then the card is left in Done, the file is unchanged, and one line
      prints `todo <id> is in Done on the board but open in the files — ai-flow
      todo done <id>`.
- [ ] Given an item whose text holds a secret, when it is synced, then the
      card shows the masked text `ai-flow todo` prints, never the secret.
- [ ] Given `board sync --dry-run --json`, then the prerequisite cards are in
      the desired board with their ids.

## Notes

- Card key `todo:<id>` in the state; the name carries no `NN-MM · ` prefix,
  so a prerequisite card is never mistaken for a story card.
- Deferred `[~]` criteria and `Owner: human` stories are in `todo`'s list
  today; they come with it, nothing is filtered here.

## Commands

```bash
npm test
```

## Result
