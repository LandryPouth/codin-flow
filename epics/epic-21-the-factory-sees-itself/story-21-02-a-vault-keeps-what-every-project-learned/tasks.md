# Story 21-02 — Tasks

- [x] Vault path given by the maintainer: `~/dev/.ai-memory-vault` (2026-11-12).
- [x] Scout: secret detector (`security-policy.js` `findSecretsInContent`), no global config module yet (helper in `vault.js`).
- [x] `vault init` / `status` / `export`; layout and README.
- [x] Sanitizer allowlist + secret detector; refusals.
- [x] Export point: every landed story (`worktree land`, so `autoland`, and a land after a merged PR); off is silent. `insights --export` (21-01) and the end of a run (20-07) attach later.
- [ ] Manual check in Obsidian on coding-flow and bethl (maintainer; commands in `## Result`).
- [ ] Run `npm test`, then `ai-flow verify --story <this story>`, the review
      the mode requires, and add a CHANGELOG entry.

## Result

Implemented: `bin/lib/vault.js` (config, on/off, init, status, the writer,
the own-file commit), `bin/lib/vault-sanitize.js` (allowlist + the guard's
secret patterns), `bin/lib/vault-land.js` (the payloads: the landing story,
the backfill), `bin/lib/vault-command.js` (CLI). `worktree land` calls it
through `landCleanupAndRecord`; `autoland` relays a `vault:` stderr line.

Decisions taken while building:

- Findings in a row are the sum over every review round; `proof` is `fresh`
  when the land re-verified the merge, `reused` when the target already held
  the story (a land after a merged PR); the PR number is read from GitHub's
  merge commit (`Merge pull request #N from owner/<branch>`), locally, never
  through `gh`; the duration runs from the worktree's creation.
- `vault export` backfills the stories whose written status is `done`;
  duplicates are judged by story slug across every `landed/*.md`.
- The alias is owned by the first project to write it (its first commit,
  hashed, in `projects/<alias>/<alias>.md`); no path is stored.
- `vault init` commits the README it wrote, under the same own-file rule.

Manual check for the maintainer (not run: the real vault is never touched by
the implementer). From this checkout, after the land:

```bash
node bin/ai-flow.js vault init ~/dev/.ai-memory-vault --adopt --dry-run   # see what would be added
node bin/ai-flow.js vault init ~/dev/.ai-memory-vault --adopt
node bin/ai-flow.js vault status
node bin/ai-flow.js vault export --dry-run
node bin/ai-flow.js vault export
git -C ~/dev/.ai-memory-vault show --stat HEAD     # only coding-flow/ files
git -C ~/dev/.ai-memory-vault status --short       # the human zones untouched
```

Then open the vault in Obsidian: `coding-flow/projects/coding-flow/landed/<month>.md`
links to `coding-flow/projects/coding-flow/coding-flow.md` and `coding-flow/README.md`.
Repeat `vault export` from the bethl checkout.

### Rollback Notes
