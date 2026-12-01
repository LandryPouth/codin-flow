# Story 19-03 — One heavy verify per machine

## User Value

Two verifies started from two checkouts, or a verify started while a dev
server eats the memory, no longer kill each other: a heavy run waits for
the machine, says why, and starts when the machine has room for it. bethl
lost runs to memory kills (exit 143) with ~2–5 GB free on a 14 GB WSL
machine while `next dev` held 5.5 GB. On 2026-11-30 two coding-flow suites
run side by side under a load of ~28 each passed the 20-minute timeout and
proved nothing; run one after the other, each took 13–19 minutes. The
maintainer had to pause their other projects by hand.

The limit is not a fixed "one": a run starts when the machine has room, so
a bigger machine (native Linux, more memory, more cores) runs more at once
without any setting.

## Requirements

- **What is heavy.** A verify is heavy when its commands include a test
  command (by the same classification `verify` already uses, or any command
  not tagged `fast` once 19-06 tiers exist). A land's re-verify is heavy.
- **Any heavy command can take a slot**: `ai-flow heavy -- <command…>` runs
  the command under the same gate and exits with its exit code. A git hook
  (pre-push, pre-commit), `npm test` run by hand, or another project's build
  goes through it — this is how a project that does not use `verify` joins
  the queue. `doctor` warns when an installed hook runs a test command
  without `ai-flow heavy`.
- **Machine-wide slots** under the user cache dir
  (`$XDG_CACHE_HOME/coding-flow/heavy/`, fallback `~/.cache/…`): one file
  per running heavy command with pid, checkout, story (if any), command,
  start time. A dead pid's slot is taken over and reported. No daemon:
  every start reads the files (design-decisions entry 2).
- **Fair queue.** A waiting command takes a ticket (a file with a
  monotonically increasing number); slots go to the lowest live ticket, so
  no checkout waits forever behind a luckier poller. A dead waiter's ticket
  is dropped.
- **The start condition is the machine's room, not a fixed count.** A heavy
  command starts when all of:
  - fewer than `heavy.maxConcurrent` are running (user global config
    `~/.config/coding-flow/config.json`, the file 21-02 also uses; default
    `auto`, any positive integer is honoured as is);
  - available memory (`MemAvailable` from `/proc/meminfo` on Linux,
    `os.freemem()` elsewhere) ≥ what this checkout's last heavy run peaked
    at (recorded, see below) plus `heavy.minFreeMemoryMb` (default 3072;
    a project's `harness.json` may only raise it);
  - with at least one heavy command already running, the 1-minute load
    average is below the CPU count (`os.availableParallelism()`): one suite
    already spreads over every core (`node --test` runs a worker per core),
    so a second starts only when the cores are not already busy.
  The first heavy command never waits on load, only on memory.
- **`auto`**: 1 under WSL (`/proc/version`) or below 16 GB total memory,
  else `availableParallelism / 4` rounded down, at least 1 — a ceiling; the
  memory and load conditions decide below it. Documented as reference
  profiles in `docs/rules-and-limits.md`; `ai-flow rules` shows the
  effective value and where it came from (`auto: WSL detected → 1`).
- **Waiting is visible.** Poll every 15 s; print one line per minute: who
  holds the slots, the ticket position, free memory, load.
- **`heavy.maxWaitMinutes`** (default 30, user global config): past it the
  verify ends with a tool error `machine busy` (not a red), so a driver can
  retry later; `ai-flow heavy` exits 75 (EX_TEMPFAIL) with the same line.
- **Every heavy run is measured**: wait time, duration, peak RSS of the
  process tree (sampled from `/proc` on Linux; absent elsewhere), load and
  free memory at start, number of heavy runs alongside. Recorded in the
  verify evidence and `verify.start`, and appended to
  `$XDG_CACHE_HOME/coding-flow/heavy/history.jsonl` (bounded to the last
  500 rows) — the memory condition above reads the last peak from it, and
  story 19-12 learns the machine's limits from it.
- **`ai-flow machine`** (read-only): the running heavy commands (checkout,
  story, command, since when), the queue, free memory, load, the effective
  limits and their source, and the last runs' wait / duration / peak.
  `--json` for drivers.
- `--no-queue` opts out for a single run.

## Acceptance Criteria

- [ ] Given a slot held by a live process and `maxConcurrent: 1`, when a
      second heavy verify starts, then it waits and prints the holder, and
      starts after the holder ends.
- [ ] Given a slot whose pid is dead, then it is taken over with a notice.
- [ ] Given three waiters that arrived in order A, B, C, when a slot frees,
      then A starts, then B, then C, whatever their polling phase.
- [ ] Given available memory below last peak + threshold, then the run
      waits; given it stays below for `maxWaitMinutes`, then verify ends as a
      tool error and `ai-flow heavy` exits 75, not a red.
- [ ] Given one heavy run in progress, `maxConcurrent: 2`, enough memory and
      a load at or above the CPU count, then a second waits; given the load
      drops below the CPU count, then it starts.
- [ ] Given a verify with only fast commands, then it neither waits nor
      takes a slot.
- [ ] Given `auto` under WSL, then the ceiling is 1; given 16 CPUs and 32 GB
      on Linux, then 4; given `heavy.maxConcurrent: 3` in the user config,
      then 3 and `ai-flow rules` shows `user config → 3`.
- [ ] Given `ai-flow heavy -- npm test` while a verify holds the only slot,
      then it waits, then runs and exits with npm's exit code.
- [ ] Given a pre-push hook that runs `npm test` directly, then `doctor`
      warns and names `ai-flow heavy`.
- [ ] Given a completed queued verify, then its evidence and
      `history.jsonl` record the wait, duration and (Linux) peak memory.
- [ ] Given two heavy runs in progress and one waiting, then
      `ai-flow machine` lists both holders, the waiter's position, free
      memory and load.

## Edge Cases

- Windows/macOS: `os.freemem()` only, no peak sampling; the slot path
  follows the platform cache dir.
- Nested heavy runs (a verify spawning verify in tests, a hook inside a
  verify): re-entrant for the same pid tree via an env marker — never
  waits on itself.
- A corrupt or truncated `history.jsonl` row is skipped, never fatal.

## Out of Scope

- A daemon or a service (design-decisions entry 2); cross-machine queues.
- Pausing, renicing or killing another session's processes: other runs
  only wait at their next heavy start.
- Learning the limits from history and sharing agents between sessions:
  story 19-12.
- The guard refusing heavy commands run outside the slot, and one proof per
  tree (equal requests joined, a superseded queued verify dropped): story
  19-13 (split 2026-12-01).
- Worker caps per lane, `ai-flow test`, load attribution and the ETA: story
  19-14 (split 2026-12-01).
- An optional favorite project (weighted, a few slots in a row, a long wait
  wins): story 19-15 (2026-12-01). Servers started only once the slot is
  granted: story 19-16 (2026-12-01).
