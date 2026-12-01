# Story 19-13 — Heavy work goes through the slot, once

## User Value

19-03 gives the machine one heavy slot, but only the commands that ask for it
wait. On 2026-12-01 the slot was empty while the load sat at 11–14 on 8 cores:
agents ran the heavy commands directly.

- `pnpm test -- src/a.spec.ts -t name`: the `--` reached Jest, which ignored the
  file filter and ran the whole suite with 7 workers. Another agent ran
  `pnpm test -- f1 f2` the same way. Both believed they ran one file.
- `tsc --noEmit -p .` ran at ~320 % CPU outside the slot.
- On 2026-11-29 five heavy runs queued for two slots. Some proved a tree that a
  newer commit had already replaced, or a tree equal to one already proved.

After this story an agent cannot start the project's heavy commands outside
the slot by accident on a platform whose guard refuses for real, and a Jest
run that drops its file filter is refused before it starts. The slot runs a
given tree under a given policy once, however many checkouts ask for it, and a
queued verify whose tree moved on is dropped before it costs anything.

Depends on 19-03 (`ai-flow heavy`, slots, tickets, `history.jsonl`).

## Requirements

### A. The guard steers heavy commands into the slot

- **Which commands are heavy for the guard.** Read from the project, at
  decision time, without reading the slots:
  - the commands of the project's `verify` (its `validation` commands) that
    19-03 classifies as heavy, run as they are written;
  - a package script named `test`, `build`, `typecheck` or `e2e`, run through
    `npm`, `pnpm`, `yarn` or `bun` (`npm test`, `pnpm run build`,
    `yarn typecheck`);
  - the script names listed in the project's `config.json` under
    `heavy.scripts` (for example `test:integration`);
  - `tsc` without file operands (a whole project, `-p`/`--project` or the
    `tsconfig.json` in the working directory).
- **What the guard does.** When a segment of an agent's Bash command runs one
  of those commands without `ai-flow heavy --` in front of it, the guard
  refuses the call. The refusal names the command to run instead, with the
  agent's own words wrapped: `run it as: ai-flow heavy -- pnpm test`.
- **The Jest form that drops the filter.** When the project's `test` script runs
  Jest and the command passes file arguments after a `--` to it
  (`pnpm test -- src/a.spec.ts`), the guard refuses the call, with or without
  `ai-flow heavy` in front, and names the targeted form:
  `pnpm exec jest src/a.spec.ts` (then check `Test Suites: 1`).
- **Never refused:** `ai-flow heavy -- …` around a heavy command, `ai-flow
  verify` (it takes the slot itself), and a targeted run that names its files
  to the runner directly (`pnpm exec jest a.spec.ts`, `node --test
  test/a.test.js`, `npx vitest run a.test.ts`).
- **Decision 10 holds.** The refusal is claimed only on the platforms where the
  guard was seen refusing a Bash call for real: Claude Code (PreToolUse hook)
  and OpenCode (plugin). Codex CLI, Gemini CLI and Antigravity get the same
  rule as advice in the installed instructions, and `doctor` says
  `heavy steering: advice only on <platform>`.
- **Opt-out**: `guard.heavySteering: false` in the project's `config.json`
  turns the refusal off (the Jest form included); `ai-flow rules` shows it.

### B. One proof per tree

- **A heavy request has a key.** For `verify`: the tree token (19-11, from
  `identity.js`) plus the policy fingerprint (`policy-fingerprint.js`). For
  `ai-flow heavy -- <command>`: the tree token, the command line, and the
  directory relative to the repository top. The key is written in the ticket
  and the slot file.
- **Equal keys run once.** A request whose key equals a running or queued one
  on the machine joins it instead of taking a ticket: it waits for that run
  and gets its exit code and its output, whatever checkout or session asked
  first. A joined verify writes its own evidence in its own checkout, naming
  the run it joined (`proved by <evidence> in <checkout>`).
- **A tree already proved green is not run again.** A verify whose key equals
  a finished green verify recorded in `history.jsonl` returns that result with
  `proved by <evidence>` instead of queueing. `--fresh` forces a run. A red is
  never reused: running a red tree again is 19-02's retry.
- **A queued verify whose tree moved on is dropped.** When its slot comes and
  the checkout's tree token is no longer the one it queued with, the verify
  ends with one line, `dropped: the tree changed while queued (<old> → <new>)`,
  as a tool error (not a red). `ai-flow heavy -- <command>` is not dropped:
  it proves nothing and runs the tree as it is.

## Acceptance Criteria

- [ ] Given a Claude Code Bash call `pnpm test` in a project with a `test`
      script, when the guard decides, then it refuses and the reason contains
      `ai-flow heavy -- pnpm test`; the same for `npm run build`, for a script
      listed in `heavy.scripts`, and for `tsc --noEmit -p .`.
- [ ] Given `cd web && pnpm test` or `pnpm lint && pnpm typecheck`, then the
      guard refuses and names the heavy segment.
- [ ] Given `ai-flow heavy -- pnpm test`, `ai-flow verify`,
      `pnpm exec jest src/a.spec.ts` or `node --test test/a.test.js`, then the
      guard allows the call.
- [ ] Given a project whose `test` script runs Jest, when the call is
      `pnpm test -- src/a.spec.ts -t name` (bare or behind `ai-flow heavy --`),
      then the guard refuses and names `pnpm exec jest src/a.spec.ts`.
- [ ] Given `guard.heavySteering: false` in the project config, then every
      call above is allowed and `ai-flow rules` shows `guard.heavySteering:
      false (project config)`.
- [ ] Given an install for Gemini CLI, then `doctor` reports
      `heavy steering: advice only on gemini` and the installed instructions
      carry the rule; given Claude Code or OpenCode, the refusal is the claim.
- [ ] Given two verifies of the same tree token and policy fingerprint from
      two worktrees, the first holding the slot, then the validation commands
      run once (a counter file has one line) and both verifies end with the
      same exit code, each with evidence in its own checkout.
- [ ] Given a finished green verify of a tree, when a verify of the same key
      starts, then nothing runs and it prints `proved by <evidence>`; given
      `--fresh`, then it runs.
- [ ] Given a queued verify whose checkout gets a new commit before its slot
      comes, then it ends with `dropped: the tree changed while queued` as a
      tool error, and the counter file is empty.

## Edge Cases

- A command the guard cannot read (a script behind a variable, an alias): not
  refused; the guard refuses only what it can name. The 19-14 load view shows
  what ran outside the slot.
- A monorepo: the nearest `package.json` above the command's working
  directory decides which scripts exist and which runner `test` uses.
- `npm test -- --watch` and other non-file flags after `--` are not the Jest
  form; only file-looking operands are (a path or a test-file glob).
- A joined request whose leader dies: the waiter takes a ticket at once, at
  the leader's position, and runs.

## Out of Scope

- Capping the runner's workers and the light lane (`ai-flow test`): 19-14.
- Showing processes that run outside the slot: 19-14.
- Refusing heavy commands that a git hook or a human runs: 19-03's `doctor`
  hook check and `ai-flow heavy` cover hooks; a human's terminal is theirs.
