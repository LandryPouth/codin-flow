# Story 21-02 — Plan

## Implementation Context

- **Execution mode**: STRICT — writes outside the repository; sanitization.
- **Readiness**: ready — vault `~/dev/.ai-memory-vault` given 2026-11-12
  (own private repo, already scaffolded: exercise `--adopt`).
- **Likely files**: `bin/lib/vault.js` (new), `bin/lib/vault-sanitize.js`
  (new), `bin/lib/config.js` (global config read/write), the existing secret
  detector module (search `secret`), `bin/lib/worktree.js` (`recordLand` /
  `landCleanup`: the land export point), `bin/ai-flow.js`,
  `scripts/test-env-guard.js` (strip `AI_FLOW_VAULT`), tests
  `test/vault.test.js`, `test/vault-sanitize.test.js` (new).
- **Search anchors**: `secret`, `globalConfig`, `homedir`, `writeJson`.
- **Scout pre-step**: yes — locate the secret detector and any existing global
  config path before writing.
- **Areas to avoid**: the guard (vault writes are the CLI's, not the agent's).

## Technical Notes

- Obsidian reads YAML frontmatter and `[[note]]` links; keep note names
  unique per folder (`<alias>-<epic>`).
- Write atomically (temp file in the same folder + rename).

## Decisions

- **Allowlist sanitizer**: a new field is dropped until it is declared safe.
- **A vault may be its own repository**: "inside a git working tree" is
  refused only when the repo root is not the vault itself, so a project repo
  can never become the vault while a dedicated vault repo can.
- **Opt-in like Herdr** (maintainer, 2026-11-29): off until a vault is
  provided (config `vault.path`, or `AI_FLOW_VAULT=<path>`).
  `AI_FLOW_VAULT=0` is the off switch. Off is silent.
- **The CLI commits its own files, never pushes** (orchestrator, 2026-11-29;
  this replaces "the CLI never runs git in the vault" of 2026-11-12). The
  maintainer asked that every project feed the vault constantly. Files left
  uncommitted would never reach the vault's remote, because only a commit
  triggers its push hook. The CLI stages only the paths it wrote, refuses
  when foreign changes are already staged, and `vault.commit: false` opts
  out.
- **No global-config module yet**: 26-10 (`machine-config.js`) is not landed.
  `vault.js` reads and writes `vault.path` in
  `$XDG_CONFIG_HOME/coding-flow/config.json` itself, through a small helper
  that 26-10 absorbs later.
- **Land is the main export point**: 21-01 and 20-07 are not landed. Their
  export points are left to them.
- **Global, not per-repo, path**: the vault is the maintainer's, shared by
  projects; nothing about it is committed.

## Test Plan

Temp folders for init/refusals; sanitizer table tests with hostile payloads
(output, abs paths, tokens); no-vault path; manual Obsidian check.

## Acceptance Traceability

- 1–2 → `test/vault.test.js::init`
- 3–4 → `test/vault-sanitize.test.js`
- 5 → `test/vault.test.js::absent vault` (and `AI_FLOW_VAULT=0`)
- 6 → `test/vault-land.test.js` (row appended, own-file commit, no duplicate)
- 7 → `test/vault-land.test.js::a failing vault never fails the land`
- 8 → observed YYYY-MM-DD in `## Result` (manual, maintainer's vault)

## Commands

```bash
npm test
```
