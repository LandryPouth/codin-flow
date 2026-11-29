# Story 35-02 — Tasks

- [ ] Discovery: `releaseWorktree` and its callers, `withFileLock`, how
      `config.js` reads and validates keys, 24-01's serve notes.
- [ ] `serve.js`: port choice (flag, range, stable slot, probe), env and
      tokens, spawn in a process group, signal forwarding, readiness, URL line,
      all-interfaces warning, record write/remove under the lock.
- [ ] Stop on `worktree remove` / `land` through `releaseWorktree`, with the
      pid reuse check and SIGKILL after 10 s; report each stop.
- [ ] `ai-flow serve --list [--json]`.
- [ ] Point 24-01 at this story for its *Servers* requirement (done in the
      plan, 2026-11-28) and 25-01 at `bin/lib/serve.js` from here.
- [ ] Docs (`serve`, `serve.ports`, tokens) in `docs/rules-and-limits.md`;
      CHANGELOG `[Unreleased]`.
- [ ] `ai-flow verify --story <this story>` and the STRICT review.

## Result

### Rollback Notes
