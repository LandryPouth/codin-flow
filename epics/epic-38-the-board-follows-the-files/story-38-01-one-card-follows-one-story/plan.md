# Story 38-01 — Plan

## Implementation Context

- **Execution mode**: STANDARD — reads a credential the user declared and
  calls an external API; opt-in, no write to the repository.
- **Likely files**: `bin/lib/trello.js` (new: the REST client — `fetch`,
  auth, timeout, 429 retry, no delete method), `bin/lib/board.js` (new:
  `init`, the state file, preconditions), `bin/lib/board-sync.js` (new: the
  status → column projection and the card upsert), `bin/lib/machine-config.js`
  (a `trello` section reader beside `machineSection`), `bin/lib/doctor.js`,
  `bin/ai-flow.js` (`board` command and usage), `scripts/test-env-guard.js`,
  `docs/board.md` (new), `docs/rules-and-limits.md`, `CHANGELOG.md`, tests
  `test/board.test.js` (new) and `test/fixtures/fake-trello.js` (new: a
  `node:http` server on `127.0.0.1:0`, in-memory boards, lists, cards and
  actions, every request recorded).
- **Shared identifiers**: `trello.credentials`, `trello.lists`,
  `trello.enabled`, `CODING_FLOW_TRELLO_API`, `boardStatePath`,
  `trello_in_project_config`.
- **Search anchors**: `machineSection`, `notify_in_project_config` in
  `doctor.js`, `buildStatusModel`, `withFileLock`, `machineStateDir`.
- **Scout pre-step**: no.
- **Areas to avoid**: `status.js` (read its model, do not change it), the
  prototype's French texts and its `deliver`/`tidy` (later stories or out of
  scope).
- **Validation focus**: no request without opt-in and credentials, no token
  in any output, idempotent init and sync.

## Decisions

- **Absorb the prototype's model, not its code.** `~/.local/bin/flow-trello`
  proved the board shape and the idempotent-by-key load; it reads its own
  credential file by a fixed path and keeps per-project state under
  `~/.config`. Here the user declares the source, and state goes under XDG
  state (it is not configuration).
- **`fetch` in `trello.js`, nothing else knows HTTP**, so the fake server is
  the only seam the tests need, and the "no delete" rule lives in one file.
- **The dry-run JSON is the other routes' contract** rather than an adapter
  for each CLI or MCP: the CLI cannot call an MCP, and the agent that holds
  one can apply a list of cards.
- **State keyed by the main checkout**: every worktree of a repository sees
  the same board, like the prototype's `--git-common-dir` lookup.

## Test Plan

`test/fixtures/fake-trello.js` starts on port 0, accepts one key/token pair,
answers `GET /members/me`, `POST /boards`, `POST /lists`, `POST /labels`,
`GET /boards/:id/cards`, `POST /cards`, `PUT /cards/:id`, `GET /cards/:id`,
and records each request (method, path, query, headers). Each test spawns the
CLI with `XDG_CONFIG_HOME`/`XDG_STATE_HOME` in a `mktemp -d`, a user config
naming test variables, and `CODING_FLOW_TRELLO_API` pointing at the fake. A
fixture repository with one story whose state is driven by a captured verify
(as `status.test.js` does). A final scan of every captured stdout/stderr, the
state file and the fake's own log for the token string.

## Acceptance Traceability

- 1 → `test/board.test.js::no trello section: exit 1, no request, no state`
- 2 → `test/board.test.js::an unset variable or a file without the key is named`
- 3 → `test/board.test.js::refused credentials create nothing`
- 4 → `test/board.test.js::init twice creates one board and prints the same url`
- 5 → `test/board.test.js::one story card moves from To do to Verified, same id`
- 6 → `test/board.test.js::a lost state file adopts the card by its prefix`
- 7 → `test/board.test.js::dry-run json needs no credentials and no network`
- 8 → `test/board.test.js::the token never appears in any output`
- 9 → `test/board.test.js::a project trello section is ignored and doctor warns`

## Commands

```bash
npm test
```
