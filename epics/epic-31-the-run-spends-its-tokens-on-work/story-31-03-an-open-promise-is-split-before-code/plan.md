# Plan — 31-03 An open promise is split before code

## Implementation Context

- Likely files:
  - `bin/lib/doctor.js` or the epic and story checks it calls;
  - a new `bin/lib/open-promise.js` (pure: text and risk in, findings out);
  - `templates/.claude/skills/flow-plan/`, `evals/cases/flow-plan.json`;
  - `docs/rules-and-limits.md` for `plan.openPromisePatterns`;
  - CHANGELOG.
- Search anchors: `checkEpicFiles`, the risk reading of a story (`Risk:` and
  the mode in the plan), and the config registry from 26-06.
- Execution mode: STANDARD. Scout pre-step: no.
- Avoid: the guard; verify.

## Decisions

- D1: a calibration on the run's own history is part of done (criterion 4).
  A heuristic that is not measured is not claimed.
- D2: it warns only on STRICT stories. STANDARD stories rarely ran long, and a
  warning on every "never" would be noise.
- D3: STRICT is read three ways: the plan's `Execution mode`, the epic index
  entry, or a backticked path in the story that matches `highRiskPaths` (and not
  `nonBehaviorGlobs`). Three of the five long stories (19-05, 19-08, 26-06) were
  written STANDARD and ran as STRICT because their diff touched high-risk files
  (risk comes from the diff). Reading the written mode only would have caught 2
  of 5, under criterion 4.
- D4: the window is in content words (articles and prepositions not counted):
  the class noun up to 3 after the quantifier, or right before it. A wider or
  symmetric window caught "A test checks that every registry key" (a false
  match on 26-06); a narrower one missed "every segment of a compound command"
  (29-03).
- D5: the patterns live in `config.json` as three lists,
  `plan.openPromisePatterns.quantifiers`, `.classes` and `.bounds`, registered
  in the rules registry, so `ai-flow rules` shows them and the doc test keeps
  `docs/rules-and-limits.md` equal to them. A bound phrase may hold `<sha>`.
- D6: one warning per story (the first promise, `+N more`), and only unfinished
  stories: a finished story is past planning. On this repository's own backlog
  it warns on 18 planned STRICT stories; that is the signal, not noise to tune
  away here.

- D7 (round 1): a named false positive silences a story: a `## Decisions` line
  starting `open-promise:` with a reason. The planner can then tick the
  flow-plan checkbox truthfully, and the reason is in the story for the
  reviewer to judge. A line with no reason does not silence.
