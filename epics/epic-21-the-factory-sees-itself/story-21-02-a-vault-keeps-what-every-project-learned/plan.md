# Story 21-02 — Plan

## Implementation Context

- **Execution mode**: STRICT — writes outside the repository; sanitization.
- **Readiness**: ready — vault `~/dev/.ai-memory-vault` given 2026-11-12
  (own private repo, already scaffolded: exercise `--adopt`).
- **Likely files**: `bin/lib/vault.js` (new), `bin/lib/vault-sanitize.js`
  (new), `bin/lib/config.js` (global config read/write), the existing secret
  detector module (search `secret`), `bin/lib/worktree.js` (`recordLand` /
  `landCleanup`: the land export point), `bin/ai-flow.js`,
  `scripts/test-env-guard.js` (strip `AI_FLOW_VAULT`), tests
  `test/vault.test.js`, `test/vault-sanitize.test.js` (new).
- **Search anchors**: `secret`, `globalConfig`, `homedir`, `writeJson`.
- **Scout pre-step**: yes — locate the secret detector and any existing global
  config path before writing.
- **Areas to avoid**: the guard (vault writes are the CLI's, not the agent's).

## Technical Notes

- Obsidian reads YAML frontmatter and `[[note]]` links; keep note names
  unique per folder (`<alias>-<epic>`).
- Write atomically (temp file in the same folder + rename).

## Decisions

- **Allowlist sanitizer**: a new field is dropped until it is declared safe.
- **A vault may be its own repository**: "inside a git working tree" is
  refused only when the repo root is not the vault itself, so a project repo
  can never become the vault while a dedicated vault repo can.
- **Opt-in like Herdr** (maintainer, 2026-11-29): off until a vault is
  provided (config `vault.path`, or `AI_FLOW_VAULT=<path>`).
  `AI_FLOW_VAULT=0` is the off switch. Off is silent.
- **The CLI commits its own files, never pushes** (orchestrator, 2026-11-29;
  this replaces "the CLI never runs git in the vault" of 2026-11-12). The
  maintainer asked that every project feed the vault constantly. Files left
  uncommitted would never reach the vault's remote, because only a commit
  triggers its push hook. The CLI stages only the paths it wrote, refuses
  when foreign changes are already staged, and `vault.commit: false` opts
  out.
- **No global-config module yet**: 26-10 (`machine-config.js`) is not landed.
  `vault.js` reads and writes `vault.path` in
  `$XDG_CONFIG_HOME/coding-flow/config.json` itself, through a small helper
  that 26-10 absorbs later.
- **Land is the main export point**: 21-01 and 20-07 are not landed. Their
  export points are left to them.
- **A vault is marked** (review round 1): nothing is written or committed into a
  folder without `coding-flow/README.md` of `type: coding-flow-index`, also when
  `AI_FLOW_VAULT` names it, and a project's own repository is never a vault.
- **The vault's git never holds a land** (review round 1): every call is bounded
  (`vault.gitTimeoutSec`, 30 s), runs with no prompt and no inherited
  repository, and the write and commit run after the land lock is released,
  under the vault's own lock.
- **Global, not per-repo, path**: the vault is the maintainer's, shared by
  projects; nothing about it is committed.

## Test Plan

Temp folders for init/refusals; sanitizer table tests with hostile payloads
(output, abs paths, tokens); no-vault path; manual Obsidian check.

## Acceptance Traceability

- 1 (relative / inside another repo refused, own repo root accepted) →
  `test/vault.test.js` "init: refuses a relative path…", "init: refuses a
  folder inside another repository, accepts the root of its own", "init: a
  Windows path is refused with the /mnt equivalent".
- 2 (`--adopt` changes no file, adds only what is missing) →
  `test/vault.test.js` "init --adopt on a scaffolded vault…".
- 3 (fresh folder: layout, README, config records the path) →
  `test/vault.test.js` "init: a fresh empty folder gets the layout and
  README…"; dry run: "init --dry-run writes nothing…"; unreadable config kept:
  "init never overwrites a global config it cannot parse".
- 4 (command output / absolute paths absent from the vault file) →
  `test/vault-sanitize.test.js` the `dropped: …` table, "absolute and escaping
  paths are dropped…", "an events export with command output and absolute
  paths writes neither".
- 5 (secret detector: refused, field named, nothing written) →
  `test/vault-sanitize.test.js` "the secret detector refuses the payload…",
  "a payload the secret detector fires on is refused, the field named, nothing
  written".
