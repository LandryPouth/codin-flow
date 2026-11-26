# Story 31-04 — A finished story leaves the checkout

## Why

`ai-flow archive` (epic 17) removes a whole epic only once every story is
finished and merged. Epics are long-lived: on 2026-11-25 this repository had
14 finished stories (~190 KB of story files) inside epics that still hold
open stories (19: 4/11, 26: 5/9, 29: …). Agents grep and read through them on
every run. The maintainer asked on 2026-11-25 that archiving reach done
stories, not only finished epics.

## Design

The epic stays; its finished stories leave, under the same gate and the same
record as an epic archive:

- **Gate, per story:** state done, verified or stale; no linked worktree;
  the story directory identical on the default branch.
- **What happens:** the story directory is `git rm`-ed (staged, not committed,
  as for an epic); the epic's `index.md` keeps the numbered line, rewritten as
  archived with a link to its `epics/INDEX.md` entry, so numbering and the
  dependency tree still read; `epics/INDEX.md` records, under the epic, each
  archived story's proof state as it stood (never upgraded), the default
  branch's commit and the `git checkout <sha> -- <dir>` that brings it back.
- **Numbers stay reserved:** duplicate-numbering checks and the next story
  number read archived stories from `epics/INDEX.md`.
- **The epic's later archive absorbs** its archived stories' entries.

## Acceptance Criteria

- [x] Given an epic with 2 finished-and-merged stories and 1 planned one, when
      `ai-flow archive --stories <epic>` runs, then the 2 story directories are
      staged for deletion, the planned one is untouched, the epic's `index.md`
      lists the 2 as archived with a link, and `epics/INDEX.md` holds their
      proof state, commit and restore command.
- [x] Given a finished story with a linked worktree, or whose directory differs
      from the default branch, then it is refused with the reason and the
      others still proceed.
- [x] Given `--dry-run`, then nothing is written or staged, and the plan is
      printed.
- [x] Given archived stories, then `status` shows them as an "archived (N)"
      count on their epic, `doctor` reports no broken story link and no
      duplicate numbering, and a new story of that epic does not reuse an
      archived number.
- [x] Given the restore command from `epics/INDEX.md`, when run, then the
      story's files come back byte-identical.
- [x] Given the epic later finished, when `ai-flow archive <epic>` runs, then
      its index entry includes the stories archived earlier, once.
