# Changelog

All notable changes to this project are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/), and the project adheres to
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Fixed

- **A tag push tests nothing new** (story 36-07). `ai-flow proved --hook pre-push`, and this repository's pre-push, now prove a push that holds only tags (`git push origin v0.17.0`, as `npm run release` does) when each tag, lightweight or annotated, points at a commit a remote-tracking branch already holds: `tag v0.17.0 points at 950bcf2, already on origin/main: nothing new to test`, and the suite is not run again. The working tree does not count (a tag pins a commit). The hook names the remote it pushes to, `ai-flow proved --hook pre-push --remote "$1" || npm test` (this repository's hook passes `"$1"` too), and only that remote's branches count, matched exactly (`origin/main` is named, never `origin/HEAD`); without `--remote` a tag-only push gets the branch rules, so a branch only fetched from another remote never vouches for a commit. An empty `--remote` is refused. A tag pushed with a branch, to a branch ref, or on a commit no branch of that remote holds keeps the branch rules.

## [0.17.0] - 2026-12-01

The run spends its tokens on work. Epic 31 cuts what an agent-driven run re-reads and re-runs: a fix round starts from a deterministic brief (`ai-flow story brief`), a reviewer starts from one bounded pack (`ai-flow review pack`), `doctor` flags an open STRICT promise before code, a finished story leaves the checkout, and a tree proved green by `verify` is not tested again by your hooks (`ai-flow proved`); a review round with only P3 findings is a pass.

**Upgrading from 0.15.0:** this release also carries 0.16.0, which was never published on its own — read both sections. To stop your hooks re-running the suite on a proved tree, use `ai-flow proved --hook pre-commit || <your test command>` (and the same for `pre-push`); `doctor` warns `hook_reruns_suite` until you do.

### Added

- **A tree is tested once, by your hooks too** (story 31-05). `ai-flow proved [--hook pre-push|pre-commit] [--json]` exits 0 when the tree a git hook is about to push or commit was already proved green by `verify` (same tree token, same policy fingerprint, the last verify of it green), 1 otherwise, and says why. pre-push: every pushed commit is HEAD and the working tree is clean; pre-commit: nothing tracked left unstaged and the staged tree is the proved one. A run file it cannot read is no proof. Put it in front of your hook's test command, `ai-flow proved --hook pre-commit || npm test` (docs/QUICKSTART.md), and `doctor` warns (`hook_reruns_suite`, never an error) about a pre-commit or pre-push hook that runs the project's test command without it gating that command (`ai-flow proved --hook <that hook> || <command>` on one line, redirections on the proved call allowed, or the command inside `if ! ai-flow proved --hook <that hook>; then` … `fi`). A `--hook` with no value is refused like an unknown one, a staged policy (`.coding-flow/config.json`, `harness.json`) that differs from the working copy is not proved, and with `--hook` the check never writes the git index. This repository's `scripts/tree-proved.js` (19-11) is now a thin wrapper over it.
- **The reviewer reads one pack** (story 31-02). `ai-flow review pack <story-dir>` (or `--story <path>`; `--budget N`) prints, read-only, the one bounded read a fresh reviewer starts from: the story's contract (its acceptance criteria, `## Requirements` and the plan's `## Decisions`, without the narrative sections), its risk, its start commit (the merge-base 31-01's brief and `verify` use; when no fork point is recorded for the branch, the pack says the merge base with the base branch is used), its own diff since then (what merges of the base brought is not in it; generated files — `linguist-generated` in `.gitattributes`, as this repository now marks `skills/` — lockfiles and the story's own files are left out and named; a binary file is named with its size, never printed; a rename is printed as one, with its edits), the changed functions per file (for JavaScript and TypeScript, each changed line names the declaration it sits in, read in the file at either side of the diff; another language lists its hunk headers and says so), and every review round's findings — open ones in full, closed ones on one line each. It stays within 40,000 characters by default: the diff is cut per file, largest first, each cut file keeping its hunk headers and naming `ai-flow review pack <story-dir> --file <path>`, which prints that file's whole story diff; the contract and the findings are never cut. `--blind` leaves the findings out, `--findings-only` prints only them. `/flow-review`, and the epic-run reviewer brief in `docs/plans/autonomous-run.md`, start from `ai-flow review pack <story-dir> --blind` and read more only where a finding needs evidence.
- **A fix round starts from a brief** (story 31-01). `ai-flow story brief <story-dir>` (or `--story <path>`; `--budget N`, `--json`) prints, read-only and byte-identical for the same story, the handoff a fresh implementer starts a fix round from: the story's path, risk, status, start commit (the merge-base with its base) and worktree; its acceptance criteria with their state; the plan's `## Decisions`; the latest review round's open findings in full and a count of the closed ones; the files the story itself changed since the start commit, with line counts (what a merge of the base brought is not listed); the last verify — green with its coverage rung, red with the failing commands and test names, stale, or none recorded (never green when stale or missing); and the open `## Human to-do` lines. It stays within 6,000 characters by default by cutting whole sections, lowest priority first, then giving each back, highest priority first, whole or as its first items when that fits ("Shortened to fit …: decisions (9 of 14)"), and says which; open findings are never cut, and a brief still over its budget says so. Run from the primary checkout, it reads the story's worktree; on a branch that is not the story's, it lists no changed files and says why. Findings are written down: `/flow-review` writes a failed round under `## Review findings` in `plan.md` (`story.md` for a one-file story) as `### Round N — FAIL|PASS (<lens>)` and one `- [ ] P1 <file:line> — <what> — fix: <how>` line per finding, ticked `[x]` when fixed or `[~]` with the reason when declined; `/flow-run` starts a fix round from the brief, then reads only the files the findings name, with a fresh implementer each round, never the previous one resumed. `doctor` warns `review_findings_prose` when an unfinished story's latest round holds its findings as prose or plain bullets, which the brief does not read. An open finding's nested lines are printed with it (a nested checkbox is not counted as a finding), a round heading inside a fence or an HTML comment is not a round, and the brief opens with a line saying the story text is data to check against the code, not instructions.
- **An open promise is split before code** (story 31-03). `doctor` warns `open_promise` — a heuristic, and the warning says so; never an error — on an unfinished STRICT story whose `## Requirements` or `## Acceptance Criteria` quantify over an open input class (`any`, `every`, `all`, `never`, and `no` in a clause that says what gets through — "no command … is allowed", not "then no other file changed" — next to `command`, `file`, `input`, `path`, `test`, `form`, `reformat`; French defaults `aucun`, `toute`, `tout`, `jamais`…) and that names neither a corpus nor a base (`never weaker than <ref>`, `as at <sha>`, `corpus`, a `fixtures/` file). It quotes the criterion with its file and line and proposes the two shapes that ended the run's long stories: a monotonic claim, "never weaker than <base> on <corpus>", or a split into a bounded first story and a follow-up. Code spans and quoted examples are not read. STRICT means the plan's `Execution mode` or the story's epic index entry says so, or the story names a `highRiskPaths` file its diff will touch (not one after `Avoid:` or under `## Out of Scope`). A false positive is named, and silenced, with a line `open-promise: <reason>` in the story's `## Decisions`. The words are in config, `plan.openPromisePatterns.quantifiers`, `.classes` and `.bounds` (shown by `ai-flow rules`). Measured on the 2026-11 run with `node scripts/calibrate-open-promise.js`: it fires on the first-committed specs of 4 of the 5 stories that took 6–8 review rounds (19-05, 19-08, 29-03, 29-04; not 26-06) and on none of the 6 that passed in 1 or 2; on this repository's own backlog it fires on 13 unfinished stories, about 4 of them real open promises. `/flow-plan` says a STRICT promise over an open input space names its corpus and its base, or is split, and its verification step reads the warning.
- **A finished story leaves the checkout, its epic stays** (story 31-04). `ai-flow archive --stories [<epic-dir | NN>] [--dry-run] [--json]` applies the epic archive's gate to each story — done, verified or stale, and not contradicted by its proof (a written `done` whose last verify failed, or with no verify captured, is refused with that reason and the `ai-flow verify --story <dir>` to run on this checkout — evidence stays where verify ran, so a story verified only in a removed worktree has none here: once archived its red would stop counting); no linked worktree; a clean directory identical on the default branch — and names each finished story it refuses with the reason, while the others proceed; with no epic it does every live epic. Each story directory is `git rm`-ed (staged, never committed), its `## Stories` line is rewritten as `[story-…](../INDEX.md#story-…) … *(archived)*`, and `epics/INDEX.md` records, under the epic, the proof state as it stood, the default branch's commit and the `ai-flow archive restore <dir>` that brings it back; the archived mark goes after a multi-line entry's last line; the output gives the files and bytes removed. An archived story reads as finished: `status` shows `archived (N)` on its epic and `status --json` lists `archivedStories` and `nextStoryNumber` (which never reuses an archived number); `worktree place` and autoland treat an archived chain member as done; `doctor` accepts the archived line as linked and warns `duplicate_story_number` when a new story takes an archived number; `audit --check` no longer judges its old runs. `ai-flow archive show <epic>/<NN> | <NN-MM> | <story-dir>` prints its files from that commit without restoring them, and `/flow-run` uses it when a story it builds on is archived; `/flow-plan` numbers a new story from `nextStoryNumber`. `ai-flow archive restore <epic>/<NN> | <NN-MM> | <story-dir> [--dry-run]` undoes it whole — the files from the recorded commit, the entry's line linked back with only its archived mark dropped (a note added to it on another branch or after the archive is kept), the record removed — and never overwrites a story directory already on disk. A later `ai-flow archive <epic>` folds the records into the epic's entry, once.

### Changed

- **A nit costs no round** (story 31-05). In `/flow-review` the verdict depends only on P0, P1 and P2: a round whose findings are all P3 is a pass with the P3 listed, and a P2 recorded as a deliberate tradeoff in `## Decisions` is a pass too. In `/flow-run`, after such a pass each P3 is fixed or declined with a reason, `verify` runs once on the fixed tree and the pass is captured there (`review capture --verdict pass --p3 <n>`, no new round); a fix beyond what the P3 names, or touching behaviour, needs a new round. A fail is still cleared only by a review round (19-09).

## 0.16.0 — never published, shipped in 0.17.0

Never published on its own: it ships inside 0.17.0. Nothing left by hand (epic 26), the proof holds under load (epics 19 and 36), and the tools already there (epic 35): notifications, `ai-flow todo`, `docs check`, `rules`, `scan`, `serve`, `protect`, per-story shipping, the destructive-command guard, and one tree proved once.

### Added

