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
- D7 (implementer): function names, JavaScript/TypeScript only, come from
  the `-U0` changed line ranges read in the file at HEAD (at the merge base
  for a deletion-only hunk), with a handful of declaration patterns (type
  parameters, annotations and return types allowed): a declaring line names
  itself; a blank or comment line names nothing; any other line takes the
  nearest non-blank, non-comment column-0 line above it, only if that line
  declares. Hunk headers remain only as the fallback line of a JS file with
  no name found and for other languages; D1's "from the hunk headers" is
  narrower than this, still with no parser. History: round 0 took names from
  the `-U0` headers, round 1 only for an indented first changed line; both
  named untouched functions.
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

## Review findings

### Round 1 — FAIL (fresh reviewer, blind, whole diff e026b71..4bbae7c)

Acceptance criteria 1-3 and 5, the edge cases (binary, rename, no recorded
start commit, other branch), the budget cut and give-back, zero dependencies,
CHANGELOG, rules-and-limits row, layering, `plugin sync` (`plugin check` clean)
and the eval case all hold; `test/review-pack.test.js` and
`test/layering.test.js` pass (16/16). Criterion 4 does not hold as written:

- [x] P2 (should-fix) bin/lib/review-pack.js:191-200 — `changedNames` takes the name from every `-U0` hunk header, but that header is the nearest *preceding* top-level line, not the function the hunk edits: a function inserted after an untouched one, or a change to `module.exports`, lists the untouched function as changed. Reproduced: base `function untouched(){…}` + `module.exports`, story adds `function added(){…}` after it → `src/a.js: untouched, added`. On this very story the pack lists `readIfExists, humanTodosOf, storyBrief, storyCommand` for `bin/lib/story-brief.js`, none of which changed (4 of 8 names wrong). The test at test/review-pack.test.js:259 only passes because `untouched` is the file's first function, so no hunk falls after it. — fix: take a header's name only for changed lines that sit inside a body (indented) before the hunk's first declaration line; a hunk whose changed lines are top-level or start with a declaration does not take the header. Add a test where the story inserts a function after an untouched one and edits `module.exports`, asserting the untouched name is absent.
- [x] P3 (nit) bin/lib/review-pack.js:52 — `\bfunction\s*\*?\s*IDENT\s*\(` matches inside a call such as `functionLines(pack)` (`\s*` allows zero spaces), yielding the bogus name `Lines` in this story's own pack (and `Call` for `functionCall(1)`). — fix: `\bfunction\b\s*\*?\s*` (or `\s+`/`\s*\*\s*`).
- [x] P3 (nit) bin/lib/review-pack.js:207-209 — `startOf` reads `branch.<name>.codingFlowBase` from git config but the result only matters ANDed with `base.source === "fork-point"`, which already implies it. — fix: drop the git call and use `base.source === "fork-point"`.

#### Fixes