- D8 (round 1): a bare `no` (and `aucun`/`aucune`) opens a promise only in a
  clause that says what gets through (`allowed`, `can`, `may`, `pass`,
  `gets through`, `reach`, `autorisé`, `peut`, `passe`…) — the spec's own
  `no … can`. Dropping `no` outright would have broken criterion 1 ("no
  command built to evade the guard is allowed"); this restriction keeps it and
  every existing test unchanged. The list is a constant, not config: it is the
  shape of the word, not a project's vocabulary.

## Test Plan

Unit tests on the pure function: the wording, code spans, French, the risk
level. One `doctor` test on a `mktemp -d` project. A calibration script under
`scripts/` reads each long story's spec at its first commit
(`git log --diff-filter=A`) and prints the counts. It is not run by
`npm test`.

## Acceptance Traceability

| Criterion | Proof |
|---|---|
| STRICT + "no command built to evade the guard is allowed", no bound → warns, quotes, two shapes | `test/open-promise.test.js` "doctor warns on a STRICT story with an open promise, quotes it and proposes the two shapes" |
| same with "never weaker than 3c90919 on `test/fixtures/x.json`" → quiet | `test/open-promise.test.js` "doctor is quiet when the promise names a base and a corpus, or the story is STANDARD"; "only a STRICT story without a bound has promises" |
| STANDARD with the same wording → quiet | same doctor test (story-01-02-standard); "STRICT comes from the plan, the epic index, or a planned high-risk path" |
| ≥4 of 5 long, ≤2 of the 1–2-round stories | `node scripts/calibrate-open-promise.js`: 4/5 and 1/6 (recorded in tasks.md `## Result`) |
| `flow-plan` paragraph, `plugin sync`, eval case | `templates/.claude/skills/flow-plan/SKILL.md` (Planning Heuristics + Verification), `skills/flow-plan/SKILL.md` synced, `evals/cases/flow-plan.json` new positive prompt on the split |
| Edge: code span or quoted example not read | "a code span or a quoted example is not read" |
| Edge: French specs | "a French spec is read with the French defaults" |

## Commands

```bash
npm test
node scripts/calibrate-open-promise.js
```

## Review findings

### Round 1 — FAIL (independent review of e8af97a)

Checked: the five criteria and both edge cases are met and each has a behavioural test
(`test/open-promise.test.js`, 12/12 green). The calibration reproduces exactly: 4/5
long (26-06 quiet) and 1/6 short (19-10). `doctor` exits 0 with the warning on a full
install, on a `--minimal` install and under `--strict`. A `config.json` override
replaces the defaults, and `ai-flow rules` shows its source. The skill was edited in
`templates/`, `plugin check` is in sync, the eval prompt was added, and the
rules-registry, layering and skill-evals tests are green. No runtime dependency was
added, no function exceeds 80 lines and no test was weakened.

- [x] 1. should-fix bin/lib/open-promise.js:30 — `MODES` makes `Execution` optional and is matched on spec+plan joined (spec first), so it does not read "the plan's `Execution mode`" as D3 says. Any `mode: strict` in prose wins. A STANDARD plan whose spec says "under harness mode: strict" is reported as "its plan says STRICT" (it warns, and gives the wrong reason). A STRICT plan whose spec says "in mode: standard" is read as not STRICT and is silently skipped (verified with a probe; specs 18-06, 20-01 and 29-01 in this repo hold `mode: strict` prose) — fix: match `Execution mode` only, as `story-brief.js:165` does, and read it from the plan file (or `story.md`) rather than from the spec. Add a test that covers both directions.
- [x] 2. should-fix templates/.claude/skills/flow-plan/SKILL.md:390 — the new verification checkbox asks for "no `open_promise` left unanswered: each one is bounded, split, or a false positive you can name". A false positive has nowhere to be named that `doctor` reads, so the warning stays and the planner cannot tick the box truthfully. This matters because of the backlog: on this repo's 18 warnings, my reading finds ~4 real open-input promises (29-04 "every form", 19-03 "any command", 24-05, 33-02). Most of the other 14 are bounded postconditions or conditions: "then no other file changed" (22-09), "no file change … → timeout" (20-03), "holds no command output" (18-01), "changed a source file and no test" (30-03), "never copy a tracked file over" (20-02). The bare `no` quantifier causes 8 of the 18. The calibration (1/6 false positives) does not describe this backlog precision. D6 accepts the count, but the skill should not demand an answer that cannot be recorded — fix: either (a) let a named false positive silence the story, e.g. an `open-promise: not open — <reason>` line in plan.md `## Decisions` (and test it), or (b) reword the checkbox so the false positive is named in `## Decisions` while the warning is expected to remain. In both cases, record the backlog precision (18 warnings, about N real) in tasks.md `## Result` and in the Limits cell of `docs/rules-and-limits.md`.
- [x] 3. nit bin/lib/doctor.js:626 — `indexLine` is the first index line that contains the slug, anywhere in `index.md` (Intent prose, Readiness), not the `## Stories` entry. A prose mention placed earlier hides the entry's `*(STRICT)*`. The same pattern is in story-brief.js:168 (out of scope) — fix: take the line that links `[<slug>](`.
- [x] 4. nit bin/lib/open-promise.js:119 — `highRiskFilesNamed` counts every backticked path in spec and plan, including those under "Avoid:" and `## Out of Scope`. For example, a plan that says "Avoid: `bin/lib/guard.js`" makes the story STRICT — fix: skip the Avoid line and the Out of Scope section, or accept it and add it to the documented limits.
- [x] 5. nit bin/lib/open-promise.js:88 — the reported pair is the first quantifier that has a noun in its window, not the closest pair. "prints no output for any input" is reported as `"no" … "input"`, and "then all tests pass" (a common STRICT criterion) fires — fix: prefer the nearest noun, and consider `all` + `test` + `pass` as a known false positive in the limits.
- [x] 6. nit test/open-promise.test.js:159 — the doctor tests cover only a full `init`. `collectMinimalReport` calls `checkOpenPromises` too, and I verified it by hand on `init --minimal`, but no test covers it — fix: one `init --minimal` case in the existing doctor test.

#### Fixes

- 1. `MODES` matches `Execution mode` only, read from `plan` (`plan.md`, or
  `story.md`), passed explicitly by doctor and the calibration script
  (`storyOpenPromises({ plan })`, default the last file). Tests both
  directions: STANDARD plan + spec prose "harness mode: strict" is not STRICT;
  STRICT plan + spec prose "mode: standard" warns.
- 2. (a) D7: `- open-promise: <reason>` under `## Decisions` silences the story
  (`namedFalsePositive`; unit and doctor tests; SKILL.md checkbox and paragraph,
  `plugin sync`, docs row, CHANGELOG). (b) D8: bare `no`/`aucun`/`aucune`
  needs a permission word in its clause. Calibration 4/5 long (unchanged),
  0/6 short (was 1/6: 19-10's "No test was weakened" is quiet). This repo's
  backlog: 13 warnings (was 18); the 7 bare-`no` ones, all results, are gone;
  20-03 and 24-02 still fire on another promise ("never … command", "any …
  path"); the 4 real ones the review named (19-03, 24-05, 29-04, 33-02) still
  fire. Precision about 4/13 (was 4/18). Recorded in tasks.md and
  docs/rules-and-limits.md.
- 3. `indexEntryLine(index, slug)` takes the line that links `[<slug>](`, used
  by doctor and the calibration script (story-brief.js:168 left as is, out of
  scope). Tested.
- 4. `plannedText` drops what follows `Avoid:` on a line and the
  `## Out of Scope` section before reading high-risk paths. Tested.
- 5. The closest quantifier–noun pair is reported ("no output for any input" →
  "any" … "input"). `all tests pass` is listed as a known false positive in
  the limits. Tested.
- 6. `init --minimal` doctor test added.
- No existing test was changed or weakened.

### Round 2 — PASS (independent review of cceac58)

Checked: the six round-1 findings are fixed, and five of them have a test that
fails on the old code (mode read from the plan in both directions, bare `no`
results, closest pair, `## Decisions` silence including a reason-less line and a
line outside the section, Avoid/Out of Scope, index entry line). The sixth, the
`--minimal` test, adds coverage for behaviour that already worked. The named
tests pass (open-promise, layering, rules-registry, complexity: 74/74). The
calibration reproduces: 4/5 long (26-06 quiet) and 0/6 short. `doctor` on this
repo gives 13 `open_promise` warnings, and the four real ones named in round 1
(19-03, 24-05, 29-04, 33-02) still fire. `plugin check` is in sync.
D8 is sound and keeps criterion 1 ("no command built to evade the guard is
allowed" fires on `allowed`). On the five long stories' first commits, the old
and new code report the same promises: D8 drops nothing real there, because all
of them fire on `never`/`every`/`any`, not on a bare `no`. A multi-line
`open-promise:` decision still silences the story. No new defect was found in
the story diff.

- [ ] 1. nit bin/lib/open-promise.js:40 — `PERMISSION` has no verb for "is run/executed" or "escapes", so close paraphrases of the spec's own promise are quiet: "No command built to evade the guard runs." and "No write to a protected file escapes the guard." both give no promise (probed). None of the real cases is affected — fix: add `runs?|escapes?|bypass\p{L}*` to the list, or name the shape in the Limits cell of `docs/rules-and-limits.md` next to the permission words.
