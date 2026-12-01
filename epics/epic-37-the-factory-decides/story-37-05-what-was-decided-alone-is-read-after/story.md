# Story 37-05 — What was decided alone is read after

FAST.

## Why

Autonomy is acceptable only if the maintainer can read afterwards, in one place, what was decided without them, and undo it.

## Acceptance criteria

- [ ] `ai-flow decisions [--since <date>] [--story <dir>] [--json]` lists decisions newest first. `agent-flag` decisions come on top, then `human` ones answered or waiting, then `agent` ones. Each line shows its id, story, what, why and the git head it was taken at.
- [ ] Given no decisions, then it prints one line and exits 0.
- [ ] The run report (`ai-flow report`, and 20-07's `REPORT.md` when it exists) opens with a *Decided alone* section listing the `agent-flag` decisions of the period.
- [ ] Given 21-02's vault is on, then the counts per class are added to the landed row. No text goes to the vault, only counts.
- [ ] Given no vault is configured, when `ai-flow decisions` and the report run, then they behave as without the landed-row counts: no file outside the repository, no warning, and the same exit code and output ([design decision 19](../../../docs/design-decisions.md#19-the-vault-is-optional)).

## Commands

```
npm test
```

## Result
