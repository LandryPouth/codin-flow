# Story 35-03 — Plan

## Implementation Context

- **Execution mode**: STANDARD — calls an external CLI that opens a port on a
  private network, opt-in.
- **Likely files**: `bin/lib/tailscale.js` (new, same shape as
  `bin/lib/herdr.js`: best-effort calls with a timeout), `bin/lib/serve.js`
  (35-02), `bin/lib/machine-config.js` (26-10), `bin/lib/doctor.js`,
  `docs/rules-and-limits.md`, `CHANGELOG.md`, tests `test/tailscale.test.js`
  (new) with a fake `tailscale` script on the PATH.
- **Shared identifiers**: `serve.tailnet`, `tailnet: true` (record field),
  `worktree-processes.json`.
- **Search anchors**: `bin/lib/herdr.js` (best-effort pattern, 5 s timeout,
  failure read as "nothing to do"), `releaseWorktree`.
- **Scout pre-step**: no.
- **Areas to avoid**: 35-02's port choice and stop logic (only add the
  tailnet open/close around them); any Tailscale write other than `serve`.
- **Validation focus**: opt-in only, never Funnel, never another entry.

## Decisions

- **Needs 26-10 and 35-02 landed first**: the user config holds the opt-in,
  serve holds the port and the record.
- **Same HTTPS port as the local port**: one number per story to remember;
  `tailscale serve` accepts any HTTPS port (web-sourced:
  https://tailscale.com/docs/reference/tailscale-cli/serve, 2026-11-28).
- **`--bg` with an orphan sweep** rather than a foreground `tailscale serve`
  child: the foreground form ties the entry to a second process to supervise;
  `--bg` plus closing on exit and sweeping dead records is simpler and
  survives a serve crash visibly (doctor lists it).
- **No Tailscale Services**: they require a tagged host
  (web-sourced: https://tailscale.com/docs/features/tailscale-services,
  2026-11-28), which would change the maintainer machine's identity.
- **Read-only preconditions**: the tool never runs `tailscale up`, `set` or
  anything with sudo; it prints the command for the user.

## Test Plan

A fake `tailscale` shell script on a temp PATH that answers `status --json`
and `serve status --json` from fixture files and appends its argv to a log;
cases for Running/logged-out/no-cert/missing binary, an existing handler, a
dead-pid record, and a final scan of the argv log for `funnel`.

## Acceptance Traceability

- 1 → `test/tailscale.test.js::--tailnet publishes the port and prints the ts.net address`
- 2 → `test/tailscale.test.js::the entry is closed once on exit, remove and land`
- 3 → `test/tailscale.test.js::a project serve.tailnet is ignored and doctor warns`
- 4 → `test/tailscale.test.js::missing, logged out or certless tailscale serves locally with the reason`
- 5 → `test/tailscale.test.js::an existing handler is left untouched`
- 6 → `test/tailscale.test.js::a dead record's entry is swept by serve --list`
- 7 → `test/tailscale.test.js::no call ever contains funnel`

## Commands

```bash
npm test
```
