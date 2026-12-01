# Story 36-01 — A proof check that cannot read fails closed

## Status: in-progress

## User Value

`worktree land` and the pre-push hook reuse a proof only when nothing says the
tree failed. Today, a run file they cannot read, or a check that throws, can go
unseen. Here, "cannot read" counts as "a run that did not pass".

## Implementation Context

- From 19-11 (the confirmation of its narrowed rule, 2026-11-29), in the story's
  `## Review findings`.
- Likely files: `bin/lib/audit.js` (`collectAll`, `entryFromRunFile`, ~233-270),
  `bin/lib/worktree.js` (`targetRanTree`, `reusableStoryProof`, ~1167),
  `scripts/tree-proved.js`, `test/proof-reuse-in-process.test.js`,
  `test/worktree-land-proof-reuse.test.js`, `test/pre-push-hook.test.js`.
- Execution mode STRICT. Scout: no.

## Acceptance Criteria

- [x] Given a run file in `.coding-flow/runs/` that cannot be parsed and names
      the tree being landed, or whose tree cannot be told, when `worktree land`
      checks reuse, then it re-verifies; and when pre-push checks the tree, then
      it runs the suite.
- [x] Given a ledger entry naming file X with one id, and a different file at X,
      when the runs are collected, then both are seen (neither hides the other).
- [x] Given `targetRanTree` (or the collection it reads) throws after the
      fast-forward, when land runs, then the landing is rolled back to the
      pre-merge commit, as a red re-verify is, and the reason is printed.

## Commands

```bash
npm test
```

## Result

### Base

19-11 (PR #81) is not on `develop` yet and this story edits what it added
(`targetRanTree`, `scripts/tree-proved.js`), so the local
`story-19-11-one-tree-is-proved-once` branch (b49bbad, its develop-merge
resolution) is merged in first (970f4b6). Once #81 lands, this branch's diff
shrinks to 36-01's own commit.

### Decisions

- **"Cannot read" is a separate list, not ledger entries.** `audit.js`
  `scanRunFiles` returns the entries it reads and the `-verify.json` files it
  cannot read or parse; `unreadableRunsOf(root, tree, policy)` keeps those whose
  raw text names that tree token (and policy fingerprint), or cannot tell
  (no value, or two different ones). `collectAll` and the ledger are unchanged by
  them: `audit --check`, `status` and `syncLedger` never record a garbage file.
  Only the two proof-reuse checks read the list: `targetRanTree` (land
  re-verifies) and `judgeTree` (pre-push runs the suite, naming the file).
- A JSON file that parses but carries no tree token is older evidence, not
  unreadable: lenient as before. An unparseable `-evidence.json` is not a verify
  and is not counted. An unparseable ledger line is still dropped (out of the
  criterion: "a run file in `.coding-flow/runs/`").
- **Same file, same run** (criterion 2): a run file is hidden by a ledger entry
  for its path only when that entry describes the same run — `type`,
  `generatedAt`, `ok`, `story`, `commit`, `treeToken`, `policyFingerprint` equal
  (a field an older ledger line lacks is not compared). A re-indented file
  (19-05) stays one entry; a different run at the path is seen and `syncLedger`
  appends it. Same predicate (`recordedIn`) in `collectAll` and `syncLedger`.
- **A throw rolls back** (criterion 3): `landOnStoryProof` calls
  `reusableOrRollBack`, which catches a throw from `reusableStoryProof`
  (`targetRanTree`, the collection, the tree token), resets the target to the
  pre-merge commit with `allowFail` (lock-exit checker stays green; a failed
  reset is said too) and throws the reason, which land prints through `fail`.
  `worktreeLand` did not grow (one argument added on the same line). The
  "already landed" retry path keeps its best-effort catch (nothing to roll back).
- `scripts/tree-proved.js` `main` catches a throwing `judgeTree` and prints
  `not proved yet (the proof check failed: …)`; it exited 1 before too, with a
  stack trace.

### Criterion → test

1. Land: `test/worktree-land-proof-reuse.test.js` "an unparseable run file in
   the target naming the landed tree means a re-verify", "… whose tree cannot be
   told means a re-verify" (control: "… of another tree does not block the
   reuse"). Pre-push: `test/pre-push-hook.test.js` "pre-push runs npm test when
   an unparseable run file names the pushed tree" / "… cannot tell its tree".
   In-process: `test/proof-reuse-in-process.test.js` judgeTree (names / no tree
   / a directory; controls for another tree or policy) and reusableStoryProof.
2. `test/proof-reuse-in-process.test.js` "collectAll: a ledger entry naming file
   X does not hide a different run now at X; both are seen, and sync records it"
   (control: "the same run at X re-indented by a formatter is still one entry").
3. `test/worktree-land-proof-reuse.test.js` "a reuse check that throws after the
   fast-forward rolls the landing back and says why" (the story commits a
   relative-symlink ledger that only resolves to a directory from the target, so
   the throw starts with the fast-forward; skipped on win32), plus
   "tree-proved main: a proof check that throws is not proved, and says why".

### Review round 1 fixes

