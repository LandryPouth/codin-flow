# Autonomous run — epics 13 to 30 (from 2026-11-14)

The maintainer handed the backlog to an unattended run on 2026-11-14 ("je vais
te laisser tourner… jusqu'à mardi… tout devra être auto"). This file is the
run's single source of truth: the order, what runs in parallel, the rules,
and where it stands. A session that resumes the run reads this file first and
carries on from the first unchecked line — no question to the maintainer.

The order follows the delivery order in
[`autonomous-factory.md`](autonomous-factory.md) (revised 2026-11-13), with
the finishing work of epic 13 in front and the two-lane schedule made
explicit.

## How a story runs

The `epic-run` skill (`~/.claude/skills/epic-run/SKILL.md`), the manual
stand-in for epic 20:

1. Implementer agent in the story's worktree (`ai-flow worktree add --story`),
   TDD, `verify` until green, stops at `in-progress`. `verify` is the suite: no
   `npm test` right before it, only the affected test files while fixing, one
   `verify` before reporting, and no merge of `develop` into the story branch
   each time another story lands — landing brings the base in (a rebase) and
   proves the result
   (story 19-11; `worktree land` skips its re-verify when the fast-forwarded
   tree is the one the story's verify proved).
2. A fresh independent reviewer (never the implementer) writes its findings
   as checkbox lines under `## Review findings` in the story's `plan.md`; P0/P1
   go to a **fresh** implementer briefed with `ai-flow story brief <story-dir>`
   (since 31-01 — never resume the previous implementer: its context is every
   earlier round, ~220 k tokens per turn on this run), then a re-review by a
   **new** reviewer (never the one that found the defects) on the story's whole diff: blind first, then given
   the earlier findings to confirm. The reviewer starts from
   `ai-flow review pack <story-dir> --blind` (since 31-02), reads more only where a
   finding needs evidence, then confirms the earlier rounds with `--findings-only`. Done when a fresh round finds no P0/P1;
   STRICT needs two clean rounds in a row. At most 4 rounds, then split or
   park the story. A contested P1 goes to a fresh skeptic first. (Since
   2026-11-22: a same-reviewer re-review passed what the next one failed.)
3. Close: `review capture`, `## Status: done`, unlock; land from the primary
   checkout with `ai-flow worktree land --story` (dry-run first); re-verify
   on `develop` with `--base <pre-land tip>` and re-capture the review (the
   land deletes the worktree's `runs/` until story 18-02 ships).
   **Since 2026-11-25 (maintainer): one PR per story, auto-merged on green.**
   `main` and `develop` are protected (the 5 CI test jobs are required), so
   instead of the local land: merge `origin/develop` into the story branch,
   verify only if the tree changed, push the branch, `ai-flow ship` (PR to
   `develop` with the proof), `gh pr merge --auto --merge`. After the merge,
   fast-forward the primary checkout's `develop` (`git merge --ff-only
   origin/develop`) and remove the worktree. A red CI is fixed on the same
   branch like a red verify. Never `--auto` on a base without required checks
   (check `gh api …/branches/<base>/protection/required_status_checks` first):
   GitHub would merge at once. Release PRs (develop → main) at wave ends use
   the same rule.
4. Tick the story below, commit.

## Rules

- At most 2 agents at once from 2026-11-26 (the maintainer works on another
  project on the same machine; running agents finish, none is stopped),
  implementers and reviewers together; two stories run in
  parallel only when their files are disjoint.
- **Notifications (once 26-10 has landed)**: the maintainer's user config
  points `notify.command` at their notifier (ntfy on the phone). `worktree
  land` sends `story.landed` by itself. The run also sends, with
  `ai-flow notify <event> --summary "<one line>" [--story <dir>]`:
  `needs-you` when a story is parked on a question or at its review cap,
  `blocked` when the circuit breaker stops launching, and `run.end` at every
  wave end and long stop. One line of summary, never output, code or paths
  outside the repository. Before 26-10 lands, nothing is sent.
- **After the maintainer's move to native Ubuntu**: the cap stays 2 agents
  while the maintainer works on another project, 4 when they say the machine
  is free (no WSL limit any more); 24-02's `run.maxAgents: auto` is not used
  to raise it without their word.
- TMPDIR under the session scratchpad, never inside a repository.
- Every review brief says: experiments only in a throwaway repo, as
  `set -euo pipefail; D=$(mktemp -d) && cd "$D" && …` — never `;` after a
  mktemp or cd, never in the primary checkout (2026-11-22: a reviewer's failed
  mktemp ran its steps in the primary checkout and committed there; repaired).
- Never weaken or delete a test; never switch the primary checkout's branch;
  `trash`, not `rm`; English only; CHANGELOG `[Unreleased]` for every
  user-visible change.
- Circuit breaker: two environment failures, or two stories red on the same
  command → stop launching, diagnose read-only, write the cause here.
- A product decision the spec leaves open is decided by the run, written in
  the story's `plan.md` under Decisions, and listed in the run report — the
  maintainer reviews afterwards, not during.
- Memory vault (`~/dev/.ai-memory-vault`, read its `AGENTS.md` first): at
  every release and at every long stop, update the run note
  `workflows/epic-run/runs/2026-11-14-coding-flow-epics-13-30.md` and add or
  increment lessons in `workflows/epic-run/lessons.md` (`proposed` only), then
  commit `vault: …` there. Only those two places; never secrets, command output,
  code or absolute paths.
- Another session commits to `develop` (epic 29 was re-planned by one on
  2026-11-14): never commit files the run did not write.

## Releases

At the end of each wave marked *release*: cut the `[Unreleased]` section of
`CHANGELOG.md` into `## [x.y.z] - date` (minor bump), bump `package.json`,
commit on `develop`, push `develop`, open a PR `develop → main`, wait for the
checks, merge on green (main is unprotected: never `--auto`). `npm publish`
and `npm run release` (tag + GitHub release) stay with the maintainer — the
tag must follow npm (story 10-04).

## Order

### Wave 0 — finish epic 13 · *release 0.15.0*

- [x] 13-03 re-proved at its own commit
- [x] 13-09 a directory swap is a write (STRICT) — 5 reviews, landed, re-proved
- [x] 13-10 the security core stays high-risk — landed, re-proved, review re-captured
- [x] 13-11 a wrapped criterion is read whole — landed, re-proved, review re-captured
- [x] 13-12 a new function is measured as new — landed, re-proved, review captured
- [x] reviews of 13-03 / 13-05 / 13-06 captured, naming their follow-ups

### Wave 1 — before the factory · two lanes

Lane A (skills): epic 16, a chain.
- [x] 16-01 grilling rounds hold the request — landed, re-proved, review captured (20-05 reads its marker)
- [x] 16-02 a bug fix starts red — landed, re-proved, review captured
- [x] 16-03 writing-for-agents pass — 1 review (3 P2 fixed), landed, re-proved, review captured

Lane B (CLI): epic 17, a chain.
- [x] 17-01 archive one epic — landed, re-proved, review captured
- [x] 17-02 the index lists every epic — landed, re-proved, review captured
- [x] 17-03 epic numbers never collide — 2 reviews (1 P1, 9 P2 fixed), landed, re-proved, review captured
- [x] 17-04 archive coding-flow's own epics — epics 01–16 archived; 2 reviews (1 P1, 5 P2 fixed), review captured

### Wave 2 — no factory needed (step 0) · two lanes · *release 0.16.0*

Lane A: 26-06 `ai-flow rules` → 26-03 `docs check` → 26-07 we need you
Lane B: 19-05 fixers before the checks → 26-02 `ai-flow todo` (reader half) → 28-01 ideas

- [x] 26-06 `ai-flow rules` — split at the cap (series 1: 4 rounds, P1 2/1/1/2; init change → new 26-08); series 2: P1 1/0; landed, re-proved, review captured
- [x] 26-03 `docs check` — 4 rounds (P1 1/2/3/1), split at the cap → 26-09 (folder mentions under --changed); landed, re-proved
- [x] 26-07 — PR #64, auto-merged 2026-11-25 (macOS symlinked tmp fix on the way)
- [x] 26-09 a moved folder is checked too (split from 26-03) — PR #69, auto-merged
- [x] 26-08 init shows the rules it applies (split from 26-06) — STRICT, 2 rounds (P1 0/0), landed, re-proved, review captured
- [x] 19-05 fixers run before the checks — re-scoped after 4 rounds; new series 4 rounds (P1 2/1/1/0), landed, re-proved, review captured
- [x] 19-10 the fixers test holds under load (from the flaky harness-fixers runs: index copy newer than the index) — 2 rounds (P1 1/0), landed, re-proved, review captured
- [x] 26-02 `ai-flow todo` (reader half; notify half after 24-02) — 4 rounds (P1 1/1/1/0), landed, re-proved, review captured
   - [x] 28-01 — PR #73, merged
- [x] 19-08 a reformatted test is not a stronger test — STRICT; series 1: 4 rounds (P1 every round) → re-scoped to a monotonic gate (efede92 verdict first); series 2: P1 1/1/0/0; landed, re-proved, review captured
- [x] 19-09 a failed review is cleared by a review (maintainer request 2026-11-24) — 1 review round (0 P1, 8 P2 fixed), landed, re-proved, review captured
- [x] 13-14 a deletion is a structural signal (QUICK; from 17-01's review) — landed, re-proved, review captured
- [x] 13-13 the guard's long tail (STRICT; follow-up of 13-09) — 3 reviews, landed, re-proved, review captured
- [x] 29-03 destructive commands wait for the human — claim re-scoped at the cap; 2 series × 4 rounds (new series P1 2/1/0/0, STRICT two clean), landed, re-proved, review captured
- [x] 34-01 the to-do list reads at a glance (maintainer, 2026-11-25: 50 items on bethl in one block) — NEXT free agent slot, ahead of 19-11 — PR #65, auto-merged 2026-11-25
- [x] 34-02 `next` answers in seconds (bethl: >110 s) — in parallel with 34-01 (disjoint files) — PR #68, auto-merged 2026-11-26 (bethl `next` 124 s → ~3 s)
- [ ] **Remote work and notifications (maintainer, 2026-11-28): NEXT free agent slots, ahead of 19-11, one at a time** — the maintainer now drives agents from the herdr TUI on Linux and from herdr-mobile (Android) over Tailscale SSH, and wants unattended work to reach the phone. All three touch `bin/lib/worktree.js` (land/remove path): never in parallel with each other, nor with another story touching `releaseWorktree` or `worktreeLand`.
   - [x] 35-01 worktrees show in Herdr — PR #70, auto-merged 2026-11-28 (5 fake-herdr tests skipped on Windows: the fake is a POSIX script)
   - [x] 26-10 notifications reach you before the factory (STANDARD; split from 26-02, creates `machine-config.js`, `ai-flow notify`, `story.landed`) — PR #85, merged
   - [x] 35-02 a served app has an address (STRICT; `ai-flow serve` pulled out of 24-01) — PR #89, merged
   - [ ] 35-03 the address reaches your tailnet (after 26-10 and 35-02; opt-in, never Funnel)
   - [x] 35-04 a removed worktree leaves Herdr — any route (`git worktree remove`, a deleted folder) — PR #83, merged
- [x] 19-11 one tree is proved once (from this run, 2026-11-25: land skips its re-verify on a fast-forward; flow-run stops running the suite before verify) — PR #81, merged
- [x] 29-01 `ai-flow scan` — PR #74, merged
- [x] 29-04 commands built to evade the guard (after 29-03; from its reviews) — 5 series; claim narrowed in series 5 (pieces joined only when they are the code's only literals); PR auto-merge
- [x] 29-08 auto-merge waits for the checks — PR #67, auto-merged; — the tool protects the base (maintainer, 2026-11-25); STRICT, in series 2
- [x] 29-09 each story ships itself — `ship` setting, `"ship": "story"` here (after 29-08) — PR #79, merged

### Wave 2c — what the cap left (epic 36) · alongside wave 2a, in the free slots (orchestrator, 2026-11-29)

These are the follow-ups of the review cap on 19-11, 29-01 and 29-09, and two defects the wave hit. The files are disjoint, so the stories run in parallel, without taking the slot of a wave 2a story.

- [x] 36-01 a proof check that cannot read fails closed (STRICT) — PR #91, merged
- [x] 36-02 a regex does not stretch a function — PR #84, merged
- [x] 36-03 the scan is quiet on ordinary code — PR #86, merged
- [ ] 36-04 the fake gh answers like GitHub
- [x] 36-05 the suite holds under load — PR #90, merged

### Wave 2e — the machine is shared (19-03, 19-12, 19-13, 19-14) · right after release 0.16.0, before the rest of epic 31 lands (maintainer, 2026-11-30)

The maintainer pauses their other projects by hand when a suite needs the machine, and tells each session how many agents to use. 19-03 replaces the run's scratchpad `heavy.sh` with `ai-flow heavy` and `ai-flow machine` (start on the machine's room, fair queue, every heavy run measured); 19-12 learns the limits from those measures, keeps a reserve for the user, and shares one agent budget between every run on the machine (one project alone gets it all; a second one brings each to its share as agents finish). Epic 31's stories already in review go on in parallel; their verifies queue behind the heavy slot as today.

- [ ] 19-03 one heavy verify per machine (re-planned 2026-11-30)
- [ ] 19-12 the machine learns its limits (after 19-03)
- [ ] 19-13 heavy work goes through the slot, once (after 19-03; beside 19-12)
- [ ] 19-14 light runs share, heavy runs wait in sight (after 19-12)
- [ ] 19-15 a favorite project goes first, in turn (after 19-03)
- [ ] 19-16 no server idles while its run waits (after 19-03)

19-13 and 19-14 (added 2026-12-01) close what the slot alone leaves open: the
guard steers heavy commands into `ai-flow heavy`, one tree is proved once, light
runs get their own capped lane, and `ai-flow machine` names who loads the
machine. With 19-03 and 19-12 they replace the maintainer's `~/.local/bin/heavy`
and global rule `~/.claude/rules/heavy.md` (removed by the maintainer, outside
the repository).

### Wave 2g — the field notes of 0.17 (epic 39) · FIRST when the binah-shelf pause ends (planned 2026-12-01)

Three frictions binah-shelf hit on 0.17.0 the day it shipped (its `docs/DOGFOODING.md`): bugs and DX, inside the freeze. They make agents step around the tool on a live project, so they run before waves 2e and 2f. Not during the pause. The three stories touch disjoint files and run in parallel.

- [ ] 39-01 removing a landed worktree keeps its proof
- [ ] 39-02 the epic index follows the merges
- [ ] 39-03 a read-only reviewer hands its findings

### Wave 2f — the board follows the files (epic 38) · PAUSED: not before the end of the binah-shelf pause, and not before wave 2e (planned 2026-12-01)

An optional Trello board as a projection of the project's files, absorbing the maintainer's `trello-flow` prototype. Off by default; nothing changes for a project that never runs `ai-flow board init`. Do not start it during the binah-shelf pause (from 2026-11-30); when the pause ends, the maintainer orders it against epics 32, 33, 30 and 37.

Order: 38-01 (walking skeleton) → 38-02 → 38-03 → 38-06 (one chain: they share `board-sync.js`) ∥ 38-04 → 38-05 (after 38-01).

- [ ] 38-01 one card follows one story
- [ ] 38-02 every story sits in its column  - [ ] 38-04 a comment becomes feedback (STRICT)
- [ ] 38-03 what waits for you shows its proof  - [ ] 38-05 next ranks what you said
- [ ] 38-06 your prerequisites are the to-do list

### Wave 2a — the run spends its tokens on work (epic 31) · FIRST after wave 2, before 2b (maintainer, 2026-11-25) · *release 0.17.0* (epic 30 moves to 0.18.0)

Measured on this run (148 agents): implementers 75 % of input tokens at ~220 k context per turn,
because the same agent was resumed for every fix round; 3–4 reviews per story; the long stories
all promised over an open input space. Until 31-01 lands, each fix round gets a FRESH implementer
briefed from the story files (findings as checkbox lines under `## Review findings` in plan.md).

Order: 31-01 (walking skeleton) → 31-02 ‖ 31-03 ‖ 31-04 (disjoint files); the old 31-04 (cost report) moved to epic 32 (32-01), the number is reused for story archiving (maintainer, 2026-11-25)

- [x] 31-01 a fix round starts from a brief — PR #93, merged
- [x] 31-02 the reviewer reads one pack — PR #94, merged
- [x] 31-04 a finished story leaves the checkout — PR #72, auto-merged 2026-11-29
- [x] 31-03 an open promise is split before code — PR #95, merged
- [x] 31-05 a tree is tested once, and a nit costs no round (added 2026-11-30 from the binah-shelf run) — PR #96, merged

### Wave 2a′ — the maintainer's bench (epic 32) · right after epic 31, before 2b (maintainer, 2026-11-25) · no npm release (evals/ only)

Maintainer-only tooling in `evals/bench/` (not in the npm package, no `ai-flow` command).
Baseline taken 2026-11-25 from every project on the machine: vault
`workflows/epic-run/bench/2026-11-25-baseline.{md,json}` (script `evals/bench/seed-extract.js`).
Claude Code transcripts expire after 30 days: until 32-01 lands, re-run the seed and save a
snapshot at each wave end. Starts collecting with 32-01; 32-04's first experiment measures
epic 31's fresh-implementer rule against the resumed one.

Order: 32-01 (walking skeleton) → 32-02 ‖ 32-03 ‖ 32-04 (disjoint files)

- [ ] 32-01 a ledger of every run (was 31-04)
- [ ] 32-02 the tool has a weight
- [ ] 32-03 a waste becomes a proposal
- [ ] 32-04 a change is tried in two arms

### Wave 2a″ — the shapes are checked (epic 33) · right after epic 32, before 2b (maintainer, 2026-11-25: "fais ce que tu recommandes pour le ts")

JSDoc types + `tsc --noEmit --checkJs` through `npx`, no rewrite, no build, no dependency.
Ships with the next npm release after it (only `docs/contributing.md` and CI change for users: nothing).

Order: 33-01 (walking skeleton) → 33-02

- [ ] 33-01 the evidence has a type
- [ ] 33-02 the guard and verify are typed

### Wave 2b — one workspace, several repositories (epic 30) · *release 0.18.0*

Added 2026-11-22 at the maintainer's request (asked 2026-11-21 for tse-binam:
`api/` + `web/` in one container folder). After wave 2 because s3 judges
`ai-flow scan` (29-01) per repository and s4 extends the guard 29-03 changes.
The assumptions settled in each story's `plan.md` stand; the run lists them in
its report.

s1 first (walking skeleton), then s2 ∥ s3, then s4 ∥ s6, then s5 (needs s2's
per-repository branches).

- [ ] 30-01 a story is verified in each of its repos
- [ ] 30-02 each repo gets its worktree and lands (STRICT)  - [ ] 30-03 coverage and scan per repo
- [ ] 30-04 the workspace guard holds in each repo  - [ ] 30-06 a workspace is installed in one command
- [ ] 30-05 one PR per repo and a status that sees them

### Wave 2d — the factory decides (epic 37) · before wave 3 and epic 20 (maintainer, 2026-11-30: "planifie l'epic et passe-la avant l'epic 20")

The agent decides everything it can alone, writes each decision down and keeps going. Secrets, production, money, deleting data, publishing and irreversible product choices are the maintainer's, and park only the story that needs the answer. Epic 20 (20-05's `## Needs you`) consumes the shape this epic defines.

Order: 37-01 (walking skeleton) → 37-02 ∥ 37-04 → 37-03 → 37-05 (after 37-01).

- [ ] 37-01 a decision is written down
- [ ] 37-02 the policy says whose call it is (STRICT)  - [ ] 37-04 the skills decide instead of asking
- [ ] 37-03 a parked story does not stop the run
- [ ] 37-05 what was decided alone is read after

### Wave 3 — first driven run (step 1) · two lanes

Lane A (serial, the order the factory plan fixes): 18-01 journal → 19-01 a
red names its tests → 29-02 changed tests run → 19-07 tests read-only →
20-01 one story headless.
Lane B (the run's own friction first): 18-02 proof survives the land →
18-07 worktrees are a setting → 18-03 notes-only edit keeps the proof →
18-06 a ticked criterion names its proof.

- [ ] 19-03 — moved to wave 2e (2026-11-30)
- [ ] 18-01  - [ ] 19-01  - [ ] 29-02  - [ ] 19-07  - [ ] 20-01
- [ ] 18-02  - [ ] 18-07  - [ ] 18-03  - [ ] 18-06

### Wave 4 — the rest of 18 → 19 → 20 · *release 0.18.0*

- [ ] 18-04 → 18-05 (after 18-02) ∥ 19-04
- [ ] 19-02 (after 19-01) ∥ 19-06 (after 19-05)
- [ ] 20-02 → 20-03 → 20-04 → 20-05 → 20-06 → 20-07 (a chain)

### Wave 5 — the run knows why it stopped (step 3) · *release 0.19.0*

- [ ] 27-01, then 27-02…27-07 two at a time
- [ ] 26-01, 26-05
- [ ] 24-01 (its *Servers* part moved to 35-02), 24-02 (adds `run.maxAgents` to 26-10's `machine-config.js`; 26-02's notify half is 26-10, already shipped), 24-07 → 26-04 → epic 25 (builds on 35-02's `serve`)

### Wave 6 — learning (step 4) · *release 0.20.0*

- [ ] epic 21 → epic 22 → epic 23 → 28-02 → 24-03…24-06 (team; re-read
      against the first driven runs before starting)
- Epic 22 now ends with 22-08 (a friction becomes a finding) and 22-09 (a
  rule nobody needs is retired), added 2026-11-22; both run inside epic 22's
  chain, after 22-07.

## Log

- 2026-11-14 — run handed over; plan written; wave 0 in progress.
- 2026-11-14 ~07:30 — usage limit reached mid-run. State at stop:
  - 13-12 and 16-01: done and reviewed, being landed by the scratchpad
    script `land.sh` (merge develop into the story branch → verify → land
    fast-forward → re-verify on develop with `--base`). If not landed on
    resume: run it again per story; then re-capture each review on develop.
    Never commit to develop while a land is in flight (it breaks the ff).
  - 17-01: fixing its review (2 P1: unknown statuses archived; recovery SHA
    may vanish) — then re-review, close, land.
  - 13-14: implemented, verify green, independent review running.
  - Still to capture on develop: reviews of 13-03/13-05/13-06 naming their
    follow-ups (13-09/13-10, 13-11, 13-12).
  - Then: 16-02, 17-02, … per the order above; release 0.15.0 at the end of
    wave 0.
- Later at the stop: 13-14 review PASS (5 P2) — its implementer fixes P2-1
  and closes; land it with `land.sh`. 17-01 fixed both P1s (verify green at
  `6ffb2a0`) — needs its re-review (same brief), then close and land.
  Follow-up worth planning from 13-14's review: deletion signal via
  `execFileSync("git", …)`/`git -C`, options by variable, `allowFail` should
  not exempt a deletion, skip lines > 2000 chars in the risk regexes.
- 2026-11-14 08:30 — resumed: 13-12 and 16-01 landed and re-proved; reviews of
  13-03/05/06/12 and 16-01 captured on develop. Wave 0 left: 13-14 (closing).
- 2026-11-14 ~10:00 — 16-02, 17-01, 13-14, 13-13 and 17-02 landed, re-proved,
  reviews captured on develop. 16-03's implementer was stopped mid-verify (its
  benchmark run and write-up are committed on its branch); the run re-runs its
  verify, then the independent review.
- 2026-11-22 — resumed after a pause. Epic 30 (one workspace, several
  repositories) was planned by another session on 2026-11-21; its index says
  it is not part of this run (the maintainer schedules it). Release 0.15.0 is cut now
  (wave 0 done, plus what wave 1 landed).
- 2026-11-22 — 16-03 reviewed (PASS, 3 P2 fixed by the run), landed, re-proved.
  Lane A of wave 1 is done. Release 0.15.0 cut (epics 13, 16, 17-01/02).
  The scratchpad was cleared during the pause: `land.sh` was rewritten from
  this file's description. Next: 17-03, then 17-04 alone, then wave 2.
- 2026-11-22 — epic 30 added to the run as wave 2b at the maintainer's request
  (it was out of the run when planned); later releases shift by one minor.
- 2026-11-22 — stories 22-08 and 22-09 planned at the maintainer's request
  (what to keep from "Améliorez votre IA de 1 % par jour"); wave 6, inside
  epic 22. Windows CI of PR #59: drive letters and the red-at-base sweep fixed
  (2 reviews, 1 P1), pushed; waiting for green.
- 2026-11-22 — wave 2 started while PR #59's Windows job runs: 19-05 ∥ 29-03
  (disjoint files). 26-06 shares `validation-run.js` and `config.js` with
  19-05, so it runs after 19-05 lands, not beside it. 17-04 archives epics 13,
  16 and 17 only (no open worktree there), once main has 0.15.0 and an agent
  slot is free.
- 2026-11-22 — review rule changed (maintainer): every re-review is a new
  reviewer on the whole diff; STRICT needs two clean rounds; cap 4. Same
  change planned in 20-04 (rounds, `review-not-converging`) and 21-04 (yield
  per round); the `epic-run` skill updated.
- 2026-11-22 — release 0.15.0 merged to main (PR #59, merge 2592244) after four
  CI rounds; `npm publish` and `npm run release` are the maintainer's. Vault
  run note and lessons updated. 17-04 next, when an agent slot frees.
- 2026-11-22 — incident: 19-05's second reviewer committed a test config on
  develop (8f7fe8f, local only, 3 min) after its mktemp failed; it reset to
  1f58d2f and restored the file; checked clean. Review briefs now require
  `set -euo pipefail` experiments. 19-05 round 2: FAIL (new P1, fixers alone
  gave a green verify).
- 2026-11-23 — 19-05 hit the review cap (4 rounds, a new P1 each). Re-scoped:
  the fixer-only exclusion is removed (it made proof depend on run state);
  the gate's "neutral counts as strengthened" rule moves to new story 19-08,
  after 19-05 in lane B. 19-05 restarts its review series once re-scoped.
  29-03 round 2: FAIL (5 P1, same class as round 1) — asked for fail-safe
  defaults per class. Machine slowed by an unrelated long-running next-server.
- 2026-11-23 18:10 — run paused by the maintainer ("arrête tout"). State:
  - 19-05 (re-scoped): round-1 fixes committed (d7fbef3); its verify was
    interrupted. On resume: re-run verify, then round 2 by a new reviewer.
  - 29-03: round-3 backstops (only modeled syntax allowed; destructive text
    handed to a non-inert command is unchecked) written but UNCOMMITTED in its
    worktree; full suite was interrupted. On resume: run the suite, commit,
    verify, then round 4 (the last) by a new reviewer.
  - 17-04 waits for an agent slot; 19-08 planned after 19-05; 26-06 after 19-05.
  - Heartbeat cron deleted; recreate it on resume.
- 2026-11-24 — resumed ("continue et termine tout"); max agents 4. The
  machine rebooted: scratchpad empty, land.sh rewritten (branch -d).
- 2026-11-24 — 29-03 hit the review cap (4 rounds, new bypasses each). Claim
  re-scoped (run decision, for the maintainer to review): the guard refuses
  habitual destructive forms and marks unchecked what it cannot read; forms
  built to evade it are the sandbox's job. Round 4's 4 P1 fixed anyway;
  evasion forms moved to new story 29-04. 29-03 restarts a review series
  under the new claim. 17-04: epics 01–16 archived on develop.
- 2026-11-24 — 17-04 done. Epics 01–16 are archived on develop (436 → 247
  files in `epics/`). 19 references now point to their INDEX entry. INDEX
  entries carry their marker above the heading, and `archive` tells links
  apart from mentions. Review: round 1 FAIL (1 P1, doctor out of date),
  round 2 PASS.
- 2026-11-24 — maintainer asked that a failed review be cleared only by a new
  review, not by verify. epic-run already does it (step 4b); Coding Flow did
  not. New story 19-09 (guard in `review capture`, skills paragraph), run now
  ahead of 20-04, which keeps the automatic rounds.
- 2026-11-24 — 19-05 landed (verify runs the declared fixers first; a fixer
  write to tests, story roots or `.coding-flow/` is red; real prettier 3
  checked by the last reviewer). Two review series: 4 rounds, re-scope, 4 rounds.
- 2026-11-24 — 19-09 landed: `review capture` refuses a pass right after a
  fail without `--round`; STRICT needs two passes in a row. The first land
  verify went red with no failing test (machine loaded: three suites at once,
  the suite took 11 min instead of 4); the retry was green.
- 2026-11-24 — 29-03 landed. The guard refuses the destructive forms an agent
  writes by habit (rm -rf, reset --hard, clean -f, push --force, branch -D,
  checkout/restore on a dirty tree, stash drop, migrate reset, DROP DATABASE…),
  names the safe alternative, and marks unchecked what it cannot read; evasion
  forms are 29-04's. land.sh no longer uses `branch -f`.
- 2026-11-24 — the land re-verifies of 19-09 and 29-03 went red under load
  (load average 12–20, three suites at once, suite 4 → 11 min) with no failing
  test the run could name: `npm test` and a coverage run on develop were green
  (1906/1906), and a third verify on develop was green. verify does not name
  the failing test yet — that is 19-01, which this makes urgent. Until then:
  at most two suites at once during a land.
- 2026-11-24 — maintainer: limit the heavy runs, not the agents. 8 cores, 13 GB,
  load 20+ with four suites (node --test runs ~7 workers each). Interim until
  19-03 ships: every `npm test` / `verify` of the run goes through a
  machine-wide slot wrapper (2 slots; the run's scratchpad `heavy.sh`, also used
  by `land.sh`); agents themselves are not capped by load, only by the run's
  max. 19-03 pulled to the head of wave 3.
- 2026-11-25 — the flaky `harness-fixers` test was a real bug (index copy newer than
  the index, so git skipped its racy re-read): story 19-10, in review. land.sh: the
  slot wrapper's wait lines must not count toward the output it keeps.
- 2026-11-25 — `worktree land` needs the story's directory on the base branch: a story
  created inside its own branch (19-10, 29-05) cannot land until its story file is
  copied to develop first. Tool gap — follow-up for epic 20 (the epic runs itself).
- 2026-11-25 — fewer redundant full suites (15 verifies in 3 h kept both heavy slots full):
  agents run `verify` only (no `npm test` before it; targeted tests while fixing) and stop
  merging develop on every land; the land step merges develop, verifies the story only if
  that merge changed it (`worktree land` refuses a stale or red verify), and skips the
  post-land verify when develop's tree equals the proved story tree. A code conflict at land
  sends the story back for review. Review cap stays 4 rounds per series: a STRICT story that
  fails round 4 is parked with its findings, not given a third series.
- 2026-11-28 — maintainer: remote setup decided (herdr TUI on Linux, herdr-mobile
  on Android, Tailscale SSH, ntfy for pushes; all machines Linux). Planned:
  26-10 (notify half of 26-02, split so it no longer waits for 24-02), 35-02
  (`ai-flow serve` pulled out of 24-01: stable port per worktree, `127.0.0.1`,
  stopped on remove/land), 35-03 (opt-in `tailscale serve`, never Funnel).
  24-01, 24-02, 25-01 and the epic 25/26 dependency lines repointed. Queued in
  wave 2 as the next free slots, one at a time, after shipping 35-01.
- 2026-11-30 — maintainer: two suites at once under load ~28 both passed the
  20-minute timeout; `heavy.sh` is down to 1 slot and the maintainer paused
  their other projects by hand. Decided: 19-03 re-planned (start on the
  machine's room — measured peak memory and load — under an `auto` ceiling;
  `ai-flow heavy` for hooks and other projects; `ai-flow machine`; fair
  queue; every heavy run measured) and a new 19-12 (limits learned from those
  measures, a reserve for the user, one agent budget shared by every run on
  the machine with a work-conserving fair share). Both run as wave 2e, right
  after release 0.16.0. Agents per session stay at 4 until 19-12 lands.
- 2026-12-01 — epic 38 (the board follows the files) planned at the maintainer's
  request: Trello as an opt-in projection of `status`, `ship`'s evidence and
  `ai-flow todo`, human comments back as `## Human feedback`. Queued as wave 2f,
  paused with the rest of the backlog during the binah-shelf pause; never
  before wave 2e.
- 2026-12-01 — epic 38 gains 38-07: no Trello skill ever (machinery only);
  greenfield `init` and `/flow-setup` ask once whether to set up a board; an
  Ideas list (`board idea`, `board ideas`, reread by `/flow-plan`); `board
  init` adopts an older board's missing lists.
- 2026-12-01 — epic 38 takes the prototype's lessons (maintainer: "planifie
  tout"): criteria checklist, How to check / Risks, feedback label and `🤖 Done`
  reply, prototype boards adopted in place (`board init --adopt`), and 38-08
  (epic cards, Archived list, `trello.language`). The prototype skill and
  script are deleted once binah-shelf's board moved (38-07 human to-do).
- 2026-12-01 — release 0.17.0 cut on develop (epic 31 + all of wave 2; 0.16.0
  was never published on its own and sits inside 0.17.0's notes). The run is
  PAUSED for the binah-shelf pause (from 2026-11-30, about two weeks): no new
  story starts. Waiting on the maintainer: `npm publish` (0.17.0), then
  `npm run release`. Resume with wave 2e (19-03, 19-12), then order 2f, 2a′,
  2a″, 2b and 2d. Follow-ups noted at the pause:
  - 19-11: the Windows run id carries a CRLF in one path (seen in CI, not
    reproduced locally) — check `tree-proved` on Windows.
  - 31-02 nits (plan.md, known limits of the per-hunk name reading) and 31-03
    nits (verbs that run, escaped words, the finding-silencing line).
  - A verify once failed with node's "Could not report code coverage.
    SyntaxError: Unexpected end of JSON input" and 0 failing tests (31-02's
    land, 2026-12-01); a re-run passed. If it recurs, make `verify` read a
    coverage-report failure apart from a red suite.
  - 36-04 the fake gh answers like GitHub — still open.
- 2026-12-01 — load 11–14 on 8 cores with the heavy slot empty: agents ran
  `pnpm test -- <file>` (the `--` reached Jest, which dropped the file and ran
  the whole suite with 7 workers, twice) and `tsc --noEmit -p .` (~320 % CPU)
  outside `heavy`; on 2026-11-29 five heavy runs queued for two slots, some
  proving superseded trees or trees already proved. Planned (19-03 and 19-12
  kept as they were, at 11 and 8 criteria): 19-13 (the guard steers heavy
  commands into `ai-flow heavy` where its refusal is verified, refuses the
  Jest `-- <file>` form; one proof per tree key, a superseded queued verify
  dropped) and 19-14 (heavy and light lanes with worker caps, `ai-flow test`,
  load attributed per project and worktree, queue position and ETA). Wave 2e
  is now 19-03, 19-12, 19-13, 19-14.
- 2026-12-01 — maintainer: the vault stays optional; criteria added to 12
  stories (20-07, 21-03, 22-03, 22-05, 22-06, 23-01, 23-04, 32-01, 32-02,
  32-03, 32-04, 37-05) and a rule line to the indexes of epics 21, 23 and 32
  ([design decision 19](../design-decisions.md#19-the-vault-is-optional)).
  Planning only, no code; the run stays paused.
- 2026-12-01 — maintainer accepted the vault proposals
  `heavy-favorite-project` and `no-idle-servers-while-queued` for epic 19.
  19-03 (11 criteria) and 19-14 (9 criteria, three outcomes) are at their
  size, so both go to new stories: 19-15 (an optional favorite project,
  weighted — 2 slots in a row, a run of another project waiting 20 min goes
  next, never interrupting a running command; `ai-flow machine favorite
  <dir>|none`) and 19-16 (`ai-flow heavy --serve <name>` starts declared
  servers through `ai-flow serve` once the slot is granted and stops them
  when the run ends; `ai-flow machine` flags a dev port listening while a
  run of the same checkout waits). They replace the interim
  `~/.local/bin/heavy --favorite` and the global rule's no-idle-servers line.
  Wave 2e is now 19-03, 19-12 to 19-16. Planning only, no code.
