# Story 29-09 — Each story ships itself

## Why

Once every story is reviewed and proven by agents, waiting for a large chunk
before opening a PR only delays CI on the platforms the machine cannot run.
On 2026-11-25, a single Windows failure held one develop → main PR for more
than 15 hours, because it bundled days of work. The maintainer now runs one PR
per story, auto-merged on green, and asked on 2026-11-25 that the tool offer
the same: "oui écris-la et implémente-la. Et pour moi mets le défaut pareil que
l'automatisation que tu run actuellement".

## Design

- **A `ship` setting**: `"manual"` (default — today's behaviour: `ship` is a
  step the user runs), `"story"` or `"epic"`.
  - **`story`**: when `flow-run` closes a story (green verify, review
    captured, status done), it runs `ai-flow ship` for the story's branch and
    arms auto-merge on that PR. It still lands through the PR, never by a local
    merge.
  - **`epic`**: what `autoMergeEpic: true` does today. `autoMergeEpic` stays
    readable as an alias (`true` → `epic`). `doctor` names the new key.
- **The protection gate holds.** Auto-merge is armed only on a base with
  required checks (story 29-08). If the base is unprotected and cannot be
  protected, the PR opens without auto-merge and the output says so.
- **Order inside an epic.** With `story`, a story's PR is not armed while an
  earlier story *it depends on* (the epic's dependency tree) still has an open
  PR. Siblings with no edge between them ship independently. Without a tree,
  directory order applies, as today.
- **After the merge.** `ai-flow worktree land` (and `autoland`) recognize a
  story whose PR was merged: they fast-forward the base and remove the
  worktree and branch, without merging again.
- **The flow-run skill** reads the setting and says which mode it is in at
  closure.
- **This repository uses `"story"`** in its `.coding-flow/config.json`. That
  is the maintainer's choice; the default for everyone else stays `manual`.

## Acceptance Criteria

- [ ] Given `ship: "story"` and a protected base (stubbed `gh`), when a story
      closes, then `ship` opens one PR for its branch with the proof attached and
      arms auto-merge, and nothing is merged locally.
- [ ] Given `ship: "manual"` (or no setting), then closing a story opens no PR,
      as today.
- [ ] Given `autoMergeEpic: true` and no `ship` key, then the behaviour is
      `epic`, and `ai-flow rules` shows where it came from.
- [ ] Given `story` mode and a story whose dependency (tree edge) has an open
      PR, then its PR opens but auto-merge is not armed, and the output names
      the blocking story. Given a sibling with no edge, then it is armed.
- [ ] Given an unprotected base that cannot be protected, then the PR opens
      without auto-merge, and the output says why.
- [ ] Given a story whose PR was merged on GitHub, when `worktree land` runs,
      then the base fast-forwards to the remote, and the worktree and branch are
      removed, with no second merge.
- [ ] **No protection available (seen on bethl, 2026-11-25: a private
      repository on GitHub Free answers "Upgrade to GitHub Pro or make this
      repository public"; its CI only runs on PRs into `main`, and the
      repository has auto-merge disabled).** Given a base that cannot be
      protected, `story` mode falls back to *watch and merge*: it opens the PR,
      waits for the PR's own checks, and merges with `gh pr merge --merge`
      only when every check is green. It never merges a PR with no checks at
      all: it says "no CI runs on pull requests into <base>" and leaves the PR
      open. `protect` (29-08) reports the plan limit in one line instead of a
      raw API error.
- [ ] This repository's `.coding-flow/config.json` has `"ship": "story"`, and
      `ai-flow rules` shows it.

## Out of Scope

- Merging without CI, or without the tool's own review and verify gates.
- Forges other than GitHub.

## Commands

```bash
npm test
```

## Status: in-progress

## Result

`ship` setting (`manual` default, `story`, `epic`; `autoMergeEpic: true` is its
alias) read by `config.js` `shipMode`, never written back. `ship: "story"`:
`worktree autoland` (the flow-run closure) runs `ai-flow ship` instead of a local
land (`worktree-plan.js` `landOrShipChain`); `ship.js` `mergeReadiness` picks the
story or epic gate; `ship-story.js` holds the dependency order (tree edges,
transitive; directory order without a tree), watch-and-merge, and the merged-PR
lookup `worktree land` uses (`worktree.js` `landedElsewhere`).

### Acceptance Traceability

| Criterion | Test |
|---|---|
| 1. story + protected base: one PR, proof, auto-merge armed, nothing local | `test/ship-story.test.js::closing a story under ship: story ships its branch through one PR, arms auto-merge, and merges nothing locally`; `test/ship-story.test.js::ship: story on a protected base opens one PR with the proof and arms auto-merge, merging nothing locally` |
| 2. manual / no setting: no PR at closure | `test/ship-story.test.js::closing a story under ship: manual (or no setting) opens no PR and lands locally, as today`; `test/ship-story.test.js::ship with ship: manual or no setting arms no auto-merge` |
| 3. autoMergeEpic alias → epic, `rules` source | `test/ship-story.test.js::autoMergeEpic: true with no ship key behaves as epic, and rules shows where it came from`; `test/ship-story.test.js::an explicit ship key wins over autoMergeEpic, and rules says project`; `test/ship-story.test.js::doctor names the ship key: autoMergeEpic is read as ship epic, and ship: story is gated like epic` |
| 4. dependency with open PR holds; sibling armed | `test/ship-story.test.js::ship: story holds a story behind the one it depends on, and arms a sibling with no edge`; `test/ship-story.test.js::ship: story holds a story whose dependency's PR cannot be read, or that has not shipped yet, and names why`; `test/ship-story.test.js::ship: story arms a story once its dependency's PR is merged, or its story is done on the base`; `test/ship-story.test.js::dependencies follow the tree's edges, transitively; without a tree, directory order` |
| 5. unprotectable base: PR without auto-merge, says why | `test/ship-story.test.js::a base with no admin rights to protect it: the PR opens without auto-merge and the output says why`; `test/ship-story.test.js::ship: story on a base that cannot be protected opens the PR without auto-merge, says why, and merges once every check is green` |
| 6. merged on GitHub: land fast-forwards, removes, no second merge | `test/ship-story.test.js::worktree land on a story whose PR GitHub merged fast-forwards to the remote and removes the worktree and branch, no second merge`; `test/ship-story.test.js::worktree land refuses a merged PR's branch that has commits the PR never had, and removes nothing`; `test/ship-story.test.js::worktree land refuses a merged PR whose head GitHub did not report, and removes nothing` |
| 7. no protection: watch and merge, never with zero checks; protect's one line | `test/ship-story.test.js::ship: story on a base that cannot be protected opens the PR without auto-merge, says why, and merges once every check is green`; `test/ship-story.test.js::watch and merge never merges a PR with no checks at all`; `test/ship-story.test.js::watch and merge leaves the PR open when a check is red, and names it`; `test/ship-story.test.js::a base whose protection cannot be read is not watched and merged`; `test/ship-story.test.js::watch and merge waits for the pushed head: green checks on a stale head never merge it`; `test/ship-story.test.js::watch and merge leaves the PR open when GitHub never reports the pushed head before the time limit`; `test/ship-story.test.js::watch and merge refuses to watch when the pushed head is unknown, and says why`; `test/ship-story.test.js::watch and merge stops at the time limit while a check is pending: no merge, and it says so`; `test/ship-story.test.js::watch and merge reports a merge that fails after every check is green, and leaves the PR open`; `test/ship-story.test.js::epic mode on a base that cannot be protected never watches or merges`; `test/ship-story.test.js::closing a story under ship: story whose watch reaches the time limit says ai-flow ship can be run again`; `test/ship-story.test.js::closing a story under ship: story whose watch is killed says ai-flow ship can be run again`; `test/ship-story.test.js::judgeChecks: green only when every check passed`; `test/ship-story.test.js::protect on a plan without branch protection reports it in one line, not the raw API error` |
| Round 2: gh unread, no GitHub origin, merged PR, watch-merge land, held message, origin base | `test/ship-story.test.js::worktree land under ship: story refuses when gh cannot read the PR: no merge commit, base unchanged, worktree kept`; `test/ship-story.test.js::worktree land under ship: manual still lands locally when gh cannot read the PR, as before`; `test/ship-story.test.js::closing a story under ship: story with no GitHub origin lands locally and says why`; `test/ship-story.test.js::doctor warns ship_story_no_pr under ship: story with no GitHub origin, and not with one`; `test/ship-story.test.js::ship: story on a branch whose PR GitHub merged reports it and stops: no push, no arm, no watch`; `test/ship-story.test.js::next under ship: story recommends worktree land once GitHub merged the story's PR`; `test/ship-story.test.js::closing a story under ship: story whose watch merges the PR lands right away by fast-forward`; `test/ship-story.test.js::closing a story under ship: story held by a dependency says to run ai-flow ship again once it is merged`; `test/ship-story.test.js::ship: story holds a dependency done on the local base only, or with no origin base to read` |
| Round 3: open/closed PR never landed locally, late checks, behind the base | `test/ship-story.test.js::worktree land under ship: story refuses while the story's PR is open, or closed unmerged: main unchanged, worktree and branch kept`; `test/ship-story.test.js::worktree land under ship: story keeps an already-landed branch while its PR is still open`; `test/ship-story.test.js::closing a story under ship: story whose watch merged the PR retries a read that still says open, and never merges locally`; `test/ship-story.test.js::watch and merge waits for a check that appears after the first green poll`; `test/ship-story.test.js::watch and merge leaves the PR open when GitHub reports it behind, conflicting or blocked, and says why` |
| 8. this repository uses `"ship": "story"` | `test/ship-story.test.js::this repository ships each story itself, and rules shows it` |

### Decisions

- Closure is `worktree autoland` in every mode: under `story` it ships (and, once
  GitHub merged the PR, lands by fast-forward), so the skill never branches on
  prose to avoid a local merge.
- Watch-and-merge runs in `story` mode only, whenever the base is not gated and
  GitHub was read (plan limit, auto-merge off, no admin, no CI, ruleset without a
  checks rule, `protectBranches: false`); never when the protection or repository
  could not be read. "Green" is every check `pass`: a skipped check leaves the PR
  open (safe side). The merge is pinned with `--match-head-commit` and does not
  pass `--delete-branch` (it would touch the local checkout); `land` removes the
  local branch.
- `land` on a merged PR refuses a branch with commits its PR never had, or a
  PR whose head GitHub did not report, so deleting the branch never loses
  unpushed work.
- The watch judges only the pushed head: `headRefOid` and `statusCheckRollup`
  are read in one call, and a stale head is waited out to the time limit.
- Story mode's dependency order fails closed (round 1): a dependency counts
  as shipped only when its status on the base is done/verified or its PR is
  MERGED. Epic mode's sibling order (`prIsOpen`) predates this story and is
  left as it was.

- Round 2: under `story`, a PR `gh` cannot read is never landed by a local merge
  (`land` refuses; `autoland` ships). No GitHub origin lands locally and says
  why, since no PR can exist; a GitHub origin without `gh` is treated as unread,
  since a PR may have been opened by hand from the compare URL.
- Round 3: under `story`, only a branch with no PR (or no GitHub origin) lands
  locally; a CLOSED-unmerged PR is refused rather than guessed at. The watch
  never runs `gh pr update-branch`: a PR behind its base is left open for the
  user to update and ship again.

### Rollback Notes

Revert the commits; `"ship": "story"` in `.coding-flow/config.json` can be
removed alone to return this repository to `manual`. No data migration.

## Review findings

### Round 1 — FAIL (fresh reviewer, lens: safety of anything that writes outside the machine)

- [x] P1 — `bin/lib/ship-story.js:128-133,181` (called from `ship.js:456-457`): the watch reads `gh pr checks <branch>` for whatever head GitHub reports, never checks it is the pushed `head`; a stale green rollup of the previous commit lets `merge --match-head-commit <new head>` land a commit no CI judged. Read `headRefOid` + `statusCheckRollup` in one `gh pr view` call, stay `pending` until `headRefOid === head`, refuse to watch when `head` is null. Test: fake gh returns a stale head with green checks → no merge. (fixed: `readPrHead` reads `headRefOid,statusCheckRollup` in one `gh pr view`; `waitForChecks` judges only the pushed head, a stale one waits until the time limit; `watchAndMerge` refuses a null head; fake gh reports a stale head per poll and its `pr merge` honours `--match-head-commit`; the stale-head test was red against the round-1 code: 0 polls before the merge, 3 expected)
- [x] P2 — `ship.js:694-705` `prIsOpen` fails open: any gh error, or a dependency not yet shipped, counts as "not blocking". Unblock only when the dependency's PR is MERGED or its story dir is already on the base; an unread state blocks. (fixed: story mode uses `ship-story.js` `dependencyHold` — shipped only when its `## Status:` on `origin/<base>` (else `<base>`) is done/verified, or its PR is MERGED; open, closed, no PR, or unreadable blocks and is named with why. Epic mode's `prIsOpen` order is unchanged, pre-existing)
- [x] P2 — tests missing: a head that moved (fake gh `pr merge` must honour `--match-head-commit`), a `pending` check reaching the time limit, `gh pr merge` failing after green, `epic` mode on an unprotected base never watch-merging. (fixed: four tests, see Acceptance Traceability, criterion 7)
- [x] P2 — `docs/rules-and-limits.md:152` "Auto-merge eligibility" row describes epic mode only; name the story-mode rule. (fixed: the row is scoped to `epic` mode and states the story-mode rule; the story-mode and watch rows describe the fail-closed order and the head pinning)
- [x] P3 — `worktree-plan.js:535`: `autoland` runs the up-to-45-min watch synchronously; a killed watch reports a failure. Print that `ai-flow ship` can be run again, and say so in flow-run. (fixed: `shipChain` says so on a watch left open and on a failed or killed ship, naming the signal; flow-run's closure says it; `evals/cases/flow-run.json` holds triggers only, unchanged)
- [x] P3 — `worktree.js:627` `fastForwardToMergedPr` skips the "commits the PR never had" check when `pr.head` is null, then `branch -D`. Refuse when head is missing. (fixed: refused before any fetch or cleanup, nothing removed)
- [ ] P3 (pre-existing, not in scope) — `worktreeLand` ~237 lines; the story made it shorter. Leave.

### Round 2 — FAIL (fresh reviewer, lens: every configuration gets what the docs promise)

Round 1 fixes held; `test/ship-story.test.js` 30/30.

- [x] P1 — `bin/lib/ship-story.js:257-265` `mergedPullRequest` treats any gh failure as "not merged", so under `ship: "story"` with gh missing, unauthenticated or offline, `worktree land` (`worktree.js:627-628`) falls back to a local merge after GitHub merged the PR: a second merge commit, local base diverges from `origin/<base>`. Under story mode, return `{ unread }` and have land refuse with the reason; say plainly in `landOrShipChain`/`ship` when no PR is managed. Test with gh absent from PATH: no merge commit. (fixed: `mergedPullRequest` returns `{ merged }`, `{ unread }` (gh missing/unauthenticated/offline/5xx) or `{ local }` (no GitHub origin); `landGate` refuses `land` (and `--dry-run`) under `story` on `unread` — nothing merged or removed — and keeps `manual`/`epic` as before; autoland ships on `unread`, never lands; test with the fake gh failing (HTTP 502) and with gh absent from PATH was red against the round-2 code (it merged locally), plus a `manual` test that still lands)
- [x] P2 — `worktree-plan.js:535-539,552-562`: no origin or a non-GitHub remote under `ship: "story"` leaves the story stuck with a next step that cannot work. Land locally and say why, or refuse with "set `ship: manual` or add a GitHub origin"; add a `doctor` warning `ship_story_no_pr` (`checkAutoMergeGate`, `doctor.js:127`, returns silently without gh). (fixed: chosen behaviour: no GitHub origin (no remote, or another forge) lands locally and says "ship: story needs a GitHub origin and gh (…) — landed locally: no pull request exists that could be merged twice"; a GitHub origin without gh is item P1 (land refuses, autoland ships and prints the compare URL), since a PR may exist; `doctor` warns `ship_story_no_pr` for both)
- [x] P2 — `bin/lib/next.js:90-114,240-247`: after GitHub merged the PR, `next` still says `ai-flow ship` (compares against the unfetched local base); `ship` on a merged PR tries to arm/merge and fails. In story mode `next` checks `mergedPullRequest` and recommends `worktree land`; `ship` reports a MERGED PR and stops. (fixed: `next` `landOrShipItem`: under `story`, a merged PR recommends `ai-flow worktree land <name>`; `ship` `stopsOnMergedPr` reports a MERGED PR and stops before commit/push — no push, arm or watch)
- [x] P3 — docs drift: README Auto-merge paragraph, flow-ship skill bullet, `ship-story.js:5-6`, dry-run line `ship.js:495` still say "still has an open PR"; align with rules-and-limits. (fixed: README, flow-ship template (plugin synced), `ship-story.js` header and the `ship --dry-run` line say: every dependency shipped — done on `origin/<base>` or PR merged, anything unread holds it; rules-and-limits rows extended)
- [x] P3 — a successful watch-and-merge does not land (`worktree-plan.js:552-558`); land right away. (fixed: `shipChain` flags `mergedByWatch`; `landOrShipChain` then runs `landChain`, the same `worktree land` fast-forward path; fake gh records the merge and can merge into the bare repository)
- [x] P3 — the autoland message for a PR held by a dependency says "Once GitHub merged it" though nothing will merge it (`ai-flow.js:1073`); give the real next step. (fixed: `shipChain` flags `held`; autoland says to run `ai-flow ship` again from the worktree once the dependency is merged)
- [x] P3 — `doneOnBase` (`ship-story.js:87`) falls back to the local base; use `origin/<base>` only. (fixed: reads `origin/<base>` only; an unreadable ref or file is not done (fails closed))

### Round 3 — FAIL (fresh reviewer, lens: time and concurrency on GitHub)

Rounds 1–2 fixes held (regression tests pin observable behaviour). Clean: push/force-push during a watch, branch ahead of the merged PR, closed PR, two `autoland` at once, dependency order.

- [x] P1 — `bin/lib/ship-story.js:270,278-290` + `bin/lib/worktree.js:1012` (`landedElsewhere`): under `ship: "story"`, `landGate` treats an OPEN PR as `{ merged: null }` and `worktree land` does a local merge — reproduced: exit 0, "Landed: … merged", main moved, worktree removed, while GitHub will merge the PR too (twice merged, local base diverges). Also a PR held by a dependency, and a transient OPEN read right after the watch's merge. Fix: under `story`, refuse when the PR is OPEN ("a pull request is open; GitHub merges it; run land once it is merged"), `--dry-run` too; decide CLOSED-unmerged explicitly; land locally only with no PR at all or no GitHub origin. Test with `openPrs` holding the branch: non-zero exit, main unchanged, worktree and branch kept. (fixed: `mergedPullRequest` reports `open`/`closed`; under `story`, `landGate` refuses an open PR — "a pull request is open (#N); GitHub merges it; run `ai-flow worktree land` once it is merged" — and a PR closed unmerged — "reopen it or set `ship: manual` to land locally" — for `land` and `--dry-run`; only no PR or no GitHub origin lands locally; after the watch's merge `landOrShipChain` re-reads up to 5 times (`CODING_FLOW_MERGED_RETRY_MS`, 2 s) and otherwise stops with "run `ai-flow worktree land` again", never landing locally; the open-PR test was red against the round-3 code: exit 0, main moved)
- [x] P2 — `ship-story.js:196-211` `waitForChecks` merges on whatever checks exist at that poll; a later-registering workflow or external status is skipped. Require the same set of check names, all green, on two polls at least `graceMs` apart (or compare with the check names on `origin/<base>`'s last commit). (fixed: green counts only once the same set of check names is green on two consecutive polls at least `graceMs` apart; any non-green poll or a changed set restarts it; tested with a check appearing pending on the second poll, and one appearing green)
- [x] P2 — `ship-story.js:244`, `protect.js:217` (`strict: false`): sibling stories closing together each merge on checks run against the old base; the combined tree is never CI-judged. Read `mergeStateStatus` before the watch merge; on `BEHIND`, leave the PR open (or `gh pr update-branch` and watch the new head); document it. (fixed: `mergeStateHold` reads `mergeStateStatus` before the watch merges; `BEHIND` ("behind <base>: update the branch and run `ai-flow ship` again"), `DIRTY`, `BLOCKED` or an unreadable state leave the PR open and say why; the branch is never updated automatically; documented in `docs/rules-and-limits.md`)
- [x] P3 — `worktree.js:1136-1139` "already landed" shortcut removes worktree and branch while the PR is still open; under `story`, say the PR is still open. (fixed: `refuseWhilePrOpen` keeps worktree and branch, with the P1 message, in `land` and `--dry-run`, when the PR is open or closed unmerged)
- [x] P3 — protection switched off after arming: GitHub merges at once; one line in docs. (fixed: the "Auto-merge eligibility" row of `docs/rules-and-limits.md` says it, and the CHANGELOG)

Note (separate, pre-existing): a test placing a worktree printed "herdr: closed workspace" — a test may reach the user's real Herdr. Tracked outside this story.

### Round 4 — FAIL (fresh reviewer, lens: the tests themselves, can the suite be trusted)

Round 3 fixes each caught by a test, except one. Adjusted tests (3→4 polls, grace 5000→1000) not weakened.

- [x] P1 — `test/ship-story.test.js:406-417` "watch and merge stops at the time limit while a check is pending": 200 ms timeout vs fake-gh polls measured at 107–320 ms under load → one poll, `polls >= 2` fails. Drive it by poll count (sequence in the fake, or `CODING_FLOW_WATCH_MAX_POLLS`), not by the clock. (fixed: `CODING_FLOW_WATCH_MAX_POLLS` bounds `waitForChecks`; the test runs 3 polls under a 60 s limit and asserts exactly 3 and the time-limit message)
- [x] P1 — the "at least `graceMs` apart" half of the two-green-polls rule (`ship-story.js:214`) can be deleted with every test green. Add a test with a large grace, green checks, the watch ended after N polls: no merge despite 2+ green polls. (fixed: "watch and merge never merges green polls closer together than the grace period" — grace 600 s, 4 green polls, no merge; red with the clause deleted)
- [x] P2 — tests ending on a merge ride the default 5 s timeout (`:84`, `:278`, `:360`); raise `TIMEOUT_MS` to 60000 where success is a merge. (fixed: `MERGE_TIMEOUT_MS` = 60000 in every test that needs the checks to reach green)
- [x] P2 — the fake reports the local tip as GitHub's head (`fake-gh:85-91`), so "head matches" is a tautology; read the bare remote's ref. (fixed: the fake reads the head from `state.bare`, which the sandbox sets; "watch and merge never merges when the local tip differs from what was pushed", with a pushed-head control that merges)
- [x] P2 — `MERGE_STATE_HOLDS` (`ship-story.js:227`) lets `UNKNOWN` through (real GitHub answers it right after a push and it can hide `BEHIND`); the fake defaults to `CLEAN`. Hold on `UNKNOWN`/`DRAFT`; test both. (fixed: `DRAFT` holds; `UNKNOWN` is re-read once after a poll interval and holds if still `UNKNOWN`; tests for once, persistent and `DRAFT`; rules-and-limits and CHANGELOG updated)
- [ ] P2 — green-streak reset after a non-green poll untested (`ship-story.js:215`); `StatusContext` rollup entries and conclusions like `TIMED_OUT`/`ACTION_REQUIRED`/`STARTUP_FAILURE` never fed by the fake. (→ 29-09b)
- [ ] P3 — fake `pr merge` succeeds on a MERGED/CLOSED/DIRTY/BLOCKED PR where GitHub refuses. (→ 29-09b)

### Orchestrator decision after round 4 (cap reached) — one last bounded pass, then a focused confirmation

Four rounds is the cap. Every round 4 finding is about whether the tests prove the claim, plus one fail-open state (`UNKNOWN`). The code's claim is not widened; one bounded pass makes the suite prove what the story already claims: the two P1s, the `TIMEOUT_MS` P2, the fake's head read from the bare remote, and holding on `UNKNOWN`/`DRAFT`. The remaining P2/P3 (streak-reset test, `StatusContext` shapes and extra conclusions, fake merge leniency) go to a follow-up story (29-09b, "the fake gh answers like GitHub"). A focused confirmation of that pass closes the story.

### Confirmation of the bounded last pass — PASS (fresh reviewer)

No P0/P1. `test/ship-story.test.js` passed 47/47 at load average 22–25, and the poll-count test passed 5 times out of 5 run in parallel. Three mutations were caught: the grace clause, the fake's local-tip read, and the `DRAFT`/`UNKNOWN` holds. `CODING_FLOW_WATCH_MAX_POLLS` can only stop the watch. One assertion was tightened (`>= 2` → `=== 3`).

P3, left as is: three tests still use wall-clock windows under 1.5 s. Their outcome is the same for any poll count, so they cannot flake.
