# Story 39-02 — The epic index follows the merges

Execution mode: STANDARD (writes a tracked file in every checkout).

## Why

binah-shelf, 2026-12-01: `epics/INDEX.md` goes stale in the main checkout each
time a story from another branch merges (each PR carries its branch's view of
the live section, so two merged PRs leave neither view whole), and
`ai-flow upgrade` copied that stale INDEX into the upgrade commit.

Anchors: `bin/lib/epic-index.js` (`renderLiveSection`, `withLiveSection`),
`bin/lib/archive.js` `indexFreshness` (~401), `doctor.js` `checkEpicIndex`
(~667), the `upgrade` command, `bin/lib/ship.js`.

## Acceptance criteria

- [ ] Given a stale live section, when `ai-flow upgrade` runs, then the
      INDEX it leaves is the one rendered from the epics on disk (as
      `archive --refresh` would), never the stale one; a hand-written INDEX
      (no markers) is still never touched; `--dry-run` says it would refresh.
- [ ] Given `ai-flow ship` on a story branch whose live section is stale
      against that branch's epics, then it refreshes INDEX in a commit of its
      own before pushing, so the PR carries a true index.
- [ ] Given two story branches each with a fresh INDEX, merged one after the
      other into the base, then a conflict or a stale result in INDEX is
      resolved by re-rendering it: `ai-flow doctor --fix` on the merged base
      writes the section from the epics on disk, and `status` names the fix in
      one line while it is stale (the doctor warning `epic_index_stale` stays).
- [ ] Given a fresh INDEX, then none of the above writes anything (idempotent).

## Out of scope

- Moving the live section out of git, or a merge driver.

## Commands

```
npm test
```

## Result
