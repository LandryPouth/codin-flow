# Epic 19 — The judge holds

## Goal

`verify` is a judge an unattended loop can trust: a red names the tests that
failed and why the run stopped; a failure that is noise is told apart from a
real one without ever turning red into green silently; heavy runs queue
instead of killing each other; a long run does not hold an agent hostage;
mechanical failures are fixed before they are judged; the project's slower
tiers run when the risk asks for them; and in a driven run the agent cannot
make the judge pass by editing the tests it is judged by.

## Why

- **A quarter to a third of the reds are noise.** 27 of 115 red trees on bethl
  (23 %) and 17 of 52 on ai-learn (33 %) went green with no change. bethl
  39-02 again on 2026-11-12: red on a `@workspace/clips` timing test the epic
  never touched. Each costs 3–9 minutes and an agent turn hunting a cause that
  does not exist (DOGFOODING 2026-11-12, high).
- **A red says `Failed: @workspace/clips#test`**, not which test. The agent
  reads a 300 KB evidence file or reruns.
- **Runs die of the machine, not the code.** bethl lost 12 of ~37 verifies on
  epics 37–38 to the agent tool's 590 s timeout, memory kills (exit 143) and
  code changed mid-run; WSL has 14 GB and a `next dev` takes 5.5.
- **Lint is 38 % of bethl's failing commands** (49 of 130 red runs), almost all
  mechanical.
- **The slow tier is outside the judge.** bethl's `test:integration` is not in
  `verify`; STRICT stories ran it by hand, or not.
- **Agents game visible tests.** ImpossibleBench: up to 54 % cheating when a
  test contradicts the spec; making tests read-only blocks edits at no
  performance cost; more retries raise cheating (research report). The factory
  (epic 20) is the first time no human watches the agent between two verifies.

## Scope

**In scope**

- Failure extraction for the runners the projects use (node:test, jest,
  vitest, turbo-prefixed output) and the stop cause (exit code, signal,
  timeout, OOM 137/143).
- A flaky ledger and a bounded same-tree retry, both visible in evidence.
- A machine-wide queue for heavy verifies, gated on free memory.
- `verify --detach` / `--wait`.
- `validation.fix` pre-steps.
- Declared tiers, and which tiers a risk level requires.
- Test protection by the guard during driven runs, and the escape-hatch rule
  in `/flow-run`.

**Out of scope**

- Quarantining a test automatically (a proposal for the maintainer, epic 23).
- Any change to the coverage gate's thresholds.
- Browser automation; the `browser` tier is a declared checklist the agent
  fills, judged by its presence. Epic 25 makes it run.

## Backbone

`Backbone: a red names its tests → noise is told apart → runs queue for the machine → a long run detaches → fixers run first → the risk picks the tiers → tests are protected when nobody watches`

### Story dependency tree

```text
s1
└── s2

s3
├── s4
├── s12
│   └── s14
├── s13
├── s15
└── s16

s5
└── s6

s7
```

s2 needs s1's parsed test names to recognise the same test failing then
passing. s4's detached job goes through s3's queue; s12 learns its limits from s3's measures and adds the agent budget to s3's slots. s13 makes the guard steer heavy commands into s3's slot and runs one proof per tree; s14 adds the two lanes (worker caps, `ai-flow test`), load attribution and the queue ETA on s3's slots and s12's reserve. s15 orders s3's queue with an optional favorite project; s16 starts a heavy run's declared servers (35-02's `ai-flow serve`) only once s3 grants the slot. s6 extends the
`validation` config shape s5 adds. s7 is the guard and `/flow-run` only.

## Stories

