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
- [x] Given a PR that is MERGED, CLOSED, DIRTY or BLOCKED, when the fake's
      `pr merge` is called, then it fails as GitHub does.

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
- `pr merge` refuses, with `gh`'s own messages, a PR already MERGED
  (`mergedPrs`) or CLOSED (`closedPrs`), with or without `--auto`; and,
  outside `--auto`, a PR whose merge state is DIRTY or BLOCKED.

### Decisions

- The merge reads the merge state by peeking the next `mergeStateSeq` answer
  (else `mergeState`), never consuming it: only the watch's own
  `mergeStateStatus` read moves the sequence on. This lets a test make a PR
  turn DIRTY between the watch's read and its merge.
- `--auto` on a DIRTY or BLOCKED PR is not refused: arming on a blocked PR is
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
4. Fake merge refusals → "the fake gh pr merge fails as GitHub does on a
   MERGED, CLOSED, DIRTY or BLOCKED PR, and merges a clean open one" (also: a
   second merge of a merged PR is refused, `--auto` refused on MERGED/CLOSED),
   and end to end "watch and merge reports GitHub refusing a PR that turned
   DIRTY between its read and the merge".

Runs: `test/ship-story.test.js` 52/52; `protect`, `ship-before-deploy`,
`release-script`, `doctor-recovery` 67/67; `complexity`, `layering`,
`rules-registry` 54/54; `check-lock-exit-reachability` OK.

## Review findings

### Round 1 — PASS (lens: is the fake faithful to GitHub, do the tests prove the watch?)

Shapes and enums match GitHub's GraphQL schema; 11/11 `rollupBucket` mutations killed; the DIRTY/BLOCKED messages match gh 2.106.0's strings. Fix before land, then a focused confirmation:

- [ ] **P2 — an already-merged PR: the fake refuses, gh warns and exits 0** (`fake-gh:130`, test near `ship-story.test.js:1150`): gh prints `! Pull request <repo>#<n> was already merged` and returns early (exit code not observed — say so). Fix: stderr warning, exit 0, no second merge recorded; test and criterion 4 follow.
- [ ] **P3 — the CLOSED message is invented** (`fake-gh:131`): gh has no local check; neutral wording, marked unverified in Decisions.
- [ ] **P3 — BEHIND is let through without `--auto`** (`fake-gh:133-136`): gh refuses with `the head branch is not up to date with the base branch`; add it.
