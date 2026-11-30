# Story 36-03 — The scan is quiet on ordinary code

## Status: in-progress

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

- [x] Given a test double under `test/` (a project `testGlobs` match) that throws
      "not implemented", when the diff is scanned, then there is no finding; and
      given a Mocha `test/pay.js` with `it.only(`, then there is a `test.only`
      finding.
- [x] Given `throw new Error("Cannot restore a stub that was never wrapped")`,
      when the diff is scanned, then there is no finding. `"stub"`, `"stubbed"`
      and `"stub: …"` still are findings.
- [x] Given an ignore comment on the line above a multi-line import's first
      line, when the diff is scanned, then the finding is suppressed.
- [x] Given `*.generated.ts`, a first line `// @generated`, `.min.mjs` or
      `.min.cjs`, when the diff is scanned, then the file is skipped.
- [x] Given a JSX comment suppression `{/* ai-flow-scan-ignore … -- reason */}`,
      when the suppression is recorded, then its reason is `reason`.
- [x] Given an ignore comment naming an unknown rule, when the diff is scanned,
      then the finding says so.
- [x] Given a suppressed finding in a verify, when evidence is written, then it
      is in `evidence.scan.suppressed` and on the `Scan:` line (a verify-level
      test).
- [x] Given an agent runs `/flow-run`, when it reads the skill, then the skill
      names the scan and the way to suppress a finding.

## Commands

```bash
npm test
```

## Result

### Criterion → test (`test/scan.test.js`)

1. testGlobs → `36-03: a test double under test/ that throws "not implemented" is quiet; a Mocha test/pay.js with it.only( is found` (a placeholder in `src/` still fires).
2. stub → `36-03: "Cannot restore a stub…" is quiet; "stub", "stubbed" and "stub: …" are still findings`.
3. multi-line import → `36-03: an ignore comment above a multi-line import's first line suppresses its finding; one elsewhere does not`.
4. generated → `36-03: *.generated.ts, a // @generated first line, .min.mjs and .min.cjs are skipped; the same code elsewhere is found`.
5. JSX reason → `36-03: a JSX comment suppression records the reason without its closing */}` (an unsuppressed `import()` in another `.tsx` still fires).
6. unknown rule → `36-03: an ignore comment naming an unknown rule leaves the finding, which says so` (the same comment with the right id still suppresses).
7. verify-level → `36-03 verify: a suppressed finding is in evidence.scan.suppressed and on the Scan: line` (strict project: the verify is green, the suppression is in the `--json` output, in the written `runs/*-verify.json`, and printed). Passes at the base too: it pins behaviour 29-01 had but never tested.
8. skill → `36-03: the flow-run skill (template and generated copy) names ai-flow scan and the suppression with a reason`; eval case in `evals/cases/flow-run.json` ("verify flagged a placeholder in the code I just wrote, fix it or suppress the false positive with a reason" routes to `flow-run`).

Round 1 (`36-03 r1:` tests, each failing on the round-0 code): an added `@generated` header on an existing file → strict NOT PROVEN with the placeholder and phantom findings (P1); new files skipped as generated listed in `skipped`, the evidence, the `Scan:` line and `scan --json` (P1/P2); a rename `src/pay.ts` → `src/pay.generated.ts` scans its changed lines (P2); `testGlobs` widened to `src/**` with `--policy-change` → still NOT PROVEN (P2); `testGlobs` narrowed to `[]` → `it.only` in `test/pay.js` still found through the base globs (P2); `src/spec/`, `src/e2e/`, nested `test/` placeholders found, root `tests/` quiet, `.only` in `src/e2e/` found (P2); six "stub" messages plus `Stub.` found, three mid-sentence/`Stubs`/`stubborn` quiet (P2). Every round-0 quiet case stays quiet (tests 1–6 unchanged and green).

