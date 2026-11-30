# Story 36-02 — A regex does not stretch a function

## Status: in-progress

## User Value

The function-size gate counts braces to find where a function ends. A regex
literal holding a `{` inside a template-literal interpolation threw that count
off: a 10-line function read as 452 lines, and verify refused the proof (29-04,
2026-11-29). The gate must measure the code as written, not force it to be
rewritten to dodge the counter.

## Implementation Context

- Seen in `bin/lib/guard.js` `absoluteGlob`:
  `` `${x.replace(/[*?[{\\]/g, "\\$&")}/` ``. It was rewritten to unblock 29-04,
  so the regression test must rebuild that shape.
- Likely files: `bin/lib/complexity.js` (`skipInterpolation`, `skipTemplate`,
  `bodyStart`, `functionEnd`, ~140-370), `test/complexity*.test.js`.
- Execution mode STANDARD. Scout: no.

## Acceptance Criteria

- [x] Given a function whose template literal interpolates a regex literal that
      holds `{`, `}` or a backtick, when verify measures it, then its length is
      its real line count.
- [x] Given a division (`a / b / c`) or a comment containing `/` inside an
      interpolation, when it is measured, then it is not mistaken for a regex.
- [x] Given the brace counter cannot tell where a function ends, when it is
      measured, then the item says the measurement is unsure, and the function
      is not reported as having grown.

## Commands

```bash
npm test
```

## Result

### What changed

- `bin/lib/complexity.js` `skipInterpolation` now reads a `${…}` through
  `codeChars`, the same scanner as the code outside a template: regex literals,
  comments, strings and nested templates inside an interpolation are skipped
  whole, and the regex-or-division choice follows the previous token as it does
  elsewhere (`${` starts an expression, so `${/re/}` is a regex; `${a / b}` is a
  division). A `/` after a postfix `++`/`--` is a division (`${i++ / 2}`).
- `functionSpan(source, fn, nextStart, starts)` returns `{ end, unsure }`;
  `functionEnd` is its `.end`. A brace measurement is unsure when the body never
  closes, or when the closing brace lies past another function that starts at
  the definition's indentation or shallower (a sibling the count swallowed) — on
  a line before the closing one: a function starting on the closing line itself
  (`}).catch((e) => {`, `}, (e) => {`) follows the brace, it is not swallowed. The
  function is then bounded as in a brace-less source (next function's start, cut
  at the first line no deeper than the definition), the line closing at that
  depth (`}`, `)`, `]`) counted as its last line only on this unsure path (an
  expression-bodied arrow, bounded because it has no body brace, still ends
  before its parent's closing line). `braceEnd` keeps where the count closed;
  a body that never closes keeps `reachEnd`, the line before the next
  function's start (trailing blanks left out). The sibling lookup reads a `Set`
  of the lcov's function lines, built once per file.
- `codeLines(source)` (built once per source, lazily): the lines whose first
  non-blank character is code — a string, template, regex or comment opening
  there included, a `${…}` interpolation read as code — and not the text inside
  a template or a string. In a brace source only such lines count as a sibling's
  start (lcov `FN` line or `DECLARES_A_FUNCTION`) and as the indentation cut.
- `measureFile` marks such a function `unsure: true` with its `braceLength`
  (null when the body never closes) and, for a body that never closes, its
  `reachLength`. `grewPastLine` tags an item unsure only from the head side; an
  unsure base alone is judged against its bounded span. An unsure head is listed
  when its bounded length, its brace-count length or its reach length crosses
  the line, and a body that never closes counts as touched by an edit anywhere
  up to the next function (a column-0 comment can cut its bounded span to 2
  lines; the lines past the cut belong to no other function). That reach is
  compared like for like: `baseSpan` and `movedSpan` keep the base's own
  `reachEnd` (its next function mapped through the hunks), and the head's
  reach is listed only when it crosses the line and the base's reach did not,
  or grew past it — the same unclosed body in base and head, untouched but for
  an edit to the code after it, lists nothing. `measureChanges` routes it to `complexity.unsure`,
  never to `items`, so it does not fail `functionSize.enforce`.
- `harness-report.js` prints `Complexity unsure: warning — …` with
  `file:line name — where it ends could not be found (read as N lines[, M by its
  braces][, R up to the next function])`, and adds `N function length(s) unsure` to the passing verdict's
  warnings. `docs/rules-and-limits.md` says unsure stays a warning under `enforce`.

### Decisions

- An unsure function is judged on neither length nor CRAP: its CRAP is read over
  the same uncertain span, so both are withheld rather than one.
- Unsure is listed only when the numbers would otherwise have crossed a line
  (the bounded or the brace-count length over `functionSize.max` and grown, or
  CRAP over 30): a touched one-line arrow the counter cannot read stays silent
  while its brace count stays short. When unsure, the gate lists rather than
  stays silent (review round 1 backstop).
- Siblings are found from the lcov's function lines in the head; in the base
  file (no lcov), from lines that declare a function (`function f`,
  `const f = (…) =>`); either only on a code line, so a multi-line template's
  text at column 0 neither makes a function unsure nor cuts it short.
- Only the head decides unsure: the base's span is an estimate either way, and
  a base the counter misread must not excuse a head it reads (round 1, P2).
- Regression on the review's script (`regress.js`, this repository's V8 lcov
  over a 2503-function snapshot, against develop): 38 functions measure
  differently, 35 of them the unsure inline arrows develop stretched (same list
  as round 1), the 3 others now measured right (`guard.js` `absoluteGlob`,
  `gemini.js` `tomlBody`, `red-at-base.js` `shellQuote`). The 211 one-line
  arrows round 1 read one line longer are back to develop's length. After
  round 2: unchanged (38 / 35); none of the 35 has a body that never closes.

