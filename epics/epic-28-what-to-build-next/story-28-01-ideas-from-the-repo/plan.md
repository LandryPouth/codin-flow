# Plan — 28-01 Ideas from the repo

## Implementation Context

- Mode: STANDARD. Scout: no — `next`'s tier code and 26-07's block are the
  edit points.
- Likely files: the `next` command and its renderer under `bin/lib/`, the
  story/epic readers used by `status`/`verify` (deferred criteria,
  `Assumption (unconfirmed)` from 16-01), a new `ideas` module (ledger parse
  and write, scan, ids), CLI wiring for `ideas` / `idea`, `config.json`
  schema (`ideas.markers`), docs (`docs/rules-and-limits.md`, the `next`
  skill/README).
- Zero runtime dependencies (feature-freeze exception rules apply).

## Technical notes

- Reuse the 26-07 reader of epic indexes and story files; do not parse
  Markdown twice.
- The id hashes the normalized source (`kind` + path + item text, lowercased,
  whitespace collapsed), 6 characters.
- `next` must stay fast: the scan reads Markdown only, plus a bounded
  `git grep` for markers (skipped when `ideas.markers` is empty).

## Decisions

- **Review round 1 fixes.** A CRLF ledger is split on `\r?\n` and written
  back with its own line ending. A `killed:` line is changed (plan, park, or a
  new kill) only with `idea … --force`: the reason is the user's. An id on
  several ledger lines is refused by `idea` ("appears N times"), flagged
  `duplicate id` by `ideas` (`duplicate: true` in `--json`) and not shown by
  `next` until the user gives each line its own id — changing every line would
  guess which one the user meant. `ideas scan` takes the lock only when it has
  something to write. `ideas scan --json` is refused. The 12-character prefix
  match stays and is documented: a new idea whose wording starts with a line
  already in the ledger (killed included) is not added — a longer roadmap item
  under a killed short one is read as the same idea, the safe side for a kill.
- **`next` never writes.** It shows the ledger's `proposed` ideas plus the
  candidates the scan would add, computed in memory; only `ideas scan` and
  `idea plan|park|kill` write `docs/ideas.md`. A `next` that dirtied the tree
  would change what `ship` and the tiers read. `idea plan <id>` accepts an id
  `next` showed that is not in the ledger yet (it is appended with its status).
- **`planned`, not `planned → <epic>`.** When `idea plan` runs, the epic does
  not exist yet (`/flow-plan` writes it). The parser reads any status text, so a
  hand-written `planned → epics/…` is kept and read as `planned`.
- **Ids are 6 hex characters of sha1(kind, file, item text)**, normalized
  (lowercase, whitespace collapsed); the line number is in `source:` only, so an
  edit above the item keeps the id. An assumption's file is its epic path (the
  same line in a story and in `## Readiness` is one idea).
- **A hand-kept ledger is first-class** (bethl's, written by the epic-run
  workflow, has slug ids, `## sections` and extra fields such as `— plan: …`):
  any `- [status] … — id: <id>` line is read and kept byte for byte; `idea
  park|plan|kill` rewrites only the text inside its brackets. A candidate whose
  normalized wording starts like an existing line (12 characters at least) is
  not added (the hand line already names it). Its kinds rank with the scan kind
  they mean (`criterion` → deferred, `out-of-scope` → later, `code`/`comment` →
  marker); other kinds (`user`, `repo-observed`) rank last.
- **Stale** applies only to lines the scan wrote (a scan kind and a 6-hex id)
  whose id the scan no longer finds; a hand-written line is never stale.
- **Sizes:** a roadmap line is `epic`, everything else `story` — no model to
  judge better; 28-02's judge may.
- **"Landed" epic** = at least one story and every story finished (done,
  verified, stale) — what the storage reads, archived epics excluded (they left
  the checkout). A bold line (`**Out of scope**`) counts as a heading: this
  repository's and many epic templates write it that way.
- **Markers:** `git grep -F` on tracked files, at most 50 lines; skipped:
  `testGlobs`, Markdown (prose has its own readers), generated/vendored/
  minified/lock files, and the workflow's own files (`epics/`, `.coding-flow/`
  — the marker list itself lives in `config.json` and matched itself in the
  first run — `.claude/`, `.opencode/`).
- **Kill reason** is positional (`idea kill <id> "<reason>"`, as the spec
  writes it), one line without brackets (it lives inside them).

- **Review round 2 fixes.** The tool replaces a status only when it is a bare
  `proposed`, `planned` or `parked` (or an empty `[ ]`): any other text inside
  the brackets — `killed: <reason>`, `parked: until Q3 budget`, `wip`, a
  hand-written `planned → epics/…` — is the user's, refused without `--force`
  (exit 1, the current status printed). A scanned item's ` — <field>: ` is
  written ` - <field>: ` (what and why), and the id is the line's last ` — id: `
  field, so item text can never pass for a field. `what` is clipped on code
  points. Each ledger line keeps its own line ending (a new line takes CRLF when
  the ledger has any), and appended lines go after the last non-blank line, so
  the user's trailing blank lines stay — preserving was preferred over
  documenting. `idea` resolves its id before taking the lock. A scan that finds
  nothing and has no ledger says so (`No idea found; docs/ideas.md not created.`).

