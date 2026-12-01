# Story 19-14 — Light runs share, heavy runs wait in sight

## User Value

On 2026-12-01 the load was 11–14 on 8 cores and nobody could say why: the
heavy slot was empty, and the processes were Jest and `tsc` runs started from
other projects' worktrees. A targeted test file and a whole suite looked the
same to the machine: each runner started a worker per core. A run waiting for
the slot said it was waiting, not for how long.

After this story:

- **Two lanes.** A heavy run (`ai-flow heavy`, `verify`) gets the whole
  machine minus the user's reserve, one at a time. A light run
  (`ai-flow test <files…>`) runs only the named files with one or two
  workers, beside others and beside the heavy run, without a slot.
- **`ai-flow machine` says who loads the machine**, per project and worktree,
  inside the slot or outside it: `tse-binam/tb-122: 7 jest workers outside
  the slot for 40 s`. It warns; it never kills.
- **A waiting run says when it will start**: its place in the queue and an ETA
  from the history.

Depends on 19-03 (slots, `history.jsonl`, `ai-flow machine`) and 19-12
(`machine.reserve`).

## Requirements

### C. Two lanes, each with a worker cap

- **The runner is detected from the project**, zero dependencies: the nearest
  `package.json` (its `test` script and its dependencies) tells Jest, Vitest
  or `node --test` apart. Anything else is `unknown`.
- **Heavy lane.** `ai-flow heavy -- <command>` and verify's heavy commands set
  the runner's worker cap to CPUs − `machine.reserve.cores` (at least 1):
  `--test-concurrency` for `node --test`, `--maxWorkers` for Jest and Vitest.
  How the cap reaches a runner started through a package script is settled in
  the plan, with one test per runner. A command whose runner is `unknown` runs
  uncapped and says `worker cap: runner not recognised`.
- **Light lane.** `ai-flow test <files…>` runs the detected runner on exactly
  those files, with `machine.lightWorkers` workers (user global config,
  default 1, at most 2). It takes no slot and starts while a heavy run holds
  it; it waits only while available memory is below
  `machine.reserve.memoryMb` (19-12), with the same one-line-per-minute
  notice as 19-03. Without a file argument it refuses and names
  `ai-flow heavy -- <the test command>`. It exits with the runner's exit code
  and prints how many test files the runner reported, so a filter that was
  dropped shows (`ran 41 files, asked for 1`) and the exit is 1.
- **The guard's Jest hint** (19-13) names `ai-flow test <file>` once this
  story ships.

### D. `ai-flow machine` attributes the load

- **Per project and worktree**, the processes using CPU: on Linux, from
  `/proc` (each process's `cwd` link and its CPU time, sampled twice one
  second apart), grouped by repository and worktree, with the runner's name
  when the command line shows it (`jest`, `vitest`, `node --test`, `tsc`,
  `next`), the number of processes, their CPU share and how long they have
  been running.
- **In the slot or outside it.** A process is in the slot when it descends
  from a slot holder's pid (19-03's slot file). A group outside the slot that
  uses at least one core is a warning line:
  `tse-binam/tb-122: 7 jest workers outside the slot for 40 s`.
- **19-03's waiting line names the largest outside group** when the run waits
  on load.
- **Never kills, renices or signals** another process. Without `/proc`, the
  view says `load attribution needs /proc (Linux)` and shows the rest.
- `--json` carries the same groups for drivers.

### E. Queue position and ETA

- **A waiting run shows its place and an ETA**: `waiting: position 2 of 3,
  ETA ~14 min`. The ETA adds, for each run ahead (the holders and the earlier
  tickets), the median duration of that checkout and command's last runs in
  `history.jsonl`, minus what a holder has already run (never below 0).
- A run ahead with no history row for its command makes the ETA
  `unknown` (said so, never guessed); the position is still shown.
- `ai-flow machine` shows the same position and ETA for every waiter, and
  `--json` carries them.

## Acceptance Criteria

- [ ] Given a Jest, a Vitest and a `node --test` project on 8 CPUs with
      `machine.reserve.cores: 2`, when `ai-flow heavy -- npm test` runs, then
      the runner receives a cap of 6 workers (Jest/Vitest `--maxWorkers=6`,
      node `--test-concurrency=6`).
- [ ] Given a project whose runner is not recognised, then the command runs
      uncapped and prints `worker cap: runner not recognised`.
- [ ] Given `ai-flow test test/a.test.js` while a heavy run holds the slot,
      then it starts at once, runs only that file with 1 worker, and exits
      with the runner's exit code; given two such runs at once, both run.
- [ ] Given `ai-flow test` with no file, then it exits non-zero and names
      `ai-flow heavy -- <the test command>`; given a runner that reports more
      files than were named, then it exits 1 with `ran N files, asked for M`.
- [ ] Given available memory below `machine.reserve.memoryMb`, then
      `ai-flow test` waits with the 19-03 notice and starts once memory is
      back above it.
- [ ] Given (injected `/proc`) seven jest processes in another worktree, not
      descending from a slot holder, using three cores for 40 s, then
      `ai-flow machine` prints `<project>/<worktree>: 7 jest workers outside
      the slot for 40 s`, and no process received a signal.
- [ ] Given a slot holder's child processes, then `ai-flow machine` lists them
      in the slot, without a warning; given no `/proc`, then it says
      `load attribution needs /proc (Linux)`.
- [ ] Given a holder with a median of 10 min that has run 4 min and one
      earlier ticket with a median of 8 min, when a third run waits, then it
      prints `position 2 of 2` with `ETA ~14 min`, and `ai-flow machine
      --json` carries the same position and ETA.
- [ ] Given a run ahead with no history row, then the ETA reads `unknown` and
      the position is still shown.

## Edge Cases

- A process whose `cwd` is outside every repository is grouped as `other` and
  never warned about by name.
- A process that exits between the two samples is left out, not an error.
- A runner flag the project's command already sets (`--maxWorkers=2` in the
  script) is kept: the cap never raises a project's own limit.
- Vitest's flag changed across major versions: the plan checks the installed
  version's flag and falls back to `unknown` when it cannot tell.

## Out of Scope

- Killing, renicing or pausing what runs outside the slot (19-03, 19-12).
- Refusing commands: the guard's part is 19-13.
- Predicting the account's usage limit.
- Servers a heavy run needs, started after the grant and stopped after the
  run, and the idle-server line in `ai-flow machine`: story 19-16
  (2026-12-01).