### Known limit

- An early close is still silent, as on develop: `if (x) /}/.test(x)` — after
  `)` the `/` reads as a division, the `}` closes the body on that line, and the
  function measures 2 lines, sure. Telling a regex from a division after `)`
  needs to know whether the parenthesis closed an `if`/`while`/`for` head; not
  attempted here.
- A misread that develop happened to fail is now a warning: a regex on the
  line after a postfix `a++` (`a++` then `/{/.test(a);`, review script
  `postfix_regex`, 75→95) — read as a division, its `{` opens a brace that
  never closes. Develop listed it as a grown item (`ok=false`); here the
  function is unsure and listed as such, `ok=true` under `enforce`. That is the
  documented rule (an unsure head is never a growth), not a gap in it: develop
  failed it by measuring a span it could not find.
- Unsure is a warning even under `enforce`: the check could not measure, which
  is not growth; it is stated, not hidden (same spirit as `unlisted`, but a
  measurement that ran and doubted itself rather than a file never loaded).

### Criterion → test

- Regex with `{`, `}` or a backtick in an interpolation measures its real length
  → `test/complexity.test.js` "a regex holding {, } or a backtick inside an
  interpolation does not stretch the function" (rebuilds the `absoluteGlob`
  shape; fails on the previous code).
- Division / comment holding `/` in an interpolation not read as a regex →
  `test/complexity.test.js` "a division or a comment holding / inside an
  interpolation is not read as a regex" (fails on the previous code through the
  comments' `{`, and fails if every `/` is taken for a regex).
- The counter cannot tell → unsure, not grown →
  `test/complexity.test.js` "a brace count that swallows the next function is
  unsure, and bounded by it", "a body that never closes is unsure; a nested
  function is not"; `test/complexity-signal.test.js` "a function whose end
  cannot be found is unsure, not grown, even under enforce", "the same function
  written so the counter reads it is grown, as before", "verify says a
  measurement is unsure, and passes under enforce" (CLI).
- Review round 1 (each fails on the round-1 code): `test/complexity.test.js`
  "a / after a postfix ++ or -- inside an interpolation is a division", "a
  template text line at column 0 holding an arrow is not a sibling function",
  "an expression-bodied arrow does not take its parent's closing line";
  `test/complexity-signal.test.js` "a template text line at column 0 holding an
  arrow does not hide a growth" (P1), "template text in the base that reads like
  a function does not make the item unsure" (P2), "an unsure base does not hide
  a head the counter reads" (P2), "an unsure function is listed when its brace
  count crosses the line, though its bounded span does not" (P1 backstop).
- Review round 2 (each fails on the round-2 code): `test/complexity.test.js`
  "a function starting on the closing line of a callback does not make it
  unsure"; `test/complexity-signal.test.js` "a callback starting on the closing
  line of the one before is not swallowed: its growth fails", "a second
  callback argument on the closing line is not swallowed: its growth fails"
  (P1), "a body that never closes is listed unsure when a column-0 comment cuts
  it short" (P2). P3 (the `Set`) changes no output: covered by every existing
  sibling test; the review's synthetic 3000-function file measures in 0.65 s
  (develop 0.59 s).
