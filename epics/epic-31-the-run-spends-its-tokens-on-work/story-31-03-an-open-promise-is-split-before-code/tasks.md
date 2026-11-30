# Tasks — 31-03

- [x] Discovery: the doctor checks over epics, the story risk reader, and the
      config registry.
- [x] Pure detector, with tests first (wording, code spans, French, risk).
- [x] `doctor` warning with the quoted criterion and the two shapes.
- [x] Calibration on git history: the 5 long stories at their first commit,
      against the 1- and 2-round stories. Counts go in the Result.
- [x] `flow-plan` skill, `plugin sync`, eval case, `docs/rules-and-limits.md`,
      CHANGELOG.

## Result

Implemented; not yet verified or reviewed (the orchestrator runs `verify`).

- `bin/lib/open-promise.js` (new, pure): reads `## Requirements` and
  `## Acceptance Criteria` (French headings too), drops code spans and quoted
  examples, and finds a quantifier next to a class noun; decides STRICT (plan,
  epic index, or a named high-risk path) and whether a bound is named.
- `doctor` warns `open_promise` (full and minimal installs), one per
  unfinished story, with file:line, the quoted criterion and the two shapes.
  Never an error.
- Config: `plan.openPromisePatterns.quantifiers` / `.classes` / `.bounds` in
  the rules registry, `ai-flow rules`, and `docs/rules-and-limits.md`.
- `/flow-plan`: the paragraph under Planning Heuristics and a Verification
  line; `plugin sync` run; `evals/cases/flow-plan.json` has a split prompt.

Calibration (`node scripts/calibrate-open-promise.js`, each story read at the
commit that first added its spec, with this checkout's `harness.json` and the
default patterns):

| Story | Rounds | At | Fires | Why |
|---|---|---|---|---|
| 19-05 | 8 | cb74e6c | yes | "Fixers never run in `--dry-run`, and never touch files outside the repo." (STRICT by `bin/lib/validation-run.js`) |
| 19-08 | 8 | 027332b | yes | "When every changed test file is neutral, …" (STRICT by `bin/lib/coverage-gate.js`) |
| 29-03 | 8 | 12cb828 (as 29-04) | yes | "… every segment of a compound command" (plan says STRICT) |
| 29-04 | 5 series | 3752d8c | yes | "… every form the guard does not read …" (plan says STRICT) |
| 26-06 | 6 | d2fc392 | no | its open promise ("effective value" as each consumer applies it) uses no listed quantifier |
| 16-03 | 1 | a7a5a70 | no | not STRICT |
| 17-03 | 2 | a7a5a70 | no | not STRICT |
| 17-04 | 2 | a7a5a70 | no | not STRICT |
| 19-09 | 1 | 9170482 | no | STRICT, no open promise |
| 19-10 | 2 | 99bf4da | yes | "No test was weakened: …" (a false positive) |
| 26-08 | 2 | 2fdd9f5 | no | not STRICT at its first commit |

Counts: **4 of 5** long stories, **1 of 6** stories that needed only 1 or 2
rounds. Limits: the short set is the six stories whose round count
`docs/plans/autonomous-run.md` records as 1 or 2; 26-06 is STRICT here through
`bin/lib/rules-registry.js`, a high-risk path added to `harness.json` after it
was planned (it still does not fire).

Tests run (named files only): `test/open-promise.test.js` (12),
`test/doctor-*.test.js`, `test/minimal-install.test.js`,
`test/archive-stories.test.js`, `test/story-brief.test.js`,
`test/human-todo.test.js`, `test/complexity.test.js` (168 with
open-promise), `test/cli.test.js`, `test/rules-registry.test.js`,
`test/layering.test.js` (63), `test/ceremony.test.js`,
`test/skill-evals.test.js`, `test/plugin.test.js`,
`test/clarify-rounds.test.js`, `test/epic-index.test.js`,
`test/epic-numbers.test.js` (67). The full suite was not run here.

### Rollback Notes

Revert the story's commit: the warning, the three config keys and the skill
paragraph go together; no data or file format changes.
