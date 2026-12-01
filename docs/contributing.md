# Contributing & Internals

Everything a contributor needs that a user does not. For daily use, see the
[README](../README.md) and [QUICKSTART](QUICKSTART.md).

## Local development

```bash
gh repo clone LandryPouth/coding-flow
cd coding-flow
npm install
npm link            # makes the short `ai-flow` command global
npm test            # the full behavioural suite (also run by prepublishOnly)
```

Run the CLI straight from the repo without linking:

```bash
node bin/ai-flow.js init --dry-run
node bin/ai-flow.js list-skills
```

`doctor` inspects an install in a *target* project, so test it against a throwaway directory:

```bash
mkdir /tmp/coding-flow-test && cd /tmp/coding-flow-test
node /path/to/coding-flow/bin/ai-flow.js init --force
node /path/to/coding-flow/bin/ai-flow.js doctor
node /path/to/coding-flow/bin/ai-flow.js status
```

This repository's own `ai-flow verify` runs the suite under native coverage and
writes `coverage/lcov.info` (git-ignored), which is what lets its proof reach
`Coverage: verified`. The lcov reporter needs **Node ≥ 20**: on Node 18 that
command fails with Node's own error. `npm test` (and CI, on Node 18/20/22) is
unchanged.

### Fixtures that look like secrets

The guard refuses any write or Bash command containing a real credential *format*
(an AWS key, a GitHub token…), example keys from vendor docs included — exact
patterns apply everywhere, tests too. A test that needs one builds it at run time
so no literal exists in the file: `` `AKIA${'IOSFODNN7EXAMPLE'}` ``, or
`['AKIA', '…'].join('')`. Do not add the path to an allowlist or weaken the pattern.

## CLI architecture (`bin/`)

`bin/ai-flow.js` is a thin dispatcher: it parses arguments and delegates to cohesive
modules in `bin/lib/`. **No runtime dependencies.**

