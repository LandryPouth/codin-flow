# Story 26-10 — Tasks

- [x] Discovery: read 26-02's spec and plan (*Split*), `landCleanup` /
      `worktreeLand` success path, how `doctor` lists warnings.
- [x] `machine-config.js`: path (XDG + fallback), read, invalid file → empty +
      doctor finding.
- [x] `notify.js`: event builder (fields, summary cut), filter by
      `notify.events`, spawn with stdin JSON, 10 s process-group kill,
      `notify.failed` log.
- [x] `worktree land` emits `story.landed` after success (not on dry-run).
- [x] `ai-flow notify <event>` command with `--summary`, `--story`, `--next`;
      unknown event exits non-zero.
- [x] `doctor` warns on `notify.*` in a project config.
- [x] Tick 26-02's three `[~]` notify criteria as delivered by 26-10 (note in
      its Result).
- [x] Docs in `docs/rules-and-limits.md`; CHANGELOG `[Unreleased]`.
- [ ] `ai-flow verify --story <this story>` and the review the mode requires.

## Result

Shipped:

- `bin/lib/machine-config.js` — the one reader of the user global config
  (`machineConfigPath`, `readMachineConfig(env, { strict })`,
  `readMachineConfigReport`, `machineSection`, `writeMachineSection`,
  `machineStateDir`). Empty or relative `XDG_*` falls back to `~/.config` /
  `~/.local/state`. Invalid file → `{}` + `doctor` warning
  `machine_config_unreadable`; a strict read or a write refuses it, untouched.
- `bin/lib/notify.js` + `bin/lib/notify-runner.js` — event builder (spec
  fields, summary cut to 200 with `…`), `notify.events` filter, `sendEvent`.
  The caller waits through `spawnSync` on the runner, which spawns the command
  detached and `process.kill(-pid, "SIGKILL")` at the bound (10 s;
  `CODING_FLOW_NOTIFY_TIMEOUT_MS` may only shorten it). The command runs from
  `$HOME`, stdout/stderr ignored. Failures → `notify.failed` line in the XDG
  state log. Never throws.
- `worktree land` sends `story.landed` after the lock is released (a slow
  notifier never holds the next land), only on the real merge path: not on
  `--dry-run`, not on "already landed", not on a land that fails. `worktree
  autoland` lands a finished chain by running `worktree land` as a child, so
  it sends exactly one `story.landed`, naming the chain's root story.
- `ai-flow notify <event> --summary … [--story] [--next] [--report]`; unknown
  event → exit 1 listing `KNOWN_EVENTS`. Exit 0 when the notifier fails. A
  `--story` or `--report` outside the repository is left out of the event.
- `notify.events`: a string is a one-element list; any other non-list value
  sends nothing (a malformed filter never widens what is sent).
- The runner, interrupted (SIGINT/SIGTERM/SIGHUP), kills the command's group
  before exiting. `writeMachineSection` reads and writes under
  `config.json.lock` (`withFileLock`).
- `doctor` warns `notify_in_project_config` naming `.coding-flow/config.json`.
- Docs (Part 1 rows, env vars, three examples), CHANGELOG, help, usage;
  26-02's three `[~]` criteria ticked as delivered here.
- `scripts/test-env-guard.js` pins `XDG_STATE_HOME` to an empty tmp dir and
  deletes `CODING_FLOW_NOTIFY_TIMEOUT_MS`.

Decisions: event field names follow this spec (`event`, `summary`, `time`),
not a `type`/`message`/`at` shape; 37-03 adds its event to `KNOWN_EVENTS`.
The vault (21-02) was not on `origin/develop` when this landed: its
`globalConfigPath` / `readGlobalConfig` map one-to-one onto
`machineConfigPath` / `readMachineConfig(env, { strict })`, and
`recordVaultPath` onto `writeMachineSection("vault", { path })`.

Tests: `test/notify.test.js` (20), `test/machine-config.test.js` (7). Criterion
map: 1 → `a successful land sends story.landed once`; 2 → `a hanging command is
killed and logged, exit code unchanged` (asserts by pid that a child ignoring
SIGTERM/SIGHUP is gone; fails if only the shell is killed); 3 → `a project
notify command is ignored and doctor warns`; 4 → `ai-flow notify sends the
event with story and summary`; 5 → `an unknown event exits non-zero and lists
the known ones`; 6 → `an event outside notify.events is not sent`; 7 →
`no user config sends nothing and prints nothing`. Review round 2 added
`autoland of a finished chain sends exactly one story.landed`, `a land that
fails midway sends nothing`, `the runner killed by a signal takes the command
group with it`, the outside-repository `--story` and `notify.events` string
cases, and the BOM and lock cases in `machine-config.test.js`.
Review round 3 (P3s): `insideRoot` resolves symlinks on the root and on an
existing target (`a story given through a symlinked path is inside the
repository`); the caller's backstop sends SIGTERM, which the runner catches, and
the runner installs its signal handlers before `spawn`; the two shell tests kill
the command's whole group on failure and the signal test awaits the runner's
exit in `t.after`; the lock wait is a 10 s deadline and the hanging-land bound
9500 ms; `writeMachineSection` writes a symlinked config.json through its
target and keeps its mode (`writeJson` takes an optional `mode`; `a section
write through a symlinked config.json keeps the link and the mode`). Now
`notify.test.js` (21), `machine-config.test.js` (8).

### Rollback Notes

Revert the commits: no data migration. The user config is never written by
the tool; `notify.log` is append-only under XDG state and can be deleted.
