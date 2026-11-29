# Story 35-03 — Tasks

- [ ] Discovery: `bin/lib/herdr.js` pattern, 35-02's `serve.js` record and
      stop path, 26-10's `machine-config.js`.
- [ ] `tailscale.js`: `status`, `serveStatus`, `open(port)`, `close(port)`,
      each with a 10 s timeout and a readable failure reason.
- [ ] Wire `--tailnet` / user `serve.tailnet` into serve: preconditions,
      conflict check, open, print, record `tailnet: true`, close on exit.
- [ ] Close on `remove` / `land`; orphan sweep in `serve`, `serve --list`,
      `remove`, `land`; `doctor` lists orphans and warns on a project
      `serve.tailnet`.
- [ ] Docs: opt-in, prerequisites (HTTPS certificates, operator), how to let
      an invited person reach only that port (tailnet grant example), never
      Funnel; CHANGELOG `[Unreleased]`.
- [ ] `ai-flow verify --story <this story>` and the review the mode requires.

## Result

### Rollback Notes