- 6 (no vault / `AI_FLOW_VAULT=0`: nothing written, same output, same exit) →
  `test/vault-land.test.js` "with no vault, or AI_FLOW_VAULT=0 over a recorded
  one…"; `test/vault.test.js` "status: off with no vault, off with
  AI_FLOW_VAULT=0…", "export with no vault…".
- 7 (one row per land with rounds, findings, PR, duration; own-file commit; no
  duplicate) → `test/vault-land.test.js` "a configured vault gets one row per
  landed story, and that commit holds only its own files", "AI_FLOW_VAULT names
  a vault for one shell; a land after a merged PR records the PR, proof
  reused", "vault export backfills the done stories once…", "changes already
  staged in the vault are never committed…", "two projects with the same
  directory name…".
- 8 (unwritable vault or failed commit: land succeeds, one stderr line) →
  `test/vault-land.test.js` "an unwritable vault never fails the land…", "a
  failing vault commit never fails the land…".
- 9 (manual, maintainer's vault in Obsidian) → not run by the implementer;
  the commands are in tasks.md `## Result`.

## Commands

```bash
npm test
```

## Review rounds

### Round 1 — FAIL (fresh reviewer; lens: what leaves the machine, what the vault owner can lose)

- [x] P1 — A vault git hook can block a land with no bound while the land lock is held. `vault.js` `git()` spawns with no timeout, and `recordLand` runs inside `worktreeLand`'s `withFileLock`. A push hook that goes offline, an ssh or pinentry prompt, or a gpg sign can hang forever, and a second land then steals the stale lock. Fix: a timeout and killSignal on every vault git call, `GIT_TERMINAL_PROMPT=0`, stdio ignored for the commit, `recordLand` after the lock is released (only `landPayload` inside it), and a test with a post-commit hook that sleeps. (fixed: bin/lib/vault.js `git`/`commitQuietly`, bin/lib/worktree.js `worktreeLand` records after `withFileLock` returns; tests `test/vault-land.test.js` "a vault hook that hangs never holds the land…", "the land lock is released before the vault's commit runs")
- [x] P2 — A project's own repository is accepted as a vault (`vault init <project root> --adopt`), and every land then commits onto the project's branch. Refuse a folder holding `.coding-flow/`, or one that has project files and no vault marker. (fixed: bin/lib/vault.js `projectProblem` in `initRefusal` and `openVault`; tests `test/vault.test.js` "init: a project's own repository is refused, even with --adopt…", `test/vault-land.test.js` "AI_FLOW_VAULT naming the project's own repository…")
- [x] P2 — `AI_FLOW_VAULT` can point at any git root, and the env can come from a repository's `.claude/settings.json` or from direnv. `openVault` must require the `coding-flow/README.md` marker (`type: coding-flow-index`) before it writes or commits. (fixed: bin/lib/vault.js `isMarkedVault` in `openVault`; test `test/vault-land.test.js` "AI_FLOW_VAULT naming a folder that is not a vault yet…")
- [x] P2 — A repository can switch off the secret check: the project's `secretPatterns` replace the defaults (`secretPatternsOf`). Always scan with the defaults plus the project's patterns. (fixed: bin/lib/vault.js `secretPatternsOf`; test `test/vault-sanitize.test.js` "a project's own secretPatterns add to the defaults…")
- [x] P2 — Sanitizer gaps. Kept today: `file:///home/x/y`, `postgres://u:p@host:5432/x`, `see /etc for x`, `Users\bob\file`. The `story`, `epic`, `project`, `files` and `metrics` fields are never checked against the user's identity. Reject `scheme://` and `user:pass@`, check identity on every string field, and add a URL-credential pattern. (fixed: bin/lib/vault-sanitize.js `NEVER_IN_TEXT`, `ABSOLUTE_IN_TEXT`, `namesSomeone`, `URL_CREDENTIALS`, secrets read on declared fields before shaping; tests `test/vault-sanitize.test.js` the new `dropped: …` rows, "credentials written into a URL refuse the payload…")
- [x] P2 — The commit message is built from the raw `payload.story` before sanitizing. A story that fails SLUG still commits under its raw name after `claimProject`. Build the message from the sanitized entry. (fixed: bin/lib/vault.js `writeAndCommit`; test `test/vault-land.test.js` "the vault commit message is built from the sanitized entry…")
- [x] P2 — Concurrent writes. `vault export` takes no land lock, two clones have different land locks, and the month file is read, modified and written with no vault lock, so a row is lost or duplicated. Two projects committing at once collide on `index.lock` with no retry. Fix: `withFileLock` on `<vault>/coding-flow/.lock` around the read, the write and the commit. (fixed: bin/lib/vault.js `withVaultLock` on `coding-flow/.lock` in `exportLanded` and `vaultInit`; test `test/vault-land.test.js` "writers running at once…")
- [x] P2 — Vault git calls inherit `GIT_DIR`, `GIT_INDEX_FILE` and `GIT_WORK_TREE`. Under a hook they would hit the project repository. Strip them, as `red-at-base.js:51` does. (fixed: bin/lib/vault.js `gitEnvironment`; test `test/vault-land.test.js` "GIT_DIR, GIT_WORK_TREE and GIT_INDEX_FILE inherited…")
- [x] P3 — If the landed row is written but the event write fails, the next export never writes that event. (fixed: bin/lib/vault.js `eventStories`/`writeEntries`, what was written is committed before the error is said; test `test/vault-land.test.js` "a row written while its event failed…")
- [x] P3 — Titles keep Obsidian embeds (`![[x]]`) and U+2028. (fixed: bin/lib/vault-sanitize.js `NEVER_IN_TEXT`; tests `test/vault-sanitize.test.js` "dropped: a title holding an Obsidian embed", "…a line separator", "…a bidi override")
- [x] Coverage gaps — no test covers the autoland path (vault lines passed through, exit code unchanged with the vault on), a blocking hook or timeout, concurrent writes, or a project root used as the vault. (fixed: tests `test/worktree-autoland.test.js` "auto-land with a vault on…", "auto-land with a failing vault…"; the hanging hook, concurrency and project-root tests above)

### Round 2 — PASS, no P0/P1 (fresh reviewer; lens: what the fixes broke)

These held:
- there is no deadlock between the two locks;
- a row is written only on success, on all three paths;
- with the vault off, the output is unchanged;
- the config is read only from the user;
- unexpected types fail closed.

The P2s are fixed before round 3, which is the second clean round STRICT needs.

- [x] P2 — Absolute paths still get into titles when they follow a backtick, a bracket or a `*`: `` `/home/bob/app` ``, `` `~/.ssh/id_rsa` ``, `[/etc/shadow]`, `*~/secrets*` (`vault-sanitize.js:25`). Any non-word character before `/` or `~/` should start a path. Add these to the drop table. (fixed: bin/lib/vault-sanitize.js `ABSOLUTE_IN_TEXT`, any character but a letter, digit or `_` starts a path, `~user/` too; tests `test/vault-sanitize.test.js` "dropped: a title holding a path in backticks", "…a home path in backticks", "…a path in brackets", "…a home path in stars", "…a path in braces", "…another user's home")
- [x] P2 — On Windows, a timed-out commit leaves `.git/index.lock` (TerminateProcess gives git no chance to clean up), and every later vault commit then fails. The hang tests are skipped on win32, so the claim is unverified there. On timeout, remove an `index.lock` that appeared during the call and name it on stderr. Otherwise scope the claim to POSIX. (fixed: bin/lib/vault.js `killSignalFor` (win32 is SIGKILL, what TerminateProcess amounts to) and `releasingLock` around add, commit and reset, removing only an `index.lock` that appeared during a timed-out call and naming it on stderr; docs/rules-and-limits.md scopes SIGTERM to POSIX; tests `test/vault-land.test.js` "a commit killed at its timeout the way Windows kills it leaves no index.lock…", "an index.lock that was there before the call is never removed")
- [x] P2 — The identity check is a substring match. As user `root`, `node` or `runner`, a slug such as `story-07-01-root-cause` is dropped and the row is lost with no message. Match on word boundaries, and print `vault: no row written (…)` when the story is dropped. (fixed: bin/lib/vault-sanitize.js `wordPattern`/`namesSomeone`, bin/lib/vault.js `exportLanded` `unwritable` and `recordLand`; tests `test/vault-sanitize.test.js` "the identity check matches whole words, not substrings", `test/vault-land.test.js` "a story dropped by the sanitizer writes no row, and one line says so". User `root` still drops `story-07-01-root-cause`, a whole word, now with that line)
- [x] P2 — The hang test's 1 s bound applies to every vault git call. Under load, a slow `rev-parse` makes `commitOwnFiles` return false silently, in the test and in production. Use about 3 s in the test, and make a timed-out `rev-parse` an error rather than "not a repo". (fixed: bin/lib/vault.js `askVault` in `commitOwnFiles`, `repoTopLevel` throws on a timeout; hang tests at 3 s; tests `test/vault-land.test.js` "a git rev-parse that times out is an error…", "a vault hook that hangs never holds the land…")
- [x] P3 — A hung `post-commit` reports "not committed" after the commit has happened. Compare HEAD before and after. (fixed: bin/lib/vault.js `headOf` in `commitOwnFiles`, a moved HEAD is committed with a `vault: committed, but the vault's hook did not finish…` line; tests `test/vault-land.test.js` "a vault hook that hangs never holds the land…", "a pre-commit hook that hangs: nothing is committed…")
- [x] P3 — After a killed process leaves its lock, the next land waits up to 130 s with no output. Print a "waiting for the vault lock" line. (fixed: bin/lib/vault.js `withVaultLock`; test `test/vault-land.test.js` "a vault lock left by a killed writer: the next one says it waits…")
- [x] P3 — The lock's stale age (4× + 10 s) is below what the calls inside the lock can take (about 7× the timeout). Use 8× or more. (fixed: bin/lib/vault.js `vaultLockTimes`, 8 × timeout + 10 s; test `test/vault-land.test.js` "the vault lock's stale age outlasts every bounded call…")
- [x] P3 — `coding-flow/.lock` and `*.tmp` can be committed by the owner's own tools (Obsidian Git, `git add -A`). Add `coding-flow/.gitignore`, or keep the lock under `.git/`. (fixed: bin/lib/vault.js `IGNORE_TEXT`, written by `vaultInit` and by `writeAndCommit` when missing; tests `test/vault-land.test.js` "the vault's lock and temp files are ignored by its git…", `test/vault.test.js` "init --adopt on a scaffolded vault…")
- [x] P3 — Undocumented: a title that names a slash command is dropped. (fixed: docs/rules-and-limits.md, the Sanitizer row; pinned by test `test/vault-sanitize.test.js` "dropped: a title naming a slash command")

### Round 3 — PASS, no P0/P1 (fresh reviewer; lens: end-to-end as the owner and as a user who never opts in). Second clean round in a row.

The reviewer ran the documented flows in a sandbox: init `--adopt`, a real `worktree land`, `vault export` twice plus `--dry-run`, and `AI_FLOW_VAULT=0`. Each one produced exactly the documented files and one commit. With the vault off, the output is the same as with no vault. Three test expectations changed in round 2; each change is justified and none is weakened.

- [x] P3 — `releasingLock` also removed an `index.lock` on POSIX, where any lock left after a timeout is someone else's (fixed: `vault.js` `releasingLock` now runs only on win32; the existing win32-platform tests still cover the removal).
- [x] P3 — A hung hook's children outlive the timeout (fixed: one sentence in the `vault.gitTimeoutSec` row of `docs/rules-and-limits.md`).
- [x] P3 — Files written but not committed are never retried by export (fixed: the error now says to commit them in the vault by hand).
- [x] P3 — Two spec sentences were stale: "never runs git" and "that file alone is committed" (fixed: `spec.md`).

### Verify — complexity gate

Every test passed; the enforced function-size gate failed on two items in `bin/lib/worktree.js` (`.coding-flow/runs/2026-11-29T23-51-59-356Z-verify.json`).

- [x] `:973` `anonymous_59` 52 → 167: a misreading, not growth. `bodyStart` (`bin/lib/complexity.js`) only gave up on an expression arrow at paren depth 0, so `dirty.map((line) => …)` inside `fail(` scanned on to the land-lock callback's `{`. Anything but `{` after `=>` is now an expression body at any depth, and the caller's indentation rule measures it (1 line). Test: `test/complexity.test.js` "an expression arrow inside a call is one line, whatever braces follow it" (failed before the fix: end 7, not 3).
- [x] `:1020` the land-lock callback 119 → 120: real growth. The fresh path's cleanup-and-announce moved into `landAndAnnounce`; same calls, same order. Now 118.
- Measured with the gate's own `evaluateComplexity` and `measureFile` on a fresh lcov of `test/worktree*.test.js`, `functionSize: { max: 80, enforce: true }`: no item; `:973` 1 line, `:1020` 118.
