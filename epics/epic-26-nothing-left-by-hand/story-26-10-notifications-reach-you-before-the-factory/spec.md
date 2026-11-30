# Story 26-10 — Notifications reach you before the factory

## User Value

The maintainer follows unattended work from a phone today, not after epic 20:
when a story lands, when a run parks a question, when a run ends, the command
they chose (an `ntfy` push, `notify-send`, their own notifier) is called with
the event. This is the notify half of 26-02, split out so it no longer waits
for 24-02: it creates the user global config that 24-02 extends later.

## Requirements

- **User global config**: `bin/lib/machine-config.js` reads
  `$XDG_CONFIG_HOME/coding-flow/config.json` (fallback
  `~/.config/coding-flow/config.json`). Missing file = empty config; an
  unreadable or invalid file is reported by `doctor` and treated as empty
  (never a crash). 24-02 adds `run.maxAgents` to this same module.
- **`notify.command`** (user config only): a string run through `/bin/sh -c`
  (`cmd.exe` on Windows), or an array run as argv without a shell. The event
  is one JSON object on stdin. Timeout 10 s, then the process group is killed
  (on Windows, the process tree). A failure, a timeout
  or a non-zero exit is appended to `$XDG_STATE_HOME/coding-flow/notify.log`
  (fallback `~/.local/state/coding-flow/notify.log`) as a `notify.failed`
  line and never changes the calling command's output or exit code.
- **`notify.events`**: default `["needs-you", "blocked", "paused",
  "run.end", "epic.landed", "story.landed"]`. An event outside the list is
  not sent.
- **The event**: `event`, `project` (repository folder name), `epic`, `story`
  (when known), `summary` (one line, at most 200 characters), `report` (path,
  when known), `next` (one command), `time` (ISO 8601). Never env values,
  file contents, diffs, or finding bodies.
- **Emitters now**: `ai-flow worktree land` sends `story.landed` after a
  successful land. `ai-flow notify <event> --summary <text> [--story <dir>]
  [--next <command>]` sends any known event, for skills, workflows and hooks
  (the `epic-run` workflow uses it for `needs-you` and `run.end` until
  epic 20 emits them itself).
- **Project config is ignored**: `notify.command` or `notify.events` in a
  project's `.coding-flow/config.json` is not read; `doctor` warns and names
  the file.
- **Docs**: `docs/rules-and-limits.md` documents the keys with three
  examples: `notify-send`, an `ntfy` push with `curl`, and
  `herdr notification show`.

## Acceptance Criteria

- [x] Given `notify.command` set in the user config and a successful
      `worktree land`, when the land ends, then the command runs once with a
      `story.landed` event JSON on stdin naming the story.
- [x] Given a notify command that hangs, when an event is sent, then it is
      killed at 10 s, a `notify.failed` line is logged, and the calling
      command's exit code is unchanged.
- [x] Given a project `config.json` declaring `notify.command`, when an event
      is sent, then that command does not run, and `ai-flow doctor` warns
      naming the file.
- [x] Given `ai-flow notify needs-you --summary "Pick a cache" --story <dir>`,
      when it runs, then the command receives `event: needs-you`, the story
      and the summary.
- [x] Given `ai-flow notify not-an-event`, when it runs, then it exits
      non-zero and lists the known events.
- [x] Given `notify.events` without `story.landed`, when a land succeeds,
      then no command runs.
- [x] Given no user config file, when a land succeeds, then nothing runs and
      nothing is printed about notifications.

## Edge Cases

- `XDG_CONFIG_HOME` set but empty: use the fallback.
- A summary with newlines or over 200 characters: newlines become spaces, the
  rest is cut with `…`.
- The notify command writes to stdout or stderr: swallowed, never mixed into
  `--json` output.
- `land --dry-run`: no event.

## Out of Scope

- Levels, batching, quiet hours, reminders (27-07).
- Events emitted by the run engine itself (epic 20).
- Routing to owners (24-06).

## Security

- The command comes only from the user's own config: a cloned repository
  never makes anyone run a command (epic 26 decision).
- Event fields are built from story metadata and one summary line; tests
  assert no env value and no file content can reach the payload.
- `XDG_CONFIG_HOME` chooses which user config file is read, so whoever sets
  the environment of an `ai-flow` call chooses the command it runs — the
  same trust as `PATH`; a repository cannot set it.
- On Windows a string command runs through `cmd.exe` and the timeout kills its
  process tree with `taskkill /T /F`; that path is written but only the POSIX
  group kill is verified (Linux).
