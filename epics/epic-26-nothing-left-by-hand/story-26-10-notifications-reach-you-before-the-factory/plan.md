# Story 26-10 — Plan

## Implementation Context

- **Execution mode**: STANDARD — runs a user-declared command.
- **Likely files**: `bin/lib/machine-config.js` (new), `bin/lib/notify.js`
  (new), `bin/lib/worktree.js` (successful land path only), `bin/lib/doctor.js`,
  `bin/ai-flow.js` (`notify` command), `docs/rules-and-limits.md`,
  `CHANGELOG.md`, tests `test/machine-config.test.js`, `test/notify.test.js`
  (new).
- **Shared identifiers**: `notify.command`, `notify.events`, `notify.failed`,
  `story.landed`, `machineConfigPath`.
- **Search anchors**: `landCleanup`, `worktreeLand`, `notify.command` in
  `epics/epic-26-*/story-26-02-*/spec.md`, `doctor` warnings list.
- **Scout pre-step**: no.
- **Areas to avoid**: the land's merge logic (only append the emit after
  success); 27-07's policy (levels, batching); `run.js`.
- **Validation focus**: the timeout, a project config that is ignored, a
  payload that holds no secret.

## Decisions

- **Split from 26-02, not new scope** (maintainer, 2026-11-28): the notify half
  waited only for a global config file; this story creates that file's reader
  (`machine-config.js`, the name 24-02's plan already uses) so the factory has
  notifications on its first driven run. 24-02 then adds `run.maxAgents` to it.
- **`story.landed` joins the default events**: it is the one event the CLI
  can see today, and the one the maintainer waits for during an unattended
  run. `epic.landed` stays reserved for `land --epic` (24-01).
- **`ai-flow notify` is public**: the temporary `epic-run` workflow and any
  hook can send `needs-you` and `run.end` until epic 20 emits them itself.
- **String through `sh -c`, array as argv**: the user writes their own config,
  a string is what they will write; the array form exists for those who want
  no shell.
- **Log under XDG state, not the repository**: a failed notifier is about the
  machine, not the project's proof; nothing under `.coding-flow/runs/`.
- **Process group kill**: `spawn` with `detached: true`, kill `-pid` at 10 s,
  so a shell pipeline does not leave a child behind.

## Test Plan

Fixture notify script writing stdin to a temp file; a hanging script (sleep)
with the timeout injected short in tests; a project config with a command; a
user config pointed to by `XDG_CONFIG_HOME` in a temp dir; a land on a fixture
repo; payload scan for env values set in the test.

## Acceptance Traceability

- 1 → `test/notify.test.js::a successful land sends story.landed once`
- 2 → `test/notify.test.js::a hanging command is killed and logged, exit code unchanged`
- 3 → `test/notify.test.js::a project notify command is ignored and doctor warns`
- 4 → `test/notify.test.js::ai-flow notify sends the event with story and summary`
- 5 → `test/notify.test.js::an unknown event exits non-zero and lists the known ones`
- 6 → `test/notify.test.js::an event outside notify.events is not sent`
- 7 → `test/machine-config.test.js::no user config sends nothing and prints nothing`

## Commands

```bash
npm test
```

## Review rounds

### Round 1 — FAIL (lens: what a user-declared notify command can leak, hang or break)

- **P1 — Windows CI goes red.** `test/notify.test.js` (hang test, `echo NOISE; exit 3`, `cat >`) relies on `/bin/sh` syntax, `/proc` and `sleep`; on win32 a string command runs through `cmd.exe`. Fix: skip the shell-syntax tests on `win32` like other suites do; keep the argv-based recorder tests on every platform.
- **P2 — Windows timeout leaves grandchildren alive.** `notify-runner.js` `child.kill` ends only `cmd.exe`, while `docs/rules-and-limits.md` claims `/bin/sh -c` and a group kill. Fix: `taskkill /pid <pid> /T /F` on win32, and document how a string runs on each platform.
- **P3 — "already landed" sends nothing, untested.** Add a test that lands twice and asserts one event.
- **P3 — `report` may name a path outside the repository** (`path.relative` gives `../..`, another drive stays absolute). Drop `report` when it is not inside root.
- **P3 — `oneLine` strips only C0 and DEL.** Widen to C1 (U+0080–U+009F) and bidi overrides (U+202A–U+202E, U+2066–U+2069).
- **P3 — `XDG_CONFIG_HOME` chooses the config file read.** One sentence in the spec Security section / docs.
