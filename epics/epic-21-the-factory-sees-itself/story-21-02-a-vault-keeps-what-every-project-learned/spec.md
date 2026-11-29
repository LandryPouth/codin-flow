# Story 21-02 — A vault keeps what every project learned

> **Ready (2026-11-12).** The maintainer's vault is `~/dev/.ai-memory-vault`
> — a fixed path, its own private git repository, already scaffolded with the
> layout below plus human zones (`Home.md`, `inbox/`, `preferences/`,
> `_templates/`) and an agent contract (`AGENTS.md`). The end-to-end check is
> `ai-flow vault init ~/dev/.ai-memory-vault --adopt`.

## User Value

Every project Coding Flow runs on writes what it learned — insights, epic
reports, a sanitized slice of its events — into one Markdown vault the
maintainer owns, readable in Obsidian, so the tool can later learn across
bethl, ai-learn, coding-flow and the projects to come, until it is mature
enough for a real backend.

## Requirements

- `ai-flow vault init <absolute path>`: records the path in the user's global
  config (`~/.config/coding-flow/config.json` or the existing global config
  location), creates the layout if absent, writes `coding-flow/README.md`
  (index and what each folder holds) only when missing. Refuses a relative
  path, a path inside another repository's working tree (a vault that is the
  root of its own repository is accepted — the maintainer's is), and a
  non-empty folder without `coding-flow/` unless `--adopt`. `--adopt` keeps
  every existing file and only adds what is missing.
- The CLI writes only under `coding-flow/` and never touches the human zones
  (`Home.md`, `inbox/`, `preferences/`, `_templates/`, `AGENTS.md`). It commits
  only the files it wrote (see Commit below) and never pushes: pushing is the
  maintainer's (the vault's own hook pushes each commit).
- `ai-flow vault status`: on/off and which source decided, path, project
  alias, last export, counts.
- Layout (Obsidian-compatible: YAML frontmatter, `[[wikilinks]]`, one note per
  subject):
  - `coding-flow/projects/<alias>/insights/<date>.md`
  - `coding-flow/projects/<alias>/epics/<epic>.md` (the 20-07 report)
  - `coding-flow/projects/<alias>/events/<yyyy-mm>.jsonl` (sanitized)
  - `coding-flow/patterns/`, `proposals/`, `experiments/` (epic 23),
    `playbooks/` (epic 22).
  - `preferences/<topic>.md` — human-owned, read by 22-06, never written.
- `bin/lib/vault.js` is the only writer (storage seam): `vault.write(kind,
  subject, content)`; callers never touch paths.
- **Opt-in, like Herdr** (maintainer, 2026-11-29: "le vault doit être
  optionnel, ce n'est pas tout le monde qui le voudra. Comme herdr avec sa
  variable à 0. Si on fournit le vault la variable change"):
  - Off by default: with no vault provided, no command writes, reads or prints
    anything about a vault.
  - Providing one turns it on: `ai-flow vault init <path>` records the path in
    the user's global config (`$XDG_CONFIG_HOME/coding-flow/config.json`, else
    `~/.config/coding-flow/config.json`, key `vault.path`), or
    `AI_FLOW_VAULT=<absolute path>` names it for one shell.
  - `AI_FLOW_VAULT=0` turns it off even when a path is recorded.
  - `ai-flow vault status` says which source decided: config, env, or off.
- Export points:
  - **every landed story**: `worktree land`, `autoland`, and a land after a
    merged PR. Each appends one row to
    `coding-flow/projects/<alias>/landed/<yyyy-mm>.md`: date, story slug and
    title, mode, review rounds and their verdicts, P0–P3 counts, PR number,
    whether the proof was reused, and duration. It also appends one sanitized
    event to `events/<yyyy-mm>.jsonl`. This is what makes every project feed
    the vault with no agent remembering to.
  - `ai-flow vault export`: backfills the rows from this checkout's land
    records, idempotently. A row already written is never duplicated.
  - `insights --export` (21-01) and the end of a driven run (20-07) attach to
    the same writer once those stories land. They are out of this story.
- **Commit**: when the vault is the root of its own git repository, the CLI
  commits only the files it just wrote (`git -C <vault> add <those paths>`,
  then commit `vault: ai-flow <alias> <story>`). It never pushes (the vault's
  own hook does), never stages another file, and never commits when the index
  already holds staged changes it did not make. `vault.commit: false` turns
  this off.
- A failing vault write never fails the land: it prints one line on stderr
  and the land's exit code is unchanged.
- Sanitization (allowlist, not blocklist): only repo-relative paths, metric
  values, categories, ids, story/epic slugs and titles, short finding titles.
  No source, command output, transcript text, env values, absolute paths,
  hostnames or usernames. Every payload passes the existing secret detector;
  a hit refuses that export and names the field.
- Project alias: default directory name; `config.json` `vault.alias`.
- Absent vault, or `AI_FLOW_VAULT=0`: silent. No hint is printed and nothing
  is written. Only `vault status` says it is off.
- One way: nothing in a run reads the vault (epic 22-02 reads it only through
  a sanitized, quoted, explicitly requested search).

## Acceptance Criteria

- [ ] Given `vault init` with a relative path or a path inside another
      repository's working tree, then it refuses; given a folder that is the
      root of its own repository, then it is accepted.
- [ ] Given an already scaffolded vault, when `vault init --adopt` runs, then
      no existing file changes and only missing folders are added.
- [ ] Given a fresh empty folder, when `vault init` runs, then the layout and
      `README.md` exist and the global config records the path.
- [ ] Given an events export containing a command's output or an absolute
      path, then those fields are absent from the vault file.
- [ ] Given a payload where the secret detector fires, then that export is
      refused, the field is named, and nothing is written.
- [ ] Given no vault configured, or `AI_FLOW_VAULT=0` with one configured, when
      a story lands, then nothing is written, the output is byte-identical to
      the output without the feature, and the exit code is unchanged.
- [ ] Given a vault configured (in the config, or `AI_FLOW_VAULT=<path>`),
      when a story lands, then one row is appended to
      `coding-flow/projects/<alias>/landed/<yyyy-mm>.md` with its rounds,
      findings counts, PR and duration. Given the vault is its own git
      repository, only the files this land wrote (its month file, its events
      file and the project note) are committed. Given `vault export` runs
      twice, then no row is duplicated.
- [ ] Given the vault is unwritable or the commit fails, when a story lands,
      then the land succeeds and one stderr line names the cause.
- [ ] Given the maintainer's real vault path (manual, recorded in `## Result`),
      when `vault init --adopt` and `vault export` run on coding-flow, then its
      landed rows open in Obsidian with working links, and the vault's other
      files are unchanged.

## Edge Cases

- Two projects with the same directory name: the second `init`/export refuses
  until `vault.alias` differs.
- The vault on a synced drive (OneDrive, iCloud): writes are temp + rename;
  partial files are never left.
- WSL: a Windows path (`C:\…`) is refused with the `/mnt/c/…` equivalent
  suggested.

## Out of Scope

- Any backend, upload, or sync; reading across projects (21-03).

## Security

- **Leaving the repo**: the only data that leaves the project; allowlist plus
  secret detector; refused on doubt (fail closed).
- **Path**: absolute, outside any repo, never derived from repo content; the
  config holding it is the user's, not committed.
- **Poisoning**: the vault is never an input to a run (one way); 22-02's
  search quotes results as data.
- **Privacy**: project alias instead of path; no usernames or hostnames.
