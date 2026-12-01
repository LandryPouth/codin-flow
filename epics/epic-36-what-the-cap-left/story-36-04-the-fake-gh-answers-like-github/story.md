# Story 36-04 — The fake gh answers like GitHub

## Status: in-progress

## User Value

29-09's watch-and-merge is proved against a fake `gh`. Wherever the fake answers
more leniently than GitHub, a green test proves less than it seems to. This story
makes the fake as strict as GitHub on the answers the watch reads (29-09,
rounds 3–4).

## Implementation Context

- From 29-09's `story.md`, round 4 items marked `(→ 29-09b)`.
- Likely files: the fake gh under `test/helpers/`, `bin/lib/ship-story.js`
  (`rollupBucket`, `STATUS_BUCKETS` ~168, the green streak ~215),
  `test/ship-story.test.js`.
- Execution mode STANDARD. Scout: no.

## Acceptance Criteria

- [x] Given a PR whose rollup holds a `StatusContext` entry in `ERROR`,
      `FAILURE` or `PENDING`, when the watch reads it, then the PR is red or
      pending, never green.
- [x] Given a check run concluding `TIMED_OUT`, `ACTION_REQUIRED`,
      `STARTUP_FAILURE` or `CANCELLED`, or with status `QUEUED` or `WAITING`,
      when the watch reads it, then nothing is merged.
- [x] Given checks green, then one pending, then green again, when the watch
      polls, then the two-green streak restarts at the pending poll, and the
      exact poll count proves it.
- [x] Given a PR that is MERGED, CLOSED, DIRTY, BLOCKED or BEHIND, when the
      fake's `pr merge` is called, then it answers as GitHub does: a MERGED PR
      gets gh's warning and no second merge; CLOSED, and DIRTY, BLOCKED or
      BEHIND outside `--auto`, are refused.

## Commands

```bash
npm test
```

## Result

Test fidelity only: `bin/lib/ship-story.js` is unchanged. Its `rollupBucket`
already read every shape below on the safe side; what was missing was a fake
able to send them, and tests that send them. No CHANGELOG entry (nothing a
user sees changes).

### What changed in the fake (`test/fixtures/fake-gh`)

- A check in `prChecks`/`prChecksSeq` that has a `__typename` is a raw rollup
  entry and is answered as is: a `StatusContext` (`{ context, state }`) or a
  `CheckRun` with any `status`/`conclusion` GitHub sends. `{ name, bucket }`
  checks are mapped as before, so no existing test changed.
- `pr merge` on a PR already MERGED (`mergedPrs`), with or without `--auto`,
  does what gh does: prints `! Pull request acme/app#7 was already merged` on
  stderr, records no second merge, and exits 0.
- `pr merge` refuses a CLOSED PR (`closedPrs`), with or without `--auto`, in a
  neutral, self-declared fake wording; and, outside `--auto`, a PR whose merge
  state is DIRTY, BLOCKED or BEHIND, with gh's own messages.

### Decisions

- The merge reads the merge state by peeking the next `mergeStateSeq` answer
  (else `mergeState`), never consuming it: only the watch's own
  `mergeStateStatus` read moves the sequence on. This lets a test make a PR
  turn DIRTY between the watch's read and its merge.
- The MERGED exit code was not observed: gh returns early with no error on
  that path, so the fake exits 0.
- The CLOSED wording was not observed: gh has no local check for a closed PR,
  GitHub's API refuses it. The fake's message says it is the fake's
  (`fake gh: … (GitHub's wording not observed)`) rather than imitate gh.
- `--auto` on a DIRTY, BLOCKED or BEHIND PR is not refused: arming on a blocked PR is
  what auto-merge is for, and GitHub's answer for a conflicting PR was not
  observed, so the fake does not claim one.
- An open PR is not required for `pr merge` (no `openPrs` entry needed), as
  before: requiring it would have changed every existing merge test's setup
  without making any of them stricter on what the watch reads.

### Criterion → test (`test/ship-story.test.js`)

1. StatusContext ERROR/FAILURE/PENDING → "watch and merge reads a
   StatusContext in ERROR, FAILURE or PENDING as red or pending, never green"
   (with a SUCCESS control that merges).
2. TIMED_OUT/ACTION_REQUIRED/STARTUP_FAILURE/CANCELLED, QUEUED/WAITING →
   "watch and merge merges nothing on a check run TIMED_OUT, ACTION_REQUIRED,
   STARTUP_FAILURE, CANCELLED, QUEUED or WAITING".
3. Streak restart → "watch and merge restarts the two-green streak at a pending
   poll: merged at the fourth poll, not the third" (same check set throughout,
   so only the pending poll can reset it; `pollsBeforeMerge === 4`). Mutation:
   dropping `else green = null` makes it merge at poll 3 and the test fails.
4. Fake merge answers → "the fake gh pr merge answers as GitHub does on a
   MERGED, CLOSED, DIRTY, BLOCKED or BEHIND PR, and merges a clean open one"
   (also: MERGED with or without `--auto` and a second merge of a merged PR
   warn on stderr, exit 0 and record no second merge; `--auto` refused on
   CLOSED; BEHIND refused without `--auto`, armed with it),
   and end to end "watch and merge reports GitHub refusing a PR that turned
   DIRTY between its read and the merge".

Runs: `test/ship-story.test.js` 52/52; `protect`, `ship-before-deploy`,
`release-script`, `doctor-recovery` 67/67; `complexity`, `layering`,
`rules-registry` 54/54; `check-lock-exit-reachability` OK.

## Review findings

### Round 1 — PASS (lens: is the fake faithful to GitHub, do the tests prove the watch?)

Shapes and enums match GitHub's GraphQL schema; 11/11 `rollupBucket` mutations killed; the DIRTY/BLOCKED messages match gh 2.106.0's strings. Fix before land, then a focused confirmation:

- [x] **P2 — an already-merged PR: the fake refuses, gh warns and exits 0** (`fake-gh:130`, test near `ship-story.test.js:1150`): gh prints `! Pull request <repo>#<n> was already merged` and returns early (exit code not observed — say so). Fix: stderr warning, exit 0, no second merge recorded; test and criterion 4 follow.
- [x] **P3 — the CLOSED message is invented** (`fake-gh:131`): gh has no local check; neutral wording, marked unverified in Decisions.
- [x] **P3 — BEHIND is let through without `--auto`** (`fake-gh:133-136`): gh refuses with `the head branch is not up to date with the base branch`; add it.

Round 1 fixes, per test (`test/ship-story.test.js`):

- The fake-merge test (renamed "… answers as GitHub does on a MERGED, CLOSED,
  DIRTY, BLOCKED or BEHIND PR …"): MERGED left the refusal list. It now asserts
  exit 0, `! Pull request acme/app#7 was already merged` on stderr and
  `mergedPrs` unchanged, with and without `--auto`; the second merge of a
  freshly merged PR asserts the same instead of a refusal (aligned with gh,
  per P2). CLOSED matches the new neutral wording (P3). BEHIND without
  `--auto` is refused with gh's exact message, and armed with `--auto` (P3).
  "Nothing recorded as merged" now holds for every refusal.
- No other test changed.

Runs after the fixes: `test/ship-story.test.js` 52/52; `protect`,
`ship-before-deploy` 51/51; `layering`, `complexity` 16/16.

### Confirmation of a12a02b — CONFIRMED

All three fixed; messages match gh 2.106.0's strings; only the MERGED expectations moved (to gh's real behaviour), and "nothing recorded as merged" now covers every refusal. A merge racing an already-merged PR logs "merged into base" / "merge enabled" — true or benign, unchanged (P3, accepted).
