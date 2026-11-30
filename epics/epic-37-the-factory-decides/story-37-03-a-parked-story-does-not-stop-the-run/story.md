# Story 37-03 — A parked story does not stop the run

STANDARD.

## Why

The maintainer wants the run to keep going and to receive only what is truly theirs. Today, one question stops everything: the orchestrator waits, or the agent asks in chat. A `human` decision must stop only the story, and only from the step that needs the answer, while independent stories keep running.

## Acceptance criteria

- [ ] Given a `human` decision on a story, then the story is marked `parked` with the decision id. The question, the options and the agent's recommendation are written to the story's `## Needs you` section, in the shape 20-05 reads, and to 26-07's *We need you* block in `next`.
- [ ] Given a `secret` or `credential` topic, then the item names the variable and where to set it (`.env.local`, a CI secret, or the host's dashboard), and never asks for the value. The agent may go on with a stub for tests. The item says so.
- [ ] Given a parked story, then `ai-flow next` ranks the next unparked story of another chain as the command to run. Dependents of the parked story are listed as waiting on it.
- [ ] Given `ai-flow answer <id> "<choice>"`, then the decision is recorded as taken by the human, the story is unparked, and `next` ranks it again. An unknown id is refused.
- [ ] Given a decision whose topic is `production` or `publish` and whose story blocks a deploy (`before: deploy`), then it is marked urgent. `next` prints it first. When 26-10 is configured, a notification is sent; otherwise nothing is sent.

## Notes

- `parked` is a status `status` and `next` already need to read. Check `bin/lib/status.js` for the existing `blocked` handling, and keep the two apart: blocked means broken, parked means waiting for a human.
- Epic 20's 20-05 consumes this. Write the `## Needs you` shape once, here.

## Commands

```
npm test
```

## Result
