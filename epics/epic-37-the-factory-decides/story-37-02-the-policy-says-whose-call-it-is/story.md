# Story 37-02 — The policy says whose call it is

STRICT. It draws the line between what the agent decides and what it must hand over.

## Why

A driven agent needs a rule, not a mood, for "decide or hand over". The rule must not be loosenable by the repository the agent is working in, since the agent can edit that repository. It works the same way as the vault's secret patterns, where defaults are always on and a project can only add.

## Acceptance criteria

- [ ] Three classes:
  - `agent`: decide and log.
  - `agent-flag`: decide, log, and list it at the top of the report and in `next`. Examples: scope cut, a criterion dropped, a narrowed claim.
  - `human`: do not decide; hand it over.
- [ ] Given `ai-flow decide --class human` or a `--topic` the policy maps to `human`, then the story is not decided. 37-03 parks it. Default human topics: `secret`, `credential`, `production`, `money`, `delete-data`, `migrate-data`, `publish`, `legal`, `irreversible-product`.
- [ ] Given `ai-flow decide --topic <t>` with no `--class`, then the class comes from the policy. An unknown topic defaults to `agent-flag`, never to `agent`.
- [ ] Given a repository's `.coding-flow/config.json` that moves a default human topic to `agent`, then this is refused, and the refusal names the file and the topic. A repository may only add human topics. The user's global config (`~/.config/coding-flow/config.json`) may move one, and doctor prints that it did.
- [ ] Given `ai-flow decide --check --topic <t>`, then it prints the class and its source (default, user, or repository) and writes nothing.
- [ ] `docs/rules-and-limits.md` lists the classes, the default topics and who may change them.

## Notes

- Topics are declared, not guessed from prose: the agent names the topic. Keyword guessing is out of scope; misclassification is caught by review (20-04).
- Read the user config the way 21-02's vault does (XDG, then `~/.config`). A shared config helper may exist by then (26-10). Check before writing one.

## Commands

```
npm test
```

## Result
