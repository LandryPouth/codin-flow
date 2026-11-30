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

- [x] Given a declared command that starts a child which ignores the shell's death (for example `sh -c 'node -e "setInterval(()=>{},1000)"'`), when verify times it out on POSIX, then no process started by that command is alive within a few seconds of the `[timeout]` line. The test checks this by pid.
- [x] Given a Ctrl-C (SIGINT) to an interactive `ai-flow verify`, then the running command still receives it and stops. Moving it into its own process group must not swallow the user's interrupt.
- [x] Given a command that finishes normally, then nothing changes: output, exit code and timing.
- [x] Given Windows, then the existing `killTree` path is unchanged, and its tests still pass.
- [x] `docs/rules-and-limits.md` (the `validation.timeoutMs` row) says what is killed on each platform. The `validation-run.js` comment no longer defers this to 19-04.

## Notes

- Likely approach: run the command with `detached: true` on POSIX, so it gets its own process group. On timeout, call `process.kill(-pid, "SIGTERM")`, then SIGKILL after a short grace period. Forward SIGINT and SIGTERM received by ai-flow to the group while it runs.
- `spawnSync` cannot do this: it gives no pid before it returns. Look at an async `spawn` driven synchronously (there is precedent in the repo), or at a small `setsid`-free wrapper. Zero runtime dependencies.
- Out of scope: detaching a verify, and jobs (19-04).

## Commands

```
npm test
```

## Result

Implemented on POSIX with a wrapper, not `spawn` driven synchronously: `runValidationCommand` stays synchronous and still calls `spawnSync`, but on Linux/macOS it runs `node bin/lib/group-run.js <graceMs> <command>`. The wrapper starts the shell with `detached: true` (its own process group, `stdio: "inherit"`, so the pipes `spawnSync` reads are the command's own), forwards SIGINT/SIGHUP/SIGTERM to the group, and on SIGTERM — which is how the `spawnSync` timeout and the output overflow arrive — sends the group SIGTERM, then SIGKILL after `GROUP_GRACE_MS` (2 s), then dies by the same signal so the result (`timedOut`, exit 124, `signal: "SIGTERM"`) is unchanged. It also stops the group when its parent changes (ai-flow killed outright, e.g. SIGKILL by an orchestrator), polled every 500 ms. Windows takes the old path untouched (`commandLine(..., "win32")` returns the shell line itself; `killTree` unchanged).

Criterion → test (`test/validation-timeout-group.test.js`, POSIX-only tests skipped on win32):
- timeout kills everything, by pid → "a timed-out command leaves no process it started alive, by pid" (a SIGTERM-ignoring child, a plain child and a grandchild under a nested `sh -c`; all dead or zombie within 5 s) and "the group gets a grace period, then SIGKILL". Checked against the old code: both the timeout and the killed-outright tests fail there.
- Ctrl-C → "a Ctrl-C to an interactive verify still reaches the command, and stops it" (the verify runs in its own group like a terminal's foreground job; SIGINT to that group; the command's SIGINT handler writes a marker; every pid dies). Plus "a verify killed outright takes its command down with it".
- normal finish unchanged → "a command that finishes keeps its output, exit code and signal" (compared with a direct `spawnSync(..., {shell: true})`: stdout, stderr, exit code, `kill -INT $$` signal, empty stdin), "a command is timed as itself", "NODE_OPTIONS reaches the command and not the wrapper".
- Windows unchanged → "Windows runs the command as before" plus `test/windows-paths.test.js` green.
- docs → `docs/rules-and-limits.md` `validation.timeoutMs` row says what is killed on each platform; the comment above `killTree` no longer defers to 19-04.

Decisions:
- A Node wrapper rather than `sh` job control (`set -m`) or `setsid`: portable, zero dependencies, testable. Cost: one Node start per verify command (~150 ms measured on this WSL box, `true` went from 13 ms to 163 ms); `durationMs` includes it. Exit code, output and signals are unchanged.
- `NODE_OPTIONS` is moved to `CODING_FLOW_GROUP_NODE_OPTIONS` for the wrapper and restored for the command, so a `--require`/`--inspect-brk` there loads into the command only.
- A process that leaves the group itself (`setsid`, its own `detached` child) still escapes; said in the docs.
- No `taskkill /T` added; the Windows path is untouched.
- `group-run` is classified core in `test/layering.test.js` (it requires only `child_process`).
