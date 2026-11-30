# Story 37-01 — A decision is written down

STANDARD. This is the walking skeleton.

## Why

Today a decision an agent takes alone lives in its chat. Examples: "land locally, there is no GitHub origin", or "narrow the claim, plan 36-04". The next fresh agent never sees it, and the maintainer only does by reading transcripts. One recorded shape lets the agent, the next agent and the maintainer read the same thing.

## Acceptance criteria

- [ ] Given a story, when an agent runs `ai-flow decide --story <dir> --what "<choice>" --why "<reason>" [--alternatives "<a>; <b>"]`, then one item is appended to a `## Decisions log` section of the story file, created if it is missing. The item is `- [<id>] (agent) <what> — <why>`. Then one JSON line goes to `.coding-flow/decisions.jsonl`, holding id, story, class, what, why, alternatives, date and the git head.
- [ ] Given the same `--what` twice on the same story, then the second call writes nothing and prints the existing id. It is idempotent.
- [ ] Given `--dry-run`, then nothing is written and the item is printed.
- [ ] Given a story with logged decisions, then `ai-flow next` prints one line, `N decisions taken alone since <date> — ai-flow decisions`. With none, it prints nothing.
- [ ] Given an argument that the existing secret detector flags in `--what` or `--why`, then the call is refused, the field is named, and nothing is written. A decision never carries a secret.
- [ ] The flow-run skill gains one line: decide, then record with `ai-flow decide`. The skill has an eval case.

## Notes

- Reuse the story-file section writer from 26-07 (`## Human to-do`), and the id derivation it uses.
- The class is always `agent` in this story. 37-02 adds the policy.

## Commands

```
npm test
```

## Result
