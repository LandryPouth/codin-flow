# Story 38-08 — The board reads as a roadmap, in the reader's language

Execution mode: STANDARD (writes to an external board; text shown to people
who never read the code).

## Why

The maintainer's prototype board (binah-shelf) showed what a reader who never
opens the code needs beyond story cards: where the project is going (one card
per epic), a Done list that does not grow forever, and text in their language.
All three are derived from the files, like the rest of the board.

## Acceptance criteria

- [ ] Given epics on disk, when `board sync` runs, then an Epics list (key
      `epics`, first after the read-me) holds one card per epic named
      `ENN · <epic title>`, its description the epic's Goal paragraph, and one
      checklist « Stories » with one item per story, each the link to that
      story's card, ticked when the story is merged (its PR merged, or `done`
      without a PR); an epic with no story yet says so. The epic being run
      (`status` shows a story of it in progress) carries a `current` label;
      the others do not. Idempotent: a second sync changes nothing.
- [ ] Given a card a human moved to Done more than `trello.archiveAfterDays`
      days ago (default 7, read from the card's last move into Done), or every
      card of an epic whose stories are all in Done, when `board sync` runs,
      then it is moved to an Archived list (created when missing), never
      closed or deleted (38's no-delete decision holds); a card a human moved
      back out of Archived stays where they put it.
- [ ] Given `trello.language` set to `fr` (or `en`, the default), then every
      text the tool writes on the board (list names, read-me and how-to cards,
      section titles « How to check », « Risks », « Acceptance criteria »,
      the `🤖` replies of 38-04) is in that language; text copied from the
      files is copied as written. `trello.lists` renames still win over the
      language's list names. An unknown language is refused by `doctor` and
      `board init` with the supported list.
- [ ] Given `board sync --dry-run --json`, then the epic cards, the archive
      moves and the language appear in the desired board, and nothing is sent.

## Out of scope

- Languages other than English and French (one table per language, added
  when a board needs it).
- Status labels beyond `current`, `blocked` and 38-04's `feedback`.

## Commands

```
npm test
```

## Result
