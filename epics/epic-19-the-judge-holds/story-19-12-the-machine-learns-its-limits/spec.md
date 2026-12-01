# Story 19-12 — The machine learns its limits

## User Value

The maintainer runs coding-flow on two or three projects at once, each with
its own orchestrating session. Today they tell each session by hand how
many agents to use ("4 here, 4 in the other project") and pause the other
projects when a suite needs the machine. After this story:

- **One project alone gets the whole machine; when a second starts, each
  falls to its share as its agents finish** — no setting, no message, no
  agent killed.
- The limits are learned from what the machine actually did (19-03's
  measures), not guessed from its spec sheet: a native-Linux workstation
  ends up running more at once than a WSL laptop without anyone telling it.
- A reserve is always left for the person at the keyboard, so the machine
  stays usable while runs go on.

## Requirements

- **Learned heavy ceiling.** `heavy.maxConcurrent: auto` (19-03) reads
  `heavy/history.jsonl`:
  - the solo baseline is the median duration of the last runs of the same
    checkout + command that ran alone;
  - a concurrency level k is *good* when its last runs (at least 3) took at
    most 1.3× the solo baseline and none timed out, was killed for memory
    (exit 137/143) or waited on memory;
  - the learned ceiling is the highest good k, raised by one (a probe) only
    when the last 3 runs at the ceiling were good and the load stayed below
    the CPU count minus the reserve, and dropped by one at once on a
    timeout, a memory kill or a run past 1.5× the baseline;
  - always within [1, 19-03's static `auto` ceiling × 2]; with fewer than
    3 rows the static `auto` applies. A user-set integer is never learned
    over.
- **A reserve for the user.** `machine.reserve` (user global config;
  default `{ "cores": 2, "memoryMb": 4096 }`): 19-03's load condition
  becomes load < CPUs − reserve.cores, its memory condition adds
  reserve.memoryMb. The first heavy run still never waits on load.
- **An agent budget shared by every run on the machine.**
  - A run (an orchestrating session: the epic-run skill, `ai-flow run`
    later) takes an *agent lease* before it starts an agent and returns it
    when the agent hands back: `ai-flow machine lease --run <id> --role
    <implementer|reviewer|…> [--story <dir>]` prints a lease id and exits
    0, or prints who holds the budget and exits 75 when it must wait;
    `ai-flow machine release <lease>`.
  - Leases are files under `$XDG_CACHE_HOME/coding-flow/agents/` (run id,
    checkout, role, story, start, last renewal). An in-process subagent has
    no pid of its own, so a lease expires when not renewed for
    `machine.leaseTtlMinutes` (default 30); `ai-flow machine renew --run <id>`
    renews all of a run's leases (the heartbeat does it). An expired lease
    is dropped and reported.
  - **Budget**: `machine.maxAgents` (user global config, default `auto`:
    4 under WSL or below 16 GB, else min(8, CPUs / 2); any positive integer
    is honoured). Agents that only write code barely load the machine;
    what they run goes through 19-03's heavy gate, so this budget is about
    memory (each agent's tool processes) and the account's usage limit,
    which all sessions share.
  - **Fair share, work-conserving**: the active runs are those holding a
    lease or renewed in the last `leaseTtlMinutes`. A run's share is
    budget / active runs, rounded up for the oldest run. A run may go past
    its share while nobody else waits; once another run waits, a run above
    its share gets no new lease until it is back under it. A running agent
    is never revoked: shares converge as agents finish.
- **`ai-flow machine`** (19-03) also shows the active runs, their leases,
  their share, and the learned ceilings with the evidence for them
  (`heavy ceiling 2 — learned: 6 runs at 2 within 1.2× solo`).
- **The maintainer's run uses it.** `docs/plans/autonomous-run.md` and the
  epic-run brief take a lease before each agent and release it at hand-back;
  the heartbeat renews. Story 24-02 reuses these lease files instead of its
  own agent semaphore.

## Acceptance Criteria

- [ ] Given a history where k=2 runs took ≤ 1.3× solo three times, then
      `auto` gives a heavy ceiling of 2 and `ai-flow machine` names why;
      given then one timeout at 2, then the ceiling drops to 1.
- [ ] Given fewer than 3 history rows, then the static 19-03 `auto`
      applies; given `heavy.maxConcurrent: 3` set by the user, then 3
      whatever the history.
- [ ] Given `machine.reserve.cores: 2` on 8 CPUs, one heavy run in progress
      and a load of 6.5, then a second waits; at 5.5 it starts.
- [ ] Given a budget of 8 and one active run, then that run gets 8 leases.
- [ ] Given a budget of 8, run A holding 8 leases and run B asking, then B
      waits; as A's agents release, A gets no new lease until it is at 4,
      and B gets the freed ones until it holds 4.
- [ ] Given run B stops (its leases released and not renewed for the TTL),
      then A may grow back to 8.
- [ ] Given a lease not renewed for `leaseTtlMinutes`, then it is dropped
      and `ai-flow machine` reports it.
- [ ] Given `machine.maxAgents: 6` in the user config, then the budget is 6
      and `ai-flow rules` shows `user config → 6`.

## Edge Cases

- Two runs asking at the same instant: lease files are created with
  exclusive create (`wx`) under 19-03's lock, so the budget is never
  exceeded.
- A history from before a hardware change (WSL → native Linux): rows carry
  the CPU count and total memory; rows from another machine shape are
  ignored.
- Clock jumps (sleep/resume): a lease's age uses the renewal time, and a
  resume after sleep longer than the TTL drops the leases — the run takes
  new ones at its next start.

## Out of Scope

- Enforcing the budget on agents that do not ask: the lease is cooperative.
  Claude Code spawns subagents itself; only an orchestrator that calls
  `lease` is counted.
- Pausing, renicing or killing another session's processes.
- A daemon (design-decisions entry 2): every decision is taken by the
  process that asks, from the files.
- Predicting the account's usage limit; a hit is 20-03's signal.
- Two lanes with worker caps (`ai-flow heavy` gets the machine minus the
  reserve, `ai-flow test <files…>` runs light beside it), load attributed per
  project and worktree in `ai-flow machine`, and the queue position with an
  ETA: story 19-14 (split 2026-12-01; it uses this story's reserve).
