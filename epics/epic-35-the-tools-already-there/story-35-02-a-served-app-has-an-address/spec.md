# Story 35-02 — A served app has an address

## User Value

A dev server started for a story runs on a port that belongs to its worktree,
listens on this machine only, prints the address to open, and stops when the
worktree is removed or landed. Two stories in parallel no longer fight for
port 3000, nothing is left running after a land, and the maintainer opens the
story's app from the phone (herdr-mobile's Ports view) without exposing it
on the local network. This takes the `serve` part of 24-01 forward; 25-01
builds its browser tier on it.

## Requirements

- **`ai-flow serve [--port <n>] -- <command…>`** runs the command in the
  foreground, in the current checkout (primary or worktree), with its stdio.
  Ctrl-C (SIGINT) or SIGTERM is forwarded to the child; when the child exits,
  its record is removed.
- **Port**: `--port` wins; otherwise from `serve.ports` in the project config
  (default `"3100-3199"`), starting at a slot derived from the checkout path
  (stable across runs: same worktree, same port when free), then the next free
  port in the range. "Free" = a TCP bind on `127.0.0.1` succeeds. A full range
  exits non-zero naming the range.
- **Address**: the child gets `PORT=<port>`, `HOST=127.0.0.1` and
  `HOSTNAME=127.0.0.1`; the tokens `{port}` and `{host}` in the command's
  arguments are replaced (`ai-flow serve -- next dev -p {port} -H {host}`).
  Once the port answers a TCP connect (max 60 s), serve prints
  `serve: http://127.0.0.1:<port>` on stderr. If the port is bound on all
  interfaces (`0.0.0.0` or `::`, read from `/proc/net/tcp*` on Linux), it
  prints one warning: the app is reachable on the local network, pass
  `-H {host}` (or the tool's own flag).
- **Record**: `.coding-flow/worktree-processes.json` in that checkout holds
  `{ pid, startTime, cwd, port, command }` per server (24-01's file and
  format), written under the existing file lock.
- **Stop with the worktree**: `worktree remove` and `land` stop the recorded
  processes of that worktree (SIGTERM to the process group, SIGKILL after
  10 s), only when the pid's start time and cwd still match, and report each
  one stopped. Stale records (dead pid) are dropped silently.
- **`ai-flow serve --list [--json]`**: every recorded server of this
  repository's checkouts, with story or worktree name, port, URL and whether
  it is alive.

## Acceptance Criteria

- [ ] Given a fixture server command and a free range, when
      `ai-flow serve -- <cmd>` runs, then the child receives `PORT` and
      `HOST=127.0.0.1`, serve prints `http://127.0.0.1:<port>`, and the
      record names that pid and port.
- [ ] Given the same worktree served twice in a row, when the first port of
      its slot is free both times, then both runs get the same port.
- [ ] Given another checkout's server on this worktree's first port, when
      serve runs, then the next free port in the range is used.
- [ ] Given `{port}` and `{host}` in the command's arguments, when serve
      runs, then the child's argv holds the chosen port and `127.0.0.1`.
- [ ] Given a fixture server that binds `0.0.0.0`, when it is ready, then
      serve prints the local-network warning once.
- [ ] Given a server started with `ai-flow serve` in a worktree, when the
      worktree is removed or landed, then the process is stopped and
      reported.
- [ ] Given a record whose pid now belongs to another process (different
      start time or cwd), when the worktree is removed, then that process is
      not signalled.
- [ ] Given two running servers in two worktrees, when
      `ai-flow serve --list --json` runs, then both appear with port, URL and
      `alive: true`.
- [ ] Given SIGINT to serve, when the child exits, then the record is gone.

## Edge Cases

- A command that daemonizes and exits at once: serve reports that the child
  exited before the port answered, exits with the child's code, removes the
  record.
- A server that ignores SIGTERM: SIGKILL after 10 s, reported.
- `--port` already taken: exit non-zero naming the port, no fallback.
- Non-Linux: the all-interfaces check is skipped (no warning); everything
  else works.

## Out of Scope

- Publishing the address on the tailnet (35-03).
- Detached servers, health URLs and the browser tier (25-01).
- Opening a Herdr pane for the server: herdr-mobile's Ports view already
  opens what listens (decided, see plan.md).

## Security

- **Only our processes**: stop signals go to recorded pids whose start time
  and cwd still match (pid reuse), never to a process found by scanning.
- **Local by default**: serve asks for `127.0.0.1` and warns when the app
  listens wider; it never opens anything beyond this machine.
