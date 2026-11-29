# Story 36-05 — The suite holds under load

## Status: planned

## User Value

A test that passes alone and fails in the full suite on a loaded machine costs a
15-minute verify each time it happens. It also teaches the reader to rerun until
the suite is green. During the 2026-11-29 run, one assertion in
`test/weakened-tests.test.js` failed three times in a full verify (load about 20
on 8 cores). Each time the file passed when run alone.

## Implementation Context

- Failure seen: `assert.doesNotMatch(res.output, /Tests weakened/)` in
  `test/weakened-tests.test.js` (one of lines 155/168/247/327/436/661), with
  output "every test file in the diff was weakened … src/math.test.js: 1 more
  assertion(s) removed than added". Find which test it is, and what it shares or
  times.
- Also review every test with a wall-clock window under 1 s (`TIMEOUT_MS`,
  `setTimeout`, grace periods). Drive each one by a counter or an injected clock.
- Likely files: `test/weakened-tests.test.js`, `bin/lib/weakened-tests*.js` or
  `coverage-gate.js`, any test with a short timing window.
- Execution mode STANDARD. Scout: no.

## Acceptance Criteria

- [ ] Given the weakened-tests suite runs under CPU load (for example 4 busy
      processes per core), when it runs 5 times, then it passes 5 times; the
      cause of the earlier failures is named in `## Result`.
- [ ] Given any test that asserts on elapsed time or a window under 1 s, when
      the suite is read, then the window is driven by a counter, an injected
      clock or a fake's sequence instead.

## Commands

```bash
npm test
```

## Result
