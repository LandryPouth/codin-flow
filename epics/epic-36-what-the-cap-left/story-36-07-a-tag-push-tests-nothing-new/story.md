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
- [x] Given a tag pushed together with a branch, or a tag pushed to a branch ref, or a sha that is not a commit, then the existing branch rules decide, unchanged.
- [x] `ai-flow proved --hook pre-push` gives the same verdicts; the existing pre-push and proved tests pass unchanged.
- [x] CHANGELOG `[Unreleased]` → `### Fixed`; the 31-05 row of `docs/rules-and-limits.md` says what a tag-only push needs.

## Commands

```
npm test
```

## Decisions

- **Where the judgement lives:** `judgeTagPush` in `bin/lib/proved.js`, tried first by `judgeTree`; it returns a verdict or `null`, and `null` (anything it does not recognise, or any git error) falls through to the branch rules. Fail closed means "the old rules apply", not "refuse": a lightweight tag on HEAD with a green verify of the clean tree was already proved before and still is.
- **A tag-only push:** every non-deletion line has `refs/tags/*` as both its local and its remote ref, and there is at least one. Each sha peels with `git rev-parse --verify --quiet <sha>^{commit}` (lightweight and annotated alike; a tag on a tree or blob fails and falls through) and must be in `git branch -r --contains <commit>` (`<remote>/HEAD` ignored; the first matching branch by name is named).
- **The remote's name:** git calls pre-push with the remote's name as `$1` (the URL when the push names no remote). `.githooks/pre-push` now passes `"$1"` to `tree-proved.js`, which passes it on; only `<remote>/` branches count. A URL matches no remote-tracking branch, so the suite runs. `ai-flow proved --hook pre-push` (a project's hook, `ai-flow proved --hook pre-push || npm test`) is not given the name, and no flag was added for it: there any remote-tracking branch counts. The commit was pushed somewhere before, which is what the suite run would protect; a project wanting the stricter check can be given a `--remote` later.
- **The working tree does not count for a tag-only push:** a tag pins a commit, not the tree, and that commit is already on the remote; what is uncommitted is not pushed.
- Remote-tracking refs are as fresh as the last fetch or push; a stale one can only miss a branch that holds the commit (the suite then runs), never invent one.

## Result

`bin/lib/proved.js` (`judgeTagPush`, `judgeTree(root, input, remote)`, `provedVerdict(..., remote)`), `scripts/tree-proved.js` (reads the remote from its first argument), `.githooks/pre-push` (passes `"$1"`).

Criterion → test:
- lightweight, dirty tree → `pre-push-hook.test.js` "pre-push skips npm test for a lightweight tag alone on a commit already on a branch of the remote, even with a dirty working tree"
- annotated → "pre-push skips npm test for an annotated tag alone on a commit already on a branch of the remote"
- unpushed commit / other remote → "pre-push runs npm test for a tag on a commit no branch of the remote holds", "… whose commit is only on a branch of another remote"
- mixed push → "pre-push keeps the branch rules when a tag is pushed with a branch"
- `ai-flow proved` → `proved.test.js` "proved --hook pre-push: tags alone on a commit a remote branch holds exit 0; otherwise the branch rules decide" (lightweight + annotated together, tag to a branch ref, unpushed, mixed, a sha that is not an object)

The three tests that expect the skip fail against the previous `proved.js`. Run: `test/pre-push-hook.test.js`, `test/proved.test.js`, `test/layering.test.js` — 32/32 green. The full suite and `ai-flow verify` are left to the maintainer's single verify.
