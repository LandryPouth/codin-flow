# Story 26-02 — Tasks

- [x] notify command from user config, events, timeout, doctor warning — delivered by story 26-10.
- [x] `ai-flow todo` across epics with configurable headings.
- [x] Docs examples (notify-send, ntfy, `herdr notification show`) — delivered by story 26-10.
- [x] Run `npm test`, then `ai-flow verify --story <this story>`, the review
      the mode requires, and add a CHANGELOG entry.

## Result

Reader half shipped: `bin/lib/todo.js` (one Markdown scanner, `scanMarkdown`,
behind every reader) + `ai-flow todo [--json]`; 23 tests in `test/todo.test.js`,
two of them tables of Markdown shapes (12 to-do-section cases, 10 story cases).
On this repository it lists 10 items: epic 26's three deferred notify criteria
(this story's own `[~]`) and epic 27's seven cleanup items.
Notify half deferred (plan.md *Split*), then delivered by story 26-10
(2026-11-30): `bin/lib/machine-config.js`, `bin/lib/notify.js`, `ai-flow notify`.

### Rollback Notes

## Status: done