- P2: `changedNames` now reads names per hunk (`hunksOf`, `hunkNames`): a
  changed declaration line gives its own name; the header's name is taken
  only when the hunk's first non-blank changed line is indented and declares
  nothing. Not "any indented line before the first declaration": a top-level
  `module.exports = {` rewritten over indented lines would still take the
  preceding function. New test in `test/review-pack.test.js`: a function
  inserted after an untouched, non-first one, and a single-line
  `module.exports` rewritten over several lines; it lists `added` and not
  `untouched`, `first` or `Lines` (old code: `untouched, added, Lines`).
  This story's pack now lists `resolveStory, changedFilesOf, storyDiffBase,
  parseBudget` for `bin/lib/story-brief.js` — each edited (`changedFilesOf`'s
  body was split into `storyDiffBase`).
- P3: `\bfunction\b\s*…` — `functionLines(` no longer yields `Lines`
  (asserted in the same test).
- P3: `startOf(base)` uses `base.source === "fork-point"` alone; the git
  config read and the unused `branch` are gone.

Tests: `test/review-pack.test.js` 13/13, `test/story-brief.test.js`,
`test/layering.test.js`, `test/complexity.test.js` green (47/47).

### Round 2 — FAIL (fresh reviewer, blind from `review pack --blind`, whole diff e026b71..214499b)

Round 1 confirmed fixed (ticked above): `hunkNames` takes the header only for
an indented, non-declaring first line; the new test fails on a3fe499's
`review-pack.js` (`src/api.js: untouched, added, Lines`) and passes now;
`\bfunction\b` no longer yields `Lines`; `startOf(base)` reads no git config.
Criteria 1-3 and 5 hold and are tested; `plugin check` clean; named suites
(review-pack, story-brief, layering, complexity) 47/47. Criterion 4 still
lists untouched functions in a common case:

- [x] P2 (should-fix) bin/lib/review-pack.js:208-213 — an indented first changed line is not proof the hunk sits in the header's body. Git's default funcname header is the nearest earlier line starting with a letter, `_` or `$`, so a hunk in a JSDoc block (` * …` lines, indented by one space) takes the *previous* function, and so does a hunk inside an IIFE or any top-level construct opened by a non-letter line. Reproduced through the CLI: base `function a(){…}`, `/** B does b. */ function b(){…}`, `(function(){ run(1); })();`; the story edits only the JSDoc line and `run(1)` → `src/x.js: a, b`, neither changed. JSDoc above a function is routine in JS/TS. — fix: before trusting the header, read the file at HEAD (old side for a pure deletion) and walk up from the hunk's first line to the nearest non-blank column-0 line: take the header's name only when that line is the header itself (a `}`, `*/`, `/**`, `(`, `})();` in between means the header's function closed or never contained the hunk). At least, treat comment lines (`/^\s*(\*|\/\/|\/\*)/`) as not in a body. Add a test with a JSDoc edit above a non-first function and an IIFE edit, asserting the preceding function is absent.
- [x] P3 (nit) bin/lib/review-pack.js:209 — the implementer's known limit: declarations inside string fixtures count as names (this story's pack lists `login, big, first, untouched, Session, logout, added` for `test/review-pack.test.js`). Those lines were really added and the reviewer sees them as test fixtures; D1 rules out a parser. Not a criterion-4 failure — fix: none needed; optionally skip names from lines inside a template literal opened on an earlier changed line.

#### Fixes

- P2: the enclosing function no longer comes from git's hunk header.
  `changedNames` reads the file at HEAD (`git show HEAD:<path>`, once per
  file, only for JS/TS) and, for each new-side line of each `-U0` hunk:
  a declaring line names itself; a blank or comment line (`//`, `/*`, ` *`,
  `*/`) names nothing; any other line takes the nearest non-blank,
  non-comment line at column 0 above it, only if that line declares (an
  IIFE's `(`, `module.exports = {`, `if`, a closing `}` name nothing). A hunk
  that only deletes reads its old-side lines in the file at the merge base
  (`git show <base>:<oldPath>`, read only when such a hunk exists). D1 still
  holds — no parser, zero dependencies; its wording ("from the hunk headers")
  is now narrower than the code: names come from the `-U0` line ranges read
  in the file, and the hunk headers stay only for the fallback line (a JS
  file with no name found) and for other languages. `hunksOf`/`hunkNames` are
  gone (`hunkRanges`, `enclosingNames`, `jsChangedNames`, `linesAt`).
  New tests in `test/review-pack.test.js`: a JSDoc-only edit above a
  non-first function `b` plus an edit inside an IIFE after it → neither `a`
  nor `b` listed, the file falls to the "no function named" line (fails on
  the round-1 code, which printed `src/x.js: a, b`); a line deleted inside
  `trim` → `src/y.js: trim` (base side). The round-1 test still passes.
  This story's pack now lists `resolveStory, storyDiffBase, changedFilesOf,
  parseBudget` for `bin/lib/story-brief.js` — each really edited.
- P3: accepted as a known limit, not fixed: a declaration inside a string or
  template literal counts as a name (this story's pack lists the fixtures'
  `login`, `Session`, `added`… for `test/review-pack.test.js`); telling
  strings apart needs a tokenizer, which D1 rules out.

Known limits of the name reading: a declaration that does not start at
column 0 encloses nothing (a function nested in another reports the outer
one; one inside a top-level `if` or an indented namespace reports none);
a multi-line declaration's continuation lines take the column-0 line above
them only when it matches a declaration pattern; a column-0 line inside a
multi-line template string is taken as top level.

Tests: `test/review-pack.test.js` 15/15; with `test/story-brief.test.js`,
`test/layering.test.js`, `test/complexity.test.js` 49/49.

### Round 3 — FAIL (fresh reviewer, blind from `review pack --blind`, whole diff e026b71..56418a7)

Round 2 confirmed fixed (ticked above): names now come from the `-U0` line
ranges read in the file (HEAD, or the base for a deletion-only hunk), not
from git's header; the JSDoc/IIFE test fails on 07cc904's `review-pack.js`
(`src/x.js: a, b`) and passes now; the deletion test reads the base side.
Probed in a throwaway repo: `const x = () =>`, `async` arrows,
`export function`, `async function`, `export default function`, a renamed
file with an edit (`edited`, new path), a deleted file (`doomed`, base side),
an added file (`fresh, helper`) all name exactly what changed; a class method
edit names the class (the accepted "nested reports the outer one" limit).
CHANGELOG and `docs/rules-and-limits.md` match the new method; named suites
(review-pack, story-brief, layering, complexity) 49/49; no test weakened.
One gap remains on the TypeScript half of the claim:

- [x] P2 (should-fix) bin/lib/review-pack.js:52-53 — the declaration patterns miss common TypeScript shapes, so a changed TS function is silently not listed while the file still lists its other names. `export const shout = (user: User): string => {` (return-type annotation), `export const get = async (req: Request): Promise<Response> => {`, `const handler: Handler = async (event) => {` (typed const) and `function id<T>(x: T): T {` / `export async function load<T>(…)` (type parameters) all yield no name. Reproduced through the CLI: a `.ts` file whose story edits the bodies of `shout` and `Svc.run` lists `src/types.ts: Svc` only. D7, the CHANGELOG and the rules row claim JavaScript/TypeScript, and none of the recorded known limits covers this. — fix: allow optional type parameters after the name in the `function` pattern (`IDENT\s*(?:<[^>]*>)?\s*\(`), an optional `: Type` between the name and `=` in the `const|let|var` pattern, and an optional return type before `=>` (`\([^)]*\)\s*(?::[^=]+)?=>`); add a `.ts` test editing the body of a return-typed arrow and of a generic function, asserting both names. (Or, if declined, record these shapes as a known limit in the rules row and the CHANGELOG.)
- [x] P3 (nit) epics/epic-31-the-run-spends-its-tokens-on-work/story-31-02-the-reviewer-reads-one-pack/plan.md:43 — D7 still says names are "read from the `-U0` hunk headers" and describes round 1's indented-first-line rule; the code no longer does either, and `review pack` prints D7 to every reviewer as the contract. — fix: rewrite D7 to the round-2 method (a changed line names itself, else the nearest non-blank, non-comment column-0 line above if it declares; the file read at HEAD, the base for a deletion-only hunk; hunk headers only as the no-name fallback and for other languages) and note D1's narrower wording.

#### Fixes

- P2: the declaration patterns take TypeScript's optional parts:
  type parameters after a function or method name (`<[^()=]*>`, so
  `load<T extends Array<U>>` too), a `: Type` between a `const|let|var` name
  and `=`, and a return type before `=>` (also in the object-property
  pattern). Each optional class stops at the next `(` or `=`, so matching
  stays linear. New tests in `test/review-pack.test.js`: a `.ts` file whose
  story edits the bodies of `shout` (return-typed arrow), `get` (async,
  `Promise<Response>`), `handler` (typed const), `id<T>` and
  `load<T extends Array<U>>` → `src/types.ts: shout, get, handler, id, load`
  (fails on 56418a7, which fell to the "no function named" line); a
  40,000-character line of `const a: B<C>` and `(` names nothing quickly
  (`jsNamesIn` is exported for it). Still missed: a type annotation that
  itself holds `=` or `=>` (`const f: (a: A) => B = …`), and default type
  parameters (`<T = X>`).
- P3: D7 rewritten to the round-2 method, with D1's narrower wording and a
  one-line history.

Tests: `test/review-pack.test.js` 17/17; with `test/story-brief.test.js`,
`test/layering.test.js`, `test/complexity.test.js` 51/51.

### Round 4 — PASS (fresh reviewer, blind from `review pack --blind`, round-3 fix 2a317d9..36a678a, whole diff e026b71..HEAD)

Round 3 confirmed fixed: the new `.ts` test fails on 56418a7's
`review-pack.js` (`src/types.ts (no function named in its hunks; …)`) and
passes now; named suites (review-pack, story-brief, layering, complexity)
51/51. D7 now describes the round-2 method the code runs. Regex probes on
`jsNamesIn`: no new false names for a call `foo<T>(x);`, `a < b`
comparisons (`if (a < b) {`, `const isLess = a < b;`,
`const f = a < b ? (c) => c : null;`), `const x: T = 5;` or
`const x: number = items.reduce((a, b) => …)` (not functions, not named);
`const g = <T,>(x: T): T => x` and `  render<P>(props: P): JSX.Element {`
are named. No catastrophic backtracking: 40,000-character adversarial lines
(`function f<` + `>`/`<` runs, `const a:` runs, `(`/`)` runs, method lines)
all run in under 0.4 s, the worst being thousands of repeated declaration
starts (quadratic in starts, not exponential). CLI probes: `--budget 5000`
cuts, collapses and says it is over; `--file` prints a cut file whole;
`--blind --findings-only`, a bad `--budget` and an unknown `--file` exit 1
with a message.

1. nit — test/review-pack.test.js:373 — the 40,000-character line test also
   passes on 56418a7's patterns, so it guards against a future
   nested-quantifier regression rather than proving this fix; fine as a
   smoke test. — fix: none needed.
2. nit — plan.md D7 — "any other line takes the nearest … column-0 line
   above it" reads as covering column-0 lines too; `enclosingNames`
   (bin/lib/review-pack.js:225) returns nothing for a column-0 line that does
   not declare (a `}`), which is the right behaviour. — fix: optionally say
   "any other indented line".
