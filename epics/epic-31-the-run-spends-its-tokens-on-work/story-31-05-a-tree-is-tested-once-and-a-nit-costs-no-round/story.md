# Story 31-05 — A tree is tested once, and a nit costs no round

## Status: in-progress

Added 2026-11-30 at the maintainer's request, from the binah-shelf run (epics 02 + 06):

- **The suite ran twice per fix round.** `verify` ran the full suite, then the project's
  pre-commit hook ran it again on exactly the same tree.
- **Minor findings each cost a full review round.** The maintainer's rule is that every
  finding gets fixed, P3 included. Each P3 fix then got a fresh reviewer and another suite.
  02-03 ran 6 rounds and 06-01 ran 4.

This repository already skips its own pre-push suite on a proved tree (19-11,
`scripts/tree-proved.js`), but that is not shipped: a project's hooks cannot use it.

## Execution mode

- Execution mode: STANDARD. Scout pre-step: no.

## Requirements

- **`ai-flow proved [--json] [--hook pre-push|pre-commit]`** exits 0 when the tree a hook
  is about to commit or push was already proved green by `verify`, and exits 1 otherwise.
  It prints why either way.
  - It reuses 19-11's judgement, which moves from `scripts/tree-proved.js` into `bin/lib`.
  - The script stays as a thin wrapper for this repository's hook.
  - **pre-push:** every pushed commit is HEAD, the working tree is clean, and the last
    verify for this tree token and policy fingerprint is green. These are today's rules.
  - **pre-commit:** the tree being committed (the index, with nothing unstaged in tracked
    files) has the same tree token as the last green verify under the same policy
    fingerprint.
  - A run file it cannot read is no proof (36-01).
- **A hook documented for projects.** `docs/` shows a pre-commit and a pre-push hook of the
  form `ai-flow proved --hook <name> || <project test command>`.
- **A `doctor` warning.** `doctor` warns when an installed git hook (`core.hooksPath`, or
  `.git/hooks`) runs the project's test command without `ai-flow proved`. It names the
  one-line fix. The warning never fails `doctor`.
- **A nit costs no round.**
  - **Verdict:** in `/flow-review`, the verdict depends only on P0, P1 and P2.
    - A round whose findings are all P3 is a PASS; the P3 findings are listed.
    - A round with a P2 that is recorded as a deliberate tradeoff in `## Decisions` is also
      a PASS.
  - **After a PASS** (`/flow-run`, review section):
    - every P3 is fixed, or recorded as declined with a reason;
    - `verify` runs once on the fixed tree;
    - no new review round is needed.
    - A fix that touches more than the P3 finding names, or touches behaviour, needs a new
      round.
  - **`ai-flow review capture`** accepts `--verdict pass` with `--p3 > 0` and no next round.
    19-09's rule ("a FAIL is cleared by a review round") still holds for P0, P1 and P2.
- **Skills:** the `templates/` files change, then `plugin sync`. Each skill changed also
  gets one eval prompt.

## Acceptance Criteria

- [x] Given a green verify on the current tree and a clean worktree, when
      `ai-flow proved --hook pre-push` reads pre-push lines for HEAD, then it exits 0 and
      says "already proved"; given one more edit, then it exits 1 and says why.
- [x] Given a green verify, then everything staged and nothing unstaged in tracked files,
      when `ai-flow proved --hook pre-commit` runs, then it exits 0; given an unstaged
      change, or a staged tree different from the proved one, then it exits 1.
- [x] Given a red last verify on this tree, or an unreadable run file, then `proved` exits
      1 for both hooks.
- [x] Given this repository's `.githooks/pre-push`, then it behaves exactly as before, and
      the existing tree-proved tests pass unchanged.
- [x] Given a project whose pre-commit hook runs `npm test` without `ai-flow proved`, then
      `doctor` warns and names the fix; given a hook that calls `ai-flow proved` first,
      then it does not warn.
- [x] Given a review round with only P3 findings, then `/flow-review` says PASS, and
      `review capture --verdict pass --p3 2` is accepted without a new round. Given a
      round with a P1, then FAIL as today.
