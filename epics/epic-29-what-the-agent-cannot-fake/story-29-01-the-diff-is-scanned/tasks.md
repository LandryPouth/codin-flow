# Tasks — 29-01

## Status: in-progress

- [x] Read `diff-scope.js`, `coverage-gate.js` (contrary signals, markers), the interim `proof-scan.mjs`
- [x] `bin/lib/scan.js`: the four rules and import resolution (TDD on fixture repos)
- [x] `ai-flow scan` command, `--json`, exit codes
- [x] verify: scan on the diff under proof, evidence field, `scan-finding` contrary signal
- [x] `config.json` `scan.*`, `docs/rules-and-limits.md` rows, README
- [ ] `ai-flow verify --story`

## Human to-do

## Result

- `bin/lib/scan.js` (rules, diff, config, command, verify hook) and
  `bin/lib/scan-imports.js` (lexer, import extraction, resolution), both core.
  `ai-flow scan [--changed|--staged|--diff <range>] [--json] [--explain <rule>]`,
  exit 0/1/2/3. `verify` records `scan` in the evidence and adds the contrary
  signal `scan-finding` (`coverage-gate.js`); `harness-report.js` lists each
  finding and suppression (`Scan: …`) and says `scan not examined`.
  Config: `scan.rules.<id>`, `scan.exclude` (registry + `docs/rules-and-limits.md`
  rows moved from Part 2 to Part 1), README row, CHANGELOG.
- Tests: `test/scan.test.js` (18), all red on HEAD (no `scan` command), green
  after. `test/layering.test.js` lists the two new core modules.
- **Measured on this repository** (machine load 14–24, four agents):
  `scan` (this story's diff, 12 files) 0 findings, 0.97 s; `--diff HEAD~5..HEAD`
  (13 files) 0, 2.05 s; `--diff HEAD~400..HEAD` (241 files) 16 findings, 7.3 s —
  all 16 `import.broken_relative_path` in `evals/benchmark/tasks/*/accept.spec.js`,
  acceptance specs copied into a seeded task project before they run: true by
  location, false in use. A project silences that with `scan.exclude`; this
  repository does not set it (declaring `scan` makes every proof stale).
  Before D4, `evals/recovery/fixture/` added 2 more (`express`, `../db`).
- **Measured on a bethl clone** (`git clone --no-hardlinks`, no dependencies
  installed): `--diff HEAD~5..HEAD` (5 commits with merges, 1 017 files changed,
  556 scanned) 1 finding, 2.5 s; `--diff develop~60..develop` (1 448 scanned,
  1 533 added `@/` imports) 1 finding, 7.5 s. The finding both times:
  `scripts/design-system-pdf.mjs:23 import.phantom_dependency @playwright/test`
  — the one the interim prototype found. Doubt: that `require` comes from
  `createRequire(packages/e2e-tests/package.json)`, where the package IS
  declared, so it runs; the root `package.json` does not declare it. Kept as the
  plan expected it.
  False positives seen and removed: 4 × `import { X } from "express"` in
  `apps/api` (type use, `@types/express` declared; D1); 0 `@/` false positives.
  First timings were 16 s / 41 s: one `git show` per file and an O(n²) regex in
  the lexer; batched (`git cat-file --batch`) and fixed (D8).
- **Verify (one run, 2026-11-25T23-39-48-418Z): FAILED** on one test,
  `test/security-core-risk.test.js` — `scan.js` and `scan-imports.js` are now
  required by `evidence.js` (security core) and were not high-risk paths here.
  Fixed after the run: both added to `.coding-flow/harness.json`
  `highRiskPaths` (see `## Policy Change`); the test passes alone. The other ✖
  in the log is a `todo` test (19-08 follow-up), not a failure. Consequence: this
  story's diff now scores **high** — STRICT, review required. Re-verify pending.
- Not done: the eval as a recorded bethl diff (D5: private repository; a
  synthetic replay test instead).

## Policy Change

`.coding-flow/harness.json` `highRiskPaths` gains `bin/lib/scan.js` and
`bin/lib/scan-imports.js`: `evidence.js` now requires them, and a scan finding
can lower a verdict (`scan-finding`), so they decide a proof like the rest of
the security core (`test/security-core-risk.test.js`, story 13-10).

Review round 1: `.coding-flow/config.json` gains `scan.exclude:
["evals/benchmark/tasks/*/accept.spec.js"]` — the benchmark's acceptance specs
import the files each task asks the agent to write, so they resolve to nothing
here by design (16 `import.broken_relative_path` over the last 400 commits).
The policy fingerprint changes with it. The exclude is whole-file: every rule
is off in those specs, not only `import.broken_relative_path` — a placeholder
throw or a focused test added there is not reported either (`scan.rules` is
per rule for the whole project, there is no per-file rule switch).

### Rollback Notes

Revert the story's commit: `scan` disappears, verify evidence loses `scan`, and
`scan-finding` is no longer a contrary signal. Without a revert, a project turns
a noisy rule off with `scan.rules.<id>: "off"` or leaves paths out with
`scan.exclude` in `.coding-flow/config.json`.
