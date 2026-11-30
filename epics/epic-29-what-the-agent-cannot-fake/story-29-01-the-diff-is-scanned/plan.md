# Plan — 29-01 The diff is scanned

## Implementation Context

- Mode: STANDARD. Scout: no.
- Likely files: new `bin/lib/scan.js` (rules, import resolution, report),
  `bin/ai-flow.js` / `bin/lib/commands.js` (command and help),
  `bin/lib/harness.js` and `bin/lib/coverage-gate.js` (verify: run the scan on
  the diff under proof, contrary signal `scan-finding`, evidence field),
  `bin/lib/config.js` (`scan.*` defaults and validation),
  `docs/rules-and-limits.md`, README command table.
- Reuse: `diff-scope.js` (added lines, untracked files), `diff-base.js`,
  `coverage-gate.js` `SKIP_MARKERS`/`ASSERTION_MARKERS`, `report`'s redaction.
- Reference implementation: `~/.claude/workflows/lib/proof-scan.mjs`
  (interim, run by `epic-run` since 2026-11-14). Its JSONC reader is
  string-aware for a reason: a tsconfig `"@/*"` key is not a comment.
- Avoid: a parser dependency (zero runtime deps), scanning unchanged lines.

## Technical notes

- Import resolution order: relative → builtins (`node:` too) → tsconfig
  `paths` prefixes and `baseUrl` top-level entries (following relative
  `extends`) → declared dependencies (nearest `package.json`, root) →
  workspace package names (`git ls-files '*package.json'`) → `@types/<name>`
  for `import type` → installed (`node_modules/<name>` walking up) → else
  phantom.
- Four rules, all defects, no severity ladder; exit codes 0/1/2/3.
- Determinism: same tree, same findings, same order (file, line).

## Decisions

- **D1 — `@types/<name>` clears any import in a TypeScript file**, not only
  `import type`. Measured on bethl: `import { Request } from "express"` (type use
  only, `@types/express` declared, `express` reached through
  `@nestjs/platform-express`) gave 4 false positives; TypeScript erases such an
  import. Cost: a value import of an undeclared package with declared types is
  missed.
- **D2 — a lexer blanks strings, template literals, comments and regex
  literals** before any rule reads a line. Without it this repository's own tests
  (fixtures written as strings: `'it.only(…)'`, `` `import x from "y"` ``) would be
  findings on every story that touches a test.
- **D3 — a specifier that cannot be an npm package name is never a phantom**
  (`@/x`, `~/x`, `#x`, `virtual:x`): it is an alias by construction. tsconfig
  `paths` still matter for aliases that look like package names (`@app/x`).
- **D4 — `fixture/`, `fixtures/`, `__fixtures__/` are skipped**, next to
  `dist/`, `generated/`…: measured here, every finding over 400 commits was a
  deliberately broken eval fixture.
- **D5 — the bethl replay is a synthetic test, not a recorded diff.** bethl is a
  private repository; its diff does not belong in this one. `test/scan.test.js`
  rebuilds the two shapes that mattered (the root script's `@playwright/test`,
  `@/` aliases in a workspace app) and the measurement is in tasks.md.
- **D6 — the scan runs on every verify that is not refused** (red suite too), and
  its findings join the contrary signals only on a green suite, like the others.
- **D7 — the evidence field is `scan: { findings, suppressed }` or
  `scan: { notExamined }`**; the policy fingerprint gains `scan` only when the
  project declares it, so no existing proof goes stale.
- **D8 — `--staged` and `--diff` read the new side from git** (`git cat-file
  --batch`, one spawn: one `git show` per file cost 7 s of 16 s on 556 files) but
  resolve imports against the working tree.
- **D9 — a tree that is not a git repository reports `Scan: not examined — not a
  git repository`**, and the summary counts it among the warnings. The spec says
  a scan that cannot run is `not examined`, never clean; nothing was scanned, so
  silence would be a false pass. `test/security-commands.test.js` (non-git
  fixture) now accepts other warnings around `1 security command not examined`
  but still fails if that warning disappears.
