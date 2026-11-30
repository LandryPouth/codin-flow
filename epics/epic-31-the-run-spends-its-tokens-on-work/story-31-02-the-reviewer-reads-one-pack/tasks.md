# Tasks — 31-02

- [x] Discovery: `diff-scope.js`, the `review` subcommands, and 31-01's
      findings reader.
- [x] Story-only diff that leaves out generated files and lockfiles. Write
      the tests first.
- [x] Budget, cut per file, and `--file`.
- [x] Changed function names from hunk headers.
- [x] `--blind` and `--findings-only`.
- [x] `flow-review` skill, `plugin sync`, eval case, CHANGELOG.
- [x] Measure: the pack's size and the time it takes on 29-04 (the largest
      diff of the run). Record them in the Result.

## Status: in-progress

## Result

`ai-flow review pack <story-dir>|--story <path> [--budget N] [--blind |
--findings-only | --file <path>]` is in `bin/lib/review-pack.js` (a layer
module), dispatched from `review.js` next to `review capture`, in the usage
table and `help --all`. It reuses 31-01's `readFindings`, story readers and a
new `storyDiffBase` (extracted from `changedFilesOf` in `story-brief.js`, which
now calls it; `parseBudget` takes a fallback). `.gitattributes` marks
`/skills/**` `linguist-generated`. `flow-review` (workflow step 2) and
`docs/plans/autonomous-run.md` (How a story runs, step 2) start the reviewer
from `ai-flow review pack <story-dir> --blind`; `plugin sync` run; one new
prompt in `evals/cases/flow-review.json`; `docs/rules-and-limits.md` has a
row; CHANGELOG `[Unreleased]`. Decisions D4–D9 are in `plan.md`, criterion →
test under Acceptance Traceability.

Not done here: the `epic-run` skill itself lives outside this repository
(`~/.claude/skills/epic-run/SKILL.md`); its reviewer brief was not edited —
the repository's description of the loop (`autonomous-run.md`) was.

Round 1 fixes (plan.md `#### Fixes`): changed-function names come from the hunk's own body, not a preceding header; `function\b` regex; `startOf` without the git call.

Round 2 fixes (plan.md `#### Fixes` under Round 2): a changed line names the declaration it sits in, read in the file at HEAD (the base for a deletion-only hunk), not git's hunk header — a JSDoc edit or an IIFE edit no longer lists the previous function. String-fixture names accepted as a known limit.

Round 3 fixes (plan.md `#### Fixes` under Round 3): TypeScript declarations are named — type parameters, typed consts and return-typed arrows; D7 rewritten to the current method.

Tests: `test/review-pack.test.js` 17/17. Also green: `test/story-brief.test.js`
(18/18, after the `storyDiffBase` extraction), `test/complexity.test.js`,
`test/layering.test.js` (`review-pack` classified as a layer),
`test/plugin.test.js`, `test/plugin-detect.test.js`, `test/skill-evals.test.js`,
`test/cli-help.test.js`, `test/templates.test.js`, `test/rules-registry.test.js`,
`test/release-script.test.js`, `test/cli.test.js`; `plugin check` in sync.
Mutations: not leaving the story's own files out fails 4 tests; dropping the
hunk headers from a cut file fails 1; reading names from hunk headers only
(not the changed lines) fails 1. `ai-flow verify` was not run here (it runs
the whole suite; the orchestrator runs it).

Measure, 29-04 (the largest diff of the run), in a throwaway clone at the
story's tip before its merge (`441846d^2`), base `441846d^1`: 27 files,
+11,037 −76 lines; the uncut pack is 5,475,860 characters, the default pack
39,817 (`--blind` 39,979: the findings line is replaced by the hint), with 24
files cut, 10 of them down to one line because their hunk headers did not fit
either; `--findings-only` 260 (29-04 kept its review history outside
`## Review findings`). Time: 0.9–1.2 s per run (three runs). On 31-01 from
this worktree: 31,116 characters, 3 files cut, 0.47 s.

### Rollback Notes

Additive. To roll back: drop `bin/lib/review-pack.js`, the `pack` branch in
`review.js`, its lines in `usage.js` and `commands.js`, the `review-pack` entry
in `test/layering.test.js`, `test/review-pack.test.js`, `.gitattributes`, the
flow-review step 2 paragraph (then `plugin sync`), the autonomous-run.md
sentence and the eval prompt. `storyDiffBase` in `story-brief.js` is a pure
extraction; it can stay.
