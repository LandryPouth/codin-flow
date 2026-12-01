# Story 36-07 — A tag push tests nothing new

QUICK.

## Why

`npm run release` (`scripts/release.mjs`) ends with `git push origin v0.17.0`.
This repository's `.githooks/pre-push` asks `scripts/tree-proved.js` (a wrapper
over `bin/lib/proved.js`, story 31-05) whether the push is proved. A tag line is
never "HEAD with a green verify of this tree", so the hook ran the whole suite
(15–25 min under load) for a push that adds no code: the tagged commit was
already pushed, and tested by CI, on main or develop.

## Acceptance criteria

- [x] Given a push of a lightweight tag alone on a commit a branch of the remote already holds, when the pre-push hook runs, then it exits 0 without running `npm test` and says `tag <name> points at <sha7>, already on <remote>/<branch>: nothing new to test` — even with a dirty working tree.
- [x] Given the same push with an annotated tag (the pushed sha is the tag object, not the commit), then the same.
- [x] Given a tag on a commit no branch of that remote holds (a commit not pushed, or pushed only to another remote), when the hook runs, then `npm test` runs.
- [x] Given a tag pushed together with a branch (a branch update or creation; a deletion line adds no code and is ignored, as the branch rules ignore it), or a tag pushed to a branch ref, or a sha that is not a commit, then the existing branch rules decide, unchanged.
- [x] `ai-flow proved --hook pre-push` gives the same verdicts; the existing pre-push and proved tests pass unchanged.
- [x] CHANGELOG `[Unreleased]` → `### Fixed`; the 31-05 row of `docs/rules-and-limits.md` says what a tag-only push needs.

## Commands

```
npm test
```

## Decisions

