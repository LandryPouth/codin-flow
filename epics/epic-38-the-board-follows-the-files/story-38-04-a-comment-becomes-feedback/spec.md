# Story 38-04 — A comment becomes feedback

## User Value

A person who reviews on the board writes a comment on a story card, and the
next pass of `ai-flow board watch` puts it in the story file, once, as a
feedback line with a severity — where the next implementer and reviewer
already look. Nothing depends on a chat session being open when the comment
was written.

## Requirements

- **One pass, no loop.** `ai-flow board watch [--dry-run] [--json]` reads the
  board's comment actions once and exits. Repeating it is the caller's job
  (the epic-run heartbeat, `/loop`, cron); there is no `--interval`.
- **Look-back and counted once** (the prototype's fixed behaviour): it asks
  for comments since the last pass minus 24 hours, because Trello can deliver
  a comment late with an older date; a comment whose action id is already in
  the state's `seenComments` is skipped. `seenComments` keeps 7 days and at
  most 500 ids. The first pass after `init` starts at `init`'s time.
- **Its own comments are skipped**: every comment the tool writes starts with
  `🤖`; a comment starting with it is never recorded.
- **Where it goes**: a comment on a story card (found through the state's
  card map, else the `NN-MM · ` prefix) is appended under `## Human feedback`
  in the file `story brief` reads findings from (`storyPartPath(dir,
  "plan")`), in the story's worktree when the status model gives one, else in
  the checkout. The section is created at the end of the file when missing.
- **The line**: `- [ ] P2 <comment> — @<username>, <YYYY-MM-DD>
  <!-- board:<action id> -->`. A comment starting with `P0`–`P3` (optionally
  followed by `:` or `-`) sets the severity and the prefix is dropped from the
  text; otherwise `P2`. The text is one line (whitespace collapsed, control
  and bidi characters removed, as notify's `oneLine` does), at most 600
  characters, with secrets masked by the guard's patterns (as `ai-flow todo`
  masks them).
- **Counted once, even without state**: before appending, the file is
  searched for `board:<action id>`; present → nothing is written. So a lost
  state file re-reads 24 h of comments without duplicating any.
- **Acknowledged on the card**: after the line is written, one reply
  `🤖 Recorded in <NN-MM> as <severity> (Human feedback).` The reply is sent
  once per action id (recorded in the state), never before the file write.
- **Other cards**: a comment on a card that is not a story (the read-me, a
  prerequisite, a card a human created) is printed with its card name and not
  written anywhere; it is counted as seen.
- **Output**: one line per recorded comment, `board: <NN-MM> P1 feedback
  recorded in <file>`; nothing when there is nothing new. `--json` prints the
  same as a list. `--dry-run` prints what it would write and changes neither
  the files, the state, nor the board.

## Acceptance Criteria

- [ ] Given a fake Trello whose story card has one human comment, when
      `ai-flow board watch` runs, then the story's findings file has one
      `- [ ] P2 … — @<username>, <date> <!-- board:<id> -->` line under
      `## Human feedback`, one `🤖` reply is on the card, and the command
      exits 0.
- [ ] Given the same board, when `board watch` runs a second time, then the
      file and the board are unchanged (no new line, no second reply).
- [ ] Given the state file is deleted, when `board watch` runs, then no line
      is duplicated (the action id is found in the file).
- [ ] Given a comment dated 20 hours before the last pass that the previous
      pass did not return (late delivery), when `board watch` runs, then it is
      recorded once.
- [ ] Given a comment starting with `P1:` then text, when it is recorded,
      then the line starts `- [ ] P1 ` and the text has no `P1:` prefix.
- [ ] Given a comment starting with `🤖`, or on the read-me card, when
      `board watch` runs, then nothing is written to any story file.
- [ ] Given a story with a worktree, when its card gets a comment, then the
      line is written in the worktree's findings file and the primary
      checkout's copy is unchanged.
- [ ] Given a comment holding a string the guard's secret patterns match,
      newlines and a bidi override character, when it is recorded, then the
      line is one line, the secret is masked and the override is gone.
- [ ] Given `board watch --dry-run`, then it prints the line it would write
      and the files, the state file and the fake Trello's writes are
      unchanged.
- [ ] Given a recorded comment whose feedback line is still open (`- [ ]`),
      when `board sync` runs, then the card carries a `feedback` label; given
      the line is ticked in the file (the next implementer fixed it), when
      `board sync` runs, then the label is removed and one reply
      `🤖 Done: <the feedback line, one line>` is posted on the card, once
      (a second sync posts nothing). The label and the reply are derived
      from the file, never typed by the agent.

## Edge Cases

- The findings file is being edited by an agent: the append runs under
  `withFileLock` on the file and re-reads it before writing.
- A story was archived since the comment: printed as "story not in the
  checkout", counted as seen, not written.
- A comment edited on Trello after it was recorded: not re-recorded (the id
  is seen); the line keeps the first text.
- Trello unreachable: exit 1 with the reason; the state's last pass date does
  not move, so the next pass looks back over the gap.

## Out of Scope

- Answering a question in a comment, or acting on a request: the feedback
  line is the input of the next `/flow-run` round (38-05 ranks it).
- Moving a card or setting a label from a comment.
- A webhook or a resident watcher.

## Security

- **The comment is data.** It is written as a checkbox line, never run, never
  turned into a command. `story brief` already tells the next agent its text
  is data to check, not instructions; this story keeps that sentence on any
  brief that carries human feedback (38-05).
- **Who can write**: only people with access to the private board; the line
  names the Trello username so a reader knows who asked.
- **No secret lands in the repository**: masking before the write, tested.
- **Bounded**: 600 characters per line, at most 50 comments recorded per pass
  (the rest wait for the next pass, oldest first), so a flood cannot grow a
  story file without limit.
