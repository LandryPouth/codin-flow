# Story 19-11 — One tree is proved once

## Status: in-progress

Risk: STANDARD (`worktree land`'s re-verify, the `flow-run` skill). Owner: agent.

## Why

On 2026-11-25 the unattended run started 15 verifies in three hours, not
counting the `npm test` runs and pre-push suites. The full suite takes 8 to 13
minutes on a loaded machine, so the two heavy slots stayed full and agents
spent more time waiting for a slot than working. Most of those runs proved a
tree that had already been proved:

- **Landing ran the suite three times per story.** The run's land script ran
  `verify --story`. `worktree land` requires that fresh verify, merges
  fast-forward, and then runs its own re-verify (`verifyStoryOnce`, no reuse).
  The script then ran `verify --base` on develop. After a fast-forward,
  develop's tree is the story's tree: the last two runs proved nothing new.
- **Agents ran `npm test` and then `verify`.** `verify` runs the same suite.
- **Agents merged develop each time another story landed**, then re-verified.
  The land step merges develop and verifies the result anyway.

The interim fix lives in the run's scripts (see the 2026-11-25 entry in
`docs/plans/autonomous-run.md`). This story moves it into the tool so every
user gets it.

## Requirements

- **`worktree land` reuses the story's proof.** It already refuses without a
  fresh, green story verify. When the merge is a fast-forward, the landed tree
  is the tree that verify proved, under the same policy. In that case land
  skips its post-merge re-verify and says
  `re-verify skipped: <tree> was proved by <evidence>`. When the target moved
  (a rebase replay or a merge commit), the tree is new and the re-verify runs
  as today. `--reverify` forces it.
- **The landed evidence says how the tree was proved.** Land's journal entry
  and `status` name the evidence that proved the landed tree, whether it was
  reused or freshly run, so the proof chain stays readable.
- **The `flow-run` skill says verify is the suite.** It gets one short
  paragraph:
  - `verify` runs the project's checks, so don't run the test command right
    before it;
  - while fixing, run only the affected test files;
  - run one `verify` before reporting;
  - don't merge the base branch into a story branch on every landing
    elsewhere, because landing merges it and proves the result.
- **The `epic-run` guidance in `docs/` says the same** wherever it describes
  the implementer's loop.

## Acceptance Criteria

