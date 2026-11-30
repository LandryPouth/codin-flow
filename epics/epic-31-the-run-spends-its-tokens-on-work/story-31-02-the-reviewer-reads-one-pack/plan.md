# Plan — 31-02 The reviewer reads one pack

## Implementation Context

- Likely files:
  - a new `bin/lib/review-pack.js`, wired into the CLI under `review`;
  - it reuses 31-01's findings reader and its start-commit and merge-base
    logic;
  - `templates/.claude/skills/flow-review/`, `evals/cases/flow-review.json`;
  - CHANGELOG.
- Search anchors:
  - `review capture` in the CLI;
  - the diff-scope helpers used by `verify` (`diff-scope.js`);
  - any existing function-name extraction (`coverage-gate.js` or the CRAP
    check).
- Execution mode: STANDARD. Scout pre-step: no.
- Avoid: the guard; `review capture`'s evidence format.

## Decisions

- D1: function names come from the hunk headers git already computes
  (`git diff -U0 --function-context` or `diff=javascript`), not from a parser.
  That keeps runtime dependencies at zero, and other languages degrade to hunk
  headers.
- D2: the cut is per file, largest first. Reviewers mostly need the small
  files whole, and the large ones by hunk.
- D3: `--blind` is the default in the skill's guidance, but not in the
  command. A human running the command wants the findings.
- D4 (implementer): the base is 31-01's `storyDiffBase` (now exported from
  `story-brief.js`): the merge-base `resolveDiffBase` finds, only on the
  story's branch, read from the story's worktree when it has one. The diff is
  `<merge-base>..HEAD`, committed work only. "No start commit recorded" means
  no fork point (`branch.<name>.codingFlowBase`) was used; the pack then names
  the branch the merge base was taken with.
- D5 (implementer): "generated" is what `.gitattributes` marks
  `linguist-generated` (`git check-attr`), the convention GitHub already
  collapses, rather than a list of directories that would be wrong in another
  project; this repository's `.gitattributes` now marks `/skills/**`.
  Lockfiles are matched by base name.
- D6 (implementer): the story's own files are left out of the diff too, and
  named. The contract and the findings are read from them, and their diff
  would carry the findings past `--blind`.
- D7 (implementer): function names, JavaScript/TypeScript only, are read
  from the `-U0` hunk headers (the enclosing top-level line git picks) and
  from the changed lines themselves, with a handful of declaration patterns;
  a new function's own line is a changed line, which a header alone misses.
  A JavaScript file with no name found lists its hunk headers instead.
- D8 (implementer): after the largest-first cut, a smaller cut file that now
  fits whole is given back (as 31-01's D7). If the hunk headers of the cut
  files still do not fit, the largest cut files shrink to one line with their
  hunk count, and the pack says so; the contract and the findings are never
  cut, and a pack still over says it is.
- D9 (implementer): `--file` prints the file's whole story diff, unbounded,
  by its new or old path, including a file left out (a lockfile, a story
  file); `--file`, `--blind` and `--findings-only` do not combine. No
  `--json`: the spec does not ask for one, and the reader is an agent.

## Test Plan

`node:test` on `mktemp -d` repositories: base merges, a generated
`skills/` file, a lockfile, a large diff for the budget, `--file`, `--blind`
and `--findings-only`, a binary file, a rename.

## Acceptance Traceability

All in `test/review-pack.test.js`:

| Criterion | Test |
|---|---|
| 1. merged-in base commits excluded; generated files and lockfiles named | "merged-in base commits are not in the diff; generated files and lockfiles are left out and named" |
| 2. budget, hunk headers kept, `--file` | "a diff over the budget stays within it: the largest files are cut to their hunk headers, and --file prints one whole", "the contract and the findings are never cut, even over the budget" |
| 3. `--blind`, `--findings-only` | "--blind prints no earlier finding; --findings-only prints only the findings" |
| 4. JavaScript names; other languages hunk headers only | "a JavaScript file lists its changed functions; another language lists hunk headers only, and says so" |
| 5. skill paragraph, plugin sync, eval case | "flow-review starts from the blind pack, and the epic-run reviewer brief says the same" (templates and generated `skills/`, `docs/plans/autonomous-run.md`), `node bin/ai-flow.js plugin check`, `test/skill-evals.test.js` (new prompt in `evals/cases/flow-review.json`) |
| Contract without narrative; findings open in full, closed on one line | "the pack holds the contract, the risk, every round's findings, and no narrative section", "a closed finding is one line; an open one keeps its nested lines" |
| Edge: binary, rename | "a binary file is named with its size and never printed; a rename is printed as a rename with its edits" |
| Edge: no start commit recorded | "with no start commit recorded the merge base is used and the pack says so; a recorded fork point is named" |
| D4: another branch; `--file` refusals | "on another branch the pack prints no diff rather than that branch's changes", "--file on a path outside the story diff is refused" |

## Commands

```bash
npm test
```