1. [story-19-01-a-red-names-its-tests](story-19-01-a-red-names-its-tests/spec.md) *(STANDARD — walking skeleton: parsed failures and stop cause in evidence, the terminal and the journal)*
2. [story-19-02-noise-is-told-apart](story-19-02-noise-is-told-apart/spec.md) *(STRICT — touches the path to a verdict)*
3. [story-19-03-one-heavy-verify-per-machine](story-19-03-one-heavy-verify-per-machine/spec.md) *(STANDARD — re-planned 2026-11-30: start on the machine's room, not a fixed count; `ai-flow heavy`, `ai-flow machine`, fair queue, every heavy run measured)*
4. [story-19-04-a-long-verify-detaches](story-19-04-a-long-verify-detaches/spec.md) *(STANDARD)*
5. [story-19-05-fixers-run-before-the-checks](story-19-05-fixers-run-before-the-checks/spec.md) *(STANDARD)*
6. [story-19-06-the-risk-picks-the-tiers](story-19-06-the-risk-picks-the-tiers/spec.md) *(STRICT — changes which commands prove a story)*
7. [story-19-07-tests-are-read-only-when-nobody-watches](story-19-07-tests-are-read-only-when-nobody-watches/spec.md) *(STRICT — guard)*
8. [story-19-08-a-reformatted-test-is-not-a-stronger-test](story-19-08-a-reformatted-test-is-not-a-stronger-test/spec.md) *(STANDARD — added 2026-11-23 from 19-05's reviews: a neutral test edit no longer earns the coverage gate)*
9. [story-19-09-a-failed-review-is-cleared-by-a-review](story-19-09-a-failed-review-is-cleared-by-a-review/story.md) *(STANDARD — added 2026-11-24 at the maintainer's request: after a FAIL, a pass needs a new review round; STRICT needs two)*
10. [story-19-10-the-fixers-test-holds-under-load](story-19-10-the-fixers-test-holds-under-load/story.md) *(QUICK — added 2026-11-25: the 19-05 fixers test failed under load; cause: the throwaway index copy lost git's racy-clean re-read)*
11. [story-19-11-one-tree-is-proved-once](story-19-11-one-tree-is-proved-once/story.md) *(STANDARD — added 2026-11-25 from the unattended run: land skips its re-verify on a fast-forward to the proved tree; flow-run stops running the suite before verify)*
12. [story-19-12-the-machine-learns-its-limits](story-19-12-the-machine-learns-its-limits/spec.md) *(STANDARD — added 2026-11-30 at the maintainer's request: limits learned from 19-03's measures, a reserve for the user, one agent budget shared by every run on the machine)*
13. [story-19-13-heavy-work-goes-through-the-slot-once](story-19-13-heavy-work-goes-through-the-slot-once/spec.md) *(STRICT — added 2026-12-01 from a load of 11–14 with the slot empty: the guard steers heavy commands into `ai-flow heavy` and refuses Jest's `-- <file>` form; one proof per tree, a superseded queued verify dropped. After 19-03)*
14. [story-19-14-light-runs-share-heavy-runs-wait-in-sight](story-19-14-light-runs-share-heavy-runs-wait-in-sight/spec.md) *(STANDARD — added 2026-12-01: heavy and light lanes with worker caps, `ai-flow test <files…>`, `ai-flow machine` attributes the load per project and worktree, queue position and ETA. After 19-03 and 19-12)*
15. [story-19-15-a-favorite-project-goes-first-in-turn](story-19-15-a-favorite-project-goes-first-in-turn/spec.md) *(STANDARD — added 2026-12-01, maintainer-accepted vault proposal `heavy-favorite-project`: an optional favorite project, weighted (2 slots in a row), never exclusive (a 20-min wait wins), set by the human. After 19-03)*
16. [story-19-16-no-server-idles-while-its-run-waits](story-19-16-no-server-idles-while-its-run-waits/spec.md) *(STANDARD — added 2026-12-01, maintainer-accepted vault proposal `no-idle-servers-while-queued`: `ai-flow heavy --serve` starts declared servers once the slot is granted and stops them after; `ai-flow machine` flags an idle one. After 19-03; uses 35-02)*

### Follow-ups

- **Weakening markers counted outside strings and comments** (from 19-08,
  re-scoped after its review round 4). Markers are still counted on raw diff
  lines, so a test title losing its `should` reads as an assertion removed (a
  false weakening, never a false strength). A fix must read whole files, not
  diff-hunk fragments: 19-08's lexer on fragments left a template or block
  comment open and hid removed assertions. Owner: a new story in this epic;
  `test/weakened-tests.test.js` keeps it as a `todo`.
- **A test file moved without staging is reported removed** (from 19-08, new
  series round 1). An unstaged `mv` reads as a deletion plus an untracked
  file, as it always has; 19-08 pairs them only to read the new file's
  strength. Treating it as a move would loosen the weakening signal, so it
  needs its own story and a differential test against the old gate.
- **A project inside a test-glob folder reads its behaviour as tests**
  (pre-existing, found in 19-08's series 2 round 3, true at efede92 too). In
  a project below the repository top inside `e2e/` or `cypress/` (any folder
  a default test glob matches), committed and staged files are named from the
  top, so every one matches `**/e2e/**`: a high-risk change plus a reformat
  reads "no behavior file changed" and passes. Fix: classify with
  project-relative names (or match globs against them); needs its own story
  and a differential test.

## Decisions

- **A retry is a second observation, never an override.** A command that fails
  then passes on the same tree (same treeToken, same untracked digest) is
  recorded with both attempts and the failing test names; the verdict line says
  `green after retry`, the journal counts it, and the ledger remembers the
  test. Default: one retry of the failed command only, in driven runs; zero in
  interactive runs unless configured. A red that is red twice is red.
- **The ledger informs, it never excuses.** A known-flaky test failing again is
  labelled as such and flagged when it lies outside the story's diff; it still
  fails the run when it fails twice. Quarantine is a maintainer decision.
- **The queue is a lock file under the user's cache dir plus a free-memory
  check**, no daemon (entry 2). A waiting verify prints why and how long it
  has waited; the wait is recorded.
- **Fixers may change files.** Their changes are listed in the evidence and
  left in the tree for the agent or driver to commit; a fixer that fails is a
  red like any other command.
- **STRICT requires the `integration` tier when one is declared.** A project
  that declares none gets a one-line notice, not a failure.
- **Test protection is mechanical first, prose second.** In a driven run the
  guard refuses edits and deletions of test files that exist at the diff base
  unless the story's `## Test Exemption` names the file; new test files stay
  free. `/flow-run` gains the escape hatch: a test that contradicts the
  acceptance criteria makes the story `blocked` with the contradiction written
  down, never "made to pass".

## Readiness

`ready`. Assumptions (defaults, open to veto): retry count 1 in driven runs and
0 interactive; free-memory threshold 3 GB, configurable in `harness.json`;
heavy = any verify whose commands include a test command.