- [x] Given the flow-run and flow-review skills, then they state the after-PASS rule (fix
      or decline each P3, one verify, no new round unless the fix goes beyond the finding),
      and `plugin check` is in sync.

## Decisions

- **pre-commit compares the staged tree's token, computed the same way.** The tree
  token (`identity.js`) hashes the top-level listing of the *working tree* (tracked
  changes plus untracked, non-ignored files) minus `.coding-flow/`, `epics/`,
  `specs/`, `.specify/`. pre-commit computes `stagedTreeToken`: `git write-tree` of
  a throwaway copy of the index (the real index is never written), then the same
  listing hash (`tokenOfTree`, extracted from `computeTreeToken`). Equal tokens mean
  verify ran exactly the tree being committed. An untracked file verify saw but the
  commit leaves out makes the tokens differ, so it is not proved — correct, the tests
  may have read it. `--git-path index` honours `GIT_INDEX_FILE`, so `git commit -a`
  and `git commit <paths>` (temporary index) are judged on what they commit.
- **"Nothing unstaged in tracked files" excludes the dirs outside the token.**
  `git diff --name-only` with the token's exclude pathspecs: an unstaged
  `## Status: done` in the story file, or a ledger written by verify, does not stop
  the proof, because the token never counted them.
- **`proved` is a core module** (`bin/lib/proved.js`): it needs only audit,
  identity and policy-fingerprint, no story data. `scripts/tree-proved.js` keeps
  its `judgeTree` export and its exact output; it reads stdin through the module,
  which skips stdin only when it is a terminal.
- **No `--hook`: the working tree as it stands**, with no commit or push
  conditions — a read-only "is what I have proved" query that never waits on stdin.
- **An unknown `--hook` is refused with exit 1**, so `proved --hook typo || npm test`
  still runs the suite.
- **`review capture` needed no code change.** It already accepts a pass with P2/P3
  counts and no `--accept`; 19-09's round rule after a fail is unchanged. What made
  a nit cost a round was the order: a pass captured before the P3 fix goes stale when
  the fix moves the tree. The skills now say to capture the pass once the P3s are
  fixed or declined and the one verify ran, so the review names the fixed tree. New
  tests pin the behaviour (P3-only pass, P3 pass as the round after a fail, P1
  still refused).
