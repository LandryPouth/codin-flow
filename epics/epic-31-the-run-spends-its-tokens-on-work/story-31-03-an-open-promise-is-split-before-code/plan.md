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