- **D10 — a rename from a path the scan skips counts whole.** `parseDiff` reads
  `rename from`/`rename to` (a pure rename has no `+++` line); when the old path
  would not have been scanned (extension, `SKIPPED`, `scan.exclude`, harness
  `ignoredPaths`), every line of the new file is added, like an untracked file.
  A code-to-code rename still counts only the lines it changed.
- **D11 — a code file git calls binary is read whole, not `--text`.** `--text`
  would also pour every image of the diff into the 256 MB buffer; `Binary files
  … and b/<code file> differ` marks the file, and the scan reads its new content
  and counts every line (stronger than `notExamined`, which would fail every
  STRICT verify of such a file for good).
- **D12 — an added or changed symlink with a code name is not examined.** Its
  diff line is the target path, while reading it follows the link, so skipping
  would let `src/pay.ts -> real.txt` carry unscanned code (Node loads it).
  The scan throws like an unreadable file: exit 3, verify `notExamined`.
- **D13 — `evidence.scan.base`** is the merge base read, or
  `HEAD (no diff base resolved)`; the `Scan:` line prints it on every verdict
  that has a scan. `canStandIn` refuses a non-refused proof with no `scan`.

## Test plan

- Unit, fixture repos: each rule fires on an added line and not on a base
  line; suppression with and without a reason; tsconfig with `/*` in strings;
  `baseUrl`; workspace package; `import type` with `@types`; installed but
  undeclared (silent); renamed file; untracked file.
- Verify integration: strict project → NOT PROVEN with `scan-finding`;
  default project → listed, verdict unchanged; scan tool error → `not
  examined`.
- Eval: the bethl range `develop~60..develop` replayed as a fixture
  (recorded diff), expecting the `@playwright/test` phantom and no `@/`
  false positive.

## Acceptance Traceability

| # | Criterion | Proof |
|---|---|---|
| 1 | added not-implemented throw → one finding, exit 1 | `test/scan.test.js::an added not-implemented throw is one finding at its line, exit 1` |
| 2 | same line at the merge base → nothing, exit 0 | `test/scan.test.js::the same throw already at the merge base and untouched is not reported, exit 0` |
| 3 | phantom reported; installed but undeclared silent | `test/scan.test.js::an import of a package declared nowhere and installed nowhere is a phantom; installed but undeclared is silent` |
| 4 | tsconfig `paths` alias silent; `/*` in strings parses | `test/scan.test.js::a tsconfig paths alias clears the import, and a tsconfig whose strings hold /* still parses` |
| 5 | suppression with reason listed; without, finding stays | `test/scan.test.js::a suppression with a reason hides the finding and is listed; without a reason the finding stays` |
| 6 | strict → NOT PROVEN `scan-finding`; default → unchanged, listed | `test/scan.test.js::verify: strict project → NOT PROVEN with scan-finding naming file and line`; `test/scan.test.js::verify: default project → verdict unchanged, the finding listed and in the evidence` |
| 7 | `--json` holds `findings` and `suppressed` | `test/scan.test.js::--json parses and holds findings and suppressed` |

## Commands

```
npm test
npm run lint
```

## Review findings

### Round 1 — FAIL (what `ai-flow scan` claims vs what it does, on real code)