- **doctor's test command** is what verify would run (`resolveCheckCommands`:
  `config.validation`, else the package.json scripts), with `npm test` and
  `npm run test` treated as one. A line counts only if it is not a comment; a hook
  naming `ai-flow proved`, `ai-flow.js proved`, `coding-flow proved` or
  `tree-proved` is not warned about (this repository's own pre-push).
- **Round 1 fixes (fresh implementer).**
  - **An empty `--hook` is refused** (P1): `--hook` last, before another flag
    (`--hook --json`), `--hook ""` or `--hook=` exits 1 with "`--hook needs a
    value`", never falls back to the working-tree verdict.
  - **The hook checks never write the real index** (P3). `GIT_OPTIONAL_LOCKS=0`
    covers `git status`, but git 2.43's `git diff` refreshes the index whatever the
    variable says, and pre-push's `currentTreeToken` ran `git stash create`, which
    writes it too. So pre-commit's two `git diff` reads run on a throwaway copy of
    the index (`withIndexCopy` in `identity.js`, shared with `stagedTreeToken`), and
    pre-push, once `git status --porcelain` is empty, takes HEAD's token
    (`tokenOfTree(HEAD)`) — the value `currentTreeToken` gives a clean tree. No
    `--hook` keeps `currentTreeToken`, as `verify` and `status` do: it is not run
    inside a hook.
  - **doctor counts only a gate** (P3): a line running the test command is quiet
    only when the text before the command, on that line, is an
    `ai-flow|ai-flow.js|coding-flow proved` call with `--hook <this hook>` ending in
    `||` (an opening `{` or `(` allowed). `proved; npm test`, a proved call on the
    line before, no `--hook`, another hook's name and `… || lint && npm test` warn.
    `tree-proved` (this repository's pre-push, whose rules are pre-push's) silences
    pre-push only.
  - **STRICT's two clean rounds** (P3): flow-run says a P3-only pass counts as a
    clean round, and its P3 fixes and capture belong to it, never a second round.
  - **The staged policy** (P3, fixed rather than declined): pre-commit refuses when
    `.coding-flow/config.json` or `harness.json` has unstaged changes, since the
    policy fingerprint reads the working copy; the rest of `.coding-flow/` stays out
    of the check.
- **Round 2 P3s fixed after the PASS (no new round).**
  - **doctor's gate reads two more correct forms**: redirections on the proved
    call (`>/dev/null 2>&1`, `&>…`, `>> log`, `<in`) are set aside before the
    `[^|;&]` check, so their `&` is no separator; a pipe or `;` still warns. A line
    inside `if ! ai-flow proved --hook <this hook>; then` … `fi` (nested
    `if`/`fi` counted) is gated up to an `else`/`elif` of that `if`, whose branches
    run when the tree is proved. `if proved` (no `!`), another hook's name, the
    `else` branch and a command after `fi` warn. `then` on its own line or a
    one-line `if …; then npm test; fi` still warn (not named by the finding).
  - **"never writes the index" says "with `--hook`"** in the CHANGELOG, the
    `proved.js` header and the rules-and-limits row: without `--hook`,
    `currentTreeToken` runs `git stash create`, as recorded above.
- **develop was merged into the story branch** before starting: 19-11 and 36-01,
  whose code this story moves, were on develop and not on the 31-01/31-02 base.

## Commands

```bash
npm test
```

## Result

What changed:

- `bin/lib/proved.js` (new, core): 19-11's judgement (`judgeToken`, `judgeTree`)
  moved from `scripts/tree-proved.js`, plus `judgeIndex` (pre-commit) and the
  `ai-flow proved` command; `bin/lib/identity.js` gains `stagedTreeToken` and
  `tokenOfTree` (extracted, same hash); `scripts/tree-proved.js` is a thin wrapper.
- CLI: `bin/ai-flow.js`, `bin/lib/usage.js` (usage line, flag list),
  `bin/lib/commands.js` (help entry).
- `bin/lib/doctor.js`: `checkHookReruns`, warning `hook_reruns_suite`.
- Skills: `flow-review` (Severity: the verdict depends on P0–P2; Output: when a
  P3-only pass is captured), `flow-run` (Review Before Done: the after-PASS rule);
  `plugin sync`; one eval prompt each.
- Docs: `docs/QUICKSTART.md` (the project hooks), `docs/rules-and-limits.md`
  (two rows), `docs/contributing.md` (module table), `CHANGELOG.md`.

Tests run (named files only, no full suite):
`test/proved.test.js` (9, new), `test/review-rounds.test.js` (13, one new),
`test/pre-push-hook.test.js` and `test/proof-reuse-in-process.test.js` (unchanged,
green), `test/layering.test.js`, `test/cli-help.test.js`, `test/plugin.test.js`,
`test/skill-evals.test.js`, `test/ceremony.test.js`, `test/review.test.js`,
`test/review-verdicts.test.js`. `plugin check` in sync.

| Acceptance criterion | Test |
| --- | --- |
| pre-push: proved tree exits 0 "already proved"; one more edit exits 1 with why | `proved.test.js` — "proved --hook pre-push: …" |
| pre-commit: all staged exits 0; unstaged change or another staged tree exits 1 | `proved.test.js` — "proved --hook pre-commit: everything staged …", "… untracked, unstaged …", "… story text …", and the end-to-end `git commit -a` hook test |
| red last verify or unreadable run file exits 1 for both hooks | `proved.test.js` — "a red last verify, or an unreadable run file …" |
| this repository's pre-push behaves as before; tree-proved tests unchanged | `pre-push-hook.test.js`, `proof-reuse-in-process.test.js` (not edited, green) |
| doctor warns on `npm test` without `ai-flow proved`, names the fix; not with it | `proved.test.js` — the two doctor tests |
| P3-only round is PASS; `capture --verdict pass --p3 2` without a new round; P1 still FAIL | `review-rounds.test.js` — "a pass with only P3 findings …"; skill text in `flow-review/SKILL.md` (Severity) |
| skills state the after-PASS rule; `plugin check` in sync | `flow-run/SKILL.md` (Review Before Done), `flow-review/SKILL.md` (Output); `plugin.test.js` |

Round 1 fixes: `bin/lib/proved.js` (empty `--hook` refused, git reads without
index writes, unstaged policy check), `bin/lib/identity.js` (`withIndexCopy`,
`tokenOfTree` exported), `bin/lib/doctor.js` (`gatedBy`, `runsUngated`),
`flow-run/SKILL.md` (STRICT line) + `plugin sync`, `docs/rules-and-limits.md`,
`CHANGELOG.md`. New tests in `test/proved.test.js`: "`--hook` with no value …",
"… never write the real index", "… unstaged change to the policy file …", "doctor
warns unless … gates the test command on its line". No test edited or removed.

Round 2 P3 fixes (after the PASS, no new round): `bin/lib/doctor.js`
(`withoutRedirections`, `linesGatedByIf`), `bin/lib/proved.js` (header comment),
`CHANGELOG.md` and `docs/rules-and-limits.md` (the gate's forms, "with `--hook`").
New test in `test/proved.test.js`: "doctor counts redirections on the proved call
and an `if ! … proved --hook <this hook>; then … fi` block as a gate" (4 quiet
forms, 6 that still warn). Ran `test/proved.test.js`, `test/pre-push-hook.test.js`,
`test/layering.test.js`: 26/26 green; no test edited or removed.

### Rollback Notes

Revert the story's commit. `scripts/tree-proved.js` goes back to holding the
judgement itself; no data format changed (run files, ledger and review evidence are
read and written as before), so nothing needs migrating.

## Review findings

### Round 1 — FAIL

Reviewed `git diff 3fc1293 6c808d1` (fresh reviewer). Ran `test/proved.test.js`,
`test/review-rounds.test.js`, `test/pre-push-hook.test.js`,
`test/proof-reuse-in-process.test.js`: 62/62 green. `plugin check` in sync; no
existing test edited or removed (`test/` diff: one new file, one appended test, one
`CORE` entry in `layering.test.js`). Criteria 1–7 are met and tested; the pre-push
wrapper prints the same strings as before. Fail-closed paths checked and holding:
stale token, other policy fingerprint, untracked file verify saw, partial staging,
`git commit <paths>` / `commit -a` (GIT_INDEX_FILE), unresolved merge (`write-tree`
fails → no token), pushed ref ≠ HEAD, deleted ref lines, unknown `--hook`, unknown flag.

- [ ] P1 bin/lib/proved.js:132 — `--hook` given with no value falls back to the no-hook
  mode and can exit 0 on a tree the hook never had proved. `getFlagValue("--hook", null)`
  returns `null` when the flag is last or followed by another `--flag`, so
  `ai-flow proved --hook || npm test` (or `--hook $HOOK` with an empty variable, or
  `--hook --json`) judges the working tree only. Reproduced: after a green verify on
  `main`, piping `refs/heads/other <other sha> refs/heads/other 000…` into
  `ai-flow proved --hook` printed `proved: already proved …` and exited 0 (the suite is
  skipped for a push of an unverified branch), while `--hook pre-push` correctly exited
  1; with a partially staged file, `proved --hook` exited 0 while `--hook pre-commit`
  exited 1. This is the same typo class the story refuses for `--hook typo`
  (Decisions: "so `proved --hook typo || npm test` still runs the suite"). — fix: when
  `--hook` is present in the args without a value (or with an empty one), refuse with
  exit 1 like an unknown hook; add the case to the "unknown hook is refused" test.
- [ ] P3 bin/lib/proved.js:90 — the pre-commit check's porcelain `git diff` refreshes and
  writes the real index's stat cache (verified: `.git/index` mtime moves after a
  `touch`), and during `commit -a` that is git's own `index.lock`. Content-neutral, but
  the module says "Read-only" and the Decisions say the real index is never written. —
  fix: run the git reads with `GIT_OPTIONAL_LOCKS=0` (also covers the pre-push
  `git status --porcelain`).
- [ ] P3 bin/lib/doctor.js:455 — any line matching `ai-flow proved` silences the warning
  for the whole hook: `ai-flow proved --hook pre-commit; npm test` (suite still runs
  every time), `ai-flow proved || npm test` with no `--hook`, or a pre-push hook calling
  `--hook pre-commit` (pushes of non-HEAD commits skip the suite) are not warned. —
  fix: warn unless the proved call is on the same line as the test command, joined by
  `||`, with `--hook` naming this hook.
- [ ] P3 templates/.claude/skills/flow-run/SKILL.md:288 — "STRICT needs two clean rounds
  in a row" is not reconciled with the new rule: is a P3-only pass a clean round, and
  does the post-fix capture (no new round) count as the second? — fix: say it in one
  line next to the after-PASS paragraph.
- [ ] P3 bin/lib/proved.js:90 — `.coding-flow/` is excluded from the unstaged check and
  the policy fingerprint is read from the working tree, so a commit that stages a
  different `.coding-flow/config.json` (another `validation`) than the working copy is
  judged under the working copy's policy. The code committed is the code proved, so low
  impact. — fix: decline with a reason in Decisions, or include tracked policy files in
  the unstaged check.

### Round 2 — PASS

Reviewed `git diff 3fc1293 HEAD` (fresh reviewer, whole story diff). Ran
`test/proved.test.js`, `test/review-rounds.test.js`, `test/pre-push-hook.test.js`,
`test/proof-reuse-in-process.test.js`, `test/layering.test.js`: 70/70 green.
`plugin check` in sync. `test/` diff is additions only (new `proved.test.js`, one
appended test, one `CORE` entry). Round 1 is fixed, each with a behavioural test: the
empty `--hook` (last, before a flag, `""`, `=`) exits 1 ("`--hook with no value …`");
both hooks leave `.git/index` bytes and mtime untouched ("… never write the real
index"; the index copy's temp dir is removed in `finally`, no lock taken, none left in
`TMPDIR`); doctor needs `proved --hook <this hook> ||` on the same line ("doctor warns
unless …"); the STRICT line is in flow-run; an unstaged policy file is refused.
Criteria 1–7 met and tested as the Result table says. Fail-closed paths checked and
holding: stale token, other policy, untracked file verify saw, partial staging,
`commit -a` (GIT_INDEX_FILE, end-to-end test), pushed sha ≠ HEAD, unknown and
mistyped flags (`--hok`, `-hook` refused by the flag list). pre-push on a clean tree
takes `tokenOfTree(HEAD)`, the same value `currentTreeToken` gave; `tree-proved.js`
prints the same strings. `node bin/ai-flow.js doctor` here shows no
`hook_reruns_suite`; the warning never changes doctor's exit code.

- [ ] P3 bin/lib/doctor.js:436 — the gate regex refuses any `&` or `;` between the
  proved call and `||`, and reads one line only, so two common, correct gates are
  warned as ungated: `ai-flow proved --hook pre-commit >/dev/null 2>&1 || npm test`
  (the `&` of `2>&1`) and the `if ! ai-flow proved --hook pre-push; then` / `npm test`
  / `fi` form this repository's own pre-push uses (exempt only through `tree-proved`).
  Reproduced on a throwaway project: both hooks got `hook_reruns_suite` saying the
  command runs "without `ai-flow proved` gating it". Warning only. — fix: allow
  redirections (`\d*>&\d+`, `>/dev/null`) before `||`, and treat a test command inside
  an `if ! … proved --hook <this hook>…; then … fi` block as gated; or decline with a
  reason (the documented form is the one-line `||`).
- [ ] P3 CHANGELOG.md:11 — "the check never writes the git index" holds for `--hook`
  only: `ai-flow proved` with no `--hook` runs `currentTreeToken` (`git stash create`)
  and moved `.git/index`'s mtime in a probe after a `touch`; the module header
  (`bin/lib/proved.js:8`, "Read-only") says the same. Decisions record this as
  intended. — fix: say "with `--hook`" in the CHANGELOG line and the header.
