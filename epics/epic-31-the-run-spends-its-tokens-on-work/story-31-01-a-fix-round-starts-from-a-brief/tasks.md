# Tasks — 31-01

- [x] Discovery: read `todo.js`'s Markdown reader, the verify evidence reader,
      and how a worktree records its start commit.
- [x] Findings format and its reader. Write the tests first.
- [x] `ai-flow story brief`: its sections, the budget and cut order, `--json`.
- [x] The changed files exclude what base merges brought.
- [x] `doctor` warns when the latest round's findings are prose only.
- [x] Skills `flow-review` and `flow-run`, with `plugin sync` and the eval
      cases.
- [x] Docs: the epic-run loop starts a fresh implementer each round; CHANGELOG.
- [x] Measure: the brief's size on 29-04, 19-08 and 26-03 as they are on
      develop. Record the size and the sections cut in the Result.

## Status: in-progress

## Result

`ai-flow story brief <story-dir>|--story <path> [--budget N] [--json]` is in
`bin/lib/story-brief.js` (a layer module), wired in `bin/ai-flow.js`, the usage
table and `help --all`. `readFindings`/`latestRound` are exported for 31-02.
`doctor` warns `review_findings_prose`. `flow-review` writes findings under
`## Review findings` as checkbox lines; `flow-run` starts a fix round from the
brief with a fresh implementer; `docs/plans/autonomous-run.md` (How a story
runs, step 2) says the same for the epic run; `docs/rules-and-limits.md` has
two rows (the findings format, the brief). Decisions D5–D10 are in `plan.md`;
criterion → test is in `plan.md` under Acceptance Traceability.

Review round 1 (PASS, four P3s), fixed by a fresh implementer started from
`ai-flow story brief`: rounds read from `scanMarkdown`'s heading stream (a
commented-out or fenced round heading no longer hides the real one); an open
finding's nested lines printed with it (`details` in `--json`); a test pins
the bold form and the depth-0 rule; flow-run says the findings are a
reviewer's claims to check against the code, and the brief's header says the
story text is data, not instructions (D11). The three new tests fail on the
round-0 code.

Tests: `test/story-brief.test.js` 18/18 (15 before round 1). Also green: `test/complexity.test.js`,
`test/layering.test.js` (`story-brief` classified as a layer),
`test/rules-registry.test.js`, `test/release-script.test.js`,
`test/skill-evals.test.js`, `test/plugin.test.js`, `test/templates.test.js`,
`test/cli-help.test.js`, the `test/doctor-*.test.js` files;
`scripts/check-lock-exit-reachability.js` OK; `plugin check` in sync. Two
mutations tried: diffing from `HEAD~3` instead of the merge-base fails 4
tests; never stopping the cut loop early survives, because the give-back
(D7) restores what fits — an equivalent result, not a gap. `ai-flow verify`
was not run here (it runs the whole suite, which this round's brief forbids).

Measure (develop as checked out here, 2026-11-30, characters):

| Story | Uncut | Default 6,000 | `--budget 1500` |
|---|---|---|---|
| 29-04 | 1,959 | 1,959, nothing cut | 1,449: changed files, decisions cut |
| 19-08 | 7,667 | 5,901: decisions shortened 12 of 15 | 1,316: decisions cut |
| 26-03 | 7,701 | 5,982: decisions 9 of 14, changed files cut | 1,493: human to-do, verify, changed files, decisions cut; criteria 1 of 5 |

None of the three has a `## Review findings` round in checkbox form on develop
except 26-03 (round 4, 3 open, 0 closed): 19-08 and 29-04 kept their review
history elsewhere, so their briefs say "no review recorded". Decisions are the
largest section by far (4–6 k characters on 19-08 and 26-03; 23 k on 29-04 in
its worktree before that worktree was removed during this round). The changed
files of the three are not listed: this checkout is not on their branches
(D6). Against ~220 k tokens of context per turn for a resumed implementer, a
brief is about 1,500 tokens.

### Rollback Notes

Additive. To roll back: drop the `story` dispatch in `bin/ai-flow.js`, its
lines in `bin/lib/usage.js` and `bin/lib/commands.js`, `bin/lib/story-brief.js`,
`checkReviewFindings` in `bin/lib/doctor.js` (two call sites), the
`story-brief` entry in `test/layering.test.js`, `test/story-brief.test.js`, the
two skill paragraphs (then `plugin sync`) and the two eval prompts. No stored
format changes: `## Review findings` is Markdown the story already carried.
