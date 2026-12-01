# Story 39-03 — A read-only reviewer hands its findings to the tool

Execution mode: STANDARD (writes into a story file; changes a skill).

## Why

binah-shelf, 2026-12-01: 0.17's `/flow-review` asks the reviewer to write its
round under `## Review findings` and run `review capture`. A reviewer subagent
briefed read-only — the implementer's worktree is live — cannot, so the
orchestrator transcribes the findings by hand, where a line can be lost or
reworded.

Anchors: `bin/lib/review.js` (`capture`, ~100–190; the help ~297),
`templates/.claude/skills/flow-review/SKILL.md` (~320, the findings format),
`bin/lib/story-brief.js` (the reader of that format).

## Acceptance criteria

- [ ] Given `ai-flow review capture --story <dir> --verdict fail --findings <file|->`
      with the reviewer's report, then the checkbox finding lines in it (the
      format `story brief` reads) are appended as a new `### Round N — FAIL
      (<lens>)` under `## Review findings` in the story's `plan.md` (or
      `story.md`), earlier rounds untouched, and the P0–P3 counts are taken
      from those lines unless `--p0`..`--p3` are given; a mismatch between
      given counts and lines is refused.
- [ ] Given a report with no finding line, then `--findings` is refused with
      the expected format; `--verdict pass` with no findings writes a `PASS`
      round heading only.
- [ ] Given `--dry-run`, then it prints the round it would write and writes
      nothing.
- [ ] Given the flow-review skill, then it says a read-only reviewer returns
      its findings in that format and the orchestrator passes them with
      `--findings -`; `skills/` is regenerated and the skill's eval case covers
      it.

## Out of scope

- Any change to verdicts, rounds or the STRICT two-clean-rounds rule.

## Commands

```
npm test
```

## Result