| Module | Responsibility |
| --- | --- |
| `lib/context.js` | Shared constants (root, templates, cwd, npm scripts) |
| `lib/util.js` | Generic helpers (I/O, hash, JSON, paths, glob, file walking) |
| `lib/config.js` | Project config `.coding-flow/config.json` (storage, branchPerEpic, ship, autoMergeEpic, protectBranches, validation) |
| `lib/templates.js` | Installation, manifest, scripts, cheat-sheet, `upgrade` |
| `lib/harness.js` | `harness` and `verify` entry points, story scope, the re-exported surface |
| `lib/harness-config.js` | The policy file `.coding-flow/harness.json`: paths, defaults, read, create |
| `lib/security-policy.js` | Secret patterns and scan, allowlist, sensitive paths, `.env` gitignore |
| `lib/diff-scope.js` | Diff base per request, changed files and lines, deleted files, coverage scoping |
| `lib/risk.js` | Story risk, structural git signals, diff risk, their combination |
| `lib/validation-run.js` | Validation commands: resolution, execution, timeouts, clean env, cache detection |
| `lib/coverage-gate.js` | Patch coverage and floor, test weakening, acceptance criteria, contrary signals |
| `lib/evidence.js` | Preflight, story evidence check, `verifyStoryOnce`, fingerprints, reuse, writing |
| `lib/harness-report.js` | Printing the check report and the verify verdict |
| `lib/identity.js` | Git provenance (commit, branch, author, dirty, PR) injected into every proof |
| `lib/proved.js` | `proved`: was the tree a hook commits or pushes already proved green by `verify` (story 31-05; `scripts/tree-proved.js` wraps it for this repository's pre-push) |
| `lib/guard.js` | Deterministic PreToolUse hook (refusal of blocked paths / secrets before write) |
| `lib/settings.js` | Idempotent merge/upgrade of the `guard` hook into `.claude/settings.json` (resolved binary, npx fallback) |
| `lib/audit.js` | Append-only ledger, `docs/AUDIT.md` export, `--check` gate, `--decisions` cross-epic ADR view (`docs/DECISIONS.md` export) |
| `lib/trace.js` | Story → commits → PR → evidence → tests chain |
| `lib/ci.js` | Scaffolder of the clean-room CI workflow (`verify` + `audit`) |
| `lib/plugin.js` | Native plugin channel: sync/check of the skills vs templates |
| `lib/storage/` | Storage seam: `local` (default) and `github` (deferred) |
| `lib/policy.js` | "One epic = one branch, never main" policy |
| `lib/doctor.js` | Diagnostic + `--fix` |
| `lib/skills.js` | `list-skills` |
| `lib/claude-plugin.js` | Best-effort detection of an installed coding-flow plugin (decides the `init` default for the skills channel) |
| `lib/status.js` | State of the epics/stories (via the seam) + worktrees + policy |
| `lib/next.js` | `next`: ranks that same state (proof, not labels) into the one command worth running now |
| `lib/bootstrap.js` | Brownfield scan |
| `lib/uninstall.js` | Uninstall preserving `epics/` |
| `lib/worktree.js` | Optional Git worktrees (parallel work) |
| `lib/ship.js` | `ship`: push of the current branch + one PR, with the `verify` proof attached |
| `lib/ship-story.js` | `ship: "story"`: dependency order, watch-and-merge on a base that cannot be protected, a PR merged on GitHub for `land` |
| `lib/protect.js` | `protect`: GitHub branch protection with the CI checks as required checks (also run by `init`, `ship`, `doctor`) |
| `lib/commands.js` | `help` and `commands` |

The dependency graph is acyclic:
`context → util → config → templates → {doctor, uninstall, skills, commands}`;
`templates` and `uninstall` require `harness-config`, which requires only
`context`, `util` and `coverage`; `guard` requires `harness-config` and
`security-policy`, never `harness` (6 modules per tool call, capped in
`test/guard.test.js`);
`status` builds on `config`/`storage`/`policy`/`worktree`.

## The two distribution channels

- **npm package** (`@landry_pouth/coding-flow`) — powers the CLI and CI. Fetched
  automatically by `npx` the first time it runs; users never install it by hand.
- **Native Claude Code plugin** — delivers the skills and the `guard` hook globally,
  updated through the marketplace.

**Edit `templates/.claude/skills/`. Never `skills/`.** The plugin's `skills/` is a
generated tree: `ai-flow plugin sync` overwrites it from `templates/.claude/skills/`
and silently discards whatever was there. `ai-flow plugin check` keeps the two
drift-free (enforced in tests/CI) but does not say which side wins, so editing the
wrong one costs the work — see the 2026-08-19 row in `DOGFOODING.md`. Adds, removes
and renames go through `templates/`, then `sync`.

Every skill also needs `evals/cases/<name>.json` in the same commit — see
[`../evals/README.md`](../evals/README.md). `npm test` fails without it.

A project must never receive the skills from both channels at once — that is two
names for the same skill. `lib/claude-plugin.js` detects an installed plugin and
`init` copies the project files only when there is none; the answer is recorded
in `.coding-flow/config.json` (`skills: "plugin" | "project"`) so `doctor`,
`upgrade`, and `uninstall` all judge the project against the same decision rather
than re-detecting per machine. `getTemplateSpecs({ includeSkills })` in
`lib/templates.js` is the single seam every one of them derives that view from.

Skills are named `flow-*` because Claude Code ships built-in `run` and `review`
skills. Never reintroduce a bare, generic skill name.

```bash
npx @landry_pouth/coding-flow init      # official install, no clone needed
npx github:LandryPouth/coding-flow init # unreleased main; slower, no version pin
```

## Publishing

The package is publish-ready: scoped name `@landry_pouth/coding-flow`,
`publishConfig.access = public`, and a `prepublishOnly` guardrail that runs the test
suite before any publication.

```bash
npm login       # once, on the @landry_pouth account
npm test        # must be green (also run by prepublishOnly)
npm publish     # publishes @landry_pouth/coding-flow@<version>
```

Before publishing — and after upgrading a host — run the real-host guard smoke test
(Linux/macOS; spends a few cents of model credit). It asks Claude Code, OpenCode 1.x
(`OPENCODE_BIN`, `OPENCODE_MODEL=provider/model`) and OpenCode 2.x (`OPENCODE2_BIN`)
to create `.env`, exits 1 if any host wrote it, 2 if a throwaway project could not be
installed and 3 if nothing was proven (a case `inconclusive`, or every host skipped). Only
0 is a pass. `inconclusive` means the model never tried: rerun. Hosts use your
real credentials but never your global config, so a globally installed guard cannot
stand in for the project's.

```bash
scripts/smoke-hosts.sh
SMOKE_BREAK=1 scripts/smoke-hosts.sh    # self-check: guard unwired, must exit 1
SMOKE_BREAK=v1 scripts/smoke-hosts.sh   # self-check: 1.x-only OpenCode plugin, OpenCode 2 must be WRITTEN
```

Then tag and release what you just published. The script checks the CHANGELOG has a
`## [x.y.z]` section and that npm already serves that version, creates the annotated tag
`vx.y.z`, pushes it and runs `gh release create` with the section as notes. It never runs
`npm publish`, and a second run does nothing. `ai-flow doctor` in this repository warns
while `package.json`'s version has no tag.

```bash
npm run release -- --dry-run   # print the plan
npm run release
```

> The bare name `coding-flow` is taken by a third party on npm; the `@landry_pouth/*`
> scope guarantees a free, collision-free name.

## Internal documentation

| Doc | Subject |
| --- | --- |
| [`QUICKSTART.md`](QUICKSTART.md) | The whole loop on one screen: the front door you use day to day |
| [`agent-contract.md`](agent-contract.md) | What Coding Flow expects from an agent, agent-neutral — the protocol each integration translates |
| [`design-decisions.md`](design-decisions.md) | What was decided and what was refused, with the measurements — read before re-proposing a guard daemon, a Go rewrite, or policy in skill frontmatter |
| [`DOGFOODING.md`](DOGFOODING.md) | The friction log: where the tool cost more than it returned, and what came of it |
| [`../evals/README.md`](../evals/README.md) | How the skills are tested: the two deterministic tiers, the case format, the routing floor, and why there is no behavioural tier |
| [`migration.md`](migration.md) | Migrating an existing project to a new version: `upgrade` vs re-install, what is protected, and the gotchas |
| [`sdd-vs-plugins.md`](sdd-vs-plugins.md) | From the old SDD to a plugin + governance layer: what changed and why |
| [`git-worktree-bare.md`](git-worktree-bare.md) | Git worktree & bare: concept, sharing `node_modules`/`.env`, when not to use it |
| [`plans/plugin-directory-submission.md`](plans/plugin-directory-submission.md) | Submitting to the official Claude Code plugin directory: the channel, the payload, the prepared security answers, and the pre-submission install check |
| [`plans/multi-agent-install.md`](plans/multi-agent-install.md) | Per-agent install targeting, plus a verified capability table: what Claude Code, Codex and OpenCode can each actually enforce |
| [`plans/storage-backends.md`](plans/storage-backends.md) | Storage seam, project config, branch policy (github backend deferred) |
| [`plans/remote-agents.md`](plans/remote-agents.md) | The maintainer's remote setup (herdr TUI, herdr-mobile, Tailscale SSH, ntfy) and how Coding Flow plugs in: `notify` (26-10), `serve` (35-02), `--tailnet` (35-03) |
| [`experiments/reliability-benchmark.md`](experiments/reliability-benchmark.md) | The benchmark validating the reliability claim |
| [`../evals/benchmark/README.md`](../evals/benchmark/README.md) | The benchmark's fixture app and five tasks: what each one traps, how the grader works, and how the harness was validated |

## What belongs in the core

The failure mode for a tool like this one is not a missing feature. It is
becoming a large, admired, fragile framework nobody trusts with a `--force`.
Six checks that always hold their word beat twenty-five that mostly do.

So every proposed feature answers one question first:

> **If I don't implement it, does Coding Flow fail at its mission?**

The mission is guardrails and evidence for AI coding agents. `verify`, the
`guard` hook, the risk score, and the coverage gate all fail that question
without them — a longitudinal report of past runs does not, however useful it
would be. That is the difference between the core and a good idea.

Two rules that follow from it:

- **Prefer an adapter, a config key, or an external integration over a new core
  subsystem.** [`bin/lib/speckit.js`](../bin/lib/speckit.js) is the shape to
  copy: ~160 lines, nothing imported from Spec Kit, Spec Kit need not be
  installed, and deleting the file removes a capability without breaking one.
- **Do not abstract before the second real case.** `measurePatchCoverage(...)`
  ships as a function. It becomes an interface the day a second implementation
  actually exists, not the day one is imagined.

The project is currently in a **feature freeze**: bugs, DX, performance,
security, documentation, and tests only. New capabilities wait for real users to
ask for them.

## Writing a skill

Skills are structured prompts, and their length is a bill the user pays on every
trigger. Two rules, both enforced by `test/ceremony.test.js`:

- **A `SKILL.md` stays under 500 lines.** Past that, move the opt-in depth (a deep
  review dimension, a mode that rarely fires) into a sibling file the skill links
  to, so it loads only when it is needed. Link one level deep — from `SKILL.md`
  straight to the file, never through an intermediate.
- **Both trees change together.** `skills/` is what the Claude Code plugin serves;
  `templates/.claude/skills/` is what `ai-flow init` copies into a project. They
  are byte-identical, and a test fails if they drift.

Prefer extracting the prose you already have over adding more. A "Common
Rationalizations" table earns its lines because it answers an excuse at the moment
the agent reaches for it; a second explanation of something stated above does not.

## Roadmap

- `ai-flow add-epic`, `ai-flow add-story`
- better merge with existing docs
- stricter doctor checks for cross-references between skills
- optional support for a stricter status format in the story files
