# Story 36-04 — The fake gh answers like GitHub

## Status: planned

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

- [ ] Given a PR whose rollup holds a `StatusContext` entry in `ERROR`,
      `FAILURE` or `PENDING`, when the watch reads it, then the PR is red or
      pending, never green.
- [ ] Given a check run concluding `TIMED_OUT`, `ACTION_REQUIRED`,
      `STARTUP_FAILURE` or `CANCELLED`, or with status `QUEUED` or `WAITING`,
      when the watch reads it, then nothing is merged.
- [ ] Given checks green, then one pending, then green again, when the watch
      polls, then the two-green streak restarts at the pending poll, and the
      exact poll count proves it.
- [ ] Given a PR that is MERGED, CLOSED, DIRTY or BLOCKED, when the fake's
      `pr merge` is called, then it fails as GitHub does.

## Commands

```bash
npm test
```

## Result