- [x] P1 bin/lib/scan.js:59 (`ONLY`) — lookbehind `(?<![\w.$])` drops Playwright's `test.describe.only(` (the rule and rules-and-limits.md:97 claim ".only( on describe"); misses `it.only.each(…)`/`test.only.each`; `*.cy.ts` not a test file — fix: allow a `test.`/`it.` prefix before `describe.only`, allow `.only.each`, add `.cy.` to `TEST`; a test each. — fixed: `ONLY` takes an optional `test.`/`it.` prefix and `.only.each`; `TEST` reads `.cy.`; test `test.only: Playwright …`.
- [x] P1 coverage-gate.js `contraryFailures` + evidence.js:306 `canStandIn` — a scan that cannot run (crash, bad `scan` config) gives `scan: { notExamined }` and verify says PROVEN under `mode: strict` (security scanners in the same state give `ok: !strict`); such a proof replays because `canStandIn` checks `results` only — fix: in an enforced run a `scan-not-examined` failure; `canStandIn` false when `evidence.scan.notExamined`; tests. — fixed: `scan-not-examined` failure in an enforced run (warning `scanNotExamined` otherwise); `canStandIn` false on `evidence.scan.notExamined`; two verify tests.
- [x] P2 `--staged`/`--diff` resolve imports against the working tree (`--staged` exits 0 for `import "./helper"` with helper.ts untracked) — documented; verify uses `--changed`; keep stated, or read the index/commit for those modes. — kept stated: resolving against the index/commit means a blob-aware resolver, not small; rules-and-limits now says what passes because of it.
- [x] P2 bethl `scripts/design-system-pdf.mjs:23` (`createRequire(packages/e2e-tests/package.json)`, `@playwright/test` declared there) is a false positive, reported as a finding — name `createRequire` in the limits; suppression is the remedy. — fixed: `createRequire` named in the limits and in `--explain`.
- [x] P2 not caught and not stated: `throw Error("not implemented")` (no `new`), `throw new NotImplementedError()`, a diff line beginning `++ ` read as a `+++` header (`parseDiff`) — catch the first two (cheap) and fix `parseDiff`; tests. — fixed: `throw` without `new`, a thrown `NotImplemented…` class, and `+++ ` read as a header only before a file's first hunk; two tests.
- [x] P2 this repo: 16 `broken_relative_path` warnings in `evals/benchmark/tasks/*/accept.spec.js` — add `scan.exclude` support and exclude them here (policy fingerprint changes: say so in `## Policy Change`). — fixed: `scan.exclude` already existed; this repo's config.json excludes `evals/benchmark/tasks/*/accept.spec.js` (`scan --diff HEAD~400..HEAD`: 16 → 0); `## Policy Change` in tasks.md says so.

Held: scoped/subpath packages, `export *`/`export {}`, `require`, dynamic `import()`, `import type`, multi-line import, builtins with/without `node:`, pnpm workspace names, templates with `${}`; Policy Change justified; scan in try/catch never breaks verify (~21 s on 1,446 files); M1–M9 each fail a test.

### Round 2 — PASS from the reviewer; one P2 raised to P1 by the orchestrator (STRICT: a verify must not pass on unscanned content)

- [x] P1 (raised) bin/lib/scan.js:148 — an untracked code file the scan cannot read is skipped silently ("no finding in 0 file(s)", exit 0, verify records a clean scan) — fix: a read error is `notExamined`, not `continue`; test with a chmod 000 untracked file (skip on Windows/root).
- [x] P2 `ONLY` misses `test.describe.parallel.only(`, `test.describe.serial.only(`, `` it.only.each`table` `` — accept a `(parallel|serial).` segment and a backtick after `.each`; tests.
- [x] P2 `PLACEHOLDER_CLASS` flags real HTTP 501 errors (`NotImplementedException("x")`, `HttpNotImplementedError()`) — name it in docs/rules-and-limits.md.
- [x] P2 `.coding-flow/config.json` exclude hides every rule in `accept.spec.js`, not only broken relative paths — say so in tasks.md `## Policy Change`.

Held: a broken `scan` config → strict NOT PROVEN (`scan-not-examined` + `policy-changed`), standard exits 0 and says so; an unexamined proof is not replayed; `scan.exclude` `**`/`src/**` raise `policy-changed` (scan in the fingerprint); every claimed catch caught, near-misses not flagged; docs rows true; 8 mutations each fail one test.

### Round 3 — FAIL (fresh reviewer, lens: what counts as proved)

