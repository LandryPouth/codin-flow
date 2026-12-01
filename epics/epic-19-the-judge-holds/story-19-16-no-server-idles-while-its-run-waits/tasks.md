# Story 19-16 — Tasks

- [ ] Read 19-03's `heavy.js` grant and release, and 35-02's serve start,
      readiness and stop.
- [ ] `heavy.servers` config key and `--serve <name>` (refused before a
      ticket when undeclared); tests.
- [ ] Start the declared servers after the grant, pass their addresses, stop
      them on every exit path before the release; tests with a fixture
      server.
- [ ] The idle-server line in `ai-flow machine` (text and `--json`); tests on
      a fake `/proc` and a record.
- [ ] Rules registry, `docs/rules-and-limits.md`, usage, CHANGELOG.
- [ ] `ai-flow verify --story <this story>`, the review the mode requires.

## Result

### Rollback Notes