- Review round 3: `test/complexity-signal.test.js` "an edit to top-level code
  after a body that never closes lists nothing when base and head both leave
  it open" (P2, fails on the round-3 code); the column-0 comment growth
  (75→95) stays listed by "a body that never closes is listed unsure when a
  column-0 comment cuts it short". The review scripts (`adv.js`, `adv2.js`,
  `adv3.js`, `adv4b.js`, `adv5.js`, `truth.js`) give the same output as on the
  round-3 code except the three `reach_*` noise cases of `adv5.js`, now silent
  as on develop. P3 is a Result note (Known limit), no code.

## Review findings

### Round 1 — FAIL (lens: is the complexity gate still a gate?)

- [x] **P1 — a long function measures 2 lines and is not listed as unsure.** A multi-line template whose text sits at column 0 and holds an arrow (`Items: ${items.map((i) => i.name)…}`) is read by `swallowsASibling` as a sibling at the definition's indent; `boundedEnd` cuts there. `help` reads 2 lines (develop: 96), unsure, below `max`, so silent under `enforce`. Fix: (1) a candidate start counts only when the first non-blank character of its line is a code character (set built once per file from `codeChars(text, 0)`), used for `DECLARES_A_FUNCTION` and the indent cut too; (2) backstop: an unsure function is listed when the bounded OR the brace-count length crosses the limit. Test: that shape is not silent.
- [x] **P2 — template text in the base marks the item unsure** (`DECLARES_A_FUNCTION` on raw lines): a real 78→98 growth becomes a warning. Fix: the code-line restriction of P1 (1).
- [x] **P2 — an unsure base hides a sure head** (`grewPastLine`): tag unsure only from the head side; when only the base is unsure, judge the head against the bounded base (at least `fn.length > max` is growth).
- [x] **P2 — `${i++ / 2}` now reads as a regex** in `codeChars`: a `/` after postfix `++`/`--` is a division. Test.
- [x] **P3 — `boundedEnd`'s `^[}\])]` rule adds the parent's closing line to correctly measured one-line arrows** (211 arrows +1 on the real lcov, e.g. `ai-flow.js:313`). Fix: only on the unsure path, or only when that line balances the function's own opening.
- [x] **P3 — an early close (`if (x) /}/.test(x)`) is still silent** — same as develop; note it in the Result as a known limit.
- [x] **P3 — docs:** `docs/rules-and-limits.md:60` says `enforce` turns the warning into a failure; say unsure items stay a warning.

### Round 2 — FAIL (lens: the round 1 fixes and what they broke)

- [x] **P1 — a sibling starting on the closing line of a correct callback counts as swallowed** (`complexity.js:422`, `each <= closeLine`): `.then((x) => {…}).catch((e) => {` and `on("x", (x) => {…}, (e) => {` become unsure and pass under `enforce`; develop failed them. Fix: `each < closeLine`. Test: a `.then().catch()` growth fails under enforce.
- [x] **P2 — the backstop misses an unclosed misparse plus a column-0 comment** (`if (x) /{a/.test(x);` and `// note` inside): 2 lines, unsure, silent while 95 long (same as develop, but breaks "when unsure, list"). Fix: a comment-led line never cuts the span in `boundedEnd`, or when `braceEnd` is null apply the backstop to the length up to the next function's start. Test: that shape is listed unsure.
- [x] **P3 — `starts.filter` / `starts.includes` are O(F²)**: build a `Set` once in `measureFile` (optional; 3000-function file 2.5 s vs 1.5 s).

### Round 3 — PASS (lens: the whole change, gate and noise)

No P0/P1; every grown shape caught; none of 2319 real functions measured worse; 3 fixed. Fix before land, then a focused confirmation:

- [x] **P2 — the wider "touched" check lists an untouched unclosed-body function as unsure** (`complexity.js:864, 882-883`): the head's `reachLength` is compared with the base's bounded span. Fix: keep the base's own reach in `baseSpan` (`reachEnd` from `functionSpan(baseSource, …)`, mapped through the hunks) and compare like for like (`reachLength > max && (beforeReach <= max || reachLength > beforeReach)`), also for the touched check. Test: same unclosed `f` in base and head, an edit to top-level code only lists nothing; the column-0 comment case (75→95) still listed.
- [x] **P3 — `postfix_regex` (develop: item, ok=false) is now unsure, ok=true** — by the documented rule; say it in the Result.

### Confirmation of b7a620b — CONFIRMED

The three noise listings are gone; six extra growth scenarios (base closes / head never closes, unclosed in both, new and moved unclosed functions, a masking attempt) are caught as before. Known trade-off, as decided in round 1: an unsure function that grew is a warning, not a failure, under `enforce`.