- [x] P1 bin/lib/scan.js:94 `parseDiff` — a rename from a path the scan skips (`src/pay.txt` → `src/pay.ts`, `fixtures/` → `src/`, an excluded or ignored path) carries the whole file in unread: STRICT PROVEN with a clean scan — fix: read `rename from <old>`; when the old path was not scanned, count every line of the new file as added; tests for both; docs row on renames. — fixed (D10): `rename from` read; tests for `src/pay.txt` and `fixtures/pay.ts` → `src/pay.ts` (scan finding, STRICT NOT PROVEN) and a code→code rename that stays at its changed lines.
- [x] P1 bin/lib/scan.js `DIFF_ARGS` — a tracked code file git calls binary (a NUL in a string) never reaches the scan: clean scan — fix: `--text`, or a `Binary files … differ` code file is `notExamined`; test. — fixed (D11): a binary code file is read whole; test with a NUL in a string literal.
- [x] P2 no base resolves → only the working tree is scanned and `evidence.scan` records no base — fix: store `base` in `evidence.scan` and print it on the `Scan:` line. — fixed (D13): `scan.base` in the evidence, `Scan: … on the diff since <base>`; test.
- [x] P3 an added symlink is read as its target with only line 1 as added — treat a symlink as not examined (or skip and document). — fixed (D12): not examined (tracked and untracked); test.
- [x] P3 bin/lib/evidence.js:310 `canStandIn` — a green proof with no `scan` field can stand in — refuse when `!evidence.scan` on a non-refused run. — fixed: test deletes `scan` from the evidence, no replay.

Held: 90763b1 test change is faithful (mutations caught); scan config in the fingerprint; `scan.exclude` widening raises policy-changed; land skips the scan like the other signals; deletions and merges correct.

### Round 4 — PASS (fresh reviewer, lens: false positives and noise on real repositories, the user's way out)

No P0/P1. `scan` clean on this worktree's own diff; `test/scan.test.js` 32/32; every acceptance criterion maps to a test in `test/scan.test.js`. P2/P3 left for a follow-up story (see the decision below):

- P2 `bin/lib/scan.js:27` `TEST` ignores the harness `testGlobs` (a fake under `test/` that throws "not implemented" is a finding; a Mocha `test/pay.js` with `it.only(` is missed).
- P2 `scan.js:64` `stub` anywhere in a thrown message counts (`"Cannot restore a stub…"`).
- P2 `scan-imports.js:102` a multi-line import cannot be suppressed from above its first line.
- P2 `scan.js:28` generated files outside `generated/` (`*.generated.ts`, `@generated` header, `.min.mjs`/`.min.cjs`) are scanned — the spec said "generated files skipped".
- P3 a JSX-comment suppression records `lazy chunk */}` as its reason; an unknown rule id in an ignore comment fails silently; verify-level suppression has no test; the flow-run skill does not mention the scan.

### Orchestrator decision after round 4 (cap reached) — narrow the claim

Rounds 3 (FAIL) and 4 (PASS) are not two consecutive clean rounds, and four is the cap. The claim is narrowed to what round 4 confirmed rather than iterated: the spec now says generated code is skipped by folder (`generated/`, `__generated__/`) and `.min.js` only, and `docs/rules-and-limits.md` names each round 4 P2/P3 as a limit of the heuristic with `scan.exclude` or a suppression as the way out. Every finding round 4 raised is a false positive or a miss under a defect rule, never a tree treated as proved when it was not. The P2/P3 fixes are a follow-up story (29-01b: test files by `testGlobs`, `stub` only as the whole message, suppression above a multi-line import, generated by name, JSX-comment reasons, unknown-rule hint, verify-level suppression test).

### CI fix (PR #74, windows-latest) — `scan.exclude` escaped through an 8.3 short name

The project root (`RUNNER~1`) and git's top (long name) were mapped with plain `fs.realpathSync`, which keeps short names, so `vendor/b.ts` became `../../runneradmin/.../vendor/b.ts` and no exclude glob matched. `scanDiff` now maps through `canonicalPath` (`realpathSync.native`); `test/scan.test.js` reproduces it on every platform with a linked spelling and a stubbed `fs.realpathSync`.
