# Story 36-02 — A regex does not stretch a function

## Status: planned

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

- [ ] Given a function whose template literal interpolates a regex literal that
      holds `{`, `}` or a backtick, when verify measures it, then its length is
      its real line count.
- [ ] Given a division (`a / b / c`) or a comment containing `/` inside an
      interpolation, when it is measured, then it is not mistaken for a regex.
- [ ] Given the brace counter cannot tell where a function ends, when it is
      measured, then the item says the measurement is unsure, and the function
      is not reported as having grown.

## Commands

```bash
npm test
```

## Result
