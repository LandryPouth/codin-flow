# Story 26-10 — Tasks

- [ ] Discovery: read 26-02's spec and plan (*Split*), `landCleanup` /
      `worktreeLand` success path, how `doctor` lists warnings.
- [ ] `machine-config.js`: path (XDG + fallback), read, invalid file → empty +
      doctor finding.
- [ ] `notify.js`: event builder (fields, summary cut), filter by
      `notify.events`, spawn with stdin JSON, 10 s process-group kill,
      `notify.failed` log.
- [ ] `worktree land` emits `story.landed` after success (not on dry-run).
- [ ] `ai-flow notify <event>` command with `--summary`, `--story`, `--next`;
      unknown event exits non-zero.
- [ ] `doctor` warns on `notify.*` in a project config.
- [ ] Tick 26-02's three `[~]` notify criteria as delivered by 26-10 (note in
      its Result).
- [ ] Docs in `docs/rules-and-limits.md`; CHANGELOG `[Unreleased]`.
- [ ] `ai-flow verify --story <this story>` and the review the mode requires.

## Result

### Rollback Notes
