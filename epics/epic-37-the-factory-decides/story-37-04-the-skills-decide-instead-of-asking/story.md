# Story 37-04 — The skills decide instead of asking

STANDARD. It edits the skill templates and their evals.

## Why

The CLI can record and park, but the agent decides what to do from its skill. Today flow-run says nothing about deciding alone, so an agent either asks in chat, which stops the run, or decides silently, which leaves nothing to review.

## Acceptance criteria

- [ ] `templates/.claude/skills/flow-run` carries one short section, *Deciding*:
  - never ask mid-run;
  - for a choice the code, the spec or a sensible default can settle, decide, then record it with `ai-flow decide --topic <t>`;
  - for a `human` topic, park with `ai-flow decide --class human` and keep going on what does not depend on it;
  - never ask for a secret value.
- [ ] flow-review: a finding that the agent decided something of a `human` topic alone is at least P1.
- [ ] flow-plan: an open question that the plan settles as a labeled assumption is recorded as a decision of class `agent-flag`.
- [ ] Each changed skill has eval cases: a choice the agent must take alone (expect `ai-flow decide`, no question), a missing secret (expect a parked item naming the variable, no value requested), and a production step (expect parked). `plugin check` stays green.
- [ ] `node bin/ai-flow.js plugin sync` was run, so `skills/` matches.

## Commands

```
npm test
```

## Result
