# Story 38-01 — One card follows one story

## User Value

A user who asks for a Trello board gets one, and the card of one story is
created or updated from the story's real state with one command. A user who
did not ask, or has no access to Trello, gets one sentence saying what is
missing, and nothing is created anywhere. This is the walking skeleton: user
config → credentials → status model → Trello → board state file.

## Requirements

- **Off by default.** The user global config (`machine-config.js`, 26-10)
  turns it on with a `trello` section:

  ```json
  { "trello": { "credentials": { "env": ["TRELLO_API_KEY", "TRELLO_TOKEN"] } } }
  ```

  `credentials` is either `{ "env": [<key var>, <token var>] }` (default when
  the section has no `credentials`: those two names) or
  `{ "file": "<path>" }`, a `KEY=VALUE` file the user declares, from which
  only `TRELLO_API_KEY` and `TRELLO_TOKEN` are read (an `export ` prefix and
  quotes are accepted). `"enabled": false` turns it off again. A `trello` key
  in a project's `.coding-flow/config.json` is never read; `doctor` warns
  `trello_in_project_config` naming the file, as it does for `notify`.
- **Says what is missing, then stops.** `ai-flow board init` and
  `ai-flow board sync` check, in this order, and stop at the first missing
  piece with exit 1, one line naming it and the fix, and no write: no
  `trello` section (names the config path and points to `docs/board.md`);
  a variable unset or the file missing or without the two keys (names the
  variable or the file, never a value); Trello refusing the credentials or
  unreachable (`GET /members/me` fails: says which).
- **`ai-flow board init [--name "<board>"] [--dry-run]`**: creates one
  private board for this repository with the lists To do, In progress,
  Verified, PR open, To validate — you, Done, Your prerequisites (names
  overridable in `trello.lists`), and one read-me card that says the board is
  generated from the files and how to answer on it. Prints the board URL. Run
  again: prints the same URL, creates nothing. `--dry-run` prints what it
  would create.
- **Board state, per repository, outside it**:
  `$XDG_STATE_HOME/coding-flow/board/<repo-name>-<8 hex of the main checkout's
  absolute path>.json` (fallback under `~/.local/state`), holding ids only:
  board, lists, cards by story id with the column last written. Shared by
  every worktree of the repository. Never inside the repository.
- **`ai-flow board sync --story <dir> [--dry-run] [--json]`**: reads that
  story from the status model (`buildStatusModel`, the read model behind
  `status --json`) and maps it: `planned` → To do; `in-progress`, `stale`,
  `blocked` → In progress; `verified`, or `done` with a green proof →
  Verified. The card is named `<NN-MM> · <story title>`, its description
  names the story path and the state. It is found by the id in the state
  file, else by the `NN-MM · ` prefix among the board's open cards (adopted
  and recorded), else created. An existing card is updated only where its
  name, description or list differ.
- **Any route.** `board sync --dry-run --json` needs no credentials and no
  network: it prints the desired board (`{ lists, cards: [{ key, name, list,
  desc }] }`). That JSON is the contract an agent applies through another
  route (an MCP it holds, a CLI); `docs/board.md` says how, in one short
  section.
- **Tests never reach Trello.** The REST base URL can be overridden by
  `CODING_FLOW_TRELLO_API` only when it is a loopback `http://` URL; any other
  value is ignored and `doctor` warns. `scripts/test-env-guard.js` deletes
  `TRELLO_*` and `CODING_FLOW_TRELLO_*`, so a developer's real credentials
  never reach a test.

## Acceptance Criteria

- [ ] Given no `trello` section in the user config, when `ai-flow board init`
      or `ai-flow board sync --story <dir>` runs, then it exits 1 with one line
      naming the config path and `docs/board.md`, and the fake Trello received
      no request and no state file exists.
- [ ] Given a `trello` section whose variable is unset (or whose file lacks a
      key), when `board init` runs, then it exits 1 naming the variable (or
      the file and the key) and no request is made.
- [ ] Given credentials the fake Trello refuses, when `board init` runs, then
      it exits 1 saying Trello refused them, and nothing is created.
- [ ] Given valid credentials and the fake Trello, when `board init` runs
      twice, then the first run creates one private board with the seven
      lists and the read-me card and prints its URL, and the second prints the
      same URL and sends no write.
- [ ] Given an initialised board and a planned story, when
      `board sync --story <dir>` runs, then one card `NN-MM · <title>` is in
      To do; and given the story then has a green verify, when it runs again,
      then the same card (same id) is in Verified and no second card exists.
- [ ] Given the state file is deleted after a sync, when `board sync --story`
      runs again, then the existing card is adopted by its `NN-MM · ` prefix
      and no duplicate is created.
- [ ] Given `board sync --story <dir> --dry-run --json` with no `trello`
      section at all, then it prints the desired lists and card as JSON, exits
      0, and makes no request.
- [ ] Given the fixture's key and token, when every command of this story
      runs (success and failure paths), then neither value appears in stdout,
      stderr, the state file or any log.
- [ ] Given `trello` in a project `.coding-flow/config.json`, when `doctor`
      runs, then it warns `trello_in_project_config` naming the file, and
      `board init` behaves as if the section were absent.

## Edge Cases

- The repository has no story with that path: exit 1, nothing sent.
- Trello answers 429: retried with a short backoff, at most 5 times, then the
  command fails naming the rate limit.
- A request hangs: each call has a 15 s timeout (`AbortSignal.timeout`).
- Two worktrees sync at once: the state file is written under
  `withFileLock` (the lock `machine-config.js` already uses).
- The board was deleted on Trello: `sync` says so and points to
  `board init --force`, which starts a new board (the only `--force`).

## Out of Scope

- Every other story (38-02), PR columns (38-02), proof (38-03), comments
  (38-04), prerequisites (38-06).
- Any route other than REST inside the CLI.

## Security

- **Credentials**: read from the place the user declared, kept in memory for
  one command, never printed, logged, written or put in an error message
  (A1 in the epic index decides header or redacted query string).
- **Who turns it on**: the user config only; a cloned repository cannot make
  anyone call Trello.
- **Private by default**: `init` creates a private board; a team or
  workspace (`--org <id>`) is the user's explicit choice.
