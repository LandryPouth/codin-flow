# Epic 36 — What the cap left

## Goal

The review cap closed three STRICT stories by narrowing their claim: 19-11, 29-01
and 29-09. What it left out is listed in those stories' `## Review findings`.
This epic ships those items, plus two defects the same wave hit in the tool's own
checks. Each one is a known gap with a reviewer's scenario behind it, not a new
idea.

Follow-up of epics 19 and 29, which are both past their story cap. Planned by the
orchestrator of the unattended run on 2026-11-29, after the maintainer asked:
"tu proposes de faire une story pour un problème rencontré, vas y".

## Scope

- In: the round-4 and confirmation leftovers of 19-11, 29-01 and 29-09; the
  function-size heuristic misreading a regex inside a template literal (29-04,
  2026-11-29); tests that fail under load and pass alone; a timed-out verify that leaves its suite running (seen 3 times on 2026-11-29).
- Out: any widening of what 19-11, 29-01 or 29-09 claim beyond the items listed.

Backbone: a proof is read → a function is measured → the diff is scanned → a PR
is watched → the suite that proves all of it holds under load.

The stories touch disjoint files (audit/worktree, complexity, scan, fake gh and
ship-story, test timing), so they can run in parallel.

## Stories

1. [story-36-01-a-proof-check-that-cannot-read-fails-closed](story-36-01-a-proof-check-that-cannot-read-fails-closed/story.md) — 19-11's leftovers *(STRICT — what counts as proved)*
2. [story-36-02-a-regex-does-not-stretch-a-function](story-36-02-a-regex-does-not-stretch-a-function/story.md) — the brace counter skips regex literals *(STANDARD)*
3. [story-36-03-the-scan-is-quiet-on-ordinary-code](story-36-03-the-scan-is-quiet-on-ordinary-code/story.md) — 29-01's round-4 false positives and misses *(STANDARD)*
4. [story-36-04-the-fake-gh-answers-like-github](story-36-04-the-fake-gh-answers-like-github/story.md) — 29-09's leftovers *(STANDARD — test fidelity)*
5. [story-36-05-the-suite-holds-under-load](story-36-05-the-suite-holds-under-load/story.md) — no test depends on the machine's speed *(STANDARD)*
6. [story-36-06-a-timed-out-verify-leaves-nothing-running](story-36-06-a-timed-out-verify-leaves-nothing-running/story.md) — a timed-out command's children are killed on POSIX too *(STRICT — kills processes)*
7. [story-36-07-a-tag-push-tests-nothing-new](story-36-07-a-tag-push-tests-nothing-new/story.md) — a tag-only push on a commit already on a remote branch skips the suite *(QUICK)*

## Readiness

ready — every item comes with a reviewer's file:line and scenario.
