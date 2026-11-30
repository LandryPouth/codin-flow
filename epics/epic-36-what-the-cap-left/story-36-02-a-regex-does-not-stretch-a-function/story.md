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
  division).
- `functionSpan(source, fn, nextStart, starts)` returns `{ end, unsure }`;
  `functionEnd` is its `.end`. A brace measurement is unsure when the body never
  closes, or when the closing brace lies past another function that starts at
  the definition's indentation or shallower (a sibling the count swallowed). The
  function is then bounded as in a brace-less source (next function's start, cut
  at the first line no deeper than the definition), the line closing at that
  depth (`}`, `)`, `]`) now counted as its last line in a brace source.
- `measureFile` marks such a function `unsure: true`; `baseSpan` and `movedSpan`
  carry the base side's `unsure`. `grewPastLine` tags an item unsure when either
  side is; `measureChanges` routes it to `complexity.unsure`, never to `items`,
  so it does not count as growth and does not fail `functionSize.enforce`.
- `harness-report.js` prints `Complexity unsure: warning — …` with
  `file:line name — where it ends could not be found (read as N lines)`, and adds
  `N function length(s) unsure` to the passing verdict's warnings.

### Decisions

- An unsure function is judged on neither length nor CRAP: its CRAP is read over
  the same uncertain span, so both are withheld rather than one.
- Unsure is listed only when the (bounded) numbers would otherwise have crossed a
  line (length over `functionSize.max` and grown, or CRAP over 30): a touched
  one-line arrow the counter cannot read stays silent. Measured on this
  repository's own V8 lcov (1771 functions), 12 are unsure, all 1–2 line
  expression-bodied arrows, none listed.
- Siblings are found from the lcov's function lines in the head; in the base
  file (no lcov), from lines that declare a function (`function f`,
  `const f = (…) =>`), so a multi-line template's text at column 0 does not make
  a function unsure.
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

## Review findings

### Round 1 — FAIL (lens: is the complexity gate still a gate?)

- [ ] **P1 — a long function measures 2 lines and is not listed as unsure.** A multi-line template whose text sits at column 0 and holds an arrow (`Items: ${items.map((i) => i.name)…}`) is read by `swallowsASibling` as a sibling at the definition's indent; `boundedEnd` cuts there. `help` reads 2 lines (develop: 96), unsure, below `max`, so silent under `enforce`. Fix: (1) a candidate start counts only when the first non-blank character of its line is a code character (set built once per file from `codeChars(text, 0)`), used for `DECLARES_A_FUNCTION` and the indent cut too; (2) backstop: an unsure function is listed when the bounded OR the brace-count length crosses the limit. Test: that shape is not silent.
- [ ] **P2 — template text in the base marks the item unsure** (`DECLARES_A_FUNCTION` on raw lines): a real 78→98 growth becomes a warning. Fix: the code-line restriction of P1 (1).
- [ ] **P2 — an unsure base hides a sure head** (`grewPastLine`): tag unsure only from the head side; when only the base is unsure, judge the head against the bounded base (at least `fn.length > max` is growth).
- [ ] **P2 — `${i++ / 2}` now reads as a regex** in `codeChars`: a `/` after postfix `++`/`--` is a division. Test.
- [ ] **P3 — `boundedEnd`'s `^[}\])]` rule adds the parent's closing line to correctly measured one-line arrows** (211 arrows +1 on the real lcov, e.g. `ai-flow.js:313`). Fix: only on the unsure path, or only when that line balances the function's own opening.
- [ ] **P3 — an early close (`if (x) /}/.test(x)`) is still silent** — same as develop; note it in the Result as a known limit.
- [ ] **P3 — docs:** `docs/rules-and-limits.md:60` says `enforce` turns the warning into a failure; say unsure items stay a warning.
