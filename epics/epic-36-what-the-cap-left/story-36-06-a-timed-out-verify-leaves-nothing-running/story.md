# Story 36-06 — A timed-out verify leaves nothing running

STRICT, because it kills processes.

## Why

On 2026-11-29 the unattended run hit `validation.timeoutMs` (1200 s) on three verifies (19-11, 29-04 and 29-01). Each time, the full `node --test` suite kept running after the verify had reported `[timeout]`:
- it was reparented to init (ppid 1);
- it stayed alive for minutes;
- it loaded a machine that was already loaded, which pushed the next verify past its timeout too.

The maintainer had to kill these processes by hand, twice.

`bin/lib/validation-run.js` (the comment above `killTree`) records this as a known gap. On POSIX, `spawnSync` kills only the shell, and its children outlive it. Reaching them needs the command in its own process group, and that trade was left to 19-04 (`--detach`). 19-04 is a much larger story, and this gap costs the most under load, exactly when verifies time out.

## Acceptance criteria

- [ ] Given a declared command that starts a child which ignores the shell's death (for example `sh -c 'node -e "setInterval(()=>{},1000)"'`), when verify times it out on POSIX, then no process started by that command is alive within a few seconds of the `[timeout]` line. The test checks this by pid.
- [ ] Given a Ctrl-C (SIGINT) to an interactive `ai-flow verify`, then the running command still receives it and stops. Moving it into its own process group must not swallow the user's interrupt.
- [ ] Given a command that finishes normally, then nothing changes: output, exit code and timing.
- [ ] Given Windows, then the existing `killTree` path is unchanged, and its tests still pass.
- [ ] `docs/rules-and-limits.md` (the `validation.timeoutMs` row) says what is killed on each platform. The `validation-run.js` comment no longer defers this to 19-04.

## Notes

- Likely approach: run the command with `detached: true` on POSIX, so it gets its own process group. On timeout, call `process.kill(-pid, "SIGTERM")`, then SIGKILL after a short grace period. Forward SIGINT and SIGTERM received by ai-flow to the group while it runs.
- `spawnSync` cannot do this: it gives no pid before it returns. Look at an async `spawn` driven synchronously (there is precedent in the repo), or at a small `setsid`-free wrapper. Zero runtime dependencies.
- Out of scope: detaching a verify, and jobs (19-04).

## Commands

```
npm test
```

## Result