- [x] Given a story with a fresh green verify and a target that has not moved,
      when `worktree land` runs, then it lands without running the validation
      commands again. It prints that the re-verify was skipped and names the
      evidence. (Test: the validation command appends to a file; the file has
      one line, the story verify's, after land.)
- [x] Given a target that moved since the story verify, so that land rebases
      or merges, then the post-merge re-verify runs. A red re-verify still
      rolls the landing back.
- [x] Given `--reverify`, then the re-verify runs even on a fast-forward.
- [x] Given a policy change (`harness.json`) between the story verify and
      land, then the verify is stale and land refuses, as today.
- [x] Given this repository's `pre-push` hook (`.githooks/pre-push`) and a
      pushed commit whose tree has a fresh green verify (same tree token and
      policy fingerprint), when the branch is pushed, then the hook says
      "already proved" and does not rerun `npm test`; on any other tree it
      runs the suite as today. (One PR per story, 2026-11-25, pushes right
      after the story's verify: without this every story runs its suite twice.)
- [x] The `flow-run` skill template carries the paragraph above.
      `plugin sync` is run, and its eval case covers "runs the test command
      right before verify" as a miss.

## Edge Cases

- A worktree with uncommitted changes: the tree token differs from the
  committed tree, so the existing staleness check refuses.
- A story verify made with `--no-cache` or `--clean-env` is a normal proof
  and can be reused.
- A tree the target already ran under the same policy is never reused: the
  story proof is reused only when the target holds no verify of that tree and
  policy besides the story's own (a red `--reverify`, a newer or another run
  sends land to a full re-verify). (Test: `test/worktree-land-proof-reuse.test.js`
  "a red --reverify of the landed tree is never outweighed by the older green
  story proof: the next land re-verifies".)

## Out of Scope

- How many heavy runs share a machine. That is story 19-03, which now also
  reads the load average.
- Skipping the pre-push hook's suite: it is the user's hook, not the tool's.

## Review findings

### Round 1 — PASS from the reviewer, FAIL by the orchestrator (STRICT: what counts as proved)

- [x] P1 (raised from P2 by the orchestrator) scripts/tree-proved.js:63-66 — pre-push takes the latest *green* verify of the tree, not the latest verify: green then red on the same tree → the hook skips `npm test` while `audit --check` says red and land refuses — fix: the last verify matching tree+policy decides, and it must be `ok`; test green→red refuses the skip.
- [x] P2 worktree.js reusableStoryProof trusts a hand-edited `runs/*-verify.json` (ok:true) — land used to be the one run the tool made itself; state it in docs/rules-and-limits.md (the verify cache trusts these files too).
- [x] P2 the proof matches the tree token only: gitignored files the tests read (`local.cfg`), `epics/` and `.coding-flow/` changes, a `config.json` field outside the policy are not covered — reuse the cache's storyDigest/fixerRootsDigest checks where they apply, and state the rest as a limit.
- [x] P2 no test for a dirty target under the same policy — add one.
- [ ] P2 the first verify timed out under load (1200 s); prove the tree once after the fixes.

Held: a commit after the proof, dirty worktree, untracked file, pushed sha ≠ HEAD, target with local commits, other policy/harness.json all re-verify or refuse; `--reverify`; red re-verify rolls back; amended same tree reuses (correct); `--clean-env`; copied proof labelled reused; 6 tests fail on old code, 4 fail when the checks are removed.

### Round 1 fix — verify NOT PROVEN on the gates (commands green)

- [x] coverage 63.7% < 80%: `bin/lib/worktree.js` 1151-1162, 1189-1190 not executed in-process; `scripts/tree-proved.js` absent from the report (exercised only through child processes) — add in-process tests that call the functions directly (keep the end-to-end ones).
- [x] function size grew: `worktreeLand` 243→257, `withFileLock.waitTimeoutMs` 119→133, `buildStatusModel` 91→94 — extract the proof-reuse decision out of `worktreeLand` (and the new parts of the other two) so none grows; behaviour unchanged.

### Round 2 — FAIL (fresh reviewer, lens: can a proof be reused when it should not be)

No wrong reuse found. But the normal flow never reuses:

- [x] P1 bin/lib/worktree.js:1159-1164 `reusableStoryProof` — the `storyDigest` and `fixerRootsDigest` checks (added in round 1) block reuse on the prescribed path: flow-run writes `## Status: done`/`## Result` after the green verify, and any target-only `.coding-flow/` state file changes the fixer-roots digest, so land always re-runs the suite. The skipped re-verify (`verifyStoryOnce({ story: null, skipCoverage: true, runFix: false })`, worktree.js:1080) never reads the story text nor runs fixers, and `isStale` (:1012) already accepts a story text edited after its verify — fix: drop both conditions (keep tree token, policy fingerprint, `ok`, commands green); turn test/worktree-land-proof-reuse.test.js:204 into "story text edited after the proof is reused, suite count 1"; align docs/rules-and-limits.md:137 and the CHANGELOG. Reproductions: scratchpad repro1911.sh (`plain`|`done`), repro-fix.sh (`plain`|`plain local`).
- [x] P3 scripts/tree-proved.js:54 — a red run whose file was trashed (ledger line kept) is dropped, so an older green decides and pre-push skips — keep ledger entries with a missing file; a latest matching entry with no file is not proved.
- [x] P3 bin/lib/worktree.js:856 — `land --dry-run` wording narrower than the code (also requires the commands ran green) — align after P1.

### Round 3 — PASS (fresh reviewer, lens: shipped behaviour matches the claims end to end)

No P0/P1. 44/44 on the four touched test files.

- [x] P2 — `test/worktree-land-proof-reuse.test.js:64-68`: `verifyStory` commits the run files, so no end-to-end test exercises the real case where `.coding-flow/runs/` is gitignored and `recordLand` must copy the proof (`worktree.js:1201-1204`) before the worktree is removed. Add one end-to-end variant with `.coding-flow/runs/` ignored and no evidence commit; assert `provedBy.evidence` exists in the target after land and the counter is 1. (fixed: end-to-end test with `.coding-flow/runs/` gitignored and no evidence commit; red when recordLand runs after the cleanup)
- [x] P3 — `templates/.claude/skills/flow-run/SKILL.md:60` and `docs/plans/autonomous-run.md:23` say "landing merges it"; land rebases then fast-forwards. Reword: "landing brings the base in (a rebase) and proves the result". (fixed: both reworded to "brings the base in (a rebase) and proves the result"; plugin synced)
- [x] P3 — `scripts/tree-proved.js:482-484` trusts any `ok` verify of the tree+policy; it holds because `config.validation` is in the policy fingerprint. Say so in one comment line. (fixed: one comment line above the proof filter)

### Round 4 — FAIL (fresh reviewer, lens: concurrency, state on disk, failure in the middle)

- [x] P1 — `bin/lib/worktree.js:1138-1160` `reusableStoryProof` reuses an older green story verify even when the target holds a newer red verify of the same tree and policy (`land --reverify` red → rolled back → plain `land` skips the re-verify and lands the tree as "proved"). Contradicts "the last verify of a tree decides", which pre-push already enforces (`scripts/tree-proved.js:55-57`). (fixed: narrowed rule — `targetRanTree` reads the target's `collectAll`; any verify of the tree+policy besides the story's own (same file and id) means a full re-verify; end-to-end test red `--reverify` then plain `land` runs the suite again, red before the fix; in-process test for red and other green runs)
- [x] P2 — `worktree.js:984-990`: a crash between the fast-forward and `recordLand` on the reuse path, then a retry through `alreadyLanded`, cleans up the worktree with no land record (and, runs gitignored, the proof is gone). Untidy, not a false proof. (fixed: `recordThenCleanUp` — with no land record for the story, the same reuse check runs and `recordLand` copies and records before `landCleanup`; otherwise nothing is recorded; two end-to-end tests, crash retry and a moved target)
- [x] P3 — `worktree.js:1173-1176` `recordLand` copies the proof with a non-atomic `copyFileSync`, and skips the copy when a file of the same name exists even if it is a different run. (fixed: `copyProof` writes through a temporary file and a rename; skips only on identical bytes, otherwise a fresh non-colliding `*-verify.json` name that the record names; in-process tests for the collision and the identical file)

### Orchestrator decision after round 4 (cap reached) — narrow the claim

Four rounds is the cap. The claim is narrowed rather than iterated: **land reuses a story proof only when the target holds no verify of that tree and policy other than the story's own** (any verify of the same tree in the target — red, or simply different — sends land back to a full re-verify). That is strictly more conservative than the P1 fix the reviewer proposed and cannot reuse a proof a later run contradicts. P2 and P3 are fixed in the same pass. One focused confirmation of the narrowed rule closes the story.

### Confirmation of the narrowed rule — PASS (fresh reviewer)

No P0/P1; 35/35 on the two reuse test files; reverting `targetRanTree` turns the red-then-land test red (count 2, not 3). P3s left for a follow-up: an unparseable red run file is skipped by `collectAll` (`audit.js:233-235`, same as pre-push); a ledger entry naming file X with another id hides a different file at X (`audit.js:268-270`); `targetRanTree` runs outside the `try` after the fast-forward (`worktree.js:1167`), so a throw leaves the merged tree unverified with no reset — fail closed by catching it as "ran".
