# Tasks — 28-01

## Status: in-progress

- [x] Read `next` (tiers, 26-07 block), the story/index readers, 16-01's marker reader
- [x] Ledger module: parse, write, ids (TDD)
- [x] Scan: deferred, assumption, roadmap, later, markers (TDD on fixture repos)
- [x] `next` Ideas block + `--json`
- [x] `ideas`, `idea plan|park|kill`
- [x] `docs/rules-and-limits.md` rows, README/skill mention
- [ ] `ai-flow verify --story`

## Human to-do

## Result

`bin/lib/ideas.js` (ledger, scan, ids, commands) reuses `todo.js`'s
`scanMarkdown`/`headingMatches`/`maskSecrets` and the storage's epic listing;
`next` reuses the epics its tiers already read. `ai-flow ideas [scan]`,
`ai-flow idea plan|park|kill`, `ideas.markers` registered in `ai-flow rules`,
three rows moved from Part 2 to Part 1 of `docs/rules-and-limits.md`, the
`/flow-next` skill reports the block (eval prompt added). 17 tests in
`test/ideas.test.js`; 16 fail on the base (the 17th — no marker, no code
search — holds vacuously there).

Field runs (`ideas scan --dry-run`, nothing written):

- **coding-flow** (this worktree): 18 candidates in 0.9 s — 7 deferred (all
  from 26-02 / 26-06: the notify half waiting on 24-02, criteria moved to
  other stories; 2 of them are `## Deferred Criteria` notes restating the
  `[~]` lines — near-duplicates), 7 assumptions (epic 30, not ready — while
  its stories are planned, `next` has a command and shows none), 4 later
  (epic 17's out-of-scope list: refusals, not ideas). No roadmap, no markers.
  `next` here still has commands, so no block. Scan given the epics: 261 ms.
- **bethl** (a `--no-hardlinks` clone at b701c12f): 169 candidates in 3.7 s
  wall — 13 roadmap (all genuine open lines; "Media architecture" is in
  progress, "Module de traduction" duplicates a reworded hand line), 46
  deferred, 110 later. With bethl's markers set (`À venir`, `not yet
  produced`, `Pas encore produit`): +4 markers — 2 true (the two
  notification types, `apps/api/prisma/schema.prisma:1421` and `:1424`), 2
  false (a UI string `<h4 className="sr-only">À venir</h4>` and the `fr.json`
  translation `"comingSoon": "À venir"`). The hand ledger's lines were kept
  and its "Module Agence" line was recognised (not re-added). Shown by `next`
  if nothing ran: three hand-ledger roadmap ideas (`translation-module`,
  `agency-module`, `push-notifications`). Scan given the epics: 1.5 s;
  bethl's `next` itself took 99 s on its tiers (34-02's subject), the Ideas
  block is not computed while a tier has a command.
- **False positives:** "Out of scope" sections are mostly refusals ("Modifying
  application logic (tests only, no refactors)", "API versioning (no breaking
  changes planned)") — about a third of bethl's sampled later items read as
  ideas. They rank fourth, after roadmap, deferred and assumption, so `next`
  does not reach them while those exist; the first `ideas scan` on bethl would
  still write 169 lines (the spec appends every candidate). 28-02's judge is
  where ranking by value belongs.

Verify (one run, 2026-11-26, evidence
`.coding-flow/runs/2026-11-26T00-27-12-227Z-verify.json`): FAILED — the test
command hit the 1200 s timeout after waiting 655 s for a heavy-run slot (machine
load). Two failures were printed before it: `cli-help.test.js` "every
dispatched command is in the usage table" — real, mine: `ideas`/`idea` were
missing from `bin/lib/usage.js`; fixed after the run (usage lines and flag
lists), `cli-help` + `ideas` tests green (23/23); and `mutation.test.js`
"detached grandchild" (a `Permission denied` deleting a probe tree under the
loaded TMPDIR) — passes alone (2/2). Not re-run, per the run's one-verify rule:
the story needs a fresh verify.

### Rollback Notes

Revert the commit: `next` loses its Ideas block and `ai-flow ideas`/`idea`
disappear. A `docs/ideas.md` a project already wrote is its own file and stays;
an `ideas.markers` key left in `config.json` is then ignored.
