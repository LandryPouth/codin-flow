# Story 38-01 — Tasks

- [ ] Discovery: `machine-config.js` (`machineSection`, `machineStateDir`),
      the `notify_in_project_config` warning in `doctor.js`,
      `buildStatusModel`'s story fields, `scripts/test-env-guard.js`.
- [ ] Check A1 against Trello's REST docs (header auth) and record the answer
      under Decisions in plan.md.
- [ ] `test/fixtures/fake-trello.js` and the first failing test (no section,
      no request).
- [ ] `trello.js`: request with auth, 15 s timeout, 429 backoff, loopback-only
      override; no delete method.
- [ ] `board.js`: preconditions in order, `init` (board, lists, read-me card,
      state file under lock), `--dry-run`.
- [ ] `board-sync.js`: status → column for one story, find by id, then by
      prefix, then create; update only what differs; `--dry-run --json`.
- [ ] `ai-flow board` in `bin/ai-flow.js`; `doctor` warning; test env guard.
- [ ] Docs: `docs/board.md` (turn it on, what each list means, the agent
      route through `--dry-run --json`), rows in `docs/rules-and-limits.md`,
      CHANGELOG `[Unreleased]`.
- [ ] `ai-flow verify --story <this story>` and the review the mode requires.

## Result

### Rollback Notes
