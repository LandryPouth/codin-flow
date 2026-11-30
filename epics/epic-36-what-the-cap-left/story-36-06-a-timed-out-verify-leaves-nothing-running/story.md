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

Implemented on POSIX with a wrapper, not `spawn` driven synchronously: `runValidationCommand` stays synchronous and still calls `spawnSync`, but on Linux/macOS it runs `node bin/lib/group-run.js <graceMs> 3 <command>` with a fourth pipe on fd 3. The wrapper starts the shell with `detached: true` (its own process group, `stdio: "inherit"`, so the pipes `spawnSync` reads are the command's own), forwards SIGINT/SIGHUP/SIGTERM to the group, and on SIGTERM — which is how the `spawnSync` timeout and the output overflow arrive — sends the group SIGTERM, then SIGKILL after `GROUP_GRACE_MS` (2 s), then dies by the same signal so the result (`timedOut`, exit 124, `signal: "SIGTERM"`) is unchanged. It also stops the group when its parent changes (ai-flow killed outright, e.g. SIGKILL by an orchestrator), polled every 500 ms. Round 1 fixes: the wrapper writes `pgid <n>` on fd 3 (a channel the command never inherits) as soon as the command starts, and on `timedOut || overflowed` ai-flow reads it from `result.output[3]` and, if the group still answers `kill(-pgid, 0)`, sends it SIGTERM, waits up to 2 s (`Atomics.wait`), then SIGKILL (`stopLeftGroup`) — this covers a wrapper that already exited because the shell did (`server & echo started`). The wrapper is not kept alive until the group is empty. When the command dies by a signal the wrapper also writes `signal <name>`, which `runValidationCommand` takes as the result's signal (status null), so SIGPIPE (ignored by Node) and SIGUSR1 (Node's inspector; the wrapper no longer re-raises it) keep their signal. SIGQUIT is forwarded too. `commandLine` always drops an inherited `CODING_FLOW_GROUP_NODE_OPTIONS` before moving `NODE_OPTIONS` into it. Windows takes the old path untouched (`commandLine(..., "win32")` returns the shell line itself; `killTree` unchanged).

Criterion → test (`test/validation-timeout-group.test.js`, POSIX-only tests skipped on win32):
- timeout kills everything, by pid → "a background child that keeps the pipes after the shell exited is stopped on the timeout" (round 1 P1), "a timed-out command leaves no process it started alive, by pid" (a SIGTERM-ignoring child, a plain child and a grandchild under a nested `sh -c`; all dead or zombie within 5 s) and "the group gets a grace period, then SIGKILL". Checked against the old code: both the timeout and the killed-outright tests fail there.
- Ctrl-C → "a Ctrl-C to an interactive verify still reaches the command, and stops it" (the verify runs in its own group like a terminal's foreground job; SIGINT to that group; the command's SIGINT handler writes a marker; every pid dies). Plus "a verify killed outright takes its command down with it".
- normal finish unchanged → "a command killed by SIGPIPE or SIGUSR1 keeps its signal" (round 1 P2), "a SIGQUIT to the wrapper reaches the command" (round 1 P3), "an inherited CODING_FLOW_GROUP_NODE_OPTIONS never becomes the command's NODE_OPTIONS" (round 1 P3), "a command that finishes keeps its output, exit code and signal" (compared with a direct `spawnSync(..., {shell: true})`: stdout, stderr, exit code, `kill -INT $$` signal, empty stdin), "a command is timed as itself", "NODE_OPTIONS reaches the command and not the wrapper".
- Windows unchanged → "Windows runs the command as before" plus `test/windows-paths.test.js` green.
- docs → `docs/rules-and-limits.md` `validation.timeoutMs` row says what is killed on each platform; the comment above `killTree` no longer defers to 19-04.

Decisions:
- A Node wrapper rather than `sh` job control (`set -m`) or `setsid`: portable, zero dependencies, testable. Cost: one Node start per verify command (~150 ms measured on this WSL box, `true` went from 13 ms to 163 ms); `durationMs` includes it. Exit code, output and signals are unchanged.
- `NODE_OPTIONS` is moved to `CODING_FLOW_GROUP_NODE_OPTIONS` for the wrapper and restored for the command, so a `--require`/`--inspect-brk` there loads into the command only.
- A process that leaves the group itself (`setsid`, its own `detached` child) still escapes; said in the docs.
- `detached: true` is `setsid()`: the command runs in a session of its own with no controlling terminal, so opening `/dev/tty` fails at once with ENXIO — observed under `script -qc` (a real pty): the probe opens `/dev/tty` itself, then `cat /dev/tty` through `runValidationCommand` fails in ~100 ms with `No such device or address`, while a plain `sh -c` in the same session reads the tty. A prompt that reads the terminal therefore fails instead of asking: a change even for a command that finishes normally. Observed in round 3 under `script -qc`: git's username prompt (`git credential fill`, no helper) fails in ~125 ms with `could not read Username …: No such device or address` where a plain `spawnSync` printed the prompt on the tty; ssh-keygen's passphrase prompt on an encrypted key no longer reaches the tty (a plain `spawnSync` waited on it until its timeout). `GIT_ASKPASS` and `SSH_ASKPASS` (with `SSH_ASKPASS_REQUIRE=force`) were checked to still work through the wrapper; the docs name them, a credential helper and `ssh-agent` as the way out. Ctrl-Z is not forwarded (forwarding SIGTSTP would need the wrapper to stop and resume itself in step). Documented in the group-run.js header, the comment above `killTree`, the `validation.timeoutMs` row and the CHANGELOG; not fixed. Test: "a command that opens /dev/tty fails at once instead of waiting on a prompt" (Linux with util-linux `script`, skipped otherwise).
- The wrapper takes the channel fd as an argument (`-` for none) rather than probing fd 3, because an fd 3 nobody opened may be one of Node's own (an eventfd would accept the write).
- Each round 1 fix was checked by reverting it alone in a copy: its new test, and only it, fails.
- A timeout fails closed (orchestrator decision, round 1): when the shell exits 0 before the timeout and a background child holds the pipes, `spawnSync` reports both `ETIMEDOUT` and status 0, which used to give `timedOut: true, exitCode: 0, ok: true` (also with a bare `spawnSync`). `ok` now requires `!timedOut`, so such a run is reported as a timeout, never a pass. Test: "a timed-out command is never ok, even when its shell exited 0".
- No `taskkill /T` added; the Windows path is untouched.
- `group-run` is classified core in `test/layering.test.js` (it requires only `child_process`).
- Round 2 fixes:
  - `--red-at-base` checks `timedOut` on HEAD, then at base, before reading either exit code (`timedOutReason` in `red-at-base.js`, extracted so `evaluateRedAtBase` does not grow): a side that timed out after its shell exited 0 is "did not finish …: an unfinished run is not a pass / not a red". Tests (real runner, `sleeper & exit 0` on one side, `redAtBase.timeoutMs` 4 s): "a HEAD run that timed out after its shell exited 0 is not a pass" and "a base run that timed out after its shell exited 0 is not a red, nor a pass at base"; both fail with the check removed (HEAD read as a red, base read as "passes at the merge base too").
  - `readGroupChannel` keeps only the first `pgid` and the first `signal`. Checked: the `/proc/$PPID/fd/3` route the review named does not work — `spawnSync`'s pipes are sockets and reopening one through `/proc` fails with ENXIO — so the guard covers any other way in. Tests: "a forged pgid line on the channel never wins over the wrapper's own" (fails with the guard removed) and "a command that tries to forge a pgid through /proc does not get another group stopped" (Linux; the named group stays alive, the command's own child is stopped).
  - The wrapper installs its signal handlers before `spawn`; until there is a group, a SIGTERM just ends it, and forwarding is skipped.
  - The `stopLeftGroup` comment says the group is the command's "in practice" (an overflow can find the group already gone, and its id reused only after the pid space cycles).
  - Every `finally` in `test/validation-timeout-group.test.js` reads `pidsIn(dir)` again, and `cleanup` signals only pids above 1 (a half-written pid file reads as 0).
- Round 3 fixes:
  - The tty examples are the observed ones (git's username prompt, ssh-keygen's passphrase prompt) and the way out is named, in the group-run.js header, the comment above `killTree`, the docs and the CHANGELOG. The limit has its own row in `docs/rules-and-limits.md` ("Verify commands have no controlling terminal on POSIX"); the `validation.timeoutMs` row points to it.
  - A red-at-base timeout names the setting and its value (`The limit is redAtBase.timeoutMs, N s.`, the command default when unset) and quotes the `outputDetail` of the side that timed out. HEAD is read in order: HEAD timed out, then HEAD's non-zero exit (`headFailureReason`, extracted, reads a base that timed out as "the merge base did not finish" rather than as a pass), then a base timeout. `evaluateRedAtBase` went from 77 to 64 lines; `runRedAtBase` from 75 to 76. Tests: the two round 2 tests now also assert the setting and the side's output tail; "a HEAD that fails reads as the HEAD failure, even when the base timed out" (HEAD `exit 1`, base `sleeper & exit 0`). Checked against round 2's `red-at-base.js` in a copy: all three fail there (no setting or tail in the message; the HEAD failure read as "did not finish at the merge base").

## Review findings

### Round 1 — FAIL (lens: does every command run as before, and does nothing survive?)

- [x] **P1 — a background child that keeps the pipes survives the timeout** (`group-run.js:104-108`): `node server.js & echo started` — the shell exits, the wrapper exits with it, `spawnSync` waits on the open pipes until the timeout, then SIGTERMs a wrapper already dead; nobody signals the group (reproduced: child alive 4 s after). Fix: the wrapper writes the pgid to fd 3 (`stdio: ['pipe','pipe','pipe','pipe']`, the command only gets 0–2); on `timedOut || overflowed` ai-flow reads it from `result.output[3]` and, if `kill(-pgid, 0)` succeeds, SIGTERM, grace (`Atomics.wait`), SIGKILL. Do not keep the wrapper alive until the group is empty (a `daemon >/dev/null 2>&1 &` would hang every verify). Test: `<sleeper> & echo started`, short timeout, sleeper dead after.
- [x] **P2 — SIGPIPE and SIGUSR1 lose their `signal`** (`group-run.js:53-58`: Node ignores SIGPIPE, SIGUSR1 starts the inspector). Fix: pass the signal name over fd 3 and set `result.signal`; or say it in the claim.
- [x] **P3 — the command is in a background process group**: `/dev/tty` prompts get SIGTTIN; Ctrl-Z and Ctrl-\ not forwarded. Fix: forward SIGQUIT; document the `/dev/tty` limit.
- [x] **P3 — an inherited `CODING_FLOW_GROUP_NODE_OPTIONS` becomes `NODE_OPTIONS`** (`validation-run.js:455-459`). Fix: always delete it from the env before copying.

### Round 2 — PASS (lens: the fd-3 channel and the new verdict)

No P0/P1: fd 3 not inherited, a normal finish leaves a daemon alone (as documented), overflow stops left children, both key mutations killed, every verdict caller reads a timeout as a fail. Fix before round 3:

- [x] **P2 — the docs give the wrong `/dev/tty` mechanism**: `detached: true` is `setsid()`, so the command has no controlling terminal and opening `/dev/tty` fails (ENXIO) at once — not SIGTTIN. A tty prompt (ssh/gpg passphrase, `npm login`) now fails instead of asking. Fix: reword the five places (group-run.js header, comment above `killTree`, rules-and-limits row, CHANGELOG, Result) and say it is a change to a normally finishing command.
- [x] **P2 — red-at-base still reads `exitCode`, not the verdict** (`red-at-base.js:957, 974`): a timed-out HEAD or base whose shell exited 0 is read as finished. Fix: a `timedOut` check before both `exitCode` checks ("did not finish …, an unfinished run is not a red"); tests with `sleeper & exit 0` on each side.
- [x] **P3 — a forged `pgid` line wins** (`readGroupChannel`, via `/proc/$PPID/fd/3`): keep only the first `pgid` and the first `signal`.
- [x] **P3 — a SIGTERM before the handlers are installed** (`group-run.js main`): install them before `spawn`, guarded on `pgid`.
- [x] **P3 — pgid reuse comment**: say "in practice" for the overflow case.
- [x] **P3 — test cleanup**: read `pidsIn(dir)` inside `finally`.

### Round 3 — PASS (lens: the change as a user meets it) — second clean round in a row

Every verdict caller reads `ok`/`timedOut` first; Windows unchanged; the pre-push hook runs `audit --check`, not verify; no test can hang the suite. P3s to fix before land, then a focused confirmation:

- [x] **P3 — two doc examples are wrong**: `npm login` reads stdin (already an empty pipe); gpg's pinentry opens `$GPG_TTY` by path (works; only `--pinentry-mode loopback` is hit). Use real `/dev/tty` openers (ssh passphrase or host-key question, git's username/password prompt, `sudo`) and add the way out (`ssh-agent`, a git credential helper, `GIT_ASKPASS`/`SSH_ASKPASS`, `GPG_TTY`). Five places.
- [x] **P3 — the red-at-base timeout message loses the output tail and the setting**: add `(redAtBase.timeoutMs, N s)` and the `outputDetail` of the side that timed out.
- [x] **P3 — a HEAD failure is hidden by a base timeout**: order `headResult.timedOut`, HEAD's non-zero exit, then `baseResult.timedOut`.
- [x] **P3 — the tty limit sits in the `validation.timeoutMs` row**: its own short row ("verify commands have no controlling terminal on POSIX").

### Confirmation of 184f1c1 — CONFIRMED

All four round 3 P3s fixed; tty claims limited to what was observed; red-at-base gives an actionable message in every HEAD × base combination; no assertion weakened; nothing above 80 lines grew. The stale comment above `timedOutReason` it pointed out is removed.