- **Where the judgement lives:** `judgeTagPush` in `bin/lib/proved.js`, tried first by `judgeTree`; it returns a verdict or `null`, and `null` (anything it does not recognise, or any git error) falls through to the branch rules. Fail closed means "the old rules apply", not "refuse": a lightweight tag on HEAD with a green verify of the clean tree was already proved before and still is.
- **A tag-only push:** every non-deletion line has `refs/tags/*` as both its local and its remote ref, and there is at least one. Each sha peels with `git rev-parse --verify --quiet <sha>^{commit}` (lightweight and annotated alike; a tag on a tree or blob fails and falls through) and must be in `git for-each-ref --contains <commit> --format=%(refname) refs/remotes/<remote>/` (round 2: full refnames, so `refs/remotes/<remote>/HEAD` is dropped by name and the message names the real branch, `origin/main`, never bare `origin`; the first matching branch by name is named).
- **Exactly that remote (round 2):** `<remote>` must be one of `git remote` (a URL is not, so the tag path is skipped), and a ref under `refs/remotes/<remote>/` that also sits under `refs/remotes/<other>/` for a remote `<other>` named `<remote>/…` belongs to that other remote and is dropped (remotes `o` and `o/x`). `remote.<name>.fetch` is not read: a custom refspec that maps branches outside `refs/remotes/<remote>/` finds none, so the suite runs (fail closed).
- **The remote's name:** git calls pre-push with the remote's name as `$1` (the URL when the push names no remote). `.githooks/pre-push` now passes `"$1"` to `tree-proved.js`, which passes it on; only `<remote>/` branches count. A URL matches no remote-tracking branch, so the suite runs. Round 2 (review P1): `ai-flow proved` takes `--remote <name>` (a project's hook: `ai-flow proved --hook pre-push --remote "$1" || npm test`, as `docs/QUICKSTART.md` shows), registered in the usage table and its flag list; an empty value is refused with exit 1, like `--hook`. Without `--remote`, the tag path is not taken at all and the branch rules decide: a branch only fetched from another remote shows that someone pushed the commit, not that this suite tested it. The round-1 claim that "any remote-tracking branch counts" without a name was wrong for that reason.
- **doctor (round 2):** its `hook_reruns_suite` gate pattern already allows other flags on the proved call (`[^|;&]*` around `--hook <hook>`), so `ai-flow proved --hook pre-push --remote "$1" || npm test` and the `if ! …; then` form stay quiet; a test now pins that. Its warning still suggests `ai-flow proved --hook <hook> || <command>`: that form is valid for both hooks (without `--remote` a pre-push only loses the tag shortcut), and the existing test pinning that message is left as is.
- **The working tree does not count for a tag-only push:** a tag pins a commit, not the tree, and that commit is already on the remote; what is uncommitted is not pushed.
- **Stale refs, residual risk (round 2, corrected):** remote-tracking refs are as fresh as the last fetch or push. A missing ref only makes the suite run. But a stale one, for a branch since deleted or force-pushed on the remote and not pruned (`git fetch --prune`), still "holds" a commit the remote no longer has, so a tag push can send that commit back untested. Accepted, not mitigated: the commit was on that very remote's branch once (pushed by this hook or fetched from that remote, where CI ran on it), and the push adds only a tag on it, no branch. Requiring the remote's default branch would not close it (a default branch can be force-pushed too) and would refuse the common case of tagging a release branch; asking the remote (`git ls-remote`) would put the network in a hook. A project that needs the guarantee leaves `--remote` out and gets the branch rules.
- **Deletion lines (round 2 P3, no behaviour change):** `git push origin :feature v1` (a branch deletion plus a tag) is a tag-only push and is proved. A deletion line sends no commit, so it adds no code to test; the branch rules already skip deletion lines (`localSha` all zeros), and the tag path filters them the same way before checking that every remaining line is a tag. Criterion 4 now says so. Not unsafe: what the push adds is the tag alone, on a commit the remote's branch already holds.
- **`--remote` without `--hook pre-push` (round 2 P3, declined):** accepted and ignored, not refused. git passes no remote to pre-commit and the working-tree check has none, so the flag can only ever narrow what pre-push proves; elsewhere it changes nothing, and nothing is proved that would not be without it. Refusing it with exit 1 would turn `ai-flow proved --hook pre-commit --remote "$1" || npm test` into a full suite on every commit, while doctor (a test pins it, in the pre-commit quiet list) treats that line as a valid gate; the two would then disagree. A harmless extra flag is not worth that.
- **doctor's suggestion (round 2 P3, declined):** the `hook_reruns_suite` message keeps `ai-flow proved --hook <hook> || <command>` for pre-push too. The test on origin/develop "doctor reads .git/hooks when core.hooksPath is unset" pins the pre-push message with `/ai-flow proved --hook pre-push \|\| npm run test/`, which a `--remote "$1"` between the hook and `||` would break; tests that exist on origin/develop are not edited. The suggested form fails closed (a tag-only push runs the suite) and `docs/QUICKSTART.md` shows the `--remote "$1"` form.
- **Another remote's custom fetch refspec, residual risk (round 2 P3, accepted):** a remote whose `remote.<other>.fetch` writes into `refs/remotes/<remote>/` would vouch for `<remote>`, since only the refname is read. Accepted in the same class as the stale-ref risk above: it takes a hand-written refspec that deliberately maps one remote onto another's namespace, and reading every remote's fetch refspecs to exclude it would add config parsing to a hook for a contrived setup. A project with such a refspec leaves `--remote` out and gets the branch rules.

## Result

`bin/lib/proved.js` (`judgeTagPush`, `judgeTree(root, input, remote)`, `provedVerdict(..., remote)`, `--remote` in `provedCommand`), `bin/lib/usage.js` (`--remote <name>` in the usage line and flag list), `scripts/tree-proved.js` (reads the remote from its first argument), `.githooks/pre-push` (passes `"$1"`), `docs/QUICKSTART.md` and `docs/rules-and-limits.md` (`--remote "$1"`), `bin/lib/doctor.js` (comment only).

Criterion → test:
- lightweight, dirty tree → `pre-push-hook.test.js` "pre-push skips npm test for a lightweight tag alone on a commit already on a branch of the remote, even with a dirty working tree"
- annotated → "pre-push skips npm test for an annotated tag alone on a commit already on a branch of the remote"
- unpushed commit / other remote → "pre-push runs npm test for a tag on a commit no branch of the remote holds", "… whose commit is only on a branch of another remote"
- mixed push → "pre-push keeps the branch rules when a tag is pushed with a branch"
- `ai-flow proved` → `proved.test.js` "proved --hook pre-push: tags alone on a commit a remote branch holds exit 0; otherwise the branch rules decide" (lightweight + annotated together, tag to a branch ref, unpushed, mixed, a sha that is not an object; round 2: these calls now pass `--remote origin`, the assertions unchanged)
- round 2, other remote through `ai-flow proved` → "proved --hook pre-push: a tag on a commit only a fetched remote holds is not proved; --remote names whose branches count" (fetched colleague remote: exit 1 without `--remote`, with `--remote origin` and `--remote=origin`; origin's commit: exit 1 without `--remote` and with a URL, exit 0 with `--remote origin` after `remote set-head`, naming `origin/main`; remotes `o` and `o/x`: `o/x` exit 0, `o` exit 1)
- round 2, empty `--remote` → "proved --remote with no value (last, before another flag, or empty) is refused with exit 1"
- round 2, doctor → "doctor stays quiet about a pre-push hook gated by `ai-flow proved --hook pre-push --remote \"$1\"`", plus a `--remote "$1"` case in the pre-commit quiet list

The three tests that expect the skip fail against the previous `proved.js`. Run: `test/pre-push-hook.test.js`, `test/proved.test.js`, `test/layering.test.js` — 32/32 green. Round 2: the same plus `test/cli-help.test.js` — 41/41 green. The full suite and `ai-flow verify` are left to the maintainer's single verify.

Round 2 P3s (no new review round): deletion lines and the other-remote refspec recorded in Decisions (no behaviour change), criterion 4 wording made explicit; `--remote` outside pre-push and doctor's pre-push suggestion declined with reasons in Decisions. No code or test changed.

## Review findings

### Round 1 — FAIL

Independent review of 6966b31. `test/pre-push-hook.test.js` + `test/proved.test.js`: 28/28 green. Existing tests untouched (the test diff only adds). Branch rules, their messages and `tree-proved.js` output for branch pushes are unchanged; mixed pushes, tag → branch ref, deletion lines, empty stdin, a remote given as a URL, a tag on a tree/blob, a tag on a tag and git errors all fall through to the branch rules as claimed.

- **P1 — `bin/lib/proved.js:108` (`!remote ||` in the filter), `bin/lib/proved.js:218` (`provedVerdict(cwd, hook)` with no remote).** Criterion 3 ("a commit … pushed only to another remote → `npm test` runs") is not met by `ai-flow proved --hook pre-push`, which criterion 5 says must give the same verdicts. Without a remote name, any remote-tracking branch counts, including ones that were only *fetched* and never pushed or tested here. Reproduced: `git remote add colleague …; git fetch colleague; git tag v9 colleague/wip`, then the line `refs/tags/v9 <sha> refs/tags/v9 0…0` piped into `ai-flow proved --hook pre-push` → `already proved — tag v9 points at 8739dd2, already on colleague/wip: nothing new to test`, exit 0. A project hook `ai-flow proved --hook pre-push || npm test` then lets `git push origin v9` put a colleague's untested commits on origin without running the suite. `scripts/tree-proved.js origin` gives exit 1 on the same input. The Decisions note says "the commit was pushed somewhere before", but a fetched ref shows that someone else pushed it, not that this suite tested it. Fix direction: give `ai-flow proved` the remote (for example `--remote "$1"`) and, without one, do not take the tag path (fall through to the branch rules). Add a behavioural test for the other-remote case through `ai-flow proved`.
- **P3 — `bin/lib/proved.js:108`.** `%(refname:short)` turns `refs/remotes/origin/HEAD` into `origin`, not `origin/HEAD`, so the `/HEAD` filter never matches it. With a remote name it is dropped anyway (no `origin/` prefix). Without one, `origin` sorts first, and the message reads `already on origin` (reproduced after `git remote set-head origin main`). This is cosmetic: the symref's target holds the commit too. Use `%(refname)` and strip `refs/remotes/`, or filter on the full refname.
- **P3 — `bin/lib/proved.js:108`.** The `startsWith(\`${remote}/\`)` check matches by prefix, so with remotes `o` and `o/x`, a push to `o` counts the branches of `o/x` (`o/x/main`). This setup is unusual. Matching on `refs/remotes/<remote>/` plus `git config remote.<remote>.fetch` would be exact.
- **P3 — story Decisions, last bullet.** "a stale one can only miss a branch …, never invent one" is not accurate. A remote-tracking ref for a branch that was later deleted or force-pushed on the remote (no `fetch --prune`) still "holds" a commit that the remote no longer has, so the tag push re-sends that commit untested. The risk is low because the commit was on that remote once, but the safety argument should say so.

### Round 2 — PASS

Independent review of `git diff origin/develop...HEAD` (6966b31, 5389f54). `test/pre-push-hook.test.js` + `test/proved.test.js` + `test/cli-help.test.js`: 37/37 green. The test diff against origin/develop only adds lines. The one test edited in 5389f54 ("tags alone on a commit a remote branch holds") does not exist on origin/develop: 6966b31 added it.

Round 1's P1 is fixed. Without `--remote`, with a URL, with `.`, with an unknown name or with `origin/`, a tag-only push gets the branch rules (exit 1). With `--remote origin`, only `refs/remotes/origin/*` counts: `origin/HEAD` is dropped by full refname, and the branches of a nested `o/x` remote are excluded. `.githooks/pre-push` passes `"$1"`, and `tree-proved.js <url>` exits 1. Probed by hand, these all fall through to the branch rules: a tag on a tree, a tag on a blob, empty stdin, a deletion-only push, `HEAD:refs/tags/x`, a tag to a branch ref, a mixed push, and a bogus sha (git error). A tag on an annotated tag peels to its commit and is proved. An empty `--remote` (`--remote`, `--remote ''`, `--remote=`, `--remote --hook …`) is refused with exit 1. The flag is registered in the usage line and the FLAGS list. doctor stays quiet for `--remote "$1"` gates, and a test pins it. The branch-push logic and its messages are unchanged: the line parsing is equivalent and the tag path returns null before them. The stale-ref residual risk is stated honestly in Decisions and in rules-and-limits. CHANGELOG and QUICKSTART are accurate. The text is in English, and there are no new dependencies.

- **P3 — `bin/lib/proved.js` (`judgeTagPush`, the deletion filter).** A branch deletion pushed with a tag (`git push origin :feature v1`) counts as a tag-only push and is proved, whatever the working tree. A deletion adds no code, and the branch rules ignore deletion lines too, so this is not unsafe. But criterion 4 ("a tag pushed together with a branch … keeps the branch rules") can be read to cover it, and the Decisions do not mention it.
- **P3 — `bin/lib/proved.js` (`provedCommand`).** `--remote` is accepted and silently ignored without `--hook pre-push` (pre-commit or the working tree). It is harmless, but it is not refused or reported.
- **P3 — `bin/lib/doctor.js` (`hook_reruns_suite` message).** The suggested fix is still `ai-flow proved --hook pre-push || npm test`, without `--remote "$1"`, so a project that follows doctor never gets the tag shortcut. This fails closed, and the Decisions record it as deliberate.
- **P3 — residual.** Another remote whose custom `fetch` refspec writes into `refs/remotes/<remote>/` would vouch for that remote. This is contrived and in the same class as the stale-ref risk that was accepted.