- **P1 — the story worktree's run files are read too.** `targetRanTree` is back to
  the ledger + runs collection only; a new `unreadableRunBlocks(root, storyRoot,
  tree, policy)` in `reusableStoryProof` runs `unreadableRunsOf` on the target
  and on the story worktree (once when they are the same path). With
  `.coding-flow/runs/` gitignored, a later unparseable verify of the proved tree
  in the story worktree now forces the re-verify. Test: `test/worktree-land-proof-reuse.test.js`
  "an unparseable run file in the story worktree naming the landed tree means a
  re-verify (runs gitignored)" (red before: land printed `re-verify skipped`).
- **P3 — duplicate tree tokens.** `test/proof-reuse-in-process.test.js`
  "judgeTree: an unparseable run file naming two different trees cannot tell its
  tree: not proved" (the first names another tree); it kills the `values.size >= 1`
  mutation (checked on a copy).
- **P3 — a ledger entry no longer vouches for a corrupt file.** `unreadableRunsOf`
  reads the ledger when a file is unreadable; an unreadable file the ledger has an
  entry for gets `treeToken`/`policyFingerprint` null (cannot tell). Test
  "judgeTree and reusableStoryProof: a corrupt run file with a ledger entry cannot
  tell its tree, even naming another" (controls without the ledger line in the same test).
- **P3 — land says which file forced the re-verify:** `re-verify needed: run file
  <file> in the target|the story worktree cannot be read and may be a verify of
  tree <12>`. Asserted in the target test and the story-worktree test. (The
  best-effort "already landed" retry path prints it too when it applies.)

The three red-before tests (P1, ledger, the target log assertion) failed on a copy
of the round-0 HEAD with the new test files and pass after; the duplicate-token
test passes on both (the code was right) and fails under the mutation.

### Review round 2 fixes

- **P2 — the message names the remedy.** One wording, `audit.js`
  `unreadableRunReason`, for land and pre-push: `run file <absolute path> [in the
  target|the story worktree] cannot be read and may be a verify of tree <12>|every
  tree; it counts as a run that did not pass until it is repaired or removed
  (\`trash <absolute path>\`)`. "every tree" when the tree cannot be told (no
  token, two tokens, or a ledger entry for a now-corrupt file). Docs' land
  re-verify row and the CHANGELOG entry say it. Tests: `test/proof-reuse-in-process.test.js`
  "judgeTree: an unreadable run file is named by its absolute path, with the
  remedy, and \"every tree\" …"; the story-worktree and cannot-tell land tests and
  the pre-push cannot-tell test assert the absolute path / remedy / "every tree".
  Two existing judgeTree assertions moved to the new wording (same intent).
- **P3 — the retry path says what it does.** `reusableStoryProof` takes an
  `onBlocked(reason)` callback and no longer logs; land passes `re-verify needed:
  …`, the "already landed" retry (`recordThenCleanUp`) passes `land not recorded:
  …`. Test: `test/worktree-land-proof-reuse.test.js` "a retry through \"already
  landed\" with an unparseable run file of the tree says the land is not
  recorded, not \"re-verify needed\"".
- **P3 — one listing per check.** `collectAll(root, scan)` and
  `unreadableRunsOf(root, tree, policy, scan)` take an optional `scanRunFiles`
  result (exported); `judgeTree` and `reusableStoryProof` scan the target once.
  Test "judgeTree and reusableStoryProof list the target run files once per
  check" counts `readdirSync` on `runs/` (it caught a missed edit: 2 → 1).
- **P3 — an unlistable story worktree `runs/` blocks the reuse.** Chosen over
  documenting: `unreadableRunBlock` catches a story-worktree read failure and
  returns `the story worktree's run files cannot be listed and may hold a verify
  of tree <12> (<error>)`, so land re-verifies instead of rolling back and
  aborting. The target's own `runs/` failing still throws and rolls back
  (criterion 3): its re-verify would have to write there. Test
  "reusableStoryProof: a story worktree whose run files cannot be listed is not
  reused, and says why" (`runs` is a file: ENOTDIR). A real land whose story
  `runs/` cannot be listed from the start still stops earlier, before any merge,
  at reading the story's verify — nothing to roll back.

All ten new or reworded round-2 tests were red on a copy of the round-1 HEAD with
the new test files, and pass after.

### Review round 3 fixes

- **P1 — the two land tests are portable.** The story-worktree test takes the
  expected path from `fs.realpathSync.native(storyWt)` (read before the land
  removes the worktree), as git prints it; the target test's pattern is a named
  constant with `[\\/]` separators. In-process check "the run-file pattern
  matches a POSIX and a win32 absolute path" (`path.win32.join` sample). Proved on
  Linux with `TMPDIR` a symlink to a real directory (macOS `/var` →
  `/private/var`): the round-2 test fails there, the new one passes, and the
  three proof-reuse test files are green under it.
- **P3 — the story-worktree catch says "run files or ledger cannot be read"**
  (it covers `readLedger` too); the in-process assertion follows.
