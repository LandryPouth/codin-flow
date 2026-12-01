# Story 38-04 — Tasks

- [ ] Discovery: `storyPartPath`/`storyWorktree` in `story-brief.js`,
      `maskSecrets` in `todo.js`, `oneLine` in `notify.js`, 38-01's state file
      and fake Trello, the prototype's `watch` (look-back, seen ids).
- [ ] Fake Trello: comment actions with dates and `since`; replies.
- [ ] `board-watch.js`: fetch since last pass − 24 h, skip seen and `🤖`,
      map card → story, cap 50 per pass.
- [ ] The append: findings file in the right root, `## Human feedback`
      created if missing, severity prefix, one clean masked line, id marker,
      under a file lock; skip when the marker is already there.
- [ ] Reply after the write, once per id; state update (`seenComments` 7 days
      / 500, `lastPollDate` only on success).
- [ ] `ai-flow board watch [--dry-run] [--json]`.
- [ ] Docs: `docs/board.md` (how to comment, severity prefix, run it from a
      heartbeat), `docs/rules-and-limits.md` rows, CHANGELOG `[Unreleased]`.
- [ ] `ai-flow verify --story <this story>` and two clean review rounds
      (STRICT).

## Result

### Rollback Notes