Round 2 (`36-03 r2:` tests): lines deleted above a base `// @generated` comment → the file is scanned (changed, `--diff main..HEAD`, `--diff main...HEAD`, `--staged`), and a regenerated header (`v1` → `v2`) is skipped and listed (P3); no harness at the base and `testGlobs: []` in the tree → `it.only` in `test/pay.js` found through the default globs (P3; it passes on the round-1 code, which already behaved so — it kills the mutation `defaultTestGlobs()` → `[]`); "stub server started", "Stub not found", "Unknown stub", "Invalid pay stub", "stub.restore is not a function" quiet, the eleven labelled stubs found (P3); `scanForVerify(root)` run from another directory reads the base `testGlobs` of `root` (P3). Three of the four fail on the round-1 code (in a throwaway copy); every round 0 and round 1 test is unchanged and green.

Tests 1–6 were run against the base's `bin/lib/scan.js` and `scan-imports.js` (in a throwaway copy): all six fail there.

### Decisions

- **Two meanings of "test file" (round 1).** For `test.only` (wider is safer): the name regex (`.test.`, `.spec.`, `.cy.`, `__tests__/`…) or the harness `testGlobs` — in `verify` the base's as well as the tree's (`readBaseHarness`, the defaults when the base declares none), so a diff cannot narrow them. Round 2: `readBaseHarness(base, root)` reads the harness of the project `scanForVerify` is given (other callers keep the command's project by default). For a placeholder (wider is blinder): the name regex or the project's root `test/`/`tests/` only, never `testGlobs` — their defaults (`**/spec/**`, `**/e2e/**`, `**/test/**`) reach `src/spec/openapi.ts`, and a diff could widen them to `src/**` with one `--policy-change` sentence. A nested `packages/api/test/helpers.ts` double is a finding: suppress it with a reason (a limit in `docs/rules-and-limits.md`).
- **`stub` rule (round 1, narrowed in round 2):** `stub`/`stubbed` as a label, case-insensitive: the first word followed by `:`, `-`, `.`/`!` (then a space or the end), the end, or `out`/`implementation` (`"stub"`, `"stub: pay"`, `"stub - fill later"`, `"stubbed out"`, `"stub implementation"`, `"Stub."`); or the last word after `a`, `is a`, `method` or `TODO` (`"This is a stub"`, `"method stub."`, `"TODO stub"`). A noun in a sentence is quiet: `"Cannot restore a stub that was never wrapped"`, `"stub server started"`, `"Stub not found"`, `"Unknown stub"`, `"Invalid pay stub"`, `"stub.restore is not a function"`, `"Stubs …"`, `"stubborn"`. "not implemented" / "unimplemented" still count anywhere in the message.
- **`@generated` header:** only the first line, as a `//`, `/*`, `/**` or ` *` comment (`// not @generated` does not count: the tag must open the comment). Round 1: honoured only when the diff did not add line 1 to a file the base had. Round 2: honoured when the file is new in the diff (untracked, or `new file mode`), or when the base's first line — of the old path, for a rename — was already a `@generated` header (`readBase`: the merge base or HEAD for `--changed`, HEAD for `--staged`, `A` of `A..B`, the merge base of `A...B`). Deleting the lines above a base `@generated` comment no longer skips the file, and a regenerated header (`v1` → `v2` on line 1) no longer makes it scanned. A file skipped this way is not counted in `scanned`. Other markers (`DO NOT EDIT`) are left to `scan.exclude`.
- **Generated by name:** `*.generated.<js/ts ext>` and `.min.{js,mjs,cjs}` join `SKIPPED`. Round 1: a rename from a scanned path into a skipped name (`pay.ts` → `pay.generated.ts`) is still scanned on the lines it changed (not widened to the whole file: the old lines were scanned when added).
- **Skipped is named (round 1):** every file the diff adds to and the scan skips as generated (by name, or by header) is listed in `skipped: [{ file, reason }]` — in `scan --json`, the summary line (`N skipped as generated`), `evidence.scan.skipped` and a `Scan: <file> skipped — <reason>` line. It is not a contrary signal: a real generated file must not fail a strict verify, but a hidden one is now visible to the reviewer.
- **Multi-line import:** the finding stays on the closing `} from "x"` line (where the specifier is); the suppression is looked for on that line, the line above it, the statement's first line and the line above that. The first line is found by walking up the masked lines to `import`/`export`, stopping at a `;` (the previous statement) or after 500 lines.
- **Unknown rule:** the rule id in an ignore comment now reads `[\w.-]+`, so a typo like `test-only` is read as an id. An unknown id is named in the message of the unsuppressed finding next to it, with the list of rules; it is not a finding of its own (that would need a fifth rule id, which `scan.rules` validates against). An ignore comment with an unknown id and no finding next to it stays silent.
- **JSX comment:** the ignore regex accepts a trailing `*/` followed by `}`.
- **Skill:** one bullet in `/flow-run`'s verify section: what `Scan:` lines are, `ai-flow scan`, `--explain`, and `// ai-flow-scan-ignore <rule> -- <reason>` for a false positive only.


## Review findings

### Round 1 — FAIL (lens: does quieter mean blind?)

Multi-line import walk-up sound; existing tests untouched; new behaviour pinned (3 mutations killed). Bypasses no test covers:

- [x] **P1 — an added `// @generated` header hides a real file** (`scan.js:341-342`): an existing `src/pay.ts` gets the header plus a placeholder and a phantom import → strict verify green, no finding, no suppression, not even counted. Fix: honour the header only when the diff did not add it (file new in the diff, or line 1 not among `added`); otherwise scan normally or record a suppression `@generated header added`. Test: existing file + added header, strict → finding.
- [x] **P2 — renaming into `*.generated.ts` hides it the same way** (`scan.js:29`): a file new in the diff or renamed from a scanned path into a skipped name is scanned, or at least listed as `skipped` in the evidence.
- [x] **P2 — `testGlobs` read from the working tree only** (`scan.js:419-421`): `src/**` plus a one-sentence `--policy-change` hides placeholders; contradicts "base risk key, the stricter wins" (`coverage-gate.js:825`). Fix: in verify, a file counts as a test for placeholders only if base and tree globs both match; for `test.only` either may.
- [x] **P2 — the default `testGlobs` hide placeholders with no harness change** (`**/spec/**`, `**/e2e/**`, `**/test/**`…): `src/spec/openapi.ts` → 0 findings. Fix: widen by `testGlobs` for `test.only` only; for placeholders keep the name regex (or root `test/`, `tests/`).
- [x] **P2 — `stub` narrowed too far** (`scan.js:66`): 6 of 8 common messages missed ("stub implementation", "This is a stub", "TODO stub", "stub - fill later", "method stub", "stubbed out"). Fix: also `stub`/`stubbed` as first word, or last word (optionally after `is a`) before `.`/`!`; keep "Cannot restore a stub that was never wrapped" quiet; add the cases.
- [x] **P3 — no eval case covers the new skill bullet** (`evals/cases/flow-run.json`): add one where a scan finding is fixed or suppressed with a reason.

### Round 2 — PASS (lens: is the fix sound, is the story still quiet?)

Round 1 bypasses retried with variants (rename + header, back-and-forth renames, imported generated file, broken base harness): all caught or listed in `skipped`; on four real projects' long ranges, develop and the branch give the same findings; 8 of 9 mutations killed. P3s to fix, then a focused confirmation:

- [x] **P3 — the header check reads line 1, not the base**: deleting lines above a base `// @generated` comment brings it to line 1 without adding it. Fix: for a file that is not new, honour the header only if the base's line 1 already matched (`git show <base>:<path>`); this also scans a regenerated header's changed lines no more.
- [x] **P3 — the default-globs fallback is untested** (`scanForVerify` ~482): verify test with no base harness, tree `testGlobs: []`, `it.only` in `test/pay.js` still found.
- [x] **P3 — the stub first/last-word rule is noisy** ("stub server started", "Stub not found", "Unknown stub", "Invalid pay stub"…): last word only after `is a|a|method|TODO`, first word only as `stub(bed)` followed by `:`/`-`/`.`/`!`/end or `out|implementation`; keep the six round 1 misses caught; add the noisy cases as quiet.
- [x] **P3 — `scanForVerify`'s `root` is unused by `readBaseHarness`** (reads `context.cwd`): pass the root through.

### Confirmation of a02aaf7 — CONFIRMED

The base reader is right in every diff mode and fails closed (a base read error scans the file). A placeholder added inside a file already generated at the base is hidden but listed in `skipped` and documented (accepted). Residual P3, accepted: header + many new lines + rename reads as a new file, skipped and listed. Stub rule: round 1's messages and the labelled forms caught, 11 more ordinary messages quiet.