- [x] **Dependents (maintainer, 2026-11-25: "les stories qui dépendent d'une
      autre déjà sortie").** Given an epic whose dependency tree has `s2` and
      `s3` hanging off `s1`, with `s1` archived and `s2`, `s3` planned, then
      `status`, `next`, `worktree plan` and the autoland chain treat `s1` as
      finished (never missing, never blocking), `doctor` reports no broken link
      or tree edge, and `worktree add --story s2` works.
- [x] Given an archived story, when `ai-flow archive show <epic>/<NN>` (or the
      story id) runs, then it prints the story's files from the recorded commit
      without restoring them, so an agent building on it can read what it
      promised. `flow-run`'s skill says to use it when a story it builds on is
      archived.
- [x] Given a story that is finished but still referenced by an open story
      in-flight in a worktree (the worktree's branch contains the dependency's
      files), then archiving it on the base does not break that worktree's
      verify or land (tested with a real worktree in a throwaway repo).
- [x] `ai-flow archive --stories` with no epic does every live epic. The
      Result records the bytes removed from this repository's checkout.

## Out of Scope

- Archiving automatically. 26-04 (the epic closes itself) may call it later;
  the maintainer's epic-run guidance runs `archive --stories` at each wave end
  once the release reached main.

## Commands

```bash
npm test
```

## Acceptance Traceability

| Criterion | Test |
| --- | --- |
| 2 finished stories staged, planned untouched, index.md archived link, INDEX.md state/commit/restore | `test/archive-stories.test.js::two finished, merged stories are staged for deletion; the planned one is untouched` |
| Linked worktree / differs from default branch refused by name, others proceed | `test/archive-stories.test.js::a story with a linked worktree, or one that differs from main, is refused by name; the others proceed` |
| `--dry-run` writes nothing, prints the plan | `test/archive-stories.test.js::--dry-run writes and stages nothing and prints the plan with its bytes` |
| status `archived (N)`, doctor quiet, archived number reserved | `test/archive-stories.test.js::archived stories: status counts them, doctor stays quiet, their numbers stay reserved` |
| Restore command byte-identical | `test/archive-stories.test.js::the restore command brings the story back byte for byte` |
| Epic archived later includes earlier stories once | `test/archive-stories.test.js::the epic archived later absorbs its archived stories, once` |
| Dependents: status, next, place, doctor, worktree add | `test/archive-stories.test.js::dependents: s1 archived, s2 and s3 planned — status, next, place, doctor and worktree add read s1 as finished` |
| Dependents: autoland chain | `test/archive-stories.test.js::dependents: an archived story inside a chain counts as finished for autoland` |
| `archive show` prints without restoring; flow-run says so | `test/archive-stories.test.js::archive show prints an archived story from its commit without restoring it`; `templates/.claude/skills/flow-run/SKILL.md` |
| In-flight dependent in a real worktree verifies and lands | `test/archive-stories.test.js::an in-flight dependent in a worktree still verifies and lands after its dependency is archived on main` |
| No epic = every live epic; bytes recorded | `test/archive-stories.test.js::archive --stories with no epic does every live epic`; Result below |
| (found on the way) archived story's old red run no longer fails `audit --check` | kept in `bin/lib/audit.js`; a red story is now refused before it can leave (next row) |
| (round 1, P1) a `done` the proof contradicts (last verify failed, no verify captured) is refused with the reason; its red still fails `audit --check` | `test/archive-stories.test.js::a done story its proof contradicts is refused with the reason; its red still fails audit --check` |
| (round 1, P2) multi-line entry: mark after its last line | `test/archive-stories.test.js::a multi-line entry gets its archived mark after its last line, not inside its parenthetical` |
| (round 1, P2) dirty directory refused (untracked file, edited spec.md) | `test/archive-stories.test.js::a story with uncommitted, untracked or ignored files is refused by name; the others proceed` |
| (round 1, P2) `archive restore` with `--dry-run`, byte-identical round trip, status/doctor clean; never overwrites | `test/archive-stories.test.js::archive restore brings a story back whole: files, epic line and INDEX.md as before, status and doctor clean`; `…::archive restore never overwrites a story directory already on disk` |

## Status: in-progress

## Result

Built 2026-11-25. `archive --stories [<epic>]`, `archive show`, reusing the epic
archive's gate (read per story from one snapshot of `epics/` trees, dirty paths and
tracked files), its `epics/INDEX.md` archived section and its restore line. An
archived story's `## Stories` line becomes `[story-…](../INDEX.md#story-…) … *(archived)*`;
records sit under `<!-- coding-flow:archived-stories <epic> -->`, one
`<!-- coding-flow:archived-story <path> <sha> <status> -->` each; `archive <epic>`
moves them into the epic's entry. Read as finished by `status` (`archived (N)`,
`archivedStories`, `nextStoryNumber`), doctor (story links, duplicate numbering),
autoland's `chainIsFinished`, `audit --check`, and the live section (`- N archived`).

Real-world dry runs (read-only `git clone --no-hardlinks` clones, `archive --stories --dry-run`;
both clones left with an empty `git status`):

- **coding-flow** (develop at `e7daba6`, the default branch is `main`, stories land on
  `develop`): with `main` as base (as in the real checkout, where `origin/HEAD` is unset
  and `main` is assumed) it would archive **3 stories, 9 files, 29,321 bytes** (17-01,
  17-02, 17-03) and refuses **10** finished stories, all "differs from main" (17-04,
  19-05, 26-02, 26-03, 26-06, 29-03) or "is absent from main" (19-08, 19-09, 19-10,
  26-08): they are on `develop` only until the next release reaches `main`. With
  `develop` as base it would archive **13 stories, 32 files, 181,423 bytes**, no refusal.
- **bethl** (develop): with `main` as base, **177 stories, 544 files, 3,573,600 bytes**,
  **15 refused**, all "differs from"/"is absent from main" (06-02, 06-05, 09-05,
  36-01…36-05, 37-07, 40-01…40-06); with `develop` as base, **192 stories, 589 files,
  3,879,051 bytes**. No Markdown link into them outside their own epics; 919 run
  files only name them (listed under "Also named in", first ten printed).
- Cost: ~80 s on bethl, almost all in the existing status model (`currentTreeToken`,
  ~5 git calls per story, 1,670 of the 1,886 git processes); archive's own share is
  one `git grep` per archived story.

