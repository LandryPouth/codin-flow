# Story 38-07 — Setup asks for a board, and the board keeps the ideas

Execution mode: STANDARD (an interactive prompt at setup, writes to the user
config and to an external board).

## Why

The maintainer, 2026-12-01: Trello stays machinery, never a skill ("on a peu
de skills pour une bonne raison"). The prototype is a whole `trello-flow`
skill; Coding Flow offers the board where a project starts instead: `init` on
a greenfield project and `/flow-setup` ask once whether to follow the project
on a Trello board, and `ai-flow board` does the rest. Asked the same day from
the binah-shelf run: an « Ideas » list on every board, so ideas found during a
run, or a human's, wait there until a planning keeps or drops them.

## Acceptance criteria

- [ ] Given `ai-flow init` on a greenfield project (init's own verdict) in an
      interactive terminal, when it finishes, then it asks one yes/no question
      ("Follow this project on a Trello board?", default no); yes runs the
      `board init` path of 38-01 (or says what is missing — the `trello`
      section, a credential — and stops, exit 0 for init); no writes nothing.
- [ ] Given `init` without a terminal (an agent, CI), `--yes`, `--dry-run`, or
      a brownfield verdict, then no question is asked and no board is created;
      `--board` asks for one explicitly, `--no-board` never asks.
- [ ] Given `/flow-setup`, then its steps ask the user the same question once
      (as a selection) and run `ai-flow init --board` or `--no-board`; the
      skill gains one step, no new skill exists (`ai-flow list-skills` is
      unchanged), and its eval case covers the step.
- [ ] Given `board init`, then the board has an `Ideas` list (key `ideas`,
      after the epics' list, name overridable in `trello.lists`) holding one
      pinned how-to card: one card per idea (what, for whom, why); a human
      adds them, the agent too (signed 🤖) for an idea found outside the
      story's scope; nothing in it is built without the human's OK.
- [ ] Given `ai-flow board idea "<what>" --why "<why>"`, then one card lands
      in Ideas, signed 🤖, idempotent on the same text (no duplicate).
- [ ] Given `ai-flow board ideas [--json]`, then it lists the open idea cards
      (one pass, read-only); `/flow-plan` reads them at each epic planning and
      proposes each as a story or a refusal; the human decides. A kept idea's
      card gets the story's link and moves to Done; a refused one gets the
      reason as a comment and moves to Done. Nothing is archived or deleted
      (38's no-delete decision holds).
- [ ] Given a board created before this story (by an older `board init`, or the
      prototype's board named in `trello.boardId`), when `board init` runs on
      it, then it adds the missing lists (Ideas included) and the how-to card,
      renames and moves nothing, and reports what it added; a second run adds
      nothing.
- [ ] Given a board the maintainer's prototype made (its ids in
      `~/.config/trello/projects/<project>.json`, ids only, no secret), when
      `ai-flow board init --adopt <board url or id>` runs, then the board's
      state file records that board, its lists are mapped by the prototype's
      keys (`todo`, `doing`, `ai`, `human`, `done`, `actions`, `ideas`,
      `epics`, `archive`) or by name, the missing ones are added, and the
      next `board sync` updates its story and epic cards in place (38-02,
      38-08); nothing is renamed, moved or deleted by the adoption itself.

## Human to-do

- [ ] (before: later) Once binah-shelf's board is adopted and one `board sync`
      and one `board watch` ran clean on it: delete the prototype with `trash`
      (`~/.claude/skills/trello-flow`, `~/.local/bin/flow-trello`) and the
      Trello lines of the personal `epic-run` skill.

## Out of scope

- Archiving idea cards: they go to Done, like closed prerequisites.

## Commands

```
npm test
```

## Result
