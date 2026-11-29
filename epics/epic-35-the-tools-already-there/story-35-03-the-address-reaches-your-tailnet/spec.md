# Story 35-03 — The address reaches your tailnet

## User Value

When the maintainer asks for it, a served story app also gets a private HTTPS
address on their Tailscale network, to open it from another of their machines
or to show it to someone they invited to the tailnet, and that address closes
with the server or the worktree. Nothing is ever published on the Internet.

## Requirements

- **Opt-in only**: `ai-flow serve --tailnet -- …`, or `serve.tailnet: true`
  in the user global config (26-10's `machine-config.js`). `serve.tailnet` in
  a project config is ignored and `doctor` warns: a cloned repository never
  decides to open a port on someone's network.
- **Preconditions, read, never changed**: `tailscale` on the PATH,
  `tailscale status --json` reports the backend `Running` and a non-empty
  `CertDomains`. Otherwise serve prints why (missing binary, logged out, HTTPS
  certificates disabled in the tailnet) and keeps the local address.
- **Publish**: `tailscale serve --bg --https=<port> http://127.0.0.1:<port>`
  (same port number as the local one), then print
  `serve: https://<machine>.<tailnet>.ts.net:<port>` (from `Self.DNSName`).
  A "permission denied" answer names the fix: `sudo tailscale set
  --operator=$USER`, run by the user.
- **Never someone else's entry**: if `tailscale serve status --json` already
  has a handler on that HTTPS port, serve does not touch it and prints that
  the port is in use on the tailnet.
- **Close**: when serve's child exits, and when `worktree remove` / `land`
  stop the server, run `tailscale serve --https=<port> off`; the record holds
  `tailnet: true` so only entries serve opened are closed.
- **Orphans**: an entry recorded by serve whose pid is dead (serve was
  SIGKILLed, the machine rebooted: `--bg` survives restarts) is closed by the
  next `serve`, `serve --list`, `remove` or `land` in that repository, and
  `doctor` lists it.
- **Never Funnel**: no code path calls `tailscale funnel`.

## Acceptance Criteria

- [ ] Given a fake `tailscale` on the PATH reporting Running with a cert
      domain, when `ai-flow serve --tailnet -- <cmd>` runs, then
      `tailscale serve --bg --https=<port> http://127.0.0.1:<port>` is called
      and the `https://…ts.net:<port>` address is printed.
- [ ] Given that server, when the child exits or the worktree is removed or
      landed, then `tailscale serve --https=<port> off` is called once.
- [ ] Given `serve.tailnet: true` only in the project config, when serve
      runs, then no `tailscale` call is made and `doctor` warns naming the
      file.
- [ ] Given `tailscale` missing, logged out, or without cert domains, when
      serve runs with `--tailnet`, then it prints the reason, serves locally,
      and exits with the child's code.
- [ ] Given an existing handler on that HTTPS port, when serve runs with
      `--tailnet`, then that handler is not changed and the conflict is
      printed.
- [ ] Given a record with `tailnet: true` and a dead pid, when
      `serve --list` runs, then the entry is closed and the record dropped.
- [ ] Given every code path of serve, when the fake `tailscale` logs its
      argv, then no call contains `funnel`.

## Edge Cases

- Tailscale answers slowly: each call has a 10 s timeout; a timeout is a
  printed warning, never a crash.
- The tailnet entry fails to close: printed, kept in the record, retried by
  the next orphan sweep.
- Two worktrees: two ports, two entries, closed independently.

## Out of Scope

- Tailscale Services (named hosts): they need a tagged machine, which
  changes the maintainer's SSH identity; not for a personal machine.
- Sharing rules and grants for invited users: set in the tailnet policy by the
  maintainer, documented, not automated.
- Funnel, tunnels, any public exposure.

## Security

- **Exposure is a user decision**: flag or user config only; never a project
  file, never a default.
- **Only our entries**: closes only ports whose record says `tailnet: true`.
- **Private network only**: `tailscale serve` (tailnet-only), never
  `funnel`; asserted by a test over every call.
