# Story 38-05 — Next ranks what you said

STANDARD.

## Why

38-04 writes a human's comment into the story file. Until something reads it,
it is a line nobody acts on: `ai-flow next` would still recommend shipping
the story, and a fresh implementer briefed with `ai-flow story brief` would
never see the request. Human feedback is work for the agent, so it ranks as a
command, not in the *We need you* block (that block is for what only a human
can do).

## Implementation Context

- **Likely files**: `bin/lib/human-feedback.js` (new: read the open
  `## Human feedback` lines of one story, with severity), `bin/lib/next.js`
  (a `human-feedback` tier), `bin/lib/status.js` (one field in the story
  model), `bin/lib/story-brief.js` (a section, never cut), `docs/` where
  `next`'s tiers are listed, `CHANGELOG.md`, tests
  `test/human-feedback.test.js` (new), `test/next.test.js`,
  `test/story-brief.test.js`.
- **Search anchors**: `TIER_LABELS` and `storyItem` in `next.js`;
  `SECTION_ORDER`, `CUT_ORDER`, `DATA_NOTE` in `story-brief.js`;
  `scanMarkdown` and `headingMatches` in `todo.js`; `SEVERITY` in
  `story-brief.js`.
- **Scout pre-step**: no.
- **Areas to avoid**: `review.js` and `## Review findings` parsing; the
  board modules (this story reads files only, works without a board).

## Acceptance criteria

- [ ] Given a story whose findings file has open `- [ ] P1 …` and
      `- [ ] P3 …` lines under `## Human feedback`, when `ai-flow next` runs,
      then it recommends that story in a `[human-feedback]` item ranked after
      `recovery` and before `unproven`, with the message naming the count and
      the highest severity, and the command `/flow-run <story dir>`.
- [ ] Given two stories with open human feedback, P1 on one and P2 on the
      other, when `next` runs, then the P1 story is listed first.
- [ ] Given every human feedback line of the story is ticked `[x]`, when
      `next` runs, then no `human-feedback` item is listed for it.
- [ ] Given that story, when `ai-flow status --json` runs, then the story has
      `humanFeedback: { open: 2, highest: "P1" }`; with no section, the field
      is absent.
- [ ] Given that story, when `ai-flow story brief <dir>` runs with the
      smallest budget, then the open human feedback lines are printed (never
      cut, like review findings) after the data note.
- [ ] Given a `## Human feedback` heading inside a fenced block or an HTML
      comment, when `next` runs, then it is not read.

## Notes

- Written by hand or by 38-04, the section reads the same: this story works
  on a project with no board, which is how it is tested.
- Tier numbers in `next.js` are labels; inserting one between 2 and 3 may
  renumber the later ones — keep the printed labels, which tests and skills
  read, unchanged.

## Commands

```bash
npm test
```

## Result