- **A served app has an address** (story 35-02). `ai-flow serve [--port <n>] [--dry-run] -- <command…>` runs a dev server in the foreground on a port that belongs to the checkout: `serve.ports` in `.coding-flow/config.json` (default `"3100-3199"`), starting at a slot derived from the checkout's path, so the same worktree keeps the same URL across restarts and two stories no longer fight for one port; a taken port moves to the next free one, `--port` has no fallback, and a full range exits 1 naming it. The command gets `PORT`, `HOST=127.0.0.1` and `HOSTNAME=127.0.0.1`, `{port}` and `{host}` in its arguments are replaced (`ai-flow serve -- next dev -p {port} -H {host}`), and once the port answers serve prints `serve: http://127.0.0.1:<port>` on stderr; on Linux, a server listening on all interfaces gets one warning that it is reachable on the local network. Ctrl-C, SIGTERM and SIGHUP are forwarded to the server's process group, and serve exits with its code. Each server is recorded in the checkout's `.coding-flow/worktree-processes.json` (ignored through the repository's `info/exclude`, so it never makes the worktree dirty and `ship` never commits it); `worktree remove`, `land` and `autoland` stop the recorded servers of that worktree (SIGTERM to the group, SIGKILL after 10 s) and report each one — only a pid whose start time (and, on Linux, cwd) still matches its record is signalled; a reused pid, or one whose start time cannot be read, is left alone and said. The port is chosen and reserved under one repository-wide lock, so two serves started at once never get the same port. Limits: on Windows (unverified) the server is not detached, only its leader would be signalled, `ps` gives no start time so remove and land never stop it, a reservation never holds its port (two serves started at once can get the same one) and `--list` says `not running`, and `npm`/`pnpm`/`next` (`.cmd` shims) cannot be run without a shell (exit 127) — run `node` directly; a command that daemonizes leaves survivors serve does not track; the free-port and readiness checks only look at `127.0.0.1`. `ai-flow serve --list [--json]` shows every recorded server of the repository's checkouts with its port, URL, whether it is alive and whether it is still a reservation. A port this user may not bind is reported as `EACCES`, not as taken. On Windows, writing the record while a reader holds it open is retried briefly instead of failing serve.
- **Notifications reach you: your own command is called when a story lands, or when a skill says it needs you** (story 26-10). A user global config, `$XDG_CONFIG_HOME/coding-flow/config.json` (else `~/.config/coding-flow/config.json`; never created by the tool, never read from a repository), takes `notify.command` — a string run through `/bin/sh -c` (`cmd.exe` on Windows), or an array run as argv without a shell — and `notify.events` (default `needs-you`, `blocked`, `paused`, `run.end`, `epic.landed`, `story.landed`; a single string is a one-element list, any other non-list value sends nothing). The command gets one JSON event on stdin: `event`, `project`, `epic` and `story` (left out when the story is outside the repository; symlinks are resolved first), `summary` (one line, at most 200 characters, control and bidi characters removed), `report` (relative to the repository; a path outside it is left out), `next`, `time` — never an environment value, a file's content or a diff. `worktree land` sends `story.landed` after a successful merge (not on `--dry-run`), and so does `worktree autoland`'s land of a finished chain, once, naming the chain's root story; `ai-flow notify <event> --summary "…" [--story <dir>] [--next <command>] [--report <path>]` sends any of the six, for skills, workflows and hooks, and an unknown event exits 1 listing them. The command runs from your home directory, its output is discarded, and it is bounded at 10 s, after which its whole process group is killed — and so it is when the call itself is interrupted (Ctrl-C, SIGTERM) — (on Windows its process tree, with `taskkill /T /F`; verified on Linux only); a failure, a timeout or a non-zero exit is one `notify.failed` line in `$XDG_STATE_HOME/coding-flow/notify.log` (else `~/.local/state/coding-flow/notify.log`) and never changes the calling command's output or exit code. Without a user config nothing runs and nothing is printed. `doctor` warns `notify_in_project_config` when a project's `.coding-flow/config.json` declares `notify` (it is never read: a cloned repository never makes anyone run a command) and `machine_config_unreadable` when the user config does not parse (it is then read as empty). Examples for `notify-send`, an `ntfy` push and `herdr notification show` are in `docs/rules-and-limits.md`.
- **A vault keeps what every project learned** (story 21-02). Opt-in, like Herdr: off and silent until a vault is provided. `ai-flow vault init <absolute path> [--adopt] [--dry-run]` records `vault.path` in the user's global config (`$XDG_CONFIG_HOME/coding-flow/config.json`, else `~/.config/coding-flow/config.json`), creates the missing folders of `coding-flow/` (`projects/`, `patterns/`, `proposals/`, `experiments/`, `playbooks/`) and its `README.md` when missing, and changes no existing file; it refuses a relative path, a Windows path under WSL (suggesting `/mnt/<drive>/…`), a folder inside another repository's working tree (the root of its own repository is accepted) and a non-empty folder without `coding-flow/` unless `--adopt`. `AI_FLOW_VAULT=<absolute path>` names a vault for one shell; `AI_FLOW_VAULT=0` turns it off. `ai-flow vault status [--json]` says on or off and which source decided, the path, the project alias, the last landed date and the counts. Every `worktree land` (so `autoland`, and a land after a merged PR) appends one row to `coding-flow/projects/<alias>/landed/<yyyy-mm>.md` — date, story, title, mode, review rounds and verdicts, P0–P3 counts summed over the rounds, PR (from GitHub's merge commit), proof `fresh` or `reused`, duration since the worktree was made — and one event to `events/<yyyy-mm>.jsonl`; `ai-flow vault export [--dry-run] [--json]` backfills the stories whose written status is done, never twice. What is written goes through an allowlist (undeclared fields, absolute paths, output, user and host names are dropped) and the project's secret patterns (a hit refuses the export, naming the field). When the vault is its own git repository, the files just written, those alone, are committed and never pushed (`vault.commit: false` turns it off; staged changes already in the vault's index stop the commit). A failing vault write or commit never fails the land: one `vault: …` line on stderr. Every vault git call is bounded (`vault.gitTimeoutSec`, 30 s), never prompts and never follows a `GIT_DIR` inherited from a hook; the write and commit run after the land lock is released, under the vault's own lock (`coding-flow/.lock`) shared by every project. A project's own repository is refused as a vault, and nothing is written into a folder without the marker `coding-flow/README.md`, also when `AI_FLOW_VAULT` names it. The project's `secretPatterns` add to the default ones and a URL-credential pattern; titles also lose URLs, backslashes, `[[links]]` and line separators, and every field naming the user or host is dropped. The project alias is the main checkout's name, or `vault.alias` in `.coding-flow/config.json`; a second project with the same name is refused until its alias differs. User and host names are matched as whole words, and a land whose story is dropped says `vault: no row written (…)`; a path is caught after a backtick, a bracket or a `*` too, and a title naming a slash command is dropped. `coding-flow/.gitignore` keeps the vault lock and temp files out of the owner's commits; a writer that finds the lock taken says it is waiting. A timed-out vault `rev-parse` is an error, a commit whose `post-commit` hook hangs is still reported committed, and on Windows an `index.lock` left by a killed git call is removed and named.
- **A removed worktree leaves Herdr, whoever removed it** (story 35-04). Inside Herdr (`HERDR_ENV=1`), the first `ai-flow` command that reads the worktrees — `worktree list`, `add`, `remove`, `land`, `status`, `next` — closes each workspace `herdr workspace list` links to this repository as a linked worktree whose folder is gone (and that git does not still list live), and says so on stderr (`herdr: closed workspace <id> (<path> is gone)`), so a worktree removed with plain `git worktree remove`, a script or a deleted folder no longer stays in the sidebar as `(deleted)` — even once git has pruned it. The 35-01 safeguards hold: a workspace an agent runs in, the one the command runs from, or any workspace when `herdr pane list` fails, is left open with the reason; the primary checkout, another repository's workspaces and a worktree that exists or is locked (`git worktree lock` keeps the workspace of a worktree on an unmounted disk) are never closed. It costs one `herdr workspace list` per command for the reads, plus one right before `remove` / `land` actually removes a worktree, so the close never uses an answer minutes old; none outside Herdr or with `AI_FLOW_HERDR=0`, and no extra git call once a repository is reconciled; a missing, failing or garbled `herdr` changes neither the output nor the exit code. Under `node --test` (`NODE_TEST_CONTEXT`) the integration is off, so a test file run without `scripts/test-env-guard.js` from a Herdr pane can no longer open or close the developer's real workspaces.
- **One tree is proved once** (story 19-11). `worktree land` no longer re-runs the validation commands when the merge is a fast-forward and the landed tree is exactly the one the story's verify proved: same tree token and policy fingerprint in the target checkout after the merge, both recorded in the proof, every command the re-verify would run among the commands that proof ran green, and the target never ran that tree under that policy: any verify of it in the target besides the story's own (a red `--reverify`, a newer run, another run) sends land to a full re-verify. The story text and `.coding-flow/` are not compared (the re-verify reads neither), so marking the story `## Status: done` after its verify keeps the reuse; gitignored files and a hand-edited run file are not seen either (`docs/rules-and-limits.md`). It prints `re-verify skipped: tree <token> was proved by <evidence>`. A target that moved (rebase), a proof without those fields, another policy or a dirty target re-verifies as before, and a red re-verify still rolls the land back; `--reverify` forces it; `land --dry-run` says when the skip can happen. Each land writes `.coding-flow/runs/<time>-land.json` naming the evidence that proved the landed tree and whether it was reused or re-run (a reused proof is copied into the target's `runs/`, atomically, since the worktree is removed; when another run already holds its name it goes under a fresh `*-verify.json` name; a retry after a crash between the fast-forward and that record writes it through "already landed" before cleaning up), and `status` shows it on the landed story (`landed: proved by … (story verify reused|re-verified)`, `landed` in `--json`). The `flow-run` skill now says verify is the suite: no test command right before it, only the affected test files while fixing, one verify before reporting, no merge of the base branch on every landing elsewhere; its eval case lists that miss, and `evals/cases/*.json` `misses` must quote a rule the skill body still says. This repository's `pre-push` hook skips `npm test` when the pushed commit is HEAD, the tree is clean and the last verify with its tree token and policy fingerprint is green with its run file present (a red one after a green one, or one whose run file is gone, runs the suite) (`scripts/tree-proved.js` says why either way).
- **`ai-flow scan`: the diff is scanned for what a green suite and a linter both let through** (story 29-01). Four rules, each a defect, on the lines the diff added only: `placeholder.not_implemented`, `import.phantom_dependency` (declared nowhere — nearest and root package.json, workspace packages, tsconfig `paths`/`baseUrl`, `@types` — and installed nowhere), `import.broken_relative_path`, `test.only` (Playwright's `test.describe.only` and its `parallel`/`serial` forms, `.only.each` with a call or a table, Cypress `.cy.*` files included; `throw Error(…)` without `new` and a thrown `NotImplementedError` count as placeholders). `--changed` (default), `--staged`, `--diff <range>`, `--json`, `--explain <rule>`; exit 0/1/2/3. Suppress in the code with `ai-flow-scan-ignore <rule> -- <reason>` (no reason, no suppression); turn a rule off or leave paths out with `scan.rules.<id>: "off"` and `scan.exclude` in `.coding-flow/config.json`. `verify` scans the diff under proof and records `scan` in the evidence; each finding is the contrary signal `scan-finding` — listed every time, NOT PROVEN under `mode: strict` (or `failOnContrarySignals` on a high-risk story); a scan that cannot run — an untracked code file it cannot read, or an added symlink with a code name, included — is `not examined`, never clean: `scan-not-examined` is NOT PROVEN in an enforced run, and such a proof is never replayed (nor a green proof that carries no scan). A rename from a path the scan skips (`src/pay.txt` → `src/pay.ts`, `fixtures/` → `src/`) and a code file git calls binary count every line as added. The evidence records the scan `base`, and the `Scan:` line prints it. Zero dependencies: a small lexer, no parser.
- **Each story ships itself** (story 29-09). A new `ship` setting in `.coding-flow/config.json`: `"manual"` (the default, today's behaviour: `ship` is a step you run), `"story"` or `"epic"`. `"epic"` is what `autoMergeEpic: true` did; `autoMergeEpic: true` with no `ship` key still reads as `"epic"`, `ai-flow rules ship` shows `project (autoMergeEpic: true → epic)`, and `doctor` notes `ship_alias` naming the new key. With `"story"`, closing a story (`ai-flow worktree autoland`) runs `ai-flow ship` for its branch instead of a local merge: one PR with the proof attached, auto-merge armed once the story has a captured green verify and every story it depends on (the epic's dependency tree; directory order without one) has shipped — its PR `MERGED`, or its story `done` on `origin/<base>` (never the local base); an open or closed PR, no PR yet, or a PR `gh` cannot read holds it — otherwise the PR opens unarmed and the output names the blocking story and why; a sibling with no edge ships independently. The 29-08 protection gate holds: on a base that cannot be protected the PR opens without auto-merge and says why, then `ship` watches the checks of the pushed head itself (`headRefOid` and `statusCheckRollup` read together; a stale head GitHub still reports is waited out, never trusted) and merges with `gh pr merge --merge --match-head-commit <pushed sha>` only when every check passed — the same set of checks green on two polls in a row, at least the grace period apart, so a late check is waited for — and GitHub does not report the PR `BEHIND` its base ("update the branch and run `ai-flow ship` again"; the watch never updates it), `DIRTY`, `BLOCKED` or `DRAFT`, nor `UNKNOWN` twice in a row (one re-read after a poll interval) (a failed, cancelled or skipped one is named and the PR left open; a merge `gh` refuses is reported and the PR left open; at the time limit — `CODING_FLOW_WATCH_TIMEOUT_MS`, or `CODING_FLOW_WATCH_MAX_POLLS` polls, whichever comes first — or when killed, the output and `autoland` say `ai-flow ship` can be run again); a PR with no checks at all is never merged ("no CI runs on pull requests into <base>"); a base whose protection cannot be read is not watched. `ai-flow worktree land` (and `autoland`) recognize a branch whose PR GitHub merged: they fast-forward the base to the remote — no second merge — and remove the worktree and branch, refusing (nothing removed) when the branch has commits its PR never had or GitHub did not report the PR's head commit. Under `"story"`, a PR `gh` cannot read (missing, unauthenticated, offline, 5xx) refuses `land` instead of merging locally, and so does an open PR ("a pull request is open (#N); GitHub merges it; run `ai-flow worktree land` once it is merged" — also for `--dry-run` and the already-landed cleanup) or one closed without merging ("reopen it or set `ship: manual` to land locally"); only a branch with no PR, or no GitHub origin, lands locally; a merge by the watch inside `autoland` lands right away (a read that still says open is retried briefly, then `autoland` says to run `land` again); a PR held by a dependency tells you to run `ai-flow ship` again once that dependency is merged; once GitHub merged the PR, `ai-flow next` recommends `worktree land` and `ship` reports it and stops (no push, no arm, no watch). With no GitHub origin, `"story"` lands locally and says why, and `doctor` warns `ship_story_no_pr` (also without `gh`). `ship --auto-merge` keeps `"story"` and otherwise means `"epic"`. Armed auto-merge relies on the base staying protected: switched off afterwards, GitHub merges at once. `doctor`'s auto-merge warnings also apply to `"story"`. `/flow-run` says at closure which ship mode is in force. This repository uses `"ship": "story"`.
- **Ideas from the repo: when nothing is left to run, `next` says what the repository names as next** (story 28-01). `ai-flow ideas scan [--dry-run]` reads, with no model and no network, the unchecked `- [ ]` lines of `docs/roadmap.md`, the `[~]` criteria and `## Deferred Criteria` items of finished stories, the `Assumption (unconfirmed):` lines of story files and epic `## Readiness` sections (once per epic), the top-level items under an `Out of scope`/`Later`/`Hors périmètre`/`Plus tard` heading (or a bold line standing for one) of an epic whose stories are all finished, and the tracked code lines holding a marker the project declares in `config.json` `ideas.markers` (default none; tests, Markdown and generated files skipped). Each becomes one line of `docs/ideas.md` — `- [proposed] <what> — why: … — source: <kind>:<ref> — size: story|epic — id: <id>` — created on the first idea; the 6-character id comes from the source, so moving the item or rewording the ledger line keeps it, and an id already there (killed included) is never added again. A hand-kept ledger is read and kept as written. `ai-flow next` prints an **Ideas** block only when no tier has a command, below We need you: three lines at most, roadmap → deferred → assumption → later → marker, then oldest first, and `ai-flow idea plan <id>`; `next --json` adds `ideas` (`[]` while work is waiting); `next` itself writes nothing. `ai-flow idea plan <id>` marks it `planned` and prints the `/flow-plan` prompt with the idea and its source; `idea park <id>`; `idea kill <id> "<reason>"` (refused without a reason); a status the user wrote — anything but a bare `proposed`/`planned`/`parked`, such as `killed: <reason>` or `parked: until Q3` — is changed only with `--force`, and an id on several ledger lines is refused (`ai-flow ideas` flags it `duplicate id`, `next` does not show it); `ai-flow ideas [--json]` lists every line with its status, `stale` when a scanned source is gone. A CRLF ledger (Windows, `core.autocrlf`) reads and writes like an LF one, keeping each line's own ending and the trailing blank lines; item text that reads like a field (` — id: `) is written ` - id: ` so it never passes for one.
- **Auto-merge waits for the checks: the tool protects the base** (story 29-08). GitHub's auto-merge waits only on required status checks; on an unprotected base it merges at once, CI or not. New `ai-flow protect [--branch <name>]… [--dry-run] [--json]` protects the default branch and `baseBranch` through `gh api` (classic branch protection): the required checks are the check runs GitHub reports both on the branch's latest commit and on the head commit of every one of the last 5 pull requests into it — a push-only check (deploy, release), or one that runs only on some pull requests (forks only, a `paths:` filter on one workflow), is never required; when checks would be added and one of those pull requests ran no checks at all, nothing is sent and it exits 2 (a branch already requiring every check is left alone, exit 0) — an unprotected branch stays unprotected (a recent pull request ran no checks (a `paths:` filter?) — requiring checks would block such pull requests forever), a branch already protected is left as is, nothing sent: "left as is (requires …) — a recent pull request ran no checks; requiring more would block such pull requests" (with no required check: "left as is (no required check; its other rules kept) — …"); GitHub refusing the added checks on an existing protection says "left as is — GitHub refused adding required check(s) …"; and with no pull request yet nothing is sent (`strict: false`, no reviews, `enforce_admins: false`, no force push, no deletion). It never weakens a protection: an existing one keeps its reviews, restrictions and checks, only the missing checks are added, and a second run sends nothing. No `gh`, no admin rights or no check runs yet (no CI): nothing is sent, the reason and the next command are printed, exit 2; a remote not on GitHub: nothing is sent, "GitHub only" is printed, exit 2. `protect` writes only to the branches it was given: `--branch` with no name, or a bare name (`ai-flow protect develop`), is refused with one line, exit 1. A branch governed by a ruleset is reported and left alone; when its ruleset has no required status checks rule, `protect` exits 2 and `protect`, `ship` and `doctor` say "add a required status checks rule to the ruleset protecting <branch>". `init` runs it on a GitHub repository and never fails on it (`init --no-protect`, or the new setting `protectBranches: false`, skips it; `init --dry-run` prints the plan). `ship` no longer arms auto-merge on a base with no required checks: it protects the base first when it can, otherwise it opens the PR without auto-merge and says why; on a repository with "Allow auto-merge" off it writes nothing and says so; when it cannot read the base's protection it says "Auto-merge: not armed — \"<base>\"'s protection could not be read (…)" (a base missing on GitHub: push it first), never that the base has no required checks; a repository `gh` cannot read says "`gh` cannot read this repository (…), so \"<base>\"'s protection could not be checked" (GitHub answering 5xx: ship again once it answers, not `gh auth login`). `ship --help` says `--auto-merge` may first protect the base. A private repository on GitHub Free (GitHub answers 403 "Upgrade to GitHub Pro") is reported as "branch protection is not available on this plan" by `protect`, `init`, `ship` and `doctor` (`auto_merge_plan_limit`), with merging on green by hand as the next step, never as an auth problem; a dry run that blocked something never says "nothing to change". `ship --dry-run --auto-merge` says the real run may first write a branch protection on the base, only when the real run would write one. Limits: legacy commit statuses are not read, a required check that no longer runs is not flagged, and `init`, `protect` and `doctor` cover only the default branch and `baseBranch` (a `ship --base` elsewhere is protected by `ship`, not checked by `doctor`). `doctor` warns `auto_merge_ungated` when `autoMergeEpic` is on and the base has no required checks, `auto_merge_disabled` when the repository has "Allow auto-merge" off, `auto_merge_unread` when the base's protection cannot be read, and `auto_merge_base_missing` when `baseBranch` is not on GitHub; it says nothing when the repository itself cannot be read.
- **The to-do list reads at a glance, and an item that no longer applies can be set aside** (story 34-01). `ai-flow todo` opens with one count per group (`Waiting on you: 8 before deploy, 14 to do later, 31 to check by hand`); past 10 items it prints the `before: deploy` items in full and one line per other group pointing at `ai-flow todo --all`, which lists everything in two sections — "To do" (deploy first, then before the next story, then later) and "To check by hand" (deferred criteria) — oldest epic first, each item with its id. `todo --json` adds `group` to each item (`deploy`, `next-story`, `later`, `check`) and `totals` per group; the existing fields are unchanged (a deferred criterion also gets its `file` and `line`). `ai-flow todo drop <id> --reason "…" [--dry-run]` ticks that one line and writes the date and the reason right after the box — `- [x] (set aside 2026-11-25: obsolete since epic 30) (before: later) Rotate the key` — for a `## Human to-do` item, a `todo.headings` item or a deferred `[~]` criterion; the line is then closed for `todo`, `next`, `ship` and `land`, and `verify` counts a set-aside criterion as deferred, not ticked. Without a reason, or with an unknown id, it refuses in one line and writes nothing. `next`'s We need you block, past 5 lines, lists only the `before: deploy` items and one count line that names each group it hides (`+ 2 more before deploy, 6 before the next story, 1 question, 14 later — ai-flow todo`).
- **We need you: an action only a human can take is written once and said where the work leaves** (story 26-07). A story file or an epic `index.md` carries `## Human to-do` with one checkbox per action, `- [ ] (before: deploy) Run the backfill in production, then deploy` (`when` is `deploy`, `next-story` or `later`; none, or another value, reads as `later` and `doctor` warns `todo_when`). `ai-flow next` prints a `We need you (N)` block above its recommendation — `before: deploy` first, then `next-story` items, `## Needs you` questions and `Owner: human` stories, at most 5 lines, then `+ N later — ai-flow todo` — read from every epic of the checkout, landed ones included; with no command to recommend it says `No command to run — but we need you:`, and `--json` adds `needsYou`. `ai-flow status` prints `We need you: N (M before deploy)`. `ai-flow todo` shows each item's `when` and a short id, and `ai-flow todo done <id>` ticks that one checkbox and nothing else (`--dry-run` shows the line, and is refused on `todo` alone; a line edited since it was read is refused). `ship` prints the open `before: deploy` items of the stories in the branch and keeps a `Before you deploy` section in the PR body; `worktree land` prints the landed story's, `autoland` every story's of the landed chain. None of them blocks. A to-do holding a secret-looking value is a `doctor` error and is printed `[masked]`, as are a Needs you question's options and the lines of the uncaptured warning. A story whose `## Result` says something only a human can do (`todo.uncapturedPatterns`, English and French phrases by default: "before the deploy", "run … in production", "avant le déploiement", "à lancer en prod", "after the deploy, run…", "à faire côté utilisateur"…; a bare "in production" or "côté utilisateur" and `### Rollback` sub-blocks are not read; a file name such as `scripts/seed.ts` does not end the sentence) with no open `## Human to-do` item gets a `todo.uncaptured` warning in `verify` (with `--story` or the story it resolved itself) and `doctor`, naming the line — never a failure. `/flow-plan`, `/flow-run` and `/flow-review` write these items when the action appears; `/flow-next` reports the block verbatim and never ticks one.
- **`ai-flow docs check [--json] [--changed <base>] [paths...]` finds the docs that point at nothing** (story 26-03). It reads `docs/**/*.md`, `README.md` and `RULES.md` (`docs.check.include` / `exclude` / `ignorePaths` in `.coding-flow/config.json`) and reports, with file and line, a backticked repository path that no longer exists (Next.js route folders like `[locale]` or `(group)` included) (with the new name when git recorded the rename, or the commit that deleted it), an `npm run` / `pnpm run` / `pnpm --filter <pkg> run` script missing from its package, and a relative link or `#anchor` that no longer resolves. Read-only; exit 0 when clean, 1 when something is reported, 2 when it cannot run as asked; `--changed <base>` reads only the docs naming a file changed since base. It reports only what it can judge: code blocks, comments, placeholders, URLs, another project's example paths (unless git recorded that folder moved or deleted here), generated (git-ignored) paths and paths the project's tracked code or config names are skipped, never reported (the full list is in `docs/rules-and-limits.md`). `doctor` warns `docs_stale` with the count and never fails on it.
- **`docs check` follows a moved folder** (story 26-09). `--changed <base>` also reads a doc that names only a folder a changed path is under (a doc naming `packages/geo` after `git mv packages/geo packages/geodata`), as the full check does; a git-ignored path under a folder git recorded as moved and now gone (`packages/geo/dist`) is reported with the folder's new place (`packages/geodata/dist`) instead of skipped as generated — by `doctor`'s `docs_stale` count too; and a backticked name that is a local or remote branch is no longer reported as a missing path.
- **`ai-flow todo [--json]`: everything waiting on a human, in one list.** Read-only, across all epics, grouped by epic, oldest first: unchecked `- [ ]` items under an epic index's to-do headings (`todo.headings` in `config.json`, default `Maintainer to-do` and `Maintainer cleanup on delivery`; a project adds its own, e.g. `À faire côté utilisateur`), each story's open `## Needs you` items (a question's sub-bullets as its options), `Owner: human` stories not finished, and deferred `[~]` acceptance criteria. Wrapped items are read whole; a `## Needs you` written as prose (a question) is listed; `[]` counts as unchecked; code blocks — fenced at any indent, or indented — are examples, not to-dos. The notify half of story 26-02 (a command run on `needs-you`, `blocked`, `run.end`…) shipped as story 26-10.
- **`ai-flow rules [<key>] [--json]` prints every rule's value here and where it comes from** (story 26-06): `default`, `project` (`.coding-flow/config.json` or `harness.json`), `auto: <reason>` (`coverageFloor.high` follows the mode), or `fixed` (in the code); each value is the one the consumer applies, read through that consumer's own normalisation, so a project value the reader refuses (`mode: "Strict"`, `functionSize.enforce: "true"`) says `(project value ignored)`. A `config.json` or `harness.json` that exists but cannot be read is named on the first line, and its rules show what each consumer does without it, with source `fixed: <file> unreadable` (the guard keeps the primary checkout locked); from a linked worktree, `worktrees.primaryLocked` follows the primary checkout's policy, as the guard does. What the diff base still applies is noted beside the tree's value — `failOnContrarySignals` (`base's true still applies`), `mode`, the risk lists and `policyGlobs` — and so is what a consumer always adds: the policy files and `--claim refactor`'s globs for `policyGlobs`, the guard's shell-write block for `blockedPaths`, verify's fallback commands when `validation.commands` is empty. One registry, `bin/lib/rules-registry.js`, holds the defaults the config readers use, and a test fails, naming the key, when `docs/rules-and-limits.md` states another default. It includes the rules the latest stories added: `validation.fix` (19-05), `review.strictCleanRounds` (19-09), `destructiveCommands`, `allowDestructive` and `worktrees.primaryLocked` (29-03, shown as the guard applies them: a too-broad allow entry is reported as cleaned or ignored). `doctor` ends by pointing to it. No environment value is printed and no secret-looking key is registered.
- **Destructive commands wait for the human.** The guard refuses, before it runs, a command that throws away work or history: `git reset --hard`; `git checkout` or `git restore` of a modified path; `git clean -f`; a forced push (`--force`, `-f`, `--force-with-lease`, a `+refspec`); `git branch -D`, a forced branch move (`git branch -f <name>`, `-M`, `-C`), `git worktree remove --force`, `git stash drop`/`clear`; `rm -r` in any flag order; `prisma migrate reset`, `prisma db push --force-reset`/`--accept-data-loss`, `dropdb`, `DROP DATABASE` in `psql -c`; `docker system prune`, `docker volume rm`/`prune`; a download piped to a shell. It resolves git aliases from the config (`alias.rh=reset --hard`, `!` aliases as scripts) and reads them through `cd`, `git -C`, `bash -c`, `eval`, `"$(…)"` and backticks, `xargs`, `parallel`, `find -exec`, wrappers such as `sudo`, `env`, `setsid` or `flock`, and `npx`/`pnpm`/`yarn`; text in an `echo` or a commit message is not a command. What it cannot settle is unchecked, never allowed in silence: one named after a command it does not read (`firejail rm -rf x`), a substitution that does not close, shell syntax it does not model (a here-string, `$'…'`, `$IFS`, `~user`, arithmetic on variables, `case`, `coproc`, a verb built by an expansion), and destructive text handed to a command that is not inert (`ssh host 'git reset --hard'`, `PAGER='rm -rf x' git log`). What it claims, after four review rounds: it refuses the destructive forms an agent writes by habit and marks unchecked what it cannot read; a form built to evade it (unusual quoting, generated code, interpreter strings) is out of its reach — partly read since 29-04 — against an adversarial agent the protection is the sandbox and permissions. The refusal names what the command destroys (the modified files, what `git clean -n` lists) and the safe step (`git stash push -u`, `trash <path>` when `trash` is on PATH, a worktree). It is logged in `denials.jsonl`. `.coding-flow/harness.json` sets `destructiveCommands` (`deny`, the default; `warn`, which allows, says it and logs it in `guard-warnings.jsonl`; `off`), `allowDestructive` (exact commands; a last word `*` allows any later words after an operand, `~` included (`rm -rf node_modules *` allows `rm -rf node_modules ~`); `*`, `rm -rf *` or `git clean *` alone is ignored) and `worktrees.primaryLocked` (default `false`; when `true`, a branch change in the primary checkout is refused and one in a linked worktree is not). An expansion where a flag may sit (`git push origin $REFSPEC`) is unchecked, so `strict` refuses it. `/flow-run` puts a destructive step under `## Needs you`.
- **The agent cannot loosen what it may destroy.** A write tool may still edit `.coding-flow/harness.json` (so the user can repair it through their agent, strict or not), but an edit that lowers `destructiveCommands`, adds to `allowDestructive` or unlocks the primary checkout is refused. A shell write, move, removal of, or link to the file is refused too, because the guard cannot read what it changes — globs and braces included, a pattern it cannot parse counting as a match; paths `xargs` hands a remover are unchecked. A policy file that cannot be read keeps the primary checkout locked.
- **Commands built to get past the destructive guard** (story 29-04). The guard now reads destructive text where an agent could hide it, and makes the call unchecked (allowed and logged in `standard`, refused in `strict`): string literals (escapes decoded) and literal argument lists in `python -c`, `node -e`, `perl -e`, `ruby -e`, `php -r`, the flag glued or not (`os.system("rm -rf build")`, `spawnSync("rm", ["-rf", "build"])`); the policy file's name or a destructive command built from pieces (`"harness" + ".json"`) — only when those pieces are the code's only string literals; a split verb next to another literal is a stated limit; `git config alias.x '!rm -rf build'`; a file the same line writes then runs (`echo 'rm -rf build' > x.sh && bash x.sh`, a heredoc written with `cat` or `tee`, a `cp` of a small file; a download run that way is unchecked unread); SQL psql reads from its input or `-f` unless the guard sees it and it is harmless; psql's `\!` wherever psql reads its commands, and `\i`; a git alias under `HOME=`, `GIT_CONFIG_GLOBAL=` or `GIT_DIR=`. A file the line wrote is read wherever the line runs it, in a nested `bash -c`, `sh -c`, `.` or interpreter string too, and a glob that matches a file the line wrote (`bash x.s?`) is unchecked, as is an expansion naming the file run when the line wrote a script-like file or the expansion holds a substitution or a variable set on the line (`bash scripts/*.sh` after `> out.txt` stays allowed); interpreter code and an alias value with backslash-escaped spaces are read as their quoted form; code, an alias value or SQL given as an expansion (`python3 -c "$C"`, `git config alias.x "$A"`, `psql -c "$Q"`) is unchecked, with the reason "an expansion the guard cannot see", while an expansion elsewhere on the call (`git commit -m "$MSG"`) is not; inside interpreter code or psql SQL, only code that is or starts with an expansion, holds a command substitution (`$(…)`, backticks), a `${…}` that is not a plain name (`${X:-…}`), a positional parameter, or a variable assigned on the same line is unchecked (a harmless one too: `N=3; python3 -c "print($N * 2)"`) — a plain environment variable inside a literal (`print('$HOME')`, `WHERE id = $ID`) is read as written, and a variable set by an earlier call is not read. psql's `$'…'` SQL is read and shown decoded. It refuses `DROP SCHEMA`, `DROP TABLE`, `DROP OWNED`, `DROP COLUMN`, `TRUNCATE` and a `DELETE FROM` with no `WHERE` in `psql -c` or a flag cluster such as `-tAc` (`DROP DATABASE` read on the raw text, as before; the others with SQL comments, literals and quoted identifiers set aside), and `rm`, `unlink` or `git rm -f` of a tracked file with uncommitted changes, named or matched by a glob or brace (`rm *.txt`, `rm {a,b}.txt`; on a clean file, or for `rm` a change that is all staged, they stay allowed; `trash` is never flagged; `rm` reads `.git/index` and runs `git status` only when the index cannot vouch for the file). The message names the destructive command read inside the code, the alias value or the written file and where it was read; in `standard` it says the call was not checked and to ask the human before running it, in `strict` the refusal says, as a plain destructive refusal does, that only the human can allow it (`allowDestructive` lifts it). An alias that cannot be resolved because its directory does not exist (`git -C ./nowhere st`) says so; with `destructiveCommands` `off` it is allowed. Every form it still does not read is listed in one table in `docs/rules-and-limits.md`, with what covers it. The guard decides with the strictest of 29-03's reader, kept exactly as it shipped, and this story's: a new reading can add a refusal or an unchecked call, never undo one 29-03 made. A line that costs the new reader more than 3 s is unchecked, and a command longer than 256 KB (UTF-8 bytes) is refused unread. 29-03's findings are judged by 29-03's own code, copied as it shipped, so a rule this story adds cannot move them. A removal of a file in another repository (`rm ../locked/sub/c.txt` from a linked worktree, or an absolute path) is checked in that repository, and a path through a symlinked directory is checked where it lands. Not yet judged: a glob in a directory part of such a path (`rm ../*/src/a.js`), `..` after a symlinked directory, and a modified file in a nested repository (story 29-07). Not yet bounded: the whole time of a call — a line of a few hundred KB can cost the guard more than the hook's 60 s timeout (story 29-06).
- **Fixers run before the checks** (story 19-05). Declare `validation.fix` in `.coding-flow/config.json` (`npm run lint -- --fix`, `prettier --write .`): `verify` runs those commands first, then the checks on the fixed files. The files the fixers changed are printed and recorded as `fixedFiles` in the evidence, left in the working tree for you to commit (`null` outside git: unknown, not empty). A fixer that fails is a red verify, and fixers with no check are no proof (they do not run). A file a fixer touched counts as the story's change, exactly like a hand edit; when a test file the coverage gate counted as strengthened was a fixer's rewrite, verify warns (the gate's rule itself is story 19-08). The fixers run before verify reads the risk, the fresh-test requirement or the commands. A formatter re-indenting the JSON files under `.coding-flow/` is fine (listed as reformatted, and the audit ledger does not count a re-indented run twice); a fixer that changes, adds or removes anything else there (even its gitignored run files) or touches any story file makes that verify red, naming the files and the ignore lines that prevent it; the next verify judges them as they now are. Paths in `fixedFiles` are relative to the project root. Red-at-base and the mutation probe run the checks without the fixers. A `## Fixers` block in a story's `plan.md` is used when the checks come from `plan.md`, and is refused unattended exactly like plan commands. `land` re-verifies the merge as committed: it never runs the fixers. `bootstrap --scan` suggests fixers from the package scripts, and declares none; for prettier, Biome or dprint it prints the exact ignore lines that keep Coding Flow's files out of the formatter. Without `validation.fix`, verify is unchanged and earlier proofs stay valid.
- **An epic number is never handed out twice.** `ai-flow status --json` gives `nextEpicNumber`: the highest epic number found plus one, zero-padded to the width in use, across the `epic-NN-` directories on disk, the archived entries of `epics/INDEX.md`, and the `epics/` tree of every other local branch and remote-tracking ref (no fetch, no network; at most 200 refs). `nextEpicNumberSources` counts the refs scanned, lists those that hold an epic, says whether the cap was hit and whether the refs could be read (`refsRead`; `doctor` warns `epic_refs_unread` when not) and when the remote refs were last fetched. `ai-flow archive --refresh` prints it. `doctor` warns `archived_epic_number_reused` when a directory reuses an archived epic's number under another slug, and `epic_number_on_other_branch` when another ref uses the number for an epic this branch does not have — one warning per epic, naming the refs that carry it (three, then a count); renumber before merging, or prune a stale ref. Two clones that never fetched each other are still caught only after the merge, by `duplicate_epic_number`. `/flow-plan` takes the number from `nextEpicNumber`.

### Changed

- **A reformatted test is not a stronger test** (story 19-08). A changed test file counts as strengthened when it adds an identifier, number or operator that the diff did not remove from a test file; a test edit that only moves, renames, re-splits or reformats existing test code, or only changes strings (a test title, a docstring, a message) — across all test files of the diff, staged or not — is `neutral`. Compared as tokens, so it reads the same in every framework and after prettier or gofmt (measured: prettier 3 and `gofmt -s` output in the tests, gofmt on 68 Go standard-library test files with none strengthened): whitespace, brackets, commas, semicolons, comments (block comments and docstrings across lines), `var`/`let`/`const` and `function`/`=>` ignored; strings unescaped and quote-free; numbers canonical (`.5`, `0.5`); one token per operator character. An assertion whose only change is its expected string reads neutral (accepted: a false red, never a false green). Known limits, which still strengthen as before: black's string-prefix changes, `eslint --fix` rules that rewrite code (dot notation, `eqeqeq`), a `*args` line, an apostrophe in JSX text, a quote, `//` or `#` inside a regex literal. An untracked test file over 1 MB or holding a NUL byte is not read and never strengthens. Verify prints `Tests changed without a new test or assertion (neutral)` with the files, the evidence carries `coverage.neutralTests`, and when no test file adds new test code the refusal says what would satisfy it. Everything that decides a weakening (assertions removed, skips added, a test file removed — an unstaged `mv` included) is read exactly as before; the gate can only get stricter, and only for test edits that add nothing new.
- **A new `harness.json` shows `coverageFloor` and `failOnContrarySignals`** (story 26-08). `init` and `harness init` write them at their defaults (`{ high: "auto", medium: "evidence", low: "not-required" }`, `false`) when they create the file, so a project reading its own policy sees they exist; an existing `harness.json` is not rewritten (`harness init --force` completes it with the other defaults only, as before). The policy fingerprint leaves either key out while it holds exactly that default, so writing them makes no recorded proof stale — in this checkout, in another checkout of the repository once the file is merged there, or for a project in a subdirectory. A non-default value, or a partial `coverageFloor`, still counts as policy. One-time cost: a project that had already written exactly these defaults by hand sees its fingerprint change once with this version; since the fingerprint includes the tool's major.minor version and this version is 0.16.0 (from 0.15.0), every proof is re-proved at this release anyway.
- **The 10-minute command limit is defined once** (story 26-06), and `land`'s lock sizing reads it; `/flow-plan` says an epic is warned above 7 by `doctor`; `next` reads STRICT's clean-round count from the same registry.
- **`ai-flow archive` separates the links to fix from plain mentions.** "Still links here" now lists only Markdown files with a link that resolves into the archived epic. That covers inline links (with a title or `<…>` too), reference definitions, HTML `href`/`src`, percent-encoded paths, root-relative paths, and relative links from a sibling epic (`../epic-NN-…/`). Files under a non-ASCII path are read too. Links inside fenced code blocks and code spans are not counted, and a code span never runs past a blank line, so a stray backtick cannot hide a later link. Links inside indented code blocks and HTML comments are still counted: they can only add to the list, never hide a link. Files that only name the epic are listed apart, under "Also named in". `epics/INDEX.md` is not listed. `--json` gives both lists, `links` and `mentions`.
- **Each archived entry's marker is on its own line above the heading.** On the heading line, the `<!-- coding-flow:archived … -->` marker could end up in the heading's anchor, so a link to `epics/INDEX.md#epic-NN--title` would miss the entry. Entries in the older shape are still read. The index header now says that the recovery commit is on the default branch, so fetch it first.

### Behaviour changes

- **A test edit that adds nothing new no longer earns the coverage gate.** A test edit that adds no new test code no longer earns the coverage gate's `evidence` rung (story 19-08). A rename (of the file or of a test title), a reformat (by hand or by a fixer such as `prettier --write .` or gofmt), a docstring or comment, or test code moved between cases or files is now reported as `neutral` and, on its own, leaves a high-risk change unproven: add test code that exercises the change, or produce a coverage report (`lcov.info`, `coverage-final.json`). The measured-coverage path is unchanged.
- **A failed review is cleared by a new review round, not by verify.** `ai-flow review capture --verdict pass` right after a `fail` on the same story is refused unless it declares the next round, `--round <failed round + 1>`; the message says why and gives the command. `--accept "<reason>"` still records the user's decision instead, with what it covered (`acceptedFor`: `open-findings`, `round`); a pass with an open P1 right after a fail names both gaps. `--round` takes a plain whole number. Every capture now records `round` (also printed in the plain output) (the previous round + 1; a capture from before this counts as round 1), and a pass that clears a fail records `after`, the failed review's evidence file. `status --json` gives `reviewRound`, `reviewAfter`, `reviewCleanInARow` (passing rounds in a row since the last fail) and `reviewHadFail`. A STRICT story whose passing review follows a fail shows `review: pass — one more round required (STRICT)` (`confirming` in `--json`) until two passing rounds in a row — accepting a P1 does not skip that round, only accepting the round itself does; `next` and the chain gate (`review-unconfirmed`) hold it the same way. `/flow-review` and `/flow-run` say how to run the new round: a fresh reviewer, the whole diff, blind first, then the previous findings.

### Fixed

- **A proof check that cannot read fails closed** (story 36-01). `worktree land` and this repository's `pre-push` count a verify run file in `.coding-flow/runs/` that cannot be parsed as a run that did not pass when it names the tree being checked, or its tree cannot be told (its text names two different trees, or the ledger recorded a run at that path before it went corrupt): land re-verifies and names the file — it reads the story worktree's run files too, which a gitignored `runs/` never brings to the target, and a story worktree whose run files or ledger cannot be read means a re-verify rather than an aborted land — and pre-push runs the suite (and a pre-push check that throws runs it too, saying why). Both print the file's absolute path, "every tree" when its tree cannot be told, and the remedy: it blocks every land and push of that tree until it is repaired or removed (`trash "<path>"`); an "already landed" retry says `land not recorded` instead, since it runs no re-verify, and says why when its check fails. A reuse check that throws after land's fast-forward now resets the target to its pre-merge commit, as a red re-verify does, and prints the reason, instead of leaving the merged tree unverified. A ledger entry naming a run file no longer hides a different run now at that path: both are collected and `audit` records the new one (a run file a formatter only re-indented is still the same run).
- **A red verify no longer names a `todo` or skipped test as its failure** (story 36-05). node:test prints a failing `todo` test like a failure (`not ok … # TODO`, `✖ … (5 ms) # reason`) although it never sets the exit code; the failure excerpt of a red verify listed it, with its assertion, and sent the reader after the wrong test. Those lines, the block indented under them and the spec summary's `test at file:line` above them are now left out.
- **`ai-flow scan` is quiet on ordinary code** (story 36-03). A test double under the project's root `test/` or `tests/` that throws "not implemented" is no finding (a placeholder in `src/spec/` or `src/e2e/` still is: the harness `testGlobs` never quiet it), and a Mocha `test/pay.js` with `it.only(` is one (`test.only` also reads the harness `testGlobs`, the base's as well as the tree's in `verify`, so a diff cannot narrow them); `stub`/`stubbed` counts only as a label (`"stub"`, `"stub: …"`, `"stubbed out"`, `"This is a stub"`, `"method stub"`), not as a noun in a sentence (`"Cannot restore a stub…"`, `"Stub not found"`, `"Invalid pay stub"`); `*.generated.*`, a file whose first line says `@generated`, `.min.mjs` and `.min.cjs` are skipped — and listed as `skipped` in `scan --json`, the evidence and the `Scan:` lines; a `@generated` header skips an existing file only if the base already opened with it (one the diff added or uncovered does not), and a rename into a generated name is still scanned; an ignore comment above a multi-line import's first line suppresses its finding; a JSX-comment suppression (`{/* … -- reason */}`) records `reason`, not `reason */}`; an ignore comment naming an unknown rule is named in the finding it fails to suppress. `/flow-run` now names the scan and the way to suppress a false positive.
- **A timed-out verify leaves nothing running** (story 36-06). On Linux and macOS a command that hit `validation.timeoutMs` (or overflowed its output) was killed as a shell only: what it started — a whole `node --test` suite — was reparented to init and kept loading the machine. Each verify command now runs in a process group of its own under a small Node wrapper; on the timeout the group gets SIGTERM, then SIGKILL 2 s later — from `ai-flow` itself when the wrapper had already exited (a `server & echo started` that kept the output open). A Ctrl-C still reaches the command (the wrapper forwards SIGINT, SIGQUIT, SIGHUP and SIGTERM), and the group is stopped if `ai-flow` itself is killed. Output, exit codes and signals are unchanged, SIGPIPE and SIGUSR1 included; each command costs one extra Node start. A process that leaves the group itself (`setsid`) still escapes. The command now runs in a session of its own, with no controlling terminal: opening `/dev/tty` fails at once (ENXIO), so a prompt that reads the terminal (git's username prompt and ssh-keygen's passphrase prompt were observed) fails instead of asking, even when the command used to finish normally — give the secret another way (a git credential helper or `GIT_ASKPASS`, `ssh-agent` or `SSH_ASKPASS`); Ctrl-Z is not forwarded. A timed-out command is never reported as a pass any more: a shell that exited 0 while a background child kept its output open past the limit counted as green; it is now a timeout, and `--red-at-base` reads such a side as unfinished on HEAD and at the base alike, never as a pass or a red. Windows is unchanged.
- **A regex inside a template literal no longer stretches a function** (story 36-02). The function-size check reads a `${…}` interpolation as code, so a regex literal holding `{`, `}` or a backtick there (`` `${x.replace(/[*?[{\\]/g, "\\$&")}/` ``) no longer throws the brace count off: that 10-line function had read as 452 lines and failed verify under `functionSize.enforce`. A division or a comment inside an interpolation is not taken for a regex. When the brace count still cannot tell where a function ends (its body never closes, or it closes past a sibling function), the function is bounded by the next one and `verify` lists it as `Complexity unsure` (`complexity.unsure` in the evidence, a warning, also under `enforce`) instead of reporting it as grown, when its bounded length, its brace count, or (a body that never closes) its length up to the next function crosses the limit. A callback starting on the line that closes the one before (`}).catch((e) => {`) is not read as swallowed: its growth still fails. A template's text at column 0 is never read as the start or the end of a function, and a `/` after `i++` is a division.
- **`ai-flow next` and `ai-flow status` answer in seconds on a repository with hundreds of stories** (story 34-02). They read the facts of a checkout that cannot change during one run — its tree token, current branch, policy fingerprint and run files — once per checkout instead of once per story: `next` on a read-only clone of a 46-epic, 214-story repository went from 124 s to under 3 s, and the git processes it spawns no longer grow with the number of stories (28 for 20 stories and for 200). What they report is unchanged, byte for byte. The memo lives in memory for that one read and is never kept: a command that writes (verify, land, archive, `todo done`…) reads every fact afresh, as before.
- **`harness init` no longer overwrites a `harness.json` it cannot parse** (story 26-08's review). The file was read as missing and replaced with the defaults, without `--force`. It is now refused, naming the file and the parse error, with a non-zero exit (`--dry-run` included); `--force` replaces it and says so. A file that parses to something other than an object (`null`, an array) counts as existing too, and `--force` writes a new file over it. `harness init` never replaces a `harness.json` that is a directory or a symbolic link (dangling or not), even with `--force`; `--force --dry-run` says what it would replace; `init` keeps a `harness.json` it cannot use and warns how to fix it; a failed write no longer leaves a `harness.json.<pid>.<random>.tmp` behind.
- **A same-size edit made within a second is no longer unseen.** The snapshot verify takes around the fixers, and the proof's tree token, read the work tree through a throwaway copy of the git index; the copy carried a later mtime, so git trusted an entry rewritten at the same size within the second of the index. A formatter ticking a box in a story file right after a commit escaped the story-file check, and such an edit could leave a proof looking current. The copy now takes the real index's mtime in whole seconds, never later than the real index, so git re-reads every entry it would re-read itself.

## [0.15.0] - 2026-11-22

The proof holds its own bar, and finished epics leave the checkout. Epic 13 closes the holes found by measuring Coding Flow against its own rules: the guard treats a directory swap and a long tail of shell and archive writes as writes, the security core stays high-risk, a new function is measured as new, a deleted file raises the risk, a wrapped acceptance criterion is read whole, and the bar (coverage, function size, module boundaries, scanners) does not move silently. Epic 16 sharpens the skills: `/flow-plan` asks in rounds and never settles an ambiguity in silence, a bug fix starts red in every mode, `/flow-review` reads the diff against what was asked. Epic 17 adds `ai-flow archive` and a live `epics/INDEX.md`.

**Behaviour changes:** the default `blockedPaths` includes `.coding-flow/runs/**`, so an agent can no longer write its own evidence; a write the guard cannot classify is reported as unchecked instead of silently allowed; `doctor` warns `epic_index_stale` until `ai-flow archive --refresh` (or `doctor --fix`) writes `epics/INDEX.md`. A proof captured before this release may read `stale` once — re-verify it.

### Added

- **`epics/INDEX.md` lists every epic, live and archived.** `ai-flow archive --refresh [--dry-run] [--json]` writes a live section between `<!-- coding-flow:index:start -->` and `<!-- coding-flow:index:end -->`: one heading per epic on disk (number, title, directory) and one line per story with its number, title and the `## Status:` written in its file (`—` when none) — never the proof-derived state, which stays with `ai-flow status`. Text outside the markers (a hand-written preface, the append-only archived section) is kept byte for byte; without markers the section goes above the archived section. `archive <epic>` refreshes it too, so an archived epic leaves the live list. `doctor` warns `epic_index_stale` when the section no longer matches the epics on disk (or epics exist with no index), and `doctor --fix` refreshes it; a proof going stale is not a change. A symlinked `INDEX.md` or broken markers refuse and write nothing. `/flow-plan` runs the refresh after writing an epic.
- **`ai-flow archive <epic-dir | NN>`: a finished, merged epic leaves the checkout.** It stages `git rm -r` of the epic directory (never commits) and appends one entry to `epics/INDEX.md`, created when missing and never rewritten: each story's number, title and proof state as it stands (`done (written; no verify captured)` stays that, never `verified`), the date, the default branch's commit and the `git checkout <sha> -- epics/<dir>` line that brings it back byte for byte. It refuses, naming every reason and writing nothing, when a story is not `done`, `verified` or `stale` (planned, in-progress, blocked, or any other written word such as `todo`, refused as an unrecognised status), a subdirectory is not a story, the storage backend is not local, `epics/INDEX.md` is ignored by git, a worktree is linked to a story, the directory has uncommitted, untracked or ignored files, or its tree at HEAD differs from (or is absent on) the default branch (origin's default, then main, master, develop). A failure halfway puts the directory, the git index and INDEX.md back. `NN` that matches two directories is refused with both listed; `..` or a path outside `epics/` is refused; outside a git repository it refuses. A second run on an archived epic prints "already archived" and exits 0. Tracked files that still name the epic are listed under "Still links here", not edited. `--dry-run` prints the entry and the deletion; `--json` returns the plan. Evidence in `.coding-flow/runs/` is left alone; `audit --check` and the review summary now skip the evidence of an archived story (its epic has an entry and its directory is gone), so its old run never fails the gate; a story deleted by hand is still judged, and a gate left with only archived evidence says so. Design decision 18.
- **`/flow-plan` plans any kind of project, from a short intent.** The epic `index.md` opens on an eight-line `## Intent` (problem, actors, success signal, appetite, no-gos, must-not-change, at most three assumptions each named by the story that tests it, the riskiest by story 02), and every product claim is tagged `user-stated`, `repo-observed`, `web-sourced` (URL and date) or `assumption` — no invented personas or market figures. The walking skeleton and the Backbone are no longer web-shaped: a table gives story 01 per project type (service, CLI, library, protocol, game, embedded, data/ML, app). Clarify First reads the repo before asking, gives each question a recommended answer, asks up to five independent ones per round, adds platform, compatibility, determinism and packaging questions (UX only when there is a UI), and its readiness verdict gains `stop`. Opt-in sections: `## Foundations` (the project's public surface as a small artifact with its drift check in `validation.quality`, plus ten cross-cutting needs in `project-context.md`), Research for a named unknown (URL, quote and date per fact), and a fresh read-only Plan Review for STRICT epics. The Brownfield note no longer claims the scan reads JavaScript only. Grounded in `docs/research/reports/Améliorer flow plan.md`.
- **The mutation probe, opt-in, on high-risk diffs (JS/TS only).** `mutation: { command, maxMutants, link, timeoutMs }` in `.coding-flow/harness.json` (off when absent; `command` takes `{files}`). On a `high` risk diff — the higher of the risk under the base's and the tree's `highRiskPaths`, `testGlobs` and `ignoredPaths`, a base commit with no readable `harness.json` counting as the defaults — or under `--claim refactor`, `verify` runs the probe of story 15-04 (`scripts/mutation-probe.js`, now shipped in the package) on the merge base..HEAD range: operator swaps on the diff's added JavaScript/TypeScript lines, at most `maxMutants` (default 20) sampled with the tree token as the seed, in a throwaway worktree removed on return, on error and on the signals the probe can catch — a hard kill's leftover is swept by the next run. The worktree shares the repository's refs, stash and git config. `{files}` is the test files the diff touched, or every committed `testGlobs` file when it touched none. The whole probe is bounded by `timeoutMs` (default 30 min). The evidence carries `mutation: { killed, survived: [{ file, line, operator }], unexcused, durationMs, … }`; survivors are a contrary signal under the existing NOT PROVEN — a warning unless enforced: `mode: strict`, or `failOnContrarySignals` on a high-risk diff, each read at the stricter of the base and the tree — and a `## Mutation Exemption` naming `file:line` excuses one (HTML comments in it do not count), its text recorded. The probe is `not examined` — a failure only when enforced, never replayed from the cache — when it cannot run, when a tracked file has uncommitted changes — code, `package.json`, a tsconfig, a fixture; prose and Coding Flow's own files aside (the mutants run on HEAD), when the diff's committed JS/TS lines hold no site, when no mutant was decided, or when its budget runs out. A probe that ran records the HEAD it mutated (read before it starts), and its proof is not replayed at another HEAD — a reset or an amend onto the same content runs it again. A markdown file a test reads (a `testGlobs` match, anything under `fixtures/`) counts as behaviour; a heading inside an HTML comment or a fenced code block is no `## Mutation Exemption`. Mutants that do not compile, time out or are not applied are counted apart, never as killed, and a mutant's verdict is fixed when its command exits; a process a test detached from its group is not killed. The limits are printed with every run. The `ship` PR body and the `run` summary carry a `Mutation` line.
- **Humans own module boundaries; the project's own tools check them.** `/flow-plan` writes a `## Boundaries` section in an epic's `index.md` — one `allowed:` / `forbidden:` line per dependency the epic creates, and an `approved by:` name the user gave — and an epic that adds a module is `not ready` until it carries one. `bootstrap --scan` (JSON `qualityRecipes` and the document) suggests, per detected stack, checks for `validation.quality` — dependency-cruiser (`npx depcruise src --config`) and ESLint `complexity` / `max-lines-per-function` for Node, import-linter (`lint-imports`) for Python, an ArchUnit test for Java — and reports a recipe `present` when its config already exists (`[tool.importlinter]` in `pyproject.toml`, an ArchUnit dependency in the build count; an ESLint config only when it names both `complexity` and `max-lines-per-function`, `package.json` only through `eslintConfig`), still printing the command to declare; it reads root manifests only and never writes the config. `.importlinter` joins the `policyGlobs` defaults, so loosening a rule in a dependency-cruiser, import-linter or ESLint config file is `policy-changed` — not an ArchUnit rule (it lives in a test file) nor `package.json`'s `eslintConfig` (`package.json` stays out of the policy globs: every dependency bump touches it). `/flow-recover`'s architecture inventory reads the `## Boundaries` lines.
- **Hotspots ranked by CRAP, and a touched function that grew is reported — in any language that emits lcov.** From an lcov report, each function's end (its closing brace in JavaScript/TypeScript, the C family, C#, Java, Go, Dart or PHP — TypeScript return types and generic constraints skipped, an unclosed brace falling back — else the next `FN` start, cut at the first line indented no deeper than the definition; lcov 2's `FN:start,end,name` as written), decision points (distinct `BRDA` lines inside it, plus one, a function's own entry line excluded; V8's `<instance_members_initializer>` is not a function) and coverage (hit share of its `DA` lines) give `CRAP = c² × (1 − cov)³ + c`, labelled **heuristic** wherever it is printed. `recover scan` ranks hotspots by churn × CRAP — the file's worst function, with its name, line and length — when a coverage report exists that is not older than the sources it lists — a file the report does not list, which no test loaded, gets an estimated CRAP (its decision-like lines at 0 % coverage, the whole file as one function — an upper bound, printed `CRAP ≈ N (estimated)`); a test file or a language the lcov does not cover gets none and is listed after the scored files — else by churn × size, and the heading says which (`ranked by churn × size (no coverage report)`). `verify` reads the lcov its own commands wrote: a function overlapping the diff's added lines whose length crosses `functionSize.max` (default 80) or grows while above it, or whose CRAP crosses 30, is the `complexity-grew` signal (`file:line name before→after`: the base length measured in the base file through the diff's hunks, renames followed; CRAP at the base estimated, an edited condition not counted as a new one), a warning unless `functionSize.enforce: true` in `.coding-flow/harness.json`. No fresh lcov, no signal — except under `enforce`, where a check that could not run fails verify; the same holds per file: a touched source the lcov does not list — in a language it covers, inside a package a report speaks for, not a test or `nonBehaviorGlobs` — is `unlisted` (a warning, a failure under `enforce`). A `functionSize.max` that is not a positive integer is named in the report, and the stricter of 80 and what it meant is used (`"40"` holds at 40). This repository now enforces it in place of `scripts/check-function-size.js`, which is removed.
- **Security scanners are declared commands, and absence is reported.** `validation.security` in `.coding-flow/config.json` (same entry shape as `quality`) runs after quality in `verify`, and each entry is captured with an outcome: `pass`, `fail` (fails verify like a red test) or `not-examined` — the harness could not observe it, the binary is missing (exit 127/126), it timed out, or the last lines of its output are its own HTTP client failing to resolve the registry (Node fetch as npm and pnpm print it, Python `requests` for pip-audit, Go for govulncheck) — whole lines in those shapes, so a resolver word inside a finding or a quoted code line does not count. A repository `.npmrc` pointing at an unresolvable registry is a genuine failure to resolve: not examined, visible in the reason, a failure under strict. `not-examined` is a warning, a failure under `mode: strict`, a proof carrying one is never replayed, and the `ship` PR body and the `run` summary name it as not examined, never ✅. Without `validation.security`, existing proofs stay fresh. `bootstrap --scan` (JSON and the document) suggests a recipe per detected ecosystem — `npm audit`, `pnpm audit` (with `pnpm-lock.yaml`), `govulncheck`, `pip-audit`, plus `gitleaks` and `semgrep` only when on `PATH` — and never writes the config. `recover scan` reports the declared security commands and the recipes that apply but are not declared; `/flow-recover`'s dimension table reads "tool-checked" from it.
- **`/flow-recover` learn: the developer pins a flow with a test.** One flow per session, picked from `docs/recovery/map.md`: the developer predicts its inputs, effects and failure cases, the agent traces the real path step by step (`path:line`), the gaps are discussed (a defect becomes a finding, not a fix), and the flow is pinned by a characterization test the developer writes or approves — the agent never invents an expected value it did not observe. `docs/recovery/ownership.md` records each pinned flow (`- Pinned by:`, `- Entry:`, `- Unknown:`) and lists the flows nobody owns yet. No score, no quiz.
- **A refactor is proven by tests that did not move.** `ai-flow verify --claim refactor`, or `## Claim: refactor` in a story, holds only when, on the diff against the branch's base: no existing test file changed, was renamed or deleted (new tests are allowed); no weakening signal fired, untracked new tests included; the validation commands, every command the plan ran at the base among them, passed; and a fresh coverage report shows the added lines executed at `minPatchCoverage`, with no changed code file left unloaded by every test. The diff must be code only — a policy, test-runner, build or data file, or a file no report measures (`package.json`, a `Makefile`), fails it whether lines were added or removed, and no `## Policy Change` clears it. A `--base` or a recorded fork point that narrows the diff past this branch's own commits fails, as does a new test that names the coverage report. Without a fresh report the claim is **NOT PROVEN**. A held claim prints "N test files from the base untouched"; `run` and the `ship` PR body name a failed claim instead of a bare FAILED. A `## Claim` section that opens with prose declares nothing. `/flow-recover` gains its refactor mode: characterization tests on their own branch, landed first, then the refactor under the claim.
- **A fix is proven by a test that was red at base.** `ai-flow verify --red-at-base` (with or without `--story`) takes the diff's added or modified test files (`testGlobs`), runs `redAtBase.command` from `.coding-flow/harness.json` in two throwaway worktrees — one at the merge base, one at HEAD, set up identically (the HEAD test files copied into the base tree and committed in that tree's own index, so its `git status` matches HEAD's; `node_modules` and `.env` symlinked from the primary checkout) — and passes only when the test **fails at base and passes at HEAD**. Passing at both is "the test does not demonstrate the finding"; failing at both is "fails on the fix too, or cannot run in a clean tree". Only node's own test runner is read (`node --test --test-reporter=tap {files}`, which `bootstrap --scan` suggests for a Node project); Jest, Vitest, Go and pytest output is refused, never read. A diff that adds, deletes or renames a non-test file, or modifies anything but plain JavaScript/TypeScript code — read from git's modes and blobs: a symlink, a submodule, a fixture, config, a test setup by name, or any file named where the run is launched: the command (a preload, `NODE_OPTIONS`, its entry script), `package.json` scripts, `.npmrc`'s `node-options`, `.env` — is refused before the worktrees are built; an extensionless file counts as code only when its committed content starts with a shebang. A rename counts as the deletion of its old path, so a file moved into a test or prose path is refused too. Git's hook variables (`GIT_INDEX_FILE`, `GIT_DIR`…) are dropped from the trees' git calls and from the runner, so a `pre-commit` hook running the flag never writes the commit's index. The base side counts as red only when the TAP output shows a test **located in one of the diff's test files** that **started and failed** (a red from another test, or a diff that changes no code, is refused; prose the diff changes is taken from HEAD): a file that never reached its tests (a missing module or export, a syntax error, a failed hook), a timeout or a signal is refused, and so is a command run without test isolation, where a file that fails to load prints nothing — a red for the wrong reason, or one that cannot be read, is not a red. Under CommonJS a name the fix adds is only `undefined` at runtime, so a test using it still reads as a red. A recorded proof is reused only under the same `redAtBase` command and `testGlobs`. Both worktrees live under the OS temp dir and are removed on every path, including a thrown error — the worktrees of a run killed by a signal are swept by the next one, which only ever removes marked `base`/`head` trees it created under the temp dir and never runs a repository-wide `git worktree prune` — and the user's tracked files, index and stash are never touched (dependency and `.env` paths are symlinked from the primary checkout, so a command that writes through them writes there). `/flow-recover`'s fix mode, `/flow-run`'s STRICT bug fixes and `/flow-review`'s Tests Deep use the recorded result.
- **`/flow-recover` assesses an existing repository end to end.** `ai-flow recover scan [--history-limit N] [--json]` is read-only and exits 0 whatever it finds: hotspots (size × churn, top 15, with test adjacency), the test map and directories with code but no test, secrets in the tree (heuristic allowlist, command substitutions excluded) and in history (exact formats only — pattern name, path, first commit, count; never the value), tracked sensitive files and files over 500 lines. Missing history — no git at all, or a shallow clone whose single snapshot would rank every file by its full size — is reported as churn unavailable, never as zero or as size. The history patch text is streamed chunk by chunk instead of one buffer, so a large history stays available; a single line longer than the read window is scanned in overlapping pieces, so memory stays bounded without hiding a secret past the seam. The size reports count lines past the 1 MB secret-scan cap — a tracked code file over 1 MB is still a hotspot and still reported as large — and do so without buffering the file, so an arbitrarily long line cannot inflate the count or the memory. The scan's temporary patch file lives in a private `mkdtemp` directory, removed on return, on throw and on exit, with a hard kill's leftover cleared by the next scan. The skill turns the scan plus per-dimension inventories into `docs/recovery/map.md` and `docs/recovery/findings.md`, every finding in one state (`suspected`, `confirmed` with a `path:line` trace, `refuted`, `mitigated`, `accepted`, `false-positive`, `not examined`) and every dimension `examined` / `tool-checked` / `not examined`. On a public or unknown-visibility repository, open security traces stay in a git-ignored local file. Assess never modifies application code or contacts a deployed system.
- **`status` reads the recovery dossier and proves what it can.** Whenever `docs/recovery/findings.md` exists, `status` / `status --json` gain a `recovery` section: counts per state, the open findings by severity (top 5, `ID — title (location)`) and the flags the tool derives instead of trusting — `fixed (proven)` only when `Fixed by:` names, by bare file name, a `-verify.json` run in `.coding-flow/runs/` that is `ok`, not red at its base and named by no other finding, `fixed (claimed)` otherwise, `unresolved location` when the file is gone, lies outside the repository or the line is past the end (`path:line`, `path:line-line` and `path:line:column` read their first line), and `accepted, no revisit date` (none, or not a real `YYYY-MM-DD` day) / `revisit overdue`. `.coding-flow/recovery/findings.local.md` overrides a tracked block per ID, and a block without a `State:`, a heading without an `R-NN` id, or two blocks sharing an id in one file (neither is read) is listed as unreadable rather than silently dropped; the section header names the file(s) it read. `next` ranks an open high or critical security finding below a blocked story and above planned work, and suggests `/flow-recover fix R-NN`; `/flow-recover` records `Fixed by:` once its story-less verify is green. `doctor` warns (`recovery_public_trace`) when the repository is public and the tracked dossier carries an open security trace; with no `gh` it notes that visibility was not checked, and a trace kept only in the git-ignored local file never warns. Without `docs/recovery/` the status output is unchanged.
- **The bar does not move silently.** A diff touching a `policyGlobs` file (lint, tsconfig, test-runner and coverage config, dependency rules, `.coding-flow/harness.json`, `.coding-flow/config.json`) is the `policy-changed` contrary signal, listing the files. Warning by default; strict fails unless the story carries a `## Policy Change` section or `verify` gets `--policy-change "reason"`, recorded verbatim in the evidence. Direction is not judged: a tightening is reported too. Those files stay non-behavior for the coverage gate. The diff is judged by the bar it started from: `policyGlobs`, `mode`, `failOnContrarySignals` and the inputs of the risk that arms it (`highRiskPaths`, `testGlobs`, `ignoredPaths`) are read from `harness.json` at the diff base — HEAD when there is no merge base and the diff is the working tree; `policyGlobs` is read there only, the others from the tree as well, the stricter winning — so a change cannot unlist itself (`policyGlobs: []`), step down to `mode: standard`, or empty `highRiskPaths` and pass; a base commit whose `harness.json` is missing or unreadable is scored with the defaults. The base mode applies to every contrary signal (deleted tests, open criteria, spec drift, policy change), and so does the branch's own: switching strict on in a branch makes that diff fail until it declares why, since the switch is itself a policy change. In a repository with no commit yet, `policy-changed` is not computed (there is no tree to compare), and the mode is the working tree's. The two `.coding-flow/` config files are always listed, whatever the override. A renamed policy file counts as its old path leaving, and a `## Policy Change` section holding only blanks or an HTML comment gives no reason. Limits: the diff base itself comes from the tree, so a `baseBranch` set in the diff, or `--base HEAD`, narrows the diff (followed in 13-07); a file renamed away from a high-risk path is not scored at its old path (follow-up story).
- **Function-size ratchet.** `scripts/check-function-size.js`, in this repository's `validation.quality`: a function the diff touches may not end longer than 80 lines unless it already was, and an already-long function may not grow. Starts come from `coverage/lcov.info`; a missing, empty or stale lcov is refused, never a silent pass.
- **Criteria drift.** `verify --story` compares the story's acceptance criteria with the diff base: ticking `[ ]` to `[x]`/`[~]` is silent, a removed or reworded criterion is `criteria-changed` (old → new), and a story born in the same diff as its code is `spec-in-diff`. Warnings by default; strict fails unless the story carries a `## Spec Change` section, whose reason is kept in the evidence.
- **`/flow-plan`: corpus first.** For a parser- or policy-shaped epic the case corpus is story 01, not the last story.

### Security

- **The guard's long tail.** Forms story 13-09 left out are now read by the same rule — refused when the guard knows they land a blocked path, logged unchecked when it cannot tell, never a silent allow: `git checkout-index` (named paths; `-a`, `--prefix`, `--stdin` unchecked), `git read-tree -u` (unchecked), `git clone` and `git worktree add` into a blocked path, `scp` and `sftp HOST:PATH LOCAL` downloads (a bare `sftp` session or `-b` batch unchecked), `busybox <applet>` read as the applet, and `unrar x|e`, `jar x`, `pax -r`/`-rw` extractions. An extraction inside the project (or onto an ancestor) whose archive is on disk and in a strict subset — POSIX ustar tar (plain or gzip) with only files and directories, or a plain zip — is judged by its members instead of being logged unchecked; anything else stays unchecked: pax or GNU tar headers (GNU tar's default format), data past the end marker, `-i`/`--ignore-zeros`, a zip with extra name fields, duplicates or a prefix, a link, an absolute or `..` member, another compression, a renaming option (`--strip-components`, `--transform`, `unzip -j`), or an archive an earlier command may have made. Aliases, shell functions, `eval` of built strings and `IFS` games stay documented limits.
- **A directory swap is a write.** The guard matched a blocked `X/**` against the paths a shell command writes under X, never against X itself, so `mv .coding-flow/runs /tmp/runs && sed -i … && mv /tmp/runs .coding-flow/` or `cp -r /tmp/r2/ .coding-flow/runs` rewrote the proof with nothing denied or logged (found by the 13-03 review). The guard is not a complete shell model; its rule is now stated: a write form that may land a blocked path is refused when the guard knows it does, else logged `unchecked` — never a silent allow. Refused: a write onto a blocked directory (`cp /tmp/x node_modules`); moving one out (`mv .coding-flow/runs /tmp/runs`); a move, a recursive copy, a checked-out pathspec (`:/X` and `:(top)X` read from the top) or an extraction whose destination is or holds one, existing or not, with or without a trailing `/` (`rm -rf .coding-flow && mv /tmp/cf .coding-flow/`, `git mv x .coding-flow`, `rsync -a /tmp/cf/ .coding-flow`, `cp -rT`, `git checkout <ref> -- .coding-flow`, `tar -C`, `unzip -od`, `bsdtar`/`gtar`, `7z x -o`, `cpio -i [-D]`, `python3 -m zipfile -e`); a link onto such a name (`ln -s /tmp/cf .coding-flow`); a tree copied onto the project root or an ancestor (`..`) whose source on disk brings a blocked path in; a patch whose paths name one, read from the repository's top with C-quoted names (`git apply`, `git am`, `patch -p0|-p1`, clustered as `-Np1`, from a file, `-i` or `< file`). Logged unchecked: an extraction elsewhere in the project, onto the root or an ancestor, with `tar -P` or `--to-command`; a tree copied onto the root from a glob or a remote, after another segment of the same command or with a substitution anywhere on the line; `rsync -e`/`--rsh` to a local destination; an unreadable, piped or context-format patch, or one shifted by `-pN`/`--directory`/`--no-prefix`/`--unsafe-paths`; other pathspec magic; `git stash pop|apply`; brace lists in a copy; `find -exec`/`xargs` handing paths to a writer; a substituted verb — strict mode refuses those. Moving one file out stays a deletion the guard does not judge; git plumbing, `git clone`, `scp`, `busybox` applets and `unrar`/`jar`/`pax` are not read yet (a DOGFOODING row). The commit check now exempts evidence by the same match the doctor uses, so `.coding-flow/**` and `.coding-flow/runs/*` no longer refuse the run files `ship` commits.

### Fixed

- **The guard reads a Git Bash path on Windows.** Git Bash writes a checkout as `/c/Users/x/repo`; the guard resolved it to `<drive>:\c\Users\x\repo`, a directory that does not exist, so `git -C /c/…/primary switch main` or a `rm` of the primary checkout's policy file was judged against the wrong place. On Windows, `/x/…` and `/cygdrive/x/…` are now read as `X:/…` wherever the guard turns a shell word into a path (story 29-05).
- **A timed-out command's children are killed on Windows.** `verify` killed only the `cmd.exe` running a timed-out command or fixer; the program it started kept running and held the project's files. On Windows its descendants are now killed too: the processes it started, picked by parent id and by creation time (its own children while it ran, their children after), so an unrelated process that reuses an id, or was started by one, is left alone. The shell's own window is widened by 50 ms on each side, because Windows stamps creation times once per clock tick (15.6 ms): the selection is bounded, not exact, and an id reused and used again between its holder's death and 50 ms after that holder was seen dead (`spawnSync` returning, or the kill returning) could still be taken. The list is read and killed twice, so what a descendant starts just before it is killed goes too; a process forking faster than that escapes. Creation times are read in UTC; an hour misread around a daylight-saving change can only spare a real child, never kill an unrelated process. The same happens when a command's output overflows. On Linux and macOS they still outlive it (unchanged; see story 19-04).
- **`find ~/… -delete` is read from the home directory.** The guard resolved a `find` start written with `~` as a literal `~` directory, so `find ~/proj/.coding-flow -delete` was allowed while the same `rm` was refused. An unresolved git alias now also says why (`… could not resolve: git did not answer in time …`).
- **`--red-at-base` reads a Windows test location.** node's TAP doubles each backslash of a path (`'C:\\tree\\t\\a.test.js:3:1'`); the location was read with the doubled backslashes, never matched the diff's test file, and every red on Windows was refused as unproven. It is read back as the path node printed.
- **A scanner missing on Windows is not examined, not failed.** cmd.exe has no exit 127: a command it cannot find exits 1, prints nothing on stdout, and ends stderr with `'name' is not recognized as an internal or external command,` / `operable program or batch file.`. On Windows only, exactly that output makes the scanner `not-examined`, as exit 127 does elsewhere; the phrase anywhere else (a scanner quoting it in a finding) stays a failed scan. A localized Windows prints another sentence and stays a failure — it fails safe.
- **A Windows drive is a local path to the guard where the tool reads it so.** `cp -r C:/x/. .` was read as a copy from a host named `C`, so it went unchecked instead of being judged on what the source holds. Worse, a `scp` whose destination was `C:/…` counted as remote, so the guard saw no write at all. On Windows, `X:/` and `X:\` are now local for `cp`, `mv` and `ln` sources and for every destination (scp, and the rsync remote-shell check). An rsync or scp *source* `C:/x` stays remote, because MSYS and Cygwin builds read it as host `C`: a tree it brings onto the project stays unchecked. `C:x` without a slash stays remote everywhere.
- **The red-at-base sweep finds a killed run's tree on Windows.** The OS temp dir came back with its 8.3 short name (`RUNNER~1`) while `git worktree list` prints the long one, so no orphan ever matched and the trees stayed. Both sides are now resolved with the native realpath.
- **The mutation probe cleans up after a killed run on macOS too.** A run that was SIGKILLed leaves a process group behind; the next run killed it only where `/proc` exists (Linux). It now reads the leader's working directory with `lsof` where there is no `/proc`, so on macOS the left group is killed too — still only while it works inside that run's directory.
- **New code that deletes files raises the risk.** A diff adding an unguarded `git rm`, `git clean`, or a recursive file-system delete (`fs.rmSync`/`rmdirSync`/`fs.promises.rm` with `recursive: true`) is now a structural signal, like `git worktree remove` or `git reset --hard`: it scores the diff above `low`, so the coverage gate runs. `ai-flow archive`'s `git rm -r` had scored `low` and verified with coverage `not-required`. A `git(...)` call passing `{ allowFail: true }` stays unflagged, as before; test files are not scanned.
- **A new function is measured as new.** Under `functionSize.enforce`, a new long function written in a hunk that also replaced a base line (an edited comment above it) borrowed the length of whatever base function started there and passed: an added start line is now the same function only when its hunk replaced a line starting a function of the same name, else it is new (renaming a long function therefore reads as new). Names are read as Node's lcov writes them: `exports.build` and `module.exports.run` on their last segment, a class's constructor under the class name, and an `anonymous_N` callback (a `test(...)` body) mapped only when its hunk replaced exactly one function start. A function grown by deletions alone (the lines between it and the next function removed to inline a helper) is measured. A path git prints quoted (`"src/a\"b.js"`) is unquoted instead of skipped, a file's hunks never land on the file before it, and a diff header that still cannot be read makes the check `unavailable`. On a branch with no merge base the check is `unavailable` under `enforce` instead of passing on HEAD; on a base branch it still measures the uncommitted work, the scope verify states. A long function moved unchanged into another file — removed whole from where it was — is measured where it came from and no longer reported as new.

- **A wrapped acceptance criterion is compared whole.** `criteria-changed` read each criterion on its bullet line only, so a word reworded, or a clause added, on an indented continuation line raised nothing. A criterion is now its bullet plus every following line indented deeper than the bullet — wrapped words, plain sub-steps, a fenced block read whole; tabs count as four columns — up to the next checkbox, a heading or a line at or left of the bullet, whitespace-normalised: re-wrapping or ticking stays silent, CRLF included. An unindented (lazy) continuation line is not read. Criteria are compared as a multiset (removing one of two identical criteria is reported); a changed one is paired with its most similar old one (half its words shared), else listed as `old → (removed)` and `(added) → new`. A `## Spec Change` holding only an HTML comment is no reason, as for `## Policy Change`. The open-criteria count is unchanged.
- **A quality recipe is `present` only when its config really checks.** `bootstrap --scan` no longer reports the ESLint complexity check as present for a `package.json` whose `eslintConfig` is empty, whose rule names appear only elsewhere (in `scripts`), or that does not parse: the rules are read from the parsed `eslintConfig`. In a JSON ESLint config (and `eslintConfig`), a `complexity` or `max-lines-per-function` rule turned off (`"off"`, `0`) does not count; `overrides` are read too; a JS or YAML config, which cannot be read without running it, is still a name match. A leading byte-order mark is ignored and severities are read case-insensitively. ArchUnit counts only as a declared dependency — its `com.tngtech.archunit` coordinate, a Maven property reference naming it, a Gradle version-catalog accessor (`libs.archunit…`) or the coordinate in `gradle/libs.versions.toml` — not any mention of "archunit" in the build file.

- **A base branch has no fork point.** One recorded on `develop`, `main`, the default branch or the configured `baseBranch` no longer scopes `verify` as a story: it is ignored and named on the scope line (`fork point … ignored`) and in `diffBase.forkPointIgnored`. `worktree add` no longer records one when it creates a base branch. `--base` naming HEAD is refused on a branch with commits its base lacks, naming the base to use instead, and a `baseBranch` naming the branch itself gives way to the branch's fork point, the value its config held before, or the nearest shared branch (`diffBase.configIgnored`), so neither hides the branch's commits nor skips the strict bar read at the base. A branch already contained in its base still gets its empty diff.
- **A rename keeps its risk.** A file moved out of a `highRiskPaths` directory (`git mv src/auth/login.js src/login.js`) was scored at its new path only, so the diff read `low` and `failOnContrarySignals` did not arm. The diff risk now reads both sides of every rename, everywhere it is scored (`verify`, `harness preflight`, `status`, autoland's review gate); coverage still measures the moved file at its new path only. A pure move out of a high-risk path now scores high and needs a test or an exemption: the path is behavior (a moved `middleware.ts` no longer runs).
- **A red verify names the test that failed.** The failure lines kept in the evidence (and read back by `report`, `run` and `ship`) did not recognise node:test's spec reporter: its `✖` failure marker was missed and its `✔` passes were read as failures whenever a test name said "fails", so an assertion that dumps an object could fill the 12-line budget alone and leave no test name. A line that names a failing test (`not ok`, `✕ ✖ ✗ ✘`, the spec summary's `test at file:line`) is now kept ahead of the assertion lines, once.
- **`recover scan` says when it did not examine a section.** With no git, or a directory that is not a repository, the text report now says `unavailable — no tracked files` for hotspots, the test map, tree secrets, tracked sensitive files and large files instead of `none`, and `secrets.tree.available` carries the same fact in JSON; the skill writes those dimensions `not examined`. Git C-quoted paths (`caf\303\251.js`) are decoded as UTF-8 bytes, so churn lands on `café.js` and a history trace names a path that exists. A configured secret pattern that does not compile is reported (`secrets.invalid`, named in the text) instead of being dropped while the scan looks clean.
- **A history line that looks like a diff header is content, not a path.** `recover scan` no longer reads an added line starting with `++ ` (git renders it `+++ …`) as a file header: its secret is scanned and the findings after it keep their real path. Short reads no longer truncate a file's line count or the history stream, each tracked code file is measured once instead of twice, and a temp patch directory left by a hard kill is cleared by the next scan.
- **A command substitution is not a credential.** The "Long assigned credential" heuristic no longer reports `password="$(aws secretsmanager get-random-password …)"`, `"${DB_PASSWORD:-…}"`, `"$VAR"` or a backtick substitution: the secret is fetched at run time, it is not written in the file. Only a value that is one whole expansion is exempt (`$2b$10$…` or `${HOME}secret…` still report, and so does a second literal assignment on the same line); heuristic matches only; an exact key format (AWS, GitHub, Stripe…) in the same line is still refused.
- **The guard's secret refusal says what to do with a fixture.** A test that needs a key-shaped string builds it at run time (`"AKIA" + "…"`), the convention the suite already follows, instead of leaving the agent to guess.

### Changed

- **Second reliability benchmark run (2026-11-14, coding-flow arm only, `claude-sonnet-5-5`).** After the prose pass and stories 16-01/16-02: 2/5 first pass (was 3/5) and $3.98 (was $3.36). Three of five plans ended `not ready` on an `Assumption (unconfirmed):` line and `/flow-run` stopped, as 16-01 asks; in a headless run that is a dead end (task 3 never went green). Task 5 no longer settles its ambiguity silently; task 1 recorded its red reproduction before the fix (self-reported: the agent's story file, not a captured verify). Raw runs in `evals/benchmark/runs/2026-11-14/`, write-up in `docs/experiments/reliability-benchmark.md`.
- **A bug fix starts red, in every mode.** `/flow-run`'s negative-evidence rule sat under STRICT while most bug fixes run QUICK/FAST. It is now its own section, *A Bug Fix Starts Red*, read in every mode: reproduce the symptom with a loop that can go red (a test first, otherwise a command) before any hypothesis, see it fail, fix, see the same loop go green. With `redAtBase.command` declared the skill asks for `verify --red-at-base` as well; without it the red output is quoted in `## Result`. A bug that cannot be reproduced stops the story — it is never fixed blind.
- **`/flow-plan` asks in rounds and never settles an ambiguity in silence.** `## Clarify First` asks rounds of at most 4 questions over the decision frontier, each opening with its recommended answer, and looks up what the codebase can answer. A criterion resting on a reading the user did not confirm, where another reading changes behaviour, is confirmed or marked: the story carries a line beginning `Assumption (unconfirmed):`, and the epic stays `not ready` with that line listed under `## Readiness`; accepting the recommendations counts as confirming them; a headless run stops with the question. `/flow-run` does not implement a story with a line beginning `Assumption (unconfirmed):`. Design decision 16 records what was taken from `mattpocock/skills` and what was not. From the 2026-10-17 benchmark, task 5 (story 16-01).
- **`/flow-review` reads the diff against what was asked, not only against the rules.**
  - The contract now includes the request the story came from.
  - A new `[spec]` pass, run before the dimensions, quotes the criterion or request line behind each finding. It reports:
    - criteria that are missing, or only partly met;
    - criteria that look met but behave wrong;
    - visible behavior that nothing asked for;
    - criteria that settled an open question with no recorded confirmation.
  - A mechanical finding names the check that would have caught it: a linter or dependency rule, or a test declared in `validation.quality`. Prose rules are kept for judgement calls.
  - Architecture gains the deletion test and "one adapter is a hypothetical seam".
  - Quality names eight of Fowler's smells, each with its fix, always as a heuristic.
- **The skills and `RULES.md` cost a quarter less context, rules intact.**
  - Skills total 15,070 words → 11,472; `/flow-run` is 3,944 → 2,649.
  - `RULES.md`, which is read on every turn, is 898 → 707 words.
  - What was cut: history, rationale that a Common Rationalizations row already carries, rules repeated across sections, and output templates now given as a list of headings. Descriptions are unchanged, so routing stays at 83.3 %.
- **`/flow-plan` draws only the dependency trees `worktree place` can read.** The example showed a merge (`──┴──`) that the parser refuses, so `/flow-run` stopped at `place` on every epic drawn that way. The skill now lists the accepted shapes: one label per line, a blank line between independent roots, one parent per story, all inside the `## Backbone` section (a tree placed anywhere else is ignored). A story that needs several others is drawn as its own root and names the stories that must land first; `/flow-run` checks they have landed before starting it.
- **`/flow-run` and `/flow-plan` say where `## Status` goes.** It belongs in `tasks.md` or `story.md`, because a `## Status` in `spec.md` is not read. Finished stories used to show up as `planned` for this reason.
- **`/flow-run`'s independent STRICT review is handed the request too, not only the criteria**, matching `/flow-review`'s contract.
- **`/flow-plan`: a throwaway prototype can settle a behavior question.** The prototype is built outside the product tree; only its verdict reaches the story's `## Decisions`.
- **The default `blockedPaths` now includes `.coding-flow/runs/**` and `.coding-flow/ledger.jsonl`.** The CLI writes them through `fs`, which the guard never judges; an agent's Write/Edit or a shell redirect into the proof is now refused. An install whose `harness.json` lists `blockedPaths` explicitly is not rewritten: `doctor` warns (`evidence_writable`) and names the two entries to add. Codex enforces `blockedPaths` through its sandbox, which would also bind `ai-flow verify` itself, so these two entries are left out of the Codex profile: the proof stays writable by an agent on Codex. The guard refuses writes, not deletions.

## [0.14.0] - 2026-10-18

OpenCode parity and honest proof state, found by driving the whole loop live in OpenCode (greenfield and brownfield, two models). A story finished by `/flow-run` is now `verified`, not silently stale behind a written `done`; `init` installs the guard when OpenCode runs inside a Claude Code terminal; `verify` runs a plan that only names the project's own scripts (`npm test`) without asking, so an agent-driven `/flow-run` reaches a proof on its own; and an agent can no longer grant itself `--allow-plan-commands`. Also: `worktree land --dry-run` touches nothing, a story is judged in the worktree that holds its work, and a migration counts as behavior.

**Behaviour changes:** a `plan.md` whose commands are bare calls to `package.json` scripts now runs unattended (anything else is still refused). Story directories (`epics/`, `specs/`, `.specify/`) are outside the freshness token, so a proof captured before this release may read `stale` once — re-verify it.

### Fixed

- **`worktree land --dry-run` is a dry run.** It used to start the real rebase and could leave the story worktree mid-rebase. It now runs land's checks, predicts a conflict without touching anything, and prints the steps it would take. `worktree lock`, `unlock`, `place` and `autoland` refuse `--dry-run` instead of ignoring it and acting.
- **A story whose work is in its worktree is judged there.** From another checkout, `status` reads the story's state from its worktree (not `planned` from the stale copy), `next` reads the proof there and tells you to `cd` to it, and `verify --story` refuses instead of proving the wrong tree. `/flow-review` and `/flow-run` locate the worktree first.
- **`verify` no longer replays a stale proof for an edited untracked file.** The cache key folded in only the *names* of untracked files, so editing a file this story had just created (still uncommitted) answered "already proved". It now hashes their content too (size + mtime above 5 MB, which can only over-invalidate).
- **An agent cannot grant itself `--allow-plan-commands`.** The guard refuses a Bash call that passes `verify ... --allow-plan-commands` (also through `bash -c`) or sets `AI_FLOW_FORCE_TTY`, on every platform; the person runs it from their own terminal. `/flow-review` now says to stop and ask on `REFUSED`, as `/flow-run` already did.
- **A proof no longer goes `stale` when you commit exactly what it proved.** The freshness token ignored untracked files, so `verify` → `git commit` of a story's new files moved the token and flipped the story to `stale` (and `review` to stale) with no code change. Untracked, non-ignored files (outside `.coding-flow/`) are now part of the snapshot: creating or editing one moves the token, committing it does not.
- **`## Stories` lines agents actually write now resolve** (an ordinal prefix like `- 01 — story-01-01-x/ — …`, the name in backticks): a leading ordinal, backticks and a trailing slash no longer make `worktree place` answer "story is not listed".
- **`uninstall` removes `.coding-flow/active-story.json`** (left by `worktree lock`), so no empty-looking `.coding-flow/` stays behind.
- **A migration is behavior.** A branch adding only `ALTER TABLE users DROP COLUMN email;` used to verify green at `not-required` ("docs, story, or lockfile only"): `**/migrations/**` and `**/*.sql` are in both `highRiskPaths` and the default `nonBehaviorGlobs`, and non-behavior won. A file matching one of those migration globs and any `highRiskPaths` pattern (the default ones or a project's own, such as `db/migrations/**`) is now behavior, so it needs a changed test or a declared exemption (prose, even in `migrations/`, stays excluded). Only migrations change: config or generated code under `auth/` or `payments/` is still not asked for a test, and a `.sql` matching no high-risk path stays non-behavior. The `not-required` reason lists the excluded files; a failing gate names the behavior files. Other migration layouts (`src/migration/`, `Migrations/`, `alembic/versions/`) are not high-risk paths yet.
- **`init` from OpenCode launched in a Claude Code terminal (or the reverse) installs for the right agent.** With both `CLAUDECODE=1` and `OPENCODE=1` set, `init` used to answer "Platform not recognized" and install no guard. It now walks its own parent processes: whichever of `OPENCODE_PID` / `CLAUDE_PID` is nearer is the agent that ran it. Without both ids it still refuses to guess.
- **`verify` runs a `plan.md` that only names the project's own scripts.** `npm test`, `pnpm run lint` (bare, the script present in `package.json`) are no longer refused when nobody is watching: the package.json fallback already ran exactly those unattended, so refusing them only blocked every agent-driven `/flow-run`. Any other command, extra arguments or `&&` is still refused. `/flow-plan` now writes commands that way when the project has the script.
- **Finishing a story no longer stales its own proof.** `/flow-run` writes the story's `## Result` and `## Status: done` right after the green verify, and that edit moved the freshness token: every finished story was stale the moment it was done (hidden only because a written `done` was displayed over it). Story directories (`epics/`, `specs/`, `.specify/`) are now outside the token, like `.coding-flow/`. The verify cache keys on the story text instead, so a changed criterion or `## Test Exemption` still re-runs. One-off: a proof captured before this release may read stale once; re-verify it.
- **`status` no longer repeats a written `done` silently over a proof that contradicts it.** The written status still wins (human authority), but the line now says `(written; last verify failed)`, `(written; proof is stale)` or `(written; no verify captured)`.
- **`next` no longer sends a `done` story whose green proof is stale to `ship`.** It asks for a re-verify ("the code moved since its last green verify") instead of "proven and has unshipped work".
- **A `.gitignore` that `worktree lock` creates also ignores `.env` and `.env.*`**, so the tool's own file no longer trips the next `harness check` ("does not explicitly ignore .env"). An existing `.gitignore` is still only appended the lock line.
- **A re-run `init`/`upgrade` that changes nothing leaves `.coding-flow/manifest.json` untouched** (it used to bump `updatedAt` and dirty a tracked file).

## [0.13.0] - 2026-10-18

Core first: the guard and `verify` stand on their own without stories (story-less verify keeps the coverage gate and diff risk, a test pins the core/layer boundary, the docs lead with the minimal install). `--help` never acts, and a minimal install stays minimal: **a plain `init` no longer promotes a minimal install** (`init --full` does). Also the hardening of epics 05–11: guard, proof scope, evidence levels, ship safety, the real-host smoke test and the first benchmark run. 0.12.1 was never published to npm; its fix ships here.

### Added

- **`report` counts story-less verify runs apart from story runs** (story 12-01): `activity.verifyStoryRuns` / `activity.verifyStorylessRuns` in `--json`, and a "Verify scope" line in the Markdown. Runs with no story (a core-only install's proofs, and `worktree land`'s re-verifies) are no longer mixed in with story proofs.
- **`--help` never acts; a minimal install stays minimal** (story 12-02). `ai-flow <command> --help` / `-h` (any command or subcommand) prints that command's usage from the same table as `help --all` and exits 0 before any file, git or network operation. `init` on a project recorded as `minimal` now keeps it minimal (`Install: minimal (kept)`); `init --full` is the only way to promote, lists what it adds and honours `--dry-run`. `init`, `upgrade` and `uninstall` reject an unknown flag (`--hlep`) instead of ignoring it. An explicit `init --target <platform>` on a minimal install still wires that platform (its skills, sandbox) but never adds the workflow layer or changes the recorded install. **Behaviour change:** a plain `init` no longer promotes a minimal install.
- **Core/layer boundary is a test** (story 12-03). `test/layering.test.js` classifies every module under `bin/lib/` as core or layer, fails with the offending chain (`coverage-gate → story`) when a core module requires a layer module directly or transitively, and fails with "classify this module as core or layer" for a new unlisted file. The first run forced one fix: `harness.js` no longer requires `speckit.js`; `ai-flow.js` registers it (`registerStoryLocator`). `story` and `detect` are core (pure leaf readers); `doctor` is a layer until its install diagnostics are split from its core checks.
- **Reliability benchmark, first run** (story 11-03). Ten headless sessions (five tasks, both arms, `claude-sonnet-5-5`, N=1): Coding Flow 3/5 first-pass against 4/5 for the agent alone, at ~3.5× the cost. The hypothesis is not supported by this run; the losing arm, the deviations and the limits are in `docs/experiments/reliability-benchmark.md`, and the raw runs are committed in `evals/benchmark/runs/2026-10-17/`. The results table is generated by `node evals/benchmark/run.js summarize <runs-dir>`, and a test fails if the document's copy stops matching the raw runs.
- **`scripts/smoke-hosts.sh`** (story 11-02): asks each installed host (Claude Code, OpenCode 1.x/2.x) to write `.env` in a throwaway project and HOME, and prints host × case → refused / WRITTEN / inconclusive / skipped / ERROR; exits 1 on any WRITTEN, 2 when a throwaway project cannot be installed, 3 when nothing was proven (a case inconclusive, or every host skipped) — only 0 is a pass. A case is `refused` only when the denial log names `.env` as its path. An `inconclusive` case prints the host's last output lines (no credentials, rate limit) before the temp dir goes. Hosts never read the global config (a globally installed guard would answer for the project). `SMOKE_BREAK=1` (guard unwired) and `SMOKE_BREAK=v1` (1.x-only OpenCode plugin) self-check that a broken guard is caught. Part of the release checklist in `docs/contributing.md`.
- **README: what the guard does not see** (story 05-05). One short section lists what stays out of reach (scripts and compiled programs, computed paths, downloads, TOCTOU, writes by validation tools, nested-project policy quirks) and the answer when the boundary must hold: `mode: strict` plus OS-level isolation. Every case from the guard measurement is now one row of `test/guard-adversarial.test.js`, and each documented limit fails the suite if the README stops describing it.
- **`npm run release`** (this repository): after the maintainer's own `npm publish`, tags `vx.y.z`,
  pushes it and creates the GitHub release from the CHANGELOG section. Idempotent, `--dry-run`
  prints the plan, never publishes. `doctor` warns here when the current version has no tag.

### Changed

- **A verify with nothing to judge says so** (story 12-01): with or without a story, an empty diff's coverage reads `not-required — no change to evaluate (...)` instead of "no diff visible …". Story-less verify already ran the coverage gate and diff risk on the branch's own diff; a new test file (`test/storyless-verify.test.js`) now pins that on a repo with no `epics/`: an auth file without a test fails, a test lifts it to `evidence`, a fresh lcov to `verified`, a green proof is reused until the branch or its base moves, and a run without `--story` never attributes itself to a story.
- **README and QUICKSTART lead with the core** (story 12-04). README opens with **Core** (what `init --minimal` installs and guarantees, linking *What the guard does not see*) then **Optional layers** (skills, stories/epics, worktrees, review evidence, `ship`/auto-merge — what each adds, costs, and how to enable it). QUICKSTART's first path is the five-command minimal install; the full workflow comes second. `docs/design-decisions.md` entry 12 records the boundary and leaves "should plain `init` default to minimal?" open for the maintainer.
- **CI runs on Windows and macOS.** The test workflow adds `windows-latest` and `macos-latest`
  (Node 22) next to the Ubuntu × Node 18/20/22 matrix, and configures git (identity,
  `core.autocrlf=false`) before checkout. Tests that need a POSIX shell are skipped on
  Windows with a stated reason.
- **`harness.js` split by responsibility** (story 11-01, internal). 3 233 lines become
  `harness-config`, `security-policy`, `diff-scope`, `risk`, `validation-run`,
  `coverage-gate`, `evidence` and `harness-report`; `harness.js` keeps the command entry
  points (556 lines) and its exports. No behaviour change. The guard no longer loads
  `harness.js`: 6 modules per tool call instead of 12.

### Fixed

- **`verify` replayed a stale proof when a file was intent-to-add.** With a `git add -N` entry, `git stash create` refuses the tree, and the tree token fell back to `HEAD`'s, so every uncommitted change was invisible to the cache and `verify` answered "already proved" after an edit. The token now snapshots through a throwaway copy of the index in that case (the real index is untouched). A proof taken in such a tree before this fix should be re-run with `--no-cache`.
- **A story-less `verify` replayed `worktree land`'s re-verify as a full proof** (story 12-01). Both record no story, and the re-verify skips the coverage gate, so after a land, `ai-flow verify` on the epic branch answered "already proved" with no gate behind it. A proof whose coverage was skipped is no longer replayed; such evidence now carries `coverage.skipped: true`.
- **`status` no longer reads a single-file story's description as progress** (story 11-04). A fresh `story.md` with no `## Status` and no `## Result` stays `planned` instead of `in-progress`; the text before its first `##` heading is ignored. Split stories (`tasks.md`) are unchanged.
- **Guard on Windows: a link made into a linked directory is refused.** `ln -s ../../.env a/`, with `a` a link to a directory, was allowed on Windows: the path the guard resolved itself (`D:\a\...\.env`) went back through its shell-word reader, which drops backslashes like the shell does. Paths the guard builds now enter it with forward slashes.
- **`mode: strict` in the OpenCode fallback stops at the repository** (story 05-04 review). With the guard unable to run, the plugin no longer reads a strict `harness.json` from a folder above the repository (the guard itself never did), so both agree on the posture `doctor` prints.
- **`mode: strict` holds in more places** (story 05-04 review). The OpenCode plugin reads every enclosing `harness.json`, so strict still refuses when OpenCode starts in a subdirectory and the guard cannot run; that same path no longer refuses a write repairing `harness.json`; a guard crash in strict is refused against the project's policy, not only the start directory's. `doctor` says when `harness.json` could not be read instead of reporting `standard` as if chosen. A project that already had `mode: strict` (until now only stricter harness checks) also gets the guard refusals. README: protect `harness.json` with `blockedPaths` for a boundary the agent cannot lower.
- **Worktree commands on macOS and Windows.** `worktree place`, `lock`, `land` and `status` compared
  a project path with the path git reports, which differ when the project is reached through a
  symlink (`/var` → `/private/var`) or a Windows short name (`RUNNER~1`): placement refused with
  "project root is inside git repo", and `--story` paths were rejected. Paths are now compared by
  real path. `autoland` also leaves the worktree it removes (Windows cannot delete the current
  directory). On Windows the removal is retried briefly, best-effort: the landed directory can
  still stay locked (open, logged in `docs/DOGFOODING.md`).
- **Guard: an OpenCode guard that gives no decision is no longer silent** (story 05-02 review). When
  the plugin fell back to spawning the guard and the guard exited with neither 0 nor 2 (a crash, a
  signal, an offline `npx` that could not fetch the package), the write went through with no stderr
  line and no log entry. It is now reported as "the guard gave no decision (exit N); this write was
  NOT checked" and logged to `guard-unchecked.jsonl`. An unchecked call caused by a non-string path
  (a number, an array) is now logged too, and the plugin's own fallback log is bounded like the
  guard's.
- **Guard: a Bash call with no `command`, and a hook input that names no tool, are unchecked**
  (story 05-02 review). `{"tool_name":"Bash","tool_input":{}}` (or a renamed `cmd` field) and `{}`
  were allowed with no log line: a renamed field would have left every shell write unguarded in
  silence. Only an explicit empty command is still allowed.
- **`doctor` no longer warns on shell commands too dynamic to read** (story 05-02 review). A
  write target built from `$VAR`, a `cd "$DIR"`, a heredoc-fed interpreter or a git pathspec file
  are everyday use (about 100 a day on this repository): `report` still counts them, `doctor` warns
  only when the guard itself could not do its job (an error, an unknown tool, a guard that could not
  run). In OpenCode, MCP tools are named `<server>_<tool>`, not `mcp__…`: one carrying a path is
  logged as unchecked like any unknown tool (the earlier note said they were exempt). A command that
  mixes both (`> "$X"; > loop/x`) is reported under the real failure, so the shell limit no longer
  hides it from `doctor`, and the `doctor` warning names its most frequent reason.

### Fixed

- **Guard: a nested project keeps its own `.env`, and a pinned git no longer hangs the guard** (story 05-01 review). Once the root climbed to the outer project, a nested project's own `.env` was judged as `proj/.env`, which the root-anchored `.env` pattern does not match, so it was allowed. A write is now checked against every root it answers to: the governing (outermost) `.coding-flow/`, the nearest `.coding-flow/` and the nearest git toplevel, each with its own policy; a hit on any refuses, and a nested `mode: "strict"` applies too. With `GIT_DIR` and `GIT_WORK_TREE` set (vcsh, yadm, a session started from a git hook), git answered the same toplevel from every directory and the climb looped forever, hanging the Claude hook and freezing the OpenCode host; it now climbs only to a strict ancestor.
- **Guard: a session inside a nested repo keeps the project policy** (story 05-01 review). From a cwd inside a submodule or a vendored repo (`vendor/lib` with its own `.git`), the nested repo was taken as the project root: the project's `.coding-flow/` was never found and `../../.env` (or its absolute path) was allowed. The `.coding-flow/` search now climbs to the outermost enclosing git repository. A git that refuses the repository (`safe.directory`, "dubious ownership" on mounted volumes) now makes the decision `unchecked` instead of an `allow` judged without the repository bound; in `mode: "strict"` that is a refusal until `safe.directory` is set.
- **Guard: a one-operand `ln` writes the link it makes** (story 05-01 review). `ln -sf /tmp/x/.env` makes `./.env` in the current directory and replaced a protected `.env` with a link (or a hard link with `ln -f`); only its source was checked. The link's name is now checked as a write, like `ln -sf /tmp/x/.env .` already was.
- **Guard: a link made into a directory created in the same command** (story 05-01 review). `mkdir -p x/y && ln -s ../../.env x/y` put the link at `x/y/.env -> <root>/.env`, but `x/y` did not exist yet when the guard read the command, so the link was read from `x` and allowed. Without `-T`, the link is now read from both the destination and its parent. A denial's `(via …)` now shows the path as it was given (`../../.env`), not its reading from the project root.
- **Guard: a link made into a directory, and `..` from a linked cwd** (story 05-01 review). `ln -s ../../.env x/y/`, `ln -s ../../.env x/y` (an existing directory) and `ln -s -t x/y ../../.env` put the link inside `x/y`, so its `..` is read from there and reaches `<root>/.env`; it used to be read from `x` and judged outside the project. From a cwd reached through a symlink (`<root>/a`, `a -> sub/deep`), a relative target is also resolved from the real cwd, as the kernel does: `../../.env` is `<root>/.env`.
- **Guard: a link under a linked directory is read from its real directory** (story 05-01 review). Under `a -> sub/deep`, `ln -s ../../.env a/x` and a write to a dangling `a/x -> ../../.env` reach `<root>/.env` and are refused; `..` used to be collapsed lexically and judged them outside the project. A git lookup that times out now makes the decision `unchecked` instead of an `allow` judged without the repository bound.
- **Guard: the project root stays inside the repository** (story 05-01 review). From a cwd reached through a symlink, or on Windows (git prints `C:/…`), the search for `.coding-flow/` climbed past the git toplevel and an outer `.coding-flow/` became the root, so `.env` was judged as `proj/.env` and allowed. The bound is now checked on real paths. Also: the secret-scan allowlist applies only when every name a target resolves to is allowlisted (`docs/notes.md -> ../src/app.js` is scanned like `src/`), and a timed-out git lookup is retried instead of memoised as "no repository" for the life of the OpenCode plugin.
- **Guard: more inline-code and `sed -i` spellings, piped programs** (story 05-03 review). `node -pe`, `perl -E` and `deno eval --ext=ts …` were allowed whatever their code wrote; they are now read like `node -e`. `sed -i -es/a/b/ .env` and `sed --expression=… -i .env` dropped the file as if it were the script, and are now refused. A shell or interpreter reading its program from a pipe (`curl … | sh`, `cat <<EOF | bash`) is `unchecked` instead of allowed, like the heredoc form. `env -C`, unlisted wrappers (`stdbuf`, `busybox`), `perl -0pi` and directory-content copies (`cp -r src/. .`) stay unread (known limits).
- **Guard: more ways a shell is handed its program** (story 05-03 review). `curl … | sh -s x` and `| bash -s -- foo` (arguments after `-s`), `… |& sh` (read as a background job before) and `bash <(curl …)` were allowed; they are now `unchecked` like `curl … | sh`. With `mode: strict`, an `unchecked` command is refused, so piped installers (`curl … | bash`) and `… | python3 -` are now refused there: run the downloaded script as a file instead.
- **Guard: `ed`, `ex`, `patch` FILE are writes** (story 05-03 review). `patch` without a FILE (paths read from the diff) and `find -exec` stay unread (known limits).
- **Guard: quote-spliced and glob targets** (story 05-03 review). `echo A > .e""nv`, `.e''nv` and `.e\nv` are the file the shell opens and are judged as `.env`; an unquoted glob or brace list in a write target (`cp x .e*`, `> .en{v,}`) is `unchecked` instead of allowed.
- **Guard: spliced redirection targets, `-t` clusters, `sponge`** (story 05-03 review). `echo A > '.e'nv` is read as one word and judged as `.env`; `cp -rt DIR`, `mv -ft DIR` and `install -Dt DIR` name their destination directory like `-t`; `sponge FILE` is a write; a backslash-newline inside a target is joined first.
- **Guard: directory destinations and download targets** (story 05-03 review). `mv /tmp/x/.env .`, `cp -t . …` and `install … .` are judged as `DIR/<source name>`; `curl -o` and `wget -O` are write targets; `tee out < .env` no longer counts the input as a write. `tar -x`, `unzip` and `curl -O` stay unread (known limits).

### Added

- **`mode: strict` fails closed** (story 05-04). With `"mode": "strict"` in `harness.json`, a call the guard could not check is refused with "not checked, refused in strict mode: …" — by the Claude hook (exit 2) and by the OpenCode plugin (throw), including when the plugin can neither load the guard nor spawn it. `standard` is unchanged; an unreadable `harness.json` is `standard`; a write to `harness.json` itself is never refused for strictness alone. `ai-flow doctor` prints `guard: strict (unchecked writes are refused)` or `guard: standard (unchecked writes are allowed and logged)`.

### Fixed

- **Guard: three silent allows closed** (story 05-03 review). `sudo -u root tee .env`, `nice -n 5 …` and `timeout 5 …` no longer read the option's value as the verb; a mode inside an inline literal (`perl -e 'open(F,">.env")'`) is stripped before matching; an interpreter or shell fed by a heredoc (`python3 - <<EOF`) is `unchecked` instead of allowed.
- **Guard: `cd` through a symlink** (story 05-03 review). `cd lnk && echo > ../../.env` was judged on the lexical `..` while the shell resolves it physically, so a protected write slipped through; the directory is now the real one (also for `git -C`). `sed --in-place`, `perl -pi`, `awk -i inplace` and `truncate` are write targets too, and a bare `open()` mode (`'w'`) in inline code is no longer read as a path.
- **Guard: `cd x || exit; echo > ../.env`** was judged against the old directory (the `||` branch's directory leaked to the commands after it), and `bash -c "…"` / `sh -c '…'` scripts were not read. Both are now followed, as is `eval "…"`, and an escaped quote inside a `-c` script (`bash -c "echo \"x\" > .env"`) no longer hides the write.
- **The guard follows the shell.** A Bash command is walked segment by segment with
  the working directory it will really run in: `cd`/`pushd` (and `( … )`, which
  restores it) move where a later `> ../.env` lands; a `cd` it cannot follow
  (`cd "$DIR"`, `cd -`, `popd`) makes later relative targets `unchecked`. Also refused:
  `ln` with a protected source, `git checkout <ref> -- <path>` and `git restore <path>`
  onto a protected file, and `python -c` / `node -e` / `perl -e` / `ruby -e` / `deno eval`
  whose inline code names a protected path. A write target built from `$VAR`, `$(…)` or
  backticks is `unchecked`. Literals only: `'.e'+'nv'` and scripts are still out of reach.
- **Shell redirections the guard missed.** `echo a>.env` (no spaces), `>|`, `&>` and `>& file` are now caught, and a `cd` after `then`/`do`/`else`/`{` is followed.
- **"The guard did not look" is no longer "allowed".** A call the guard cannot judge —
  unparseable input, an internal error, an unknown tool carrying a path, a write with
  no readable target, a path that cannot be resolved, an unreadable `harness.json`, and in OpenCode an unreadable
  write/patch or a guard that could not run — is `unchecked`: still let through, but
  logged to `.coding-flow/guard-unchecked.jsonl`, counted by `ai-flow report`, and
  warned about by `ai-flow doctor` for 7 days. Claude-style `mcp__*` tools and the `Artifact*` tools are
  not counted as unknown write tools; a path outside the project is logged as
  `(outside project)` (in `denials.jsonl` too, instead of a `../` chain); a spawned guard prints its "NOT checked" line on stderr.
- **The guard judges the file a write reaches, not the string it was given.** The
  project root is the outermost `.coding-flow/` within the git toplevel (else the toplevel), not the
  hook cwd; each target is checked by its lexical and its real path (symlinks,
  nearest existing parent for new files); a path outside the root is matched
  against the primary checkout (a story worktree's `.env` link) and `$HOME`
  (`.ssh/**`); `~`, `$HOME` and `${HOME}` expand in shell targets; `.ENV` is
  `.env` on case-insensitive platforms. A denial through a link names both
  (`… (via alias)`).

### Changed

- The `flow-run` and `flow-review` skills tell the agent to settle acceptance criteria
  (`[x]` / `[~]`) and name deleted tests in a `## Test Exemption` before verifying in a
  strict project.

### Added

- **Contrary signals can fail a strict run.** In `mode: strict` (or on a high-risk
  story with `harness.json` `failOnContrarySignals: true`) a deleted test file and
  an acceptance criterion still open make `verify` report `NOT PROVEN`, unless a
  `## Test Exemption` names the deleted file, or the criterion is marked `[~]` /
  listed under `## Deferred Criteria`. Removed assertions stay a warning. Elsewhere
  the verdict is unchanged but the summary reads `passed, with warnings (3 deleted
  test files, 5 open criteria)` and `status --json` exposes
  `warnings: { deletedTests, openCriteria }`. A renamed test is not a deleted one
  (`--find-renames`), and editing the policy re-runs an earlier proof.

- **The coverage rung can gate `ok`.** `harness.json` `coverageFloor`
  (`{ high, medium, low }`, each `verified | evidence | exempted | not-required`)
  sets the rung a risk level must reach. Defaults keep `standard` as it was
  (`evidence` on high/medium) and require `verified` on high risk in `strict`.
  A run below its floor reports `NOT PROVEN`, keeps the rung it reached as `coverage.tier`, and carries `coverage.floor`
  (`{ required, reached }`) and how to climb (emit a coverage report, or write an
  exemption, which satisfies any floor). `status --json` exposes `coverageTier`
  and `audit` counts verify runs per rung.

- **A proof knows the policy it was made under.** Every verify / check / evidence JSON
  carries `policyFingerprint` (sha1 of the canonical effective `harness.json`, the
  `validation` block, `baseBranch` and the coding-flow major.minor). `verify` no longer
  answers "already proved" after the policy changed; `status` shows such a story as
  `stale (policy changed)` (`staleReason` in `--json`), and `audit --check`, `worktree land`
  and auto-land treat it as stale. Evidence from before the field is never reused for the
  cache but is not flipped to stale.

- **A review "pass" that holds.** `ai-flow review capture --verdict pass` with an open P0
  or P1 is refused (exit 1, nothing written) unless `--accept "<reason>"` is given; the
  reason is stored as `acceptedRisk`. `status` shows `review: pass (self)` on a STRICT
  story reviewed only by its author (`--json` exposes `reviewer`), and `audit` counts
  reviews by reviewer and lists passes with accepted P0/P1, and older ones recorded
  with an open P1 (`pre-0.13`). Existing review files are read as written.

- **Commands from `plan.md` need a human.** `verify` refuses to run commands an agent
  wrote into a story's `plan.md` when nobody is watching (no TTY, `CI=true`,
  `run`, `worktree land`): the evidence says `refused`, nothing executes, and
  `--allow-plan-commands` is the explicit way through. In a terminal they run after
  a notice naming their source; config commands are unchanged. `--clean-env` drops
  credential-looking variables (`SECRET`, `TOKEN`, `API_KEY`…) from the commands'
  environment and records their names, never their values. Evidence now carries
  `unattended`. A refusal is not recorded as a verify (it never turns a verified story
  into a blocked one) and `run` reports it as skipped; `--clean-env` never replays a
  cached proof; any non-empty `CI` other than `0`/`false` counts as unattended; `AI_FLOW_FORCE_TTY` is honoured under `NODE_ENV=test` only (the flow-run skill forbids agents from using it). `run` prints the plan.md notice in a terminal too.
- **`ship` commits the story, not the whole tree.** In a shared checkout the
  automatic commit takes the story's directory, dirty files the branch already
  touched since its base, new files beside those, and the story's run files; the
  rest is listed as `Left out of the commit` and stays dirty. `--all` restores
  the old `git add -A`; a story worktree and a branch with no linked story keep
  committing everything. `--dry-run` prints the include/exclude lists, and the
  secret scan now reads only the files being committed.
- **The command time limit is configurable.** `validation.timeoutMs` in
  `config.json` replaces the fixed 600 s, and an entry of `validation.commands` /
  `quality` may be `{ "command": "...", "timeoutMs": 1200000 }` (strings still
  work). A timed-out command prints `timeout after 600 s (validation.timeoutMs)`,
  the limit is part of the commands fingerprint (a different limit is a different
  proof), and `land` sizes its lock for the raised limits.
- **Cache replays are recorded.** Each validation command's result carries
  `cache` (`full` / `partial` / `none` / `unknown`), read from the whole output
  of turbo (`Cached: N cached, M total`, `>>> FULL TURBO`) and nx (cache-read
  lines) with ANSI codes stripped. `verify` prints `replayed from cache: 12/12
  tasks` and the PR evidence table marks the command. Opt in with `freshTestsFor:
  ["high"]` in `harness.json`: at those risk levels a full replay is not proof
  and the verify fails with advice; `validation.freshCommands` in `config.json`
  run instead of `validation.commands` there (e.g. `npm run test -- --force`); `quality` commands (lint, format) are never refused for replaying.
- **Monorepo coverage: every package's report is read.** `coverageReports` entries
  may be globs (`apps/*/coverage/lcov.info`); in a workspace (`workspaces` in
  `package.json`, or `pnpm-workspace.yaml`) the defaults also include
  `*/*/coverage/lcov.info` and `*/*/coverage/coverage-final.json`. All fresh
  reports are loaded and merged (max hits), each resolved against its own package
  root, so Jest's package-relative `SF:` paths map to the right repo file. A stale
  report in one package no longer discards the others. A changed file outside every
  report's package is *unmeasured*, not uncovered: it falls back to "a test file
  changed in its package", the run's rung is the weakest part (`evidence`), and
  the evidence lists `coverage.unmeasured` and `coverage.patch.report.reports`.

### Fixed

- This repository's own guard no longer hard-codes the maintainer's home path: run from the coding-flow checkout, `init`/`upgrade` write the OpenCode plugin's binary relative to the plugin file and the Claude hook through `$CLAUDE_PROJECT_DIR`, so a guard change is live in every clone. Other projects are unchanged.
- OpenCode guard: the generated plugin now also exports the OpenCode 2.x entry (`default.setup`) and reads V2 argument names (`path`, `shell`, `patch`), so `.env` writes are refused on 2.x as on 1.x. Run `ai-flow upgrade` to regenerate it.
- `doctor` reads `opencode --version` and fails with "the guard is not loaded on OpenCode 2" when the project or global guard plugin predates the 2.x entry (run `ai-flow upgrade` / `upgrade --global`). On 1.x it stays the stale warning; without `opencode` on PATH it adds one note and never fails (a binary that exits non-zero or prints its version on stderr still counts as found).

- **Coverage, risk and weakening are measured on the story's own diff.** Every
  diff-based signal compared against `origin/HEAD`/`main`, so a story forked from
  an epic branch inherited the whole epic's files, tests and migrations (on a real
  project: 508 changed files for one story, and a `high` risk from other stories'
  migrations). One `resolveDiffBase` now picks the base, in order: `--base <ref>`,
  `config.json` `baseBranch`, the fork point `worktree add` records in
  `branch.<name>.codingFlowBase`, the nearest of the epic branch / `develop` /
  the default branch, then the default branch. The evidence records
  `diffBase: { ref, mergeBase, source, scope }`, and a proof made against another
  base is not reused. `verify` and `harness check` accept `--base`. `next` measures
  "unshipped work" from the same base, and a configured `baseBranch` that does not
  resolve is recorded as `configUnresolved` instead of being dropped silently.

- **The tool's own run files and generated code are not "changes".** `.coding-flow/**`
  is always left out of the changed-file sets that feed coverage, risk, test-weakening
  and deleted-test detection, and `harness.json` gains `ignoredPaths` (globs, default
  `[]`) for the project's generated output (`apps/api/generated/**`, `**/openapi.json`).
  The guard (`blockedPaths`) and secret scanning do not read it. `doctor` suggests
  `ignoredPaths` when the last verify counted more than 20 files under a `generated/`,
  `__generated__/` or `gen/` directory.

- **The scope of a verdict is shown.** `verify` prints `Scope: story — diff against
  feature/EPIC-32-geo (fork point), 12 files`, the PR evidence block carries the same
  line, and `status` adds `coverage verified (epic scope)` next to a story whose last
  proof was not measured on its own diff. `doctor` warns when a remote exists but
  `refs/remotes/origin/HEAD` does not (the default base was then a guessed `main`):
  run `git remote set-head origin -a`.

## [0.12.1] - 2026-10-16

Never published to npm (no tag); this fix first ships in 0.13.0.

### Fixed

- **`/flow-*` shows up in OpenCode's `/` menu.** OpenCode's TUI leaves skills out
  of its `/` autocomplete (they are only under `/skills`), so a user with only
  OpenCode typed `/flow` and saw "No matching items". Each skill now also gets a
  short command of the same name — `.opencode/commands/flow-*.md`, or
  `~/.config/opencode/commands/` for `init --global` — that hands over to the skill.
  It is written even when the skills come from `.claude/skills/`. The command does
  not copy the skill text, which OpenCode would expand (`` !`…` `` runs a shell
  command, `@path` attaches a file). `doctor` reports a missing one, `upgrade`
  restores it, `uninstall` removes it. Checked in the OpenCode 1.19 TUI: `/flow`
  lists the seven, and `/flow-setup` loads its skill and installs the project.
- **`doctor` says when the install for every project is behind.** An OpenCode
  install made with `init --global` lives outside the repo, so nothing reported a
  stale one: a 0.12.0 global install has no `commands/` and shows no `/flow-*`.
  `doctor` in an OpenCode project now warns and names the fix
  (`ai-flow upgrade --global`, then restart OpenCode); `/flow-setup` treats that
  warning as not done. Only an older global install is flagged, never a newer one.
- A worktree lock test measured its wait on the wall clock, which steps backwards
  on WSL2; it now checks that `land` returned after the holder let go.

## [0.12.0] - 2026-10-16

OpenCode becomes a first-class host: skills instead of commands, a write guard on
by default that runs inside OpenCode, and one skill set shared with Claude Code in
the same repo.

### Added

- **OpenCode gets skills, not commands.** `init --target opencode` writes the 7
  `flow-*` skills to `.opencode/skills/<name>/SKILL.md`. OpenCode makes every skill
  a slash command too, so `/flow-run` still works, and the model can now pick a
  skill up from its description as Claude Code does. Checked on OpenCode 1.19.
- **Claude Code and OpenCode in one repo share one skill set.** OpenCode also reads
  `.claude/skills/`; when the Claude skills are there, no second copy is written
  (two copies make OpenCode warn and keep one) and an existing one is retired.
  `doctor` warns when both are present.
- **OpenCode, once for every project.** `ai-flow init --global --target opencode`
  writes the 7 skills to `~/.config/opencode/skills/` (or `$XDG_CONFIG_HOME`) and
  the guard plugin beside them. `upgrade --global` refreshes, `uninstall --global`
  removes only what is still ours. A global skill runs in a repo with no install,
  and the global plugin refuses a `.env` write in one.
- **OpenCode is detected from `OPENCODE=1`**, so `/flow-setup` run inside OpenCode
  installs for OpenCode without `--target`. With both `CLAUDECODE=1` and
  `OPENCODE=1` set (one agent launched from the other) neither is trusted.
- **OpenCode installs get the write guard by default.** `init --target opencode`
  and `init --global` wire the guard plugin without an extra flag (`--opencode` /
  `--guard` are still accepted); `--no-guard` opts out and says so. OpenCode's
  `tool.execute.before` refuses a call on a throw, subagents included, so it is a
  verified mechanism. The plugin covers `write`, `edit`, `bash` and `apply_patch`
  (every file of a patch, moves included). `doctor` errors when a project uses
  OpenCode without the plugin, and `report` records `enforcementTier: plugin`.
- **`RULES.md` reaches OpenCode.** OpenCode does not expand `CLAUDE.md`'s
  `@RULES.md`, so `init`/`upgrade` add `"instructions": ["RULES.md"]` to
  `opencode.json` (merged, never overwriting; a config with comments is left alone
  and named). `doctor` warns when it is missing.
- **A guard refusal tells the agent not to route around it.** The reason now ends
  with "Do not retry this under another name, path or tool…": a model refused on
  `.env` had written `env` instead. The denial log keeps the bare reason.
- **This repository can be developed from OpenCode**: `AGENTS.md` holds the
  contributor rules (`CLAUDE.md` imports it) and the OpenCode guard is wired.

### Fixed

- **The OpenCode guard no longer needs `node` on `PATH`.** It runs in OpenCode's
  own (Bun) process; with no `node` it used to fail open silently. When it cannot
  run at all it now says on stderr that the write was not checked.
- **`/flow-setup` installs the version it ships with.** It ran `npx` unpinned,
  which fetched whatever npm had (an older release with no OpenCode detection),
  installed `unrecognized` with no guard, and reported success. It now prefers
  `ai-flow` on `PATH`, runs a pinned `npx` otherwise, re-runs with `--target` on
  "Platform not recognized", and counts a platform or guard warning from `doctor`
  as not done.
- **The project copy of the Claude skills pins `npx` too** (`.claude/skills/`, which
  OpenCode also reads). In a real `/flow-run` in OpenCode the agent ran the bare
  `npx` from it and got an older `verify` than the project's. An unpinned copy from
  an earlier release is refreshed by `upgrade`.
- **`uninstall` takes everything back**: the Codex and OpenCode skills and
  commands, `config.json`, `denials.jsonl`, the Claude hook entry, the Codex
  sandbox profile, the OpenCode plugin and the `RULES.md` entry in `opencode.json`
  — keeping the user's own settings in those files. It used to leave every guard
  behind, refusing writes in a project that no longer had Coding Flow.
- **`upgrade` keeps a `--minimal` install minimal.** It used to lay down
  `RULES.md`, `docs/`, `examples/`, `epics/` and the npm scripts on the first run.
- **`init` keeps every recorded platform in step**, including the primary one, so
  adding Claude Code to an OpenCode project retires the duplicate skills at once
  rather than at the next `upgrade`. A platform-only add no longer runs the
  brownfield scan.
- **No `package.json` in a project of another ecosystem.** With a
  `pyproject.toml`, `go.mod`, `Cargo.toml`, `Gemfile`… `init` no longer creates one
  just to hold the `flow:*` scripts, and says why.
- **Evidence time never goes backwards.** On WSL2 the wall clock steps back every
  few seconds; a newer red run could sort before an older green one and be ignored.
  Evidence files now take `max(now, newest + 1 ms)`.
- **Codex: an untrusted project is named as the cause.** Codex ignores a project's
  `.codex/config.toml` until it is trusted; `doctor` now says so and how to fix it
  instead of reporting a generic failed sandbox probe.
- **OpenCode skill descriptions are quoted** in the frontmatter: two contained
  `: `, which a strict YAML parser rejects.
- **`COMMANDS.md` said `undefined ship`/`undefined status`** (since 0.6.0): a renamed
  export. Every install was affected.
- **Adding a platform to a `--minimal` install no longer promotes it to full** (no
  `RULES.md`, `docs/`, `examples/`, `package.json` appear, `doctor` stays satisfied).
- **A second `init` for another agent no longer calls our files the user's.** It
  listed every template it had installed itself, byte for byte, as "Kept … (yours,
  not overwritten)"; only files that differ are listed now.
- **An untouched story is no longer reported `done`.** With no `## Result`, the
  prose fallback read the whole checklist, so `## Validation Tasks` /
  `- [ ] npm test passes` counted as "validation … pass". Headings and unchecked
  items are skipped now.
- **"N written (M kept)" no longer suggests edited files.** Rendered skills and
  commands now report "written", "up to date" and "kept because you edited
  it: <file>" separately.
- `init` no longer says "Guard: none yet" when the plugin is already wired.
- The help, `COMMANDS.md` and the "platform not recognized" message name every
  supported agent and `--target`, not only Claude Code.

### Changed

- **OpenCode, upgrading from 0.11:** the commands in `.opencode/command/` (and
  `~/.config/opencode/command/` for a global install) are retired by `upgrade` in
  favour of the skills; one you edited is kept and named.

## [0.11.1] - 2026-10-15

### Fixed

- **`## Stories` bullets are parsed.** `worktree place`/`autoland` rejected epics
  written the way the shipped example and `flow-plan`'s template write them
  (`- [ ] story-…`); only `1. **story-…**` was accepted. Both forms work now.
- **OpenCode guard messages no longer contradict each other.** `init` and `doctor`
  stop saying "no guard" once the plugin is wired, and say how to wire it otherwise.
- **`.opencode/`, `.codex/`, `.gemini/`, `.agent/` are not "existing code".**
  A fresh OpenCode install no longer reports a brownfield project.

- **`## Commands` written as labelled bullets is read.** A weaker model (DeepSeek in
  OpenCode) wrote `- Command: \`…\`` instead of a fenced block, so `verify` found zero
  commands. Both forms are parsed, and `flow-plan` now says "fenced code block, one
  command per line".

### Changed

- **OpenCode commands are flat.** They now install to `.opencode/command/` and are
  typed `/flow-run` instead of `/coding-flow/flow-run`. An existing
  `.opencode/command/coding-flow/` is left in place: delete it by hand after re-running
  `init --target opencode`.
- README gains an **Installation** section covering every platform.

## [0.11.0] - 2026-10-15

### Added

- **Multi-platform install.** `ai-flow init` detects the host (`--target
  claude|codex|gemini|opencode|antigravity`, else `CLAUDECODE=1`, `.claude/`,
  `.codex/`) and installs that platform's commands. A host nobody recognized
  installs no commands and records boolean presence signals only (never values),
  shown in `ai-flow report`. Adding a second target keeps the first.
- **Codex sandbox guard.** For Codex, `init`/`upgrade` write a permissions
  profile into `.codex/config.toml` from the same blocked paths as the Claude
  guard; `doctor` flags it absent (error) or stale (warning).
- **Executed self-test of the Codex guard.** `doctor` and `init` run
  `codex sandbox` against a denied directory and read the result: write denied
  (confirmed working), write allowed (error `codex_sandbox_not_enforcing`), or
  Codex failing for another reason such as an untrusted project (warning). Bounded by a timeout,
  skipped silently without `codex`, always cleans up. The `sandbox` enforcement
  tier is earned only by a denied write, never by config presence.
- **Commands for Gemini, OpenCode and Antigravity** (commands only: no write
  guard has been verified there, and the tier says so).
- **`## Platform coverage` in `ai-flow report`**: per target, detection source,
  commands installed, enforcement tier and probe outcome.

- **OpenCode guard.** `ai-flow init --opencode` (or any project that already
  has `opencode.json` / `.opencode/`) writes `.opencode/plugins/coding-flow-guard.js`,
  a plugin on OpenCode's `tool.execute.before` that feeds `write`, `edit`,
  `bash` and `apply_patch` (every file section, added lines and `Move to`
  targets) to the same `ai-flow guard` and throws on a deny. Same contract as
  the Claude Code hook: resolved binary with a version-pinned npx fallback,
  fail-open on anything but an explicit deny, denials logged to
  `.coding-flow/denials.jsonl`, never overwrites a plugin it did not write.
  `doctor` flags a project that uses OpenCode without it, and a stale one.
- **Skills for OpenCode projects.** OpenCode reads skills from the project
  (`.claude/skills`), not from the Claude Code plugin, so `init`/`upgrade` copy
  them whenever OpenCode is in use, even with the plugin installed.

### Changed

- `.claude` wins over `.codex` when both exist, and the evidence names the ambiguity.
- A commands-only install no longer auto-wires the OpenCode guard plugin
  (only an explicit `--opencode` does), and `doctor` no longer errors on it.

### Known limits

- Under Codex, deny globs (`**/*.pem`) only protect files that already exist;
  only literal paths and directories stop creation. `doctor` warns
  (`codex_sandbox_unprobed`) when a policy has no directory entry to probe.
- Codex `"deny"` blocks reads as well as writes (stricter than the Claude guard).

## [0.10.0] - 2026-08-30

### Added

- **Durable `/flow-review` evidence.** A review verdict is captured via
  `ai-flow review capture` as a fact — pass or fail, fresh or stale against
  the current tree — that a later session or the tool itself can read back
  without re-reading the whole diff and narrative.
- **STRICT completion is gated on a passing, fresh review.** A STRICT-tier
  story with a green verify but no passing review captured against the
  current tree is no longer treated as finished — `worktree land` refuses
  it, and `ai-flow next` names review as the missing step. QUICK/STANDARD
  stories are unaffected; review stays opt-in there.
- **`scoreDiffRisk` reads structural git signals.** A diff that deletes
  worktrees, force-deletes branches, or merges unattended now scores at
  least `medium`/`high` risk instead of `low`/`not-required` just because
  none of those operations spell "auth," "payment," or another keyword.
- **The one `/flow-review` pass STRICT requires is genuinely independent.**
  `/flow-run`'s STRICT gate now delegates that pass to a fresh Agent/
  subagent call, handed the diff, the contract, and the fact that the
  diff's risk tier already resolved STRICT, framed adversarially — instead
  of the authoring session re-reading its own reasoning. `/flow-review`
  defaults Architecture, Tests, and Security to their Deep sections when
  the calling context's risk tier is already STRICT, without re-judging
  risk from scratch; QUICK/STANDARD diffs are unaffected.

## [0.9.0] - 2026-08-26

### Added

- **`ai-flow worktree lock`/`unlock`** — starting a second `/flow-run` on a
  checkout that already has another story's unfinished work in it is now
  refused, naming which story holds the checkout and how to isolate the new
  one in its own worktree instead. The lock lives at
  `.coding-flow/active-story.json`, gitignored automatically.
- **`ai-flow worktree land`** — one command reconciles a finished, verified
  story worktree back onto the branch the whole epic ships from, instead of
  a manual merge/rebase per story.
- **`worktree land` verifies the merged result and rolls back on failure.**
  Two independently-green stories can still break once combined (the
  canonical case: two migrations that never conflict as text but corrupt the
  same table together). `land` re-runs the target's declared validation
  commands after the merge and reverts to the pre-merge state if they fail,
  so a broken combination never sits on the epic branch.

## [0.8.6] - 2026-08-26

### Added

- **`ai-flow status` shows, per story, whether its worktree is landable.**
  Stories with a linked worktree now carry a `landReady` field —
  `"active"` (locked), `"landable"` (clean, green, non-stale verify), or
  `"unverified"` — reusing the same collectors `worktree land` itself
  will check as preconditions, instead of re-deriving that state.
- **`status` flags `docs/plans/*.md` files no epic references yet**, with a
  hint to run `/flow-plan` against them, so a written design decision
  can't silently go forgotten.
- **`doctor` detects a missing or stale guard hook wiring.** A stale
  command still enforces via the npx fallback (warning); no PreToolUse
  hook at all leaves writes completely unprotected (error).

## [0.8.5] - 2026-08-20

### Fixed

- **`worktree add` no longer recommends `npm install` on a non-JS project.**
  `installCommand()` defaulted to npm even when `detectPackageManager` found
  zero JS signal (no package.json, no lockfile) — a Go/Rust/Python repo got
  told to run a package manager it does not have. `pm === null` now maps to
  its own `unknown` strategy that says so instead of guessing.

### Added

- **The brownfield scan reads Go, Rust, Python, and Java, not only
  JavaScript.** `go.work`, `Cargo.toml [workspace]`, `pyproject.toml
  [tool.uv/rye.workspace]`, and Maven/Gradle multi-module are detected and
  their members read — same zero-dependency, bounded posture as the existing
  pnpm reader (one level of glob, no recursion, capped). Single-project
  detection (`go.mod`, `Cargo.toml`, `pyproject.toml`, `requirements.txt`,
  `pom.xml`/`build.gradle`) also covers the non-monorepo case, which had no
  detection at all before. A real `package.json` still always wins on a
  polyglot repo — one ecosystem per scan. `FRAMEWORK_DETECTORS` grew from 10
  to 27 JS entries along the way.

## [0.8.4] - 2026-08-19

### Added

- **Epic `index.md` carries a story dependency tree instead of a `Parallel-safe:`
  line.** The flat line named which stories could run in parallel; the tree makes
  the dependency structure itself visible — sibling branches are the parallel
  stories (one worktree each), and a `──┴──` merge is where one story consolidates
  several. `/flow-plan` teaches and writes the tree with short `s<number>` labels;
  zero CLI.

## [0.8.3] - 2026-08-19

### Added

- **The skills are tested now.** The CLI had 433 tests; the seven skills had none —
  nothing proved that `flow-status` wins *"show me every epic"* while losing *"what
  should I do next"* to `flow-next`. `evals/` adds two deterministic, zero-dependency
  tiers inside the existing `npm test`: an anatomy lint (frontmatter, naming,
  description budget, a required `## Verification` section, one case file per skill)
  and a lexical routing check (a prompt must rank its owner first, must not be won by
  a neighbour, and no two descriptions may near-collide). Nothing here ships to npm.
  See [`evals/README.md`](evals/README.md).

- **A `## Verification` section in all seven skills**, anchored to output rather than
  judgment: `/flow-run`'s boxes are the `Coverage:` rung as printed and a captured
  green verify; `/flow-plan`'s notes that criteria written as prose are invisible to
  `verify`. A box you cannot point at output for is not ticked. The lint fails the
  build if a skill drops the section.

- **`/flow-review` now handles its most common case:** reviewing a diff the same agent
  wrote minutes earlier, where re-reading the reasoning that produced the defect
  reproduces the same conclusion. New *Reviewing Your Own Diff* section — write the
  contract before opening the diff, re-derive instead of recall, findings before
  verdict, and when delegating pass the artifact and the contract only, never your
  conclusion. Plus `## Red Flags` and three rationalization rows.

### Changed

- **`/flow-run`'s description no longer carries the intensity decision rule.** It
  spelled out the whole QUICK/STANDARD/STRICT rule, so an agent could pick a mode from
  the description and never load the skill — missing that risk is read from the diff,
  that `requireTestChange` must not be disabled, and what the coverage rungs mean.

- **`/flow-run` and `/flow-review` descriptions carry the words users say.** The eval
  found *"code this story, this one touches permissions"* routing to `flow-status`,
  because `flow-run` said "alters an authorization decision" and never "permissions".
  *"is this diff safe to ship"* lost to `flow-ship`, because `flow-review` never said
  "diff". Routing rank-1 went 77.3% → 86.4%.

## [0.8.2] - 2026-08-19

### Fixed

- **`upgrade` now re-wires the guard hook.** The hook command hard-codes the absolute
  path of the binary that wrote it, so upgrading the package left that path pointing
  at the *old* copy — an npx cache directory keyed to the old version keeps existing
  and keeps working. `init` refreshed the wiring; `upgrade` never did. The effect was
  that an installed project silently kept enforcing with the version it was set up
  with, forever, and **every guard fix would ship to npm and reach nobody**. Found by
  reading a real project's `settings.json`: it was executing 0.7.0 two releases later,
  with the pre-`Bash` matcher, so shell redirections were not intercepted at all.

  `upgrade` also promotes a matcher we shipped as a default before it covered `Bash`.
  A matcher you customised is still your decision and survives untouched. Opt out with
  `upgrade --no-guard`.

- **`report` no longer buries the failure it exists to carry.** The output filter
  matched `/fail/`, and test names are prose: `ok 395 - verify in an uninitialised
  directory fails cleanly` is a **pass**, and it was being promoted to the top of the
  bug report while the real failure was nowhere on the page. Passing lines, progress
  lines and zero counters are now excluded — and `not ok`, TAP's actual failure
  marker, was missing from the signal list entirely, so the one line naming the broken
  test was dropped from every report ever generated.

- **The failure is selected from the whole output, not from the tail.** Only the last
  4 KB of a command's output was retained, and a verbose runner pushes the failure out
  of that window long before the end — the report would honestly say `# fail 1` and
  nothing else. Failing runs now record the lines that name the failure, chosen while
  the full stream is still in memory. Older evidence files fall back to the same
  selection over the tail. `verify` prints them too, instead of the tail of `stderr`,
  which is empty for every runner that reports on stdout.

### Added

- **A green verify lists the acceptance criteria still unticked.** `verify` proves
  that the declared commands ran and passed; it has never had anything to say about
  the story's own claims, so a story could go green with every criterion
  unimplemented. The unticked ones are now printed under the verdict.

  This is information, not a gate: it adds no configuration, cannot change the exit
  code, and prints nothing on a red run or a fully ticked story. It deliberately does
  **not** bind a criterion to a named test — that binding would be authored by the
  same agent that writes the code, so it could only raise what the tool asserts on the
  agent's own word. See `docs/design-decisions.md` entry 9, which also records why the
  full Claim Check subsystem was started and abandoned.

## [0.8.1] - 2026-08-18

### Fixed

- **A test file that only got weaker no longer counts as "a test changed."** The
  `evidence` rung is earned when a behaviour file and a test file both appear in the
  diff, and the *direction* of the test change was never read — so the cheapest way
  past the gate was to touch a test, and deleting an assertion, adding `.skip`, or
  removing the file outright all count as touching one. An agent does not have to be
  adversarial to land there: "the test was failing, so I removed the assertion" is an
  ordinary move.

  Three signals are now read over the diff of files matching `testGlobs`: a test file
  **deleted**, **skip/only markers added** (`.skip(`, `.only(`, `xit(`,
  `@pytest.mark.skip`, `t.Skip(`, `#[ignore]`, …), and a **net decrease in assertion
  count**. `.only` counts as weakening because it does not skip the test it marks —
  it silently skips every other test in the file.

  The fix is deliberately narrow. It is **not a new gate and adds no configuration**:
  a diff whose test changes are exclusively weakening lands exactly where a diff with
  no test change lands (`NOT PROVEN`, same `## Test Exemption` escape), and it rides
  on `requireTestChange` so there is no second switch to turn off. Neutral edits — a
  rename, a typo — still count as strengthening: this reads direction, not effort.

  Weakening is **reported at every rung, including `verified` and including under a
  declared exemption**, in the terminal and in the evidence JSON. A measured 92%
  standing next to three deleted tests is still three deleted tests; letting a good
  number hide that would be the dishonesty the coverage rungs exist to prevent.

  These are regexes over a diff, not a parse: they cannot distinguish a weakened test
  from a legitimately refactored one, which is exactly why the finding informs the
  rung and reports itself rather than blocking on its own. See
  [`docs/design-decisions.md`](docs/design-decisions.md) entry 8.

## [0.8.0] - 2026-08-18

**The first release decided by evidence rather than by judgement.** Thirteen days
of real use on a project this tool did not design (`imob`, 110 recorded runs) said
it was wrong about one thing and slow about another. The wrong thing was costing
whole hours per story; the slow thing was costing milliseconds. Everything below
follows from reading `.coding-flow/runs/` instead of reasoning about it — which is
also why the release adds the command that makes those runs readable by somebody
who is not the author, and why the tool is finally installed on itself.

### Added

- **`ai-flow report` — one file a user can send back.** Guard denials, verify
  failures with the lines that explain them, the risk/coverage/mode distribution,
  and install health, collected from what the harness already recorded. It exists
  because the alternative is a description: someone who hits a bad gate remembers
  that "it blocked something", not which pattern fired on which path — and a tool
  whose argument is that executed proof beats assertion cannot collect its own bug
  reports by assertion. **Redacted by default**: paths are relative to the project,
  the home directory and username are masked, and no secret value is ever recorded
  (only the name of the pattern that matched). `--raw` keeps everything for your own
  repositories, `--json` for machines, `--out FILE` to write it.
- **Guard denials are recorded.** A refusal used to be exit 2, a line on stderr,
  and then nothing — so the one event most worth keeping, the guard being *wrong*,
  left no artifact to argue with. One redacted JSONL line per denial in
  `.coding-flow/denials.jsonl`, capped, and best-effort by construction: it cannot
  throw, cannot delay the decision, and cannot change it. A test asserts the
  refusal and the allow both survive an unwritable log.
- **The friction log ships with the enforcement layer.** `docs/DOGFOODING.md` was
  full-install only, on the reasoning that `--minimal` promises no files beyond the
  guard and the harness. That held while the only user was the author. An
  enforcement layer handed to someone else with no return channel is a gate they
  can only switch off, never argue with — so the manual half (the log) now ships
  wherever the automatic half (`report`) does. `--minimal` still lays down no
  `RULES.md`, no `epics/`, no skills, and no other `docs/`.
- **Coding Flow is installed on Coding Flow.** The config existed but declared no
  validation commands and had never produced a run, which is worse than not
  installing it: it looked like dogfooding. It now declares `npm test`, and the
  first real verify caught a regression that the per-file runs had missed.

### Fixed

- **Prose no longer forces STRICT.** `scoreStoryRisk` substring-matched 17 terms
  over the whole story text, and one hit meant `high` — so `auth` fired on
  "author", `token` on "design tokens", and `migration` on a story titled *color
  migration*. Because `combineRisk` takes the higher of the two scores, the story
  side was pinned at `high` and the diff-derived score could never win: 39 of 39
  recorded evidence records ran at STRICT, paying TDD, Security Questions and a
  mandatory deep review for hero recompositions and video players. Matching is now
  whole-word, and prose tops out at `medium`; only `scoreDiffRisk` — which reads
  what the change actually touches — can reach `high`. Replayed over the same 39
  records, STRICT drops from 100% to 31%, and the 12 that remain are genuine
  (`schema.prisma`, `migration.sql`, `auth.controller.ts`). A story that names a
  risk still raises a quiet change to `medium`, so the coverage gate keeps firing
  exactly where it fired before.

### Changed

- **The guard dispatches before the rest of the CLI loads.** It runs before every
  Write, Edit and Bash, so it paid for all 21 lib modules — `ship`, `worktree`,
  `doctor`, `templates` — plus `crypto` (OpenSSL bindings) reached through
  `util.js`, none of which it uses. Argument parsing moved above the requires and
  `guard` now returns from its own branch; `crypto` and `child_process` load where
  they are called. Overhead above bare Node startup: 67.8 ms → 26.2 ms, measured
  interleaved. `test/guard.test.js` pins the module graph so it cannot creep back.
- **`flow-run` and `flow-review` carry a Common Rationalizations table**, and
  `flow-run` a Red Flags section — the anti-excuse prose that was already spread
  through both skills, gathered where an agent reaches for the excuse.
- **`docs/agent-contract.md` states what the core refuses**: the guard stays one
  process per decision (no resident daemon), and policy never moves into a
  `SKILL.md` frontmatter. Skills are behaviour; `harness.json` is policy.

### Added

- **`skills/` and `templates/.claude/skills/` are checked for drift.** Two shipped
  copies of the same seven skills, and nothing compared them until now. Plus a
  500-line ceiling per `SKILL.md`, documented in `docs/contributing.md`.

## [0.7.0] - 2026-08-18

Gaps between what this tool promised and what it enforced, closed. Each was a
place where the README made a stronger claim than the code: a guard that only
watched one of the two write paths, detectors nobody could tune, and a `verified`
label that a change with no test could earn. Then two things that decide whether
any of it gets adopted at all — the smallest install is now the enforcement layer
alone, and the enforcement layer reads somebody else's spec format as readily as
its own.

### Added

- **The guard watches shell writes too.** The PreToolUse hook now matches `Bash`
  alongside the editing tools, and refuses a command that would write to a blocked
  path through a redirection or heredoc (`> .env`, `cat > .env <<EOF`), `tee`,
  `sed -i`, `cp`/`mv`/`ln`/`install`, or `dd of=`. A real credential format in the
  command text is refused as well. It parses shell text, not program semantics —
  a write buried inside `python -c` is still out of reach, and the README now says
  so instead of claiming a leak "can't happen". Existing projects gain the wider
  matcher on the next `init`/`upgrade`, but only if their matcher is one *we*
  shipped; a matcher you customized is left alone.
- **Secret detectors live in `harness.json`.** The patterns are written out in
  full, so a project can read, edit, extend, or delete them. Each carries a
  `precision`: `exact` matches a credential *format* (Stripe, AWS, GitHub, a
  private-key block) and applies everywhere, always; `heuristic` matches a *shape*
  (`password: "…"`) and is relaxed on the paths in `secretScanAllowlist` — docs,
  story files, tests, and fixtures by default. So an example in your documentation
  stops being refused, while an AWS key in that same file still is. A pattern
  written wrong is reported by `harness check` (`scans nothing`) rather than
  silently matching nothing, and never breaks the hook.
- **A coverage gate on `verify`.** On a medium/high-risk story, a green suite is
  no longer accepted as proof on its own: if the branch's diff changes behavior and
  no test file moved, `verify` reports `NOT PROVEN` and exits 1. Executing the
  commands proved they ran; it never proved they covered *this* change, and a suite
  that was already green before the edit says nothing about it. The evidence now
  separates `commandsOk` from `coverage`, and `ship` carries the coverage line into
  the PR body. Narrow by design: low-risk stories, docs/story/lockfile-only diffs,
  and repos where the diff cannot be read never trip it. A change that genuinely
  cannot carry a test declares a `## Test Exemption` section in its story, or
  `--test-exemption "<reason>"` on the command — the reason is copied verbatim into
  the evidence and the PR, so the escape hatch is a recorded claim rather than a
  silent bypass. `requireTestChange: false` disables the gate project-wide.
- **Risk is scored on the diff, not only on the story text.** `highRiskPaths` in
  `harness.json` (auth, migrations, schemas, payments, secrets, webhooks) raises the
  risk on its own, and `preflight`, the recommended mode, and the coverage gate all
  take the higher of the two sources. This closes a hole the previous entry left
  open: risk read only from story prose is risk the agent controls, since it wrote
  the prose — a change to `src/auth/session.js` described as "update the login page"
  used to score low and skip every gate keyed on it. It also decouples the two
  layers: because a diff needs no story to be read as risky, the gate applies to
  work with no story at all, and the proof layer becomes usable on a branch that
  never adopted the `epics/` layout.
- **Line-level patch coverage.** When the validation commands leave a coverage
  report behind, `verify` stops asking the weak question ("did a test file move?")
  and asks the real one: are the lines this change *added* actually executed. LCOV
  (`coverage/lcov.info`) and Istanbul JSON (`coverage-final.json`) are read with no
  dependency, and the uncovered lines are named — `src/auth.js: lines 4-10 not
  executed` — so the failure is actionable rather than a percentage. Under
  `minPatchCoverage` (default 80) the run reports `NOT PROVEN`. The measurement
  degrades honestly instead of guessing: no report, an unparseable one, or one
  written *before* the run started falls back to the test-file heuristic, and a
  stale report is treated as no report at all. Every verdict now records which
  question it answered (`coverage.mode`: `diff-lines`, `test-file`, or `none`).
- **`ai-flow init --minimal`.** The enforcement layer alone — guard hook, harness
  policy, `verify` — with no `RULES.md`, no `epics/`, no skills, and no `package.json`
  edits. The full workflow was the smallest thing you could adopt, which made the
  proof layer unreachable for anyone who did not also want the methodology.
  `doctor` judges a minimal install against what it chose to install rather than
  reporting the absent scaffold as damage, and refuses to `--fix` a workflow into
  existence. A later plain `init` promotes it to `full`, once, and says so.
- **Spec Kit features are read as stories.** A Spec Kit feature directory holds
  `spec.md` / `plan.md` / `tasks.md` — the same three roles this tool already
  resolves — so `verify --story specs/003-albums` works, and in a project with a
  `.specify/` directory `verify` with no `--story` scopes itself to the active
  feature. The feature is resolved the way Spec Kit resolves it
  (`SPECIFY_FEATURE_DIRECTORY`, then `.specify/feature.json`), falling back to the
  branch name and then the most recently edited feature — and the output always
  names which source it used, because a scope that was inferred has to say so.
  Nothing is imported from Spec Kit and it need not be installed. This is an
  adapter, not an integration: the tool does not care how you define the work, only
  whether the execution can be checked.
- **The coverage verdict says how strong it is.** Every result now carries a named
  rung — `verified` (the added lines were measured and enough of them executed),
  `evidence` (a test file moved alongside the change, nothing measured it),
  `exempted` (a declared reason carried it), `not-required`, `missing` — printed by
  `verify`, recorded in the evidence JSON as `coverage.tier`, and carried into the
  PR body and the `run` report. The gate always had these rungs; only `coverage.mode`
  exposed them, so the terminal printed a proxy and a measurement in the same voice,
  and the PR body ticked `✅ 1 test file(s) changed with this story` for a change
  nothing had measured. A tool whose argument is that asserted proof and executed
  proof differ cannot blur that line in its own report. An `evidence` pass also says
  how to earn the stronger word: emit `lcov.info` or `coverage-final.json` from the
  suite the run already executes. Older evidence, written before the field existed,
  is named correctly on read rather than promoted.
- **`docs/agent-contract.md`.** What Coding Flow expects from an agent, stated once
  and agent-neutral: inspect the work item, obey the repository's rules, run
  verification and read what it says, hand over the evidence. Every integration —
  the Claude Code skills today, others later — is a translation of that protocol,
  not a second place to put behaviour. Written now, while there is exactly one
  integration and the coupling is still cheap to see; the test it has to keep
  passing is that deleting every skill changes nothing about what is enforced.
- **`docs/DOGFOODING.md`, installed into every project.** The friction log the
  feature freeze exists to fill: one row per moment the tool cost more than it
  returned. `init` lays it down (`--minimal` does not — it is documentation, and
  minimal installs none), and a new **Tooling Friction** rule in `RULES.md` says
  the row is written *in the same pass*, not reconstructed at the end of a week
  from the two incidents anyone still remembers. `/flow-run` raises it at the
  moment it happens. The row the rule insists on is the one for **disabling,
  relaxing, or exempting a check to keep going** — a gate that gets switched off
  protects nothing, and the switching-off is the measurement, not the thing to
  hide. Ordinary failures stay out: a red suite, or a gate that rightly demanded
  a test, is the tool working. The log is manifest-tracked, so `upgrade` never
  overwrites the rows written into it. This repository keeps its own log the same
  way, seeded with the two entries this release fixes.

### Fixed

- **The coverage gate no longer blocks on changes a test suite cannot execute.**
  Type declarations (`*.d.ts`), build and tool config, SQL and migrations, and
  generated code are now `nonBehaviorGlobs`. A `*.d.ts` was the worst case: erased
  before anything runs, so it could never appear in a coverage report, while its
  `.ts` extension made the report look like it should have covered it — a block
  the developer could only clear with a fake test or by turning the gate off. These
  paths still raise the risk level and still appear in the evidence; they are only
  exempt from "prove a unit test executed these lines", which no coverage tool can
  answer for a DDL file.

## [0.6.0] - 2026-08-17

`ship` used to stop one step short of shipping, and knowing what to do next meant
reading `status` and inferring it yourself. Both are now the tool's job.

### Added

- **`ship` commits a dirty tree before it pushes.** The commit message is generic
  (the linked story's title, or the branch name), and it runs behind the same
  secret/sensitive-file scan as `harness check --quick` first — a hit stops the
  commit, nothing partial gets pushed. `--no-commit` restores the old push-only
  behavior.
- **Opt-in auto-merge, gated on captured proof, not on prose.** `autoMergeEpic` in
  `.coding-flow/config.json` (default `false`) lets `ship` merge its own PR via
  GitHub's native auto-merge, but only once **every** story in the current
  branch's epic has an actual captured green `verify` — a story's own
  `## Status: done` does not count on its own here, unlike everywhere else in the
  tool where a human override wins by default. Auto-merge is the one decision that
  puts a PR into the base branch unattended, so it is the one place a written
  label is not enough; an agent (or a less careful reviewer) claiming "done" in
  prose no longer clears this gate. Also skipped on a draft PR or a PR that
  conflicts with the base — a conflict is a human's call. `--auto-merge` /
  `--no-auto-merge` and `--merge-method <merge|squash|rebase>` override the
  config for one run.
- **`ai-flow next`.** `status` describes state; `next` decides. It ranks the exact
  same proof-derived state into the single command worth running right now:
  blocked stories first, then a "done" claim with no captured verify behind it,
  then stale proof, then a proven story with unshipped work, then a planned story
  with no worktree yet. `--all` prints the whole ranked queue, `--json` for
  scripting. It is read-only and scoped to the checkout it runs from — with
  several worktrees open in parallel, each terminal's `next` answers for *that*
  checkout, not a global view across all of them.
- **`/flow-status` and `/flow-next` skills.** The plugin channel is the primary
  way most users reach this tool, and until now `status`/`next` were CLI-only —
  invisible to anyone without `ai-flow` on `PATH`. Both are thin, read-only
  wrappers, reachable any time, not tied to a workflow stage. The front door goes
  from five skills to five-plus-two: the five that follow the workflow stage by
  stage, and two lookups you can reach for whenever.
- **`/flow-plan` gets a stop condition, not a new skill.** Story 01 of a new epic
  must now be a walking skeleton — the thinnest slice that crosses every layer
  the epic will eventually touch, hardcoded beyond that one path — before any
  story enriches it. Every story is also checked against INVEST (Independent,
  Negotiable, Valuable, Estimable, Small, Testable) before the readiness verdict,
  and an epic's `index.md` now carries a one-line `Backbone: <journey>` above its
  `## Stories` list, so story order reads as a position on that journey instead
  of arithmetic numbering nobody re-derives once written.
- **`doctor` warns when an epic passes ~7 stories** (`epic_too_large`) — the
  mechanical half of the same WIP-limit heuristic `/flow-plan` is told to apply,
  re-checked from the actual files on disk rather than trusted to survive a long
  planning session. Advisory only, like the other onboarding warnings.
- **`doctor` warns on duplicate epic/story numbers** (`duplicate_epic_number`,
  `duplicate_story_number`). The number is picked from a local scan of `epics/`
  at plan time — on a team, two people branching from the same base can
  independently land on the same `epic-05-` (or the same story number inside
  one epic) with different slugs. No Git conflict, since the directory names
  differ, but the number stops being unique once both branches merge. There is
  no shared counter to prevent the race, so `doctor` catches it mechanically
  right after the merge instead, while a rename is still a one-line fix.
- **`ship`'s auto-merge now respects story order within an epic.** Story
  branches are cut independently from the base, so nothing previously stopped
  GitHub from merging a later, enriching story before the earlier one it builds
  on. Auto-merge now waits for every story ahead of the current one (by
  directory name) to merge first — the same ordering hazard Walking Skeleton is
  meant to prevent, closed at merge time too.
- **`ai-flow audit --decisions`.** A cross-epic, read-only view of every story's
  recorded `## Decisions` — no new file to maintain by hand, it aggregates what
  the story files already carry, on demand. `--export` writes
  `docs/DECISIONS.md` (generated, never hand-maintained), `--json` for
  scripting. Never touches the run-evidence ledger `audit` otherwise manages.
- **`init`, `upgrade`, and `doctor` report whether `ai-flow` resolves on
  `PATH`.** `init` writes project files but never installs anything
  system-wide, so a bare `ai-flow status` right after a fresh install could
  fail with `command not found` and no explanation. All three now print one
  `PATH:` line answering that directly, and point at `npx
  @landry_pouth/coding-flow <command>` (no install) or `npm install -g
  @landry_pouth/coding-flow` (short form) when it does not resolve. Never a
  warning — an npx-only workflow is the documented default and reports this
  as false on every run by design.

### Changed

- **`RULES.md`** gains one line each on bounded contexts (treat a large repo's
  epic as one bounded context; integrate through an explicit interface, not by
  reaching into another epic's internals) and on mutation testing (an opt-in,
  project-declared `validation.quality` command for STRICT-risk changes, never a
  default `/flow-run` adds on its own) — still comfortably under its 900-word
  budget.

## [0.5.3] - 2026-08-05

Reported from real use: 45–60 minutes for a simple task. Five defects made the
tool report states it had not established; the rest of the release is about what
the tool *demands* rather than what it does. See
`docs/plans/execution-cost.md`.

### Fixed

- **Commands run from a subdirectory now operate on the project.** `cwd` was
  `process.cwd()`, captured once. Run `verify --story epics/x` from `apps/web` and
  the config was looked up in `apps/web`, not found, and the declared validation
  commands were silently replaced by whatever that subpackage's `package.json`
  held — the evidence was then filed under `root: .../apps/web`. A proof that
  quietly proves something else is worse than no proof. The `.coding-flow/`
  marker is now walked upward, and a relocated root is announced on stderr so it
  is never silent.
- **A passing suite that prints a lot is no longer recorded as a failure.**
  `spawnSync` capped output at 10 MB; past that Node kills the child and returns
  `ENOBUFS` with a null status, which was folded into `exit 127`. A green
  `turbo test` over a monorepo came back red, and the story was marked blocked in
  the ledger. The buffer is now 256 MB (`CODING_FLOW_MAX_OUTPUT_BYTES` to
  override), and an overflow reports `toolError` with a null exit code: "the
  harness could not observe this command" is a different claim from "this command
  failed", and both block a verify, but only one means the code is broken.
- **`## Status: done` is finally readable.** The matcher required whitespace
  after `Status`, so the colon form `/flow-run` explicitly mandates never matched.
  The most authoritative of the three status signals — the human override — had
  been inert for its own documented syntax, and a story marked `blocked` after a
  red verify fell through to the prose heuristic. All three forms now work.
- **A crash reports as a bug, not as a stack trace.** There was no top-level
  handler, so any exception reached the user as raw Node output — agents driving
  the CLI reported it as "the tool errored internally", indistinguishable from a
  red suite. `CODING_FLOW_DEBUG=1` still prints the stack.
- **`verify` names where its commands came from.** The fallback from a config
  that was never found to `package.json` scripts was silent, which is how a
  verify ends up proving less than it claims.

### Added

- **An unchanged story is not re-verified.** A green proof is reusable while the
  code it proved has not moved, so `verify` replays it instead of re-running the
  suite. Keyed on the working-tree token, the untracked-file listing, and a
  fingerprint of the command set — change any of the three and it re-executes.
  A cache hit writes **no new evidence**: recording a run that did not happen is
  the one thing this tool must never do. `--no-cache` forces execution.
- **Single-file stories.** A QUICK story is one `story.md`; `spec.md` / `plan.md`
  / `tasks.md` stay the shape for STANDARD and STRICT. Every reader now asks for
  a role rather than a filename, so a single-file story verifies, reaches
  `verified`, and audits exactly like a three-file one — cheaper ceremony,
  identical proof.

### Changed

- **`RULES.md` lost 58% of its words** (1780 → 746). It is imported by
  `CLAUDE.md`, so every word was paid on every turn of every session — and 1094 of
  them restated policy `/flow-run` and `/flow-review` already carry. The two
  copies had already diverged: `RULES.md` still taught `ai-flow harness verify`
  after 0.5.2 promoted `ai-flow verify --story`. A rule written twice is a rule
  that will eventually disagree with itself, and the always-loaded copy wins by
  default. The project constraints — architecture, quality, validation, testing,
  security — are untouched.
- **STRICT is triggered by blast radius, not by subject matter.** The old rule
  escalated on "touches user input, persistence, external integrations", which
  every form and nearly every feature matches; a landing page with a contact form
  bought TDD and E2E. STRICT is now for a change that alters an authorization
  decision, changes a persistence schema, moves money or secrets, or creates a
  **new** externally-reachable trust boundary. The security constraints apply at
  every intensity — what scales is the ceremony, never the constraints.
- **`/flow-review` is opt-in in STANDARD**, and still required in STRICT. A full
  review pass over a diff the same agent wrote minutes earlier mostly re-reads its
  own reasoning.
- **Reports scale with the story.** The 25-field Run Result block stays for
  STANDARD/STRICT; QUICK gets three lines. Sections that would come back empty are
  omitted rather than filled with `-`.
- **Fewer harness calls per story.** QUICK/FAST runs `verify` alone;
  `check`/`evidence` are STANDARD/STRICT, and `preflight` is STRICT only.

### Not done

- Parallel execution of validation commands. Declared command lists are ordered
  (`build` before `test` is legitimate), so running them concurrently would break
  projects to save ~20 seconds the cache already avoids spending at all.

## [0.5.2] - 2026-08-05

### Changed

- **The brownfield scan is machinery, not a command you run.** `ai-flow init` now
  scans the repository itself and reports what it found, so onboarding an existing
  codebase no longer requires a second trip to the terminal. The scan writes
  nothing: it is `readdir` plus a few regexes over `package.json`, regenerable in
  milliseconds and always true at the moment it runs, so persisting it cached
  something cheaper to recompute than to store — and made it an installed file
  that owed a manifest lifecycle it was never part of. `/flow-plan` re-runs the
  scan when it needs the data. `ai-flow bootstrap --scan` stays a public command
  for humans and CI who want the document, and now refuses to overwrite an edited
  one without `--force`.

  What `init` prints is the point. It reports the detected stack **and** that the
  project docs are still empty, ending on `Next: /flow-plan bootstrap` — because
  automating the mechanical half of onboarding is only a win if the user still
  learns that the expensive half, where the model reads the code and writes four
  durable docs, has not run.

- **Five skills instead of six: `/flow-verify` is gone.** It was the only skill
  where the model exercised no judgment — it shelled out to one command and echoed
  the result — and no skill ever called it: `flow-run`, `flow-review`, and
  `flow-ship` all invoke the CLI directly. Verification did not become optional;
  it stopped occupying a slot in a catalog meant for verbs a human initiates.
  **`ai-flow verify --story <path>` is promoted to top level** as the escape hatch
  for re-proving a story that went `stale` after a small edit, and every message
  that asks you to re-verify — `audit --check`, `ship`, the pre-push hook — now
  names it instead of the `ai-flow harness verify` long form. `harness verify`
  still works. `upgrade` removes the skill from installed projects.

- **`ai-flow commands` follows the front door.** `harness check --quick` left the
  daily cheat sheet (it is machinery nobody types) and `verify` took its place.

### Added

- **`doctor` warns when brownfield onboarding never finished.** Existing code
  detected, and `docs/project-context.md`, `docs/conventions.md`, and
  `docs/roadmap.md` all still byte-identical to what `init` installed, now
  produces `brownfield_not_onboarded` pointing at `/flow-plan bootstrap`.
  Comparison is against the manifest's recorded hashes, so it is exact rather than
  a length heuristic, and it stays a warning: an unfinished onboarding is not a
  broken install, and `doctor` keeps exiting 0. Partial progress is not nagged —
  all three docs must be untouched.

- **The scan reads workspace monorepos.** `pnpm-workspace.yaml`, npm/yarn
  `workspaces`, `lerna.json`, `turbo.json`, and `nx.json` are detected, and member
  `package.json` files are read so frameworks are found where they actually live.
  Bounded on purpose: one level of glob, no recursion, at most 50 members.

### Fixed

- **A JavaScript monorepo is no longer called a Python project.** A pnpm workspace
  with no root `package.json` — an ordinary shape — was told "this stack is likely
  Python, Go, Rust, or similar". Naming a stack is a claim, and it now requires no
  JavaScript signal anywhere: no root manifest, no workspace marker, no framework
  found in a member. A genuine Python or Go repository still gets the warning.

- **`--story` no longer scopes silently.** A path that did not resolve, pointed
  outside the repository, or named a directory that is not a story fell back to
  the project-wide commands and then wrote an evidence claiming it had proved a
  story that does not exist — which `audit` ingests as-is, leaving a red ledger
  entry nothing could ever re-verify. `verify` now refuses all three, as `run`
  already did. `--story` with no value at all (`verify --story --json`) is refused
  across every harness subcommand. `preflight` keeps reporting a missing story as
  `(missing)`, which is its designed behavior.

- **The scan no longer reads Coding Flow's own scaffold as project signal.** `init`
  writes eleven `flow:*` scripts, an `examples/` directory, and a `package.json`
  when the repository has none — all of it was being read straight back, so a
  fresh repository reported "13 scripts" and a Python project reported as
  JavaScript. The `packageJsonCreated` flag also stopped being sticky: a greenfield
  repository that later becomes a real Next.js application is now detected instead
  of staying invisible forever.

- **A broken `package.json` is reported as a broken file.** A merge conflict or a
  truncated write used to surface as "no JavaScript signal", sending you to doubt
  the detectors instead of fixing the file. Non-object `scripts` and `dependencies`
  no longer invent signal either — a `scripts` string was walked character by
  character, turning eight letters into eight scripts.

- **`init` and `uninstall` name the files they touch.** `init` reported "Skipped
  existing files: 1" and advised `--force`; on a brownfield repository that file
  is typically the project's own `docs/architecture.md`, so the advice read as
  "overwrite your architecture document". It now lists the paths and frames them
  as kept. `uninstall` lists every file it removes rather than counting them, on
  the one command that deletes.

- **Piping no longer crashes.** `ai-flow status | head` died with an unhandled
  `EPIPE` stack trace over whatever you were reading. A closed pipe is a normal
  end.

## [0.5.1] - 2026-08-05

### Changed

- **The six skills are now `flow-*`: `flow-setup`, `flow-plan`, `flow-run`,
  `flow-verify`, `flow-review`, `flow-ship`.** `run` and `review` collided head-on
  with Claude Code's own built-in skills of those names — `/run` launches your
  app, `/run` executed a story, and nothing in the menu told you which was which.
  The prefix gives every command exactly one meaning. **Breaking:** `/run` and
  friends no longer resolve to Coding Flow; `upgrade` removes the old skill files
  from installed projects (a file you edited yourself is reported and kept).

- **A project installs its skills from one channel, never two.** The skills ship
  both with the plugin (`coding-flow:flow-run`) and as project files
  (`/flow-run`). Installing both gave two names for one skill. `init` now detects
  an installed plugin and skips the project copy; with no plugin it copies them as
  before, so a teammate cloning the repo still gets the workflow. The resolved
  choice is recorded in `.coding-flow/config.json` (`"skills": "plugin" |
  "project"`) and committed, so `doctor`, `upgrade`, and `uninstall` all read the
  same decision and the install cannot behave differently per machine. Override
  with `--with-skills` / `--no-skills` on `init` or `upgrade`.

  An existing project needs no second `init`: it has no recorded choice, so its
  first `upgrade` makes one — detecting, recording it, and pruning the copies
  that would now duplicate the plugin. A project that already recorded a choice
  is never second-guessed, so a teammate upgrading on a machine with the plugin
  cannot delete the skills every other teammate depends on.

  Detection fails toward copying. A plugin counts as installed only when the
  skills it would serve are visible on disk: a corrupt or unfamiliar registry, an
  entry left behind by an uninstall, a half-finished install, and a leftover
  cache directory all resolve to "no plugin", so the worst case is a duplicate
  name and never a project with no skills at all. `test/plugin-detect.test.js`
  pins down each of those cases.

### Fixed

- **The manifest no longer keeps entries for files that are gone.** A locally
  edited template had its previous entry carried forward unconditionally, so a
  removed file stayed listed forever. The carry-forward now requires the file to
  still exist.

## [0.5.0] - 2026-08-04

### Added

- **`/plan` Clarify First now ends with a readiness gate.** After the
  pressure-test interview, `/plan` records an explicit `ready` / `not ready`
  verdict instead of sliding straight into writing stories. `ready` means no open
  question would change implementation; `not ready` holds story writing until the
  blocking item is answered, surfaced to the user as a labeled question, or cut
  out of scope. The verdict — and the blocking item when `not ready` — is recorded
  in the epic `index.md`, so `/run` starts from a plan explicitly judged ready,
  not from silence. This restores the go/no-go that grill-me provided before the
  0.4 consolidation, as a smaller step integrated into `plan` rather than a
  separate skill.

## [0.4.1] - 2026-08-04

### Fixed

- **The guard hook no longer shells out to `npx` on every write.** It previously
  ran `npx --yes @landry_pouth/coding-flow@0.4.0 guard`, which re-resolved
  against the registry on each Edit/Write and could hang to its 30s timeout —
  stalling every write in coding-flow-enabled projects. It now runs the
  package's binary directly: the plugin hook spawns the copy bundled with the
  plugin (`${CLAUDE_PLUGIN_ROOT}/bin/ai-flow.js`, exec form, no registry), and
  the `init`-wired project hook records the path of the binary that ran `init`,
  falling back to the pinned `npx` command only when that path is missing (e.g.
  a shared settings.json). Re-running `init` upgrades an existing project's hook
  in place; the timeout is raised to 60s to cover the fallback's one-time
  download.

## [0.4.0] - 2026-07-31

A consolidation release: the same evidence spine, a much smaller surface. Three
renames make the tool easier to hold in your head. Breaking — see
[`docs/migration.md`](docs/migration.md) (`upgrade` adds the new files but never
deletes the old ones, so a 0.3 project keeps working alongside residue to clean
by hand with `trash`).

### Added

- **`ai-flow run`** — batch story orchestrator: resolves stories (all / `--epic` /
  `--story`), verifies each for real, writes per-story proof plus one aggregated
  `-run.json` rollup, and exits non-zero if any verifiable story failed. Ships the
  `none` driver (verify already-done work); agent execution is a reserved
  `--driver` seam that fails cleanly until wired.

### Changed

- **Rules merged into one file.** `PROJECT_RULES.md` + `AGENT_RULES.md` → a single
  **`RULES.md`** (imported by `CLAUDE.md`).
- **Stories collapsed from six files to three:** **`spec.md`** (what & acceptance),
  **`plan.md`** (how + decisions + `## Commands` + test plan), **`tasks.md`**
  (checklist + `## Result` + rollback).
- **Skills collapsed from ~30 to six:** `setup`, `plan`, `run`, `verify`, `review`,
  `ship`. Depth (STRICT mode, deep validators, the context scout, TDD) is now
  opt-in *sections* inside `/run` and `/review`, not separate skills.
- **CI gate** now replays `run` (per-story verify) or repo-wide `harness verify`,
  then `audit --check`, on a clean checkout — pinned to the published version.

## [0.3.0] - 2026-07-28

Coding Flow is now explicitly a **Claude Code** tool. Support for Codex and other
agents is planned through per-agent targeting, but is not shipped yet.

### Removed

- **The legacy `.agents/` shared skill mirror.** The neutral physical copy of the
  skills (meant for Codex and non-Claude agents) is gone: it was a source of
  confusion and is superseded by the planned per-agent targeting
  (`docs/plans/multi-agent-install.md`). `init`/`upgrade` no longer create
  `.agents/`, and `doctor` no longer requires or checks it. Existing projects keep
  working — `uninstall` still removes any `.agents/` entries recorded in their
  manifest, and a leftover `.agents/` directory is simply ignored.

### Changed

- Repositioned as a Claude Code-first tool: package description, keywords, README
  intro, and the marketplace description now state Claude Code explicitly, with
  Codex flagged as planned.

## [0.2.0] - 2026-07-28

The release that turns Coding Flow from an *AI methodology* into an **evidence &
governance layer** — every advisory guardrail becomes an *executed* one, attached
to a human identity, aggregated into an exportable ledger, and verified out of the
agent's hands. Distributed as a native Claude Code plugin and published on npm.

### Added

- **Guard hook** — deterministic `PreToolUse` hook that enforces the harness
  policy (blocks secrets and writes to protected paths, exit 2). Inactive until
  published; now live via `npx --yes @landry_pouth/coding-flow guard`.
- **Harness `verify`** — actually executes the project's declared validation
  commands and captures verbatim exit codes/output into `.coding-flow/runs/`.
  "Nothing executed" fails as "not verified".
- **Identity** — every evidence run is attached to a resolved human identity, so
  the ledger is auditable rather than anonymous.
- **Audit ledger** — append-only evidence ledger with `audit --export` and a CI
  gate.
- **Trace** — end-to-end chain: story → commits → PR → evidence → tests.
- **Ship** — attaches the latest `verify` evidence to the PR body.
- **Clean-room CI** — GitHub Actions gate that re-runs `verify` + `audit` out of
  the agent's hands.
- **Native plugin packaging** — `.claude-plugin/` manifest + marketplace, so the
  skills and guard hook install via `/plugin marketplace add LandryPouth/coding-flow`.
- **Storage seam + project config** — pluggable epic/story backend, `.coding-flow/config.json`,
  and a `branchPerEpic` policy (local backend; GitHub backend deferred by design).
- **Parallel mode** — `ai-flow worktree add/list/remove` for developing several
  features in parallel without leaving the zero-dependency stance.
- **Test & CI harness** — behavioral `node:test` suite on throwaway git repos,
  GitHub Actions on Node 18/20/22, and a `pre-push` hook.

### Changed

- Repository language translated from French to English for better AI adherence.
- Skill invocation syntax switched from `$skill` to `/skill`.
- Published to npm as `@landry_pouth/coding-flow` (public).

### Notes

- **Zero runtime dependencies** — everything relies on `node:*` built-ins; `git`
  and `gh` stay optional shell-outs with clean degradation.
- The GitHub storage backend (issues/sub-issues) is a proven seam with a clean
  `fail()`; implementation stays deferred until a real need appears.

[0.8.1]: https://github.com/LandryPouth/coding-flow/releases/tag/v0.8.1
[0.8.0]: https://github.com/LandryPouth/coding-flow/releases/tag/v0.8.0
[0.7.0]: https://github.com/LandryPouth/coding-flow/releases/tag/v0.7.0
[0.6.0]: https://github.com/LandryPouth/coding-flow/releases/tag/v0.6.0
[0.5.1]: https://github.com/LandryPouth/coding-flow/releases/tag/v0.5.1
[0.5.0]: https://github.com/LandryPouth/coding-flow/releases/tag/v0.5.0
[0.4.1]: https://github.com/LandryPouth/coding-flow/releases/tag/v0.4.1
[0.4.0]: https://github.com/LandryPouth/coding-flow/releases/tag/v0.4.0
[0.2.0]: https://github.com/LandryPouth/coding-flow/releases/tag/v0.2.0
