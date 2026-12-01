# Story 19-16 — No server idles while its run waits

## User Value

An end-to-end run needs its API and web servers up. Started by hand before
`ai-flow heavy`, they sit in memory for the whole wait (a `next dev` holds
5.5 GB on the maintainer's 14 GB WSL machine), which is the memory the run
ahead of them needs. After this story, a heavy run declares the servers it
needs: `ai-flow heavy` starts them only once the slot is granted, through
`ai-flow serve` (story 35-02, shipped), and stops them when the run ends,
pass or fail. `ai-flow machine` points at a dev server left listening while a
run of the same checkout waits.

Accepted by the maintainer on 2026-12-01 (vault proposal
`no-idle-servers-while-queued`). Depends on 19-03 (`ai-flow heavy`, slots,
`ai-flow machine`) and 35-02 (`ai-flow serve`, `serve.ports`,
`.coding-flow/worktree-processes.json`).

## Requirements

- **Declared servers.** The project config declares named servers under
  `heavy.servers` (`{ "web": "next dev -p {port} -H {host}" }`), with 35-02's
  `{port}` and `{host}` tokens. `ai-flow heavy --serve <name> [--serve
  <name>…] -- <command…>` asks for them. A name the config does not declare
  is refused with exit 1 before a ticket is taken, naming the declared ones.
- **Started after the grant.** While the run waits, none of its servers
  runs. Once the slot is granted, each server starts through 35-02's serve
  code (its port from `serve.ports`, bound to `127.0.0.1`, recorded in the
  checkout's `worktree-processes.json`), in the order named; the command
  starts once every port answers (35-02's 60 s readiness). The command gets
  each address as `AI_FLOW_SERVE_<NAME>=http://127.0.0.1:<port>` (name
  upper-cased, non-alphanumerics as `_`).
- **Stopped when the run ends.** When the command exits, whatever its code,
  or `ai-flow heavy` receives SIGINT or SIGTERM, the servers it started are
  stopped (35-02's stop: SIGTERM to the process group, SIGKILL after 10 s),
  their records removed, then the slot released. `ai-flow heavy` exits with
  the command's exit code.
- **A server that does not come up** within 60 s: the command does not run,
  the servers already started are stopped, the slot is released, and
  `ai-flow heavy` exits 1 with `server <name> did not answer on <port>`.
- **Nested heavy runs** (19-03's re-entrant marker): a verify command
  `ai-flow heavy --serve web -- npm run e2e` inside a verify that holds the
  slot does not wait again; its servers start at that point, inside the
  granted slot.
- **`ai-flow machine` flags an idle server.** For each waiting heavy run, a
  server of the same checkout that is listening (a live record in its
  `worktree-processes.json`, or on Linux a TCP port in `serve.ports` whose
  process's `cwd` is inside that checkout, from `/proc/net/tcp*` and
  `/proc/<pid>/cwd`) is a warning line: `<project>/<worktree>: port 3104
  listening (pid 4242, next dev) while a heavy run of this checkout waits —
  start it with ai-flow heavy --serve`. It warns; it never stops or signals
  the process. Without `/proc`, only recorded servers are checked, and the
  view says so. `--json` carries the same lines.

## Acceptance Criteria

- [ ] Given `heavy.servers.web` declared and the only slot held, when
      `ai-flow heavy --serve web -- <cmd>` waits, then no server process has
      started (a fixture server writes a marker on start; none exists while
      waiting).
- [ ] Given the slot is then granted, then the fixture server starts on a
      port of `serve.ports` bound to `127.0.0.1`, is recorded in
      `worktree-processes.json`, and the command starts after the port
      answers and receives `AI_FLOW_SERVE_WEB=http://127.0.0.1:<port>`.
- [ ] Given the command exits 0, and again exits 3, then the server is
      stopped, its record removed, `ai-flow serve --list` no longer shows it,
      and `ai-flow heavy` exits 0, then 3.
- [ ] Given SIGTERM sent to `ai-flow heavy` while the command runs, then the
      server and the command are stopped and the slot is released.
- [ ] Given a fixture server that does not answer (injected 1 s readiness),
      then the command does not run, the server is stopped, the slot is
      released and the exit is 1 with `server web did not answer on <port>`.
- [ ] Given `--serve api` with only `web` declared, then exit 1 naming `web`,
      and no ticket was taken.
- [ ] Given (fake `/proc` and a record) a server of checkout X listening on a
      `serve.ports` port while a heavy run of X waits, then `ai-flow machine`
      prints the idle-server line for X and no process received a signal;
      given the same server while no run of X waits, then no line.

## Edge Cases

- A server the run did not start (already running before `ai-flow heavy`) is
  never stopped by it; it is what the `ai-flow machine` line points at.
- Two runs of different worktrees ask for `web`: each gets its own port
  (35-02's per-checkout slot), each stops only its own.
- A server that exits on its own while the command runs: the command goes
  on; the end says `server web exited early (code N)`.

## Out of Scope

- Starting servers for runs that are not heavy (a light `ai-flow test`,
  19-14).
- Stopping a server someone left running: `ai-flow machine` only points at
  it.
- Exposing servers beyond `127.0.0.1` (35-03).
