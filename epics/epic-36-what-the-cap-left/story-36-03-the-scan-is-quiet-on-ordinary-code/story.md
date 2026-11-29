# Story 36-03 — The scan is quiet on ordinary code

## Status: planned

## User Value

`ai-flow scan` stopped at its review cap with false positives and misses. The
claim was narrowed to name them as limits (29-01, round 4). Closing them keeps a
STRICT verify from going NOT PROVEN on an ordinary test double or a generated
file.

## Implementation Context

- From 29-01's `plan.md`, `### Round 4` and the decision after it.
- Likely files: `bin/lib/scan.js` (`TEST` ~27, `SKIPPED` ~28,
  `PLACEHOLDER_TEXT` ~64, `IGNORE`), `bin/lib/scan-imports.js`
  (`CLOSING_FROM` ~102, `suppressionFor`), `bin/lib/harness-config.js`
  (`testGlobs`), `test/scan.test.js`, `docs/rules-and-limits.md` (the scan row:
  drop each limit this story removes),
  `templates/.claude/skills/flow-run/SKILL.md`.
- Execution mode STANDARD. Scout: no.

## Acceptance Criteria

- [ ] Given a test double under `test/` (a project `testGlobs` match) that throws
      "not implemented", when the diff is scanned, then there is no finding; and
      given a Mocha `test/pay.js` with `it.only(`, then there is a `test.only`
      finding.
- [ ] Given `throw new Error("Cannot restore a stub that was never wrapped")`,
      when the diff is scanned, then there is no finding. `"stub"`, `"stubbed"`
      and `"stub: …"` still are findings.
- [ ] Given an ignore comment on the line above a multi-line import's first
      line, when the diff is scanned, then the finding is suppressed.
- [ ] Given `*.generated.ts`, a first line `// @generated`, `.min.mjs` or
      `.min.cjs`, when the diff is scanned, then the file is skipped.
- [ ] Given a JSX comment suppression `{/* ai-flow-scan-ignore … -- reason */}`,
      when the suppression is recorded, then its reason is `reason`.
- [ ] Given an ignore comment naming an unknown rule, when the diff is scanned,
      then the finding says so.
- [ ] Given a suppressed finding in a verify, when evidence is written, then it
      is in `evidence.scan.suppressed` and on the `Scan:` line (a verify-level
      test).
- [ ] Given an agent runs `/flow-run`, when it reads the skill, then the skill
      names the scan and the way to suppress a finding.

## Commands

```bash
npm test
```

## Result