Round 1 fixes (2026-11-26), bethl re-run on a fresh `git clone --no-hardlinks` with the
checkout's ignored `.coding-flow/runs/` copied in (`archive --stories --dry-run --json`,
clone left with an empty `git status`): with `main` as base **175 stories, 539 files,
3,545,873 bytes**, **20 refused** (158 s); with `develop` as base **192 stories, 590 files,
3,886,740 bytes**, **3 refused** (117 s) — all three for a contradicted status: **35-01** and
**40-05** (`written; last verify failed`) and 26-06 (`written; no verify captured`).
`ai-flow archive restore` undoes an archive whole (files, the entry as on the recorded
commit, the record and an archived section it had opened), and the record now names it.


## Review findings

### Round 1 — FAIL (data safety and the dependents, on real repositories)

- [x] P1 bin/lib/archive.js:671 (storyGate) + test/archive-stories.test.js:377 — a `done` story whose latest verify is red is archived; its red then stops counting (`audit --check` exit 0; `chainIsFinished` worktree-plan.js:301 treats it as finished though it blocked its chain). Real: bethl 35-01 and 40-05 (`done (written; last verify failed)`) archived; `audit --check` named them before, not after — fix: refuse a story whose status is contradicted ("last verify failed", "no verify captured"); flip the test at :377 to expect the refusal, with the reason printed.
- [x] P2 story-links.js `archivedLine`: on a multi-line `## Stories` entry the mark lands inside the open parenthetical (`*(STANDARD — split *(archived)*`; 26-08 here, bethl epic 28) — put it after the entry's last line/closing parenthesis.
- [x] P2 no test for the dirty-directory refusal (removing `if (dirty.length > 0)` passes 12/12) — add one (untracked file, edited spec.md).
- [x] P2 after the recorded restore, `status` still shows the story archived, doctor flags its `../INDEX.md#` links, `--stories` refuses — the restore must bring it back fully: provide `ai-flow archive restore <epic>/<NN>` (with `--dry-run`) that restores the files, the index line and removes the INDEX.md record; the recorded command points to it; test byte-identical round trip.
- [x] P2 merge develop (CHANGELOG conflict only).

Held: real runs (coding-flow clone 13 stories; bethl clone 195, ~57 s); index rewrites one line per story, hand text and trees intact; 13 restores byte-identical; `archive show` every id form; status/next numbering/doctor/next/worktree add/place unchanged for dependents; `--dry-run` writes nothing; a story missing from main refused; chain check and worktree gate tested.

### Round 2 — FAIL (the round-1 fixes and `archive restore`, end to end)

- [x] P1 bin/lib/archive-restore.js:31-34 (`originalEntry`) — the restored `## Stories` entry is taken from index.md at `record.sha` (main), not from the text on disk: (a) develop differs from main → a develop-only note on the line is lost; (b) the archived line edited and committed after the archive → restore replaces it, note lost, exit 0 — fix: rebuild the entry from the current line (put the original link back, drop only the `*(archived)*` mark — the fallback path already does it), or refuse when the current line differs from `markArchived(<line at sha>)`; tests for (a) and (b).
- [x] P2 most real `done` stories are refused "no verify captured" because their evidence stays in worktrees (coding-flow clone: 12 refused, 3 archived) — state it in the docs and make the refusal name the next step (verify the story on this checkout).

Held: refusals with reasons (red, no verify; bethl 35-01, 40-05); stale proofs archive as allowed; `--dry-run` writes nothing; unedited round trips byte-identical (17-xx, 26-08, bethl epic 28); status/doctor/next clean after; restore twice/unknown/dir present refused, nothing lost; multi-line mark after the entry and removed exactly; 6/6 new tests fail under mutation.

### Round 3 — PASS (a newcomer archiving their project, end to end) — lands

- [ ] P2 after a real archive, the closing line names `archive show` but not `archive restore` (nor `git restore --staged` before committing) — follow-up: name `ai-flow archive restore <story>` there.
- [ ] P2 a fresh clone has no `.coding-flow/runs`: every finished story is refused, each with its own next step; "Nothing to archive" could say why in one line — follow-up, optional.

Held: coding-flow clone 3 archived / 12 refused with reasons and next steps; bethl clone 192 / 3 (contradicted); index lines rewritten with link and mark; status/next/doctor/docs check/audit consistent; restore byte-identical when unchanged, user notes (committed or unstaged) kept; an unstaged INDEX.md edit refuses the archive; round-2 tests fail under mutation; README, CHANGELOG, design-decisions and `--help` match the code.