- **P3 — the remedy quotes the path:** `` `trash "<absolute path>"` ``. Plain
  double quotes rather than `JSON.stringify`, which would double win32
  backslashes; the exact-string tests (in-process, land, pre-push) follow.
- **P3 — `recordThenCleanUp`'s catch says why:** `land not recorded: <error>`.
  Test "a retry through \"already landed\" whose reuse check throws says the land
  is not recorded, and why" (the story worktree's ledger is a directory: EISDIR);
  red with the bare catch, green after.
- Seen under the symlinked `TMPDIR`, not 36-01's: `test/proof-reuse-in-process.test.js`
  "recordLand: a re-verify is named by its own evidence, relative to the target"
  (19-11, 5b6efdf) gets `../../../<link>/…/x-verify.json` instead of
  `.coding-flow/runs/x-verify.json` — the same macOS hazard, in 19-11's test.
  Left to 19-11 (PR #81); every other test in the three files passes there.

All ten new criterion tests were red on the pre-change tree (a copy of HEAD with
the new test files) and are green after; the controls pass on both.


## Review findings

### Round 1 — FAIL (lens: can a proof still be reused when it should not be?)

- [x] **P1 — an unreadable verify in the story worktree does not block reuse.** `reusableStoryProof` / `targetRanTree` call `unreadableRunsOf` only on the target. With `.coding-flow/runs/` gitignored (this repo's default), a later red-but-unparseable verify of tree T in the story worktree is skipped and the earlier green one reused (reproduced: land printed `re-verify skipped`). Fix: `reusableStoryProof` returns null when `unreadableRunsOf(storyRoot, tree, policy)` is non-empty; land test with `ignoreRuns: true` planting the file in the story worktree; docs/CHANGELOG mention the story worktree's runs.
- [x] **P3 — the duplicate-token rule has no test** (mutation `values.size >= 1` survives). Add a judgeTree case with two different `treeToken` values, the first another tree.
- [x] **P3 — a ledger entry can vouch for a file now corrupt and naming another tree.** Treat an unreadable file that has a ledger entry as "cannot tell".
- [x] **P3 — land says nothing when an unreadable file forces a re-verify.** Log the file, as pre-push does.

### Round 2 — PASS (lens: blocking too much, and what the user sees)

No P0/P1; six mutations caught; healthy repos (479 run files) answer the same as 970f4b6. Fix before land:

- [x] **P2 — a corrupt file forces a re-verify on every land and pre-push, and the messages give no remedy** (`worktree.js:1252`, `scripts/tree-proved.js:55`). Fix: say "until it is repaired or removed (`trash <path>`)", print the path absolute (at least for the story worktree), say "every tree" when the tree cannot be told; one clause in the docs' land re-verify row.
- [x] **P3 — the "already landed" retry prints "re-verify needed" but runs none** (`recordThenCleanUp`). Fix: log in the caller; on the retry, "land not recorded: run file X cannot be read".
- [x] **P3 — run files are scanned twice per check** (~249 → 324 ms per `judgeTree`). Fix: share one `scanRunFiles` result.
- [x] **P3 — a story worktree whose `runs/` cannot be listed aborts the land** instead of re-verifying. Fix: treat it as "block reuse", or document it.

### Round 3 — FAIL on tests only (lens: the round 2 code and the whole change's consistency)

Product code sound (shared scan consistent, `onBlocked` once per blocked path, target listing error still a rollback; mutations caught). The P1 is in two tests, not the product:

- [x] **P1 — two new land tests break on the macOS and Windows CI legs** (`test/worktree-land-proof-reuse.test.js:331, 349-351`): the expected path comes from `os.tmpdir()` (`/var/…`, `RUNNER~1`) while the message prints git's real path; the regex assumes `/` but the path is now absolute with `\` on win32. Fix: expected path from `fs.realpathSync.native(storyWt)`, separator-agnostic pattern `[\\/]`.
- [x] **P3 — the story-listing catch also covers the ledger read** (`worktree.js:1271-1281`): say "run files or ledger cannot be read", or narrow the try.
- [x] **P3 — the `trash` remedy does not quote the path** (`audit.js:296`): `JSON.stringify(file)`; update the exact-string tests.
- [x] **P3 — `recordThenCleanUp`'s bare `catch {}` records nothing and says nothing** (older than 36-01): `log(\`land not recorded: ${err.message}\`)`.

Decision (cap: round 4 is the last): the product code was clean in rounds 2 and 3 and this P1 is test portability; after these fixes a focused confirmation that also simulates the macOS symlinked tmp and win32 paths closes the story, instead of a fourth full round that could not give two consecutive clean rounds anyway.

### Closing confirmation of d2e10fd — CONFIRMED

All four round 3 items fixed. The three proof-reuse files: 63/63 with a plain TMPDIR, 62/63 through a symlinked TMPDIR (macOS `/var` simulation); the one failure is 19-11's "recordLand: a re-verify is named by its own evidence", fixed on the 19-11 branch by 398038b (`canonicalPath` through the nearest existing parent). Residual P3: the story-worktree path comparison on Windows is only proved by the windows-latest CI leg. Lands after 19-11.