## Test plan

- Unit: ledger round-trip, id stability, ordering, status parsing.
- Fixture repos: scan idempotence, killed never re-added, markers outside
  tests only, `next` silent while work exists, three-line cap, `--json`.

## Acceptance Traceability

- 1 → `test/ideas.test.js::the scan writes one proposed line per signal, each with its source and id`
- 2 → `test/ideas.test.js::a second scan leaves the ledger byte for byte unchanged` (and `an id follows the source, not the line number or the ledger wording`)
- 3 → `test/ideas.test.js::a killed idea is never re-added and never shown by next`
- 4 → `test/ideas.test.js::a story with a command to run means no Ideas block`
- 5 → `test/ideas.test.js::with nothing to run, next prints three ideas, roadmap first, and the plan command` (and `next orders ideas roadmap, then deferred, then assumption`)
- 6 → `test/ideas.test.js::kill without a reason exits non-zero and changes nothing`
- 7 → `test/ideas.test.js::a declared marker in code is an idea at its file:line; the same text in a test is not`
- 8 → `test/ideas.test.js::next --json lists the ideas it shows with id, what, size and source`
- Edge cases → `ideas lists every idea with its status, and a vanished source as stale`, `the scan creates docs/ when missing, and --dry-run writes nothing`, `a hand-written ledger is kept: …`, `later items of a landed epic are ideas; …`, `idea plan marks it planned and prints the /flow-plan prompt with its source`, `idea park parks it; an unknown id is refused`

## Commands

```
npm test
npm run lint
```

## Verify gate (orchestrator, 2026-11-26)

- [ ] verify NOT PROVEN on function size only (commands green): `bin/lib/next.js:164` `rankQueue` 89 lines > 80 (evidence .coding-flow/runs/2026-11-26T00-50-25-512Z-verify.json) — extract the ideas step out of `rankQueue`, behaviour unchanged; then one verify. Review round 1 follows.

## Review

### Round 1 — FAIL (fresh reviewer, 2026-11-29)

- [x] P1 bin/lib/ideas.js:281/:242 — a CRLF ledger (Windows, `core.autocrlf=true`) parses as empty: a re-scan duplicates ideas (criterion 2) and a `[killed: …]` line comes back as proposed (criterion 3) — fix: split on `/\r?\n/` (or strip `\r`), write back with the file's own line ending, CRLF test.
- [x] P2 bin/lib/ideas.js:461 — `idea plan|park` on a killed idea overwrites the user's kill reason silently — fix: refuse to change a `killed:` line without `--force`, print the current status.
- [x] P2 bin/lib/ideas.js:454 vs :356 — duplicate ids: only the first line changes, the second still shows in `next` — fix: change every line with the id, or refuse with "id appears N times"; `ideas` flags duplicates.
- [x] P3 bin/lib/ideas.js:317/:396 — `ideas scan` with nothing to add creates `.coding-flow/` in a non-git dir — take the lock only when writing.
- [x] P3 bin/lib/ideas.js:299 — 12-char prefix match against killed lines hides a new longer roadmap item — compare against non-killed entries or full normalized text, or document.
- [x] P3 spec.md says `planned → <epic path>`, code writes `planned` — align the spec (or note deferred).
- [x] P3 bin/lib/ideas.js:486 — `ideas scan --json` accepted and ignored — refuse or emit JSON.
- [x] P3 bin/lib/next.js:335 — Ideas block hidden when the queue only holds `command: null` items — state it in spec/docs.

### Round 2 — PASS (fresh reviewer, lens: the user's own text and --force); P2s fixed before landing

- [x] P2 bin/ideas.js:254 — an item whose text contains ` — id: ` is re-added on every scan (`parseLine` takes the first match): breaks criterion 2 — anchor on the last field and/or escape the separator in `formatLine`; test.
- [x] P2 bin/ideas.js:466-476/:491 — any hand-written status other than `killed` (`[parked: until Q3 budget]`, `[wip]`) is replaced without `--force` — refuse unless the status is a bare `proposed`/`planned`/`parked`; docs ledger row.
- [x] P3 bin/ideas.js:54 `clip` cuts by UTF-16 unit (split emoji → U+FFFD) — slice on code points.
- [x] P3 bin/ideas.js:341 a status change rewrites every line with the detected EOL (mixed file) — keep each line's ending, or document.
- [x] P3 bin/ideas.js:334 an append drops the user's trailing blank lines — keep them, or document.
- [x] P3 bin/ideas.js:496 a refused `idea plan nope` outside git creates `.coding-flow/` — resolve the entry before the lock.
- [x] P3 bin/ideas.js:411 "docs/ideas.md already holds everything" when the file does not exist — say "No idea found; docs/ideas.md not created."
- [x] P3 bin/lib/usage.js:15 usage suggests `scan --json` and `ideas --dry-run` — `ai-flow ideas [--json]` / `ai-flow ideas scan [--dry-run]`.
