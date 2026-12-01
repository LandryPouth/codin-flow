# Coding Flow

[![npm](https://img.shields.io/npm/v/@landry_pouth/coding-flow?logo=npm)](https://www.npmjs.com/package/@landry_pouth/coding-flow)
[![CI](https://github.com/LandryPouth/coding-flow/actions/workflows/test.yml/badge.svg)](https://github.com/LandryPouth/coding-flow/actions/workflows/test.yml)
[![license](https://img.shields.io/npm/l/@landry_pouth/coding-flow)](LICENSE)

**Evidence-based guardrails around AI coding agents.** Coding Flow checks that agent-generated changes are safe, tested, and reviewable *before* they ship: it runs your tests itself and shows `verified` only when they **actually** passed — not when the agent says they did.

**Who this is for.** If you supervise every run and press Enter on `npm test` yourself, you do not need captured proof — be honest about that. It earns its keep the moment you are *not* in the loop: reviewing a PR an agent opened while you were elsewhere, a batch run over several stories, a CI gate deciding without you watching. In those cases *"the agent said the tests passed"* is worth nothing.

Your CI already tells you whether the repository is green. Coding Flow answers the narrower question — *is **this change** proven?* — and answers it before the secret is written, not after the push.

> **Enforcement differs per host.** The CLI is host-agnostic — `verify`, `report`, `ship` and the harness work from any terminal — but the *deterministic* part of the promise, the guard refusing a write before it lands, exists only where the host can enforce it. **Claude Code**: `guard` hook. **OpenCode**: guard plugin on `tool.execute.before`, wired by default by `init --target opencode` and `init --global`. **Codex**: a sandbox profile in `.codex/config.toml`, exercised for real by `doctor`/`init` (`codex sandbox`), so the `sandbox` tier is proven, not claimed. **Gemini and Antigravity**: commands only, no verified write guard. `ai-flow report` shows the tier reached per platform. See [`docs/plans/multi-agent-install.md`](docs/plans/multi-agent-install.md) for what each host actually supports.

**What you get over plain Claude Code + a good `CLAUDE.md`:** the `guard` hook refuses to write a `.env`, a key, or a secret **before it reaches the disk** — through the editing tools *and* through the common shell write forms (`> .env`, `tee`, `sed -i`, `cp`), so the obvious leak paths are closed rather than merely discouraged (what it does not read: scripts, computed paths and the rest of [What the guard does not see](#what-the-guard-does-not-see)) — plus executed proof instead of the agent's word, fewer forgotten files, and less context burned per change. When you want it, the same executed proof doubles as an audit/evidence layer for teams that need governance. That machinery runs *for* you underneath a tiny front door; you rarely type it yourself.

Coding Flow is **not** an application framework and does not replace your stack. It installs a small working system around your repo so the agent knows what to read, what to produce, when to stop, what to validate, and how to leave a useful trace.

> **In a hurry?** Start with the [Core](#core): three commands, no stories, no skills. The workflow on top of it is [optional](#optional-layers). See **[docs/QUICKSTART.md](docs/QUICKSTART.md)** — the minimal path first, the whole loop second.

> **Start light.** Most work is `/flow-run` on a small change — a request and a targeted change, no paperwork. `/flow-run` picks its intensity from the story's risk; the heavier artifacts (Execution Packet, Context Map, the multi-point stop conditions) **only appear at `STANDARD` and `STRICT`**, and you opt into that rigor when the risk earns it. You do not fill out a packet to add a field to a form.

## Table Of Contents

- [Core](#core)
- [Optional layers](#optional-layers)
- [How it works](#how-it-works)
- [Installation](#installation)
- [Getting started](#getting-started)
- [Choosing the mode](#choosing-the-mode)
- [Core concepts](#core-concepts)
- [Skills catalog](#skills-catalog)
- [The reliability layer](#the-reliability-layer)
- [Working day to day](#working-day-to-day)
- [Context & story files](#context--story-files)
- [Stop conditions](#stop-conditions)
- [CLI commands](#cli-commands)
- [Uninstall](#uninstall)
- [Documentation](#documentation)

## Core

The product is three things, and they work in a repository that uses nothing else — no stories, no epics, no worktrees, no skills:

```bash
npx @landry_pouth/coding-flow init --minimal   # the guard, the proof layer, the friction log — nothing else
git switch -c my-change                        # ...let the agent work...
npx @landry_pouth/coding-flow verify           # runs your commands itself; verified only if they passed
```

`init --minimal` installs the guard hook, the harness config and `docs/DOGFOODING.md`. No `RULES.md`, no `epics/`, no skills. What that gives you:

- **The guard** refuses to write a `.env`, a key or a secret before it reaches the disk — through the editing tools and the common shell write forms.
- **`verify`** executes the configured commands and records verbatim pass/fail as evidence under `.coding-flow/runs/`. The evidence goes stale when the code changes afterwards, so a green result never outlives the diff it was earned on. For work tied to a story, a coverage gate checks that a risky diff carries a test (`NOT PROVEN` otherwise) and `Coverage:` names the strength of the pass; without a story, `verify` keeps the same gate as far as [epic 12](epics/INDEX.md#epic-12--core-first--guard-and-proof-stand-alone-everything-else-is-an-opt-in-layer) (story 12-01) has landed.
- **`doctor`** checks the install is really wired; **`report`** collects what the machine saw (denials, failures, install health) into one redacted file you can send.

What it does not guarantee: it reads shell text, not program semantics — scripts, computed paths and the rest are listed in [What the guard does not see](#what-the-guard-does-not-see). Pair it with `mode: strict` and OS-level isolation when the boundary must hold.

## Optional layers

Everything else is a layer you add when it pays for itself. A plain `init` (without `--minimal`) lays down the full workflow; a minimal install is never widened by `upgrade`.

| Layer | What it adds | What it costs | Enable |
| --- | --- | --- | --- |
| **Skills** | `/flow-plan`, `/flow-run`, `/flow-review`, `/flow-ship`, `/flow-status`, `/flow-next`, `/flow-recover` — structured prompts that call the harness for you | A prompt-driven workflow the agent can still misread; skills guide, only the CLI proves | Claude Code: `/plugin install coding-flow` then `/flow-setup`; others: `init --target <agent>` |
| **Stories and epics** | `epics/` with vertical stories whose acceptance criteria and risk feed `verify` | A story format and scaffolding (`RULES.md`, `docs/`) to maintain | `ai-flow init`, then `/flow-plan` |
| **Worktrees and placement** | One Git worktree per parallel chain of stories, placed and landed automatically | More checkouts on disk, and the rules that go with them | `ai-flow worktree add`; `/flow-run` places stories itself |
| **Review evidence** | A findings-first pre-merge review attached to the proof | An extra pass over the diff; independent (a fresh agent) at STRICT | `/flow-review` or `ai-flow review` |
| **Ship and auto-merge** | One PR per branch with the latest evidence in its body; optional merge once the epic is done, or each story through its own PR (`ship: "story"`) | Pushes and PRs on your behalf; needs `gh` for the PR | `ai-flow ship`, `ai-flow ship --auto-merge` |

## How It Works

Coding Flow rests on four blocks:

1. **The `ai-flow` CLI** — installs, updates, and checks the workflow files; scans existing projects; runs the security harness.
2. **The context files** — `RULES.md` and `docs/` give the agent the rules and a durable map of the project.
3. **The skills** — a small, flat set of reusable workflows, one per stage: `/flow-setup`, `/flow-plan`, `/flow-run`, `/flow-review`, `/flow-ship` — plus three read-only skills you can reach for any time, `/flow-status`, `/flow-next` and `/flow-recover`. They are **structured prompts Claude Code reads and follows** — depth (STRICT mode, deep validators, context scout) lives as opt-in sections inside `/flow-run` and `/flow-review`, not as separate skills. There is no orchestration at runtime. **A skill guides; it never guarantees.** A skill that says "run the tests before finishing" can be forgotten, misread, or interrupted — only the CLI can say `NOT PROVEN` and mean it. Skills are agent-specific guidance and are **not** part of the enforcement guarantees; they change more freely than the CLI does. They are, however, tested: a skill nobody triggers is a skill that does not exist, so `evals/` checks that each one still wins the prompts it owns, loses the ones it does not, and states its exit criteria — deterministic, zero-dependency, inside the same `npm test`. See [`evals/README.md`](evals/README.md).
4. **The security harness** — a set of **CLI checks over your repo and story files** (not a sandbox): secrets, sensitive files, a story's risk level, rollback notes, and JSON evidence in `.coding-flow/runs/`.

The daily loop:

```txt
init once  →  /flow-plan  →  /flow-run (add STRICT for sensitive work)  →  /flow-review  →  /flow-ship
```

You never chain ten commands by hand: the `/flow-run` skill calls the harness automatically when `ai-flow` is available.

## Installation

**Platforms.** The test suite runs in CI on Linux (Node 18, 20, 22), macOS and Windows (Node 22). The CLI needs Node 18+ and git. On Windows the Claude Code guard hook is a POSIX `sh` command and is not covered by CI there, and `worktree autoland` can leave its landed worktree directory behind (a known open bug); the tests that depend on a POSIX shell are skipped on Windows, each with its reason (see `epics/epic-10-execution-and-ship-safety/story-10-03-ci-on-windows-and-macos/tasks.md` ([archived](epics/INDEX.md#epic-10--execution-and-ship-safety))).

**Claude Code** installs through its plugin, once for every project. In the Claude Code prompt:

```text
/plugin marketplace add LandryPouth/coding-flow
/plugin install coding-flow
```

Then run `/flow-setup` once in each repo (see [Getting started](#getting-started)).

**Every other agent has no plugin.** Install the commands into each project instead, then **restart your agent** so it reloads them:

```bash
# in the root of your repo — pick the line for the agent you use
npx @landry_pouth/coding-flow init --target codex
npx @landry_pouth/coding-flow init --target opencode
npx @landry_pouth/coding-flow init --target gemini
npx @landry_pouth/coding-flow init --target antigravity
```

| Agent | How it installs | Commands land in | You type | Write guard |
| --- | --- | --- | --- | --- |
| **Claude Code** | plugin (global) + `/flow-setup` per repo | the plugin, or `.claude/skills/` without it | `/flow-run` | yes — hook |
| **Codex** | `init --target codex` | `.codex/skills/` | `$flow-run` | yes — sandbox profile |
| **OpenCode** | `init --target opencode` | `.opencode/skills/` (or `.claude/skills/`, see below) + `.opencode/commands/` | `/flow-run` | yes — plugin |
| **Gemini CLI** | `init --target gemini` | `.gemini/commands/coding-flow/` | `/coding-flow:flow-run` | no |
| **Antigravity** | `init --target antigravity` | `.agent/skills/` | by name, e.g. `flow-run` | no |

**OpenCode gets skills, like Claude Code, plus a `/` menu entry for each.** The model picks a `flow-*` skill up on its own from its description. OpenCode's TUI does not list skills in its `/` autocomplete (only under `/skills`), so each skill also gets a short command of the same name in `.opencode/commands/` that hands over to it: type `/flow-` and they all appear. The guard is a plugin on `tool.execute.before` that runs inside OpenCode's own process (no `node` needed on `PATH`) and covers `write`, `edit`, `apply_patch` and `bash`, subagents included.

**Claude Code and OpenCode in the same repo.** OpenCode also reads `.claude/skills/`, so when the Claude skills are in the project it uses them and Coding Flow writes no second copy into `.opencode/skills/` (two copies of one skill make OpenCode warn and keep one). Each agent keeps its own guard: the hook for Claude Code, the plugin for OpenCode. Run `init --target …` once per agent; `init` and `upgrade` keep every recorded agent in step. With a global OpenCode install as well, OpenCode prefers the global copy of a skill over the project's `.claude/skills/` one, so keep it current with `ai-flow upgrade --global`.

**OpenCode, once for every project.** OpenCode loads user-level skills, so you can install them one time instead of per repo:

```bash
npx @landry_pouth/coding-flow init --global --target opencode            # the 7 flow-* skills, their /flow-* commands + the write guard, everywhere
```

Then open any repo in OpenCode and type `/flow-setup`: it scaffolds Coding Flow there (OpenCode is detected from `OPENCODE=1`, so no `--target`). Update with `ai-flow upgrade --global`, remove with `ai-flow uninstall --global`. The files live in `~/.config/opencode/skills/`, `~/.config/opencode/commands/` and `~/.config/opencode/plugins/` (or under `$XDG_CONFIG_HOME/opencode`). A skill you edited is never overwritten.

OpenCode reads `CLAUDE.md` as a fallback but does not follow its `@RULES.md` import, so a per-project install also adds `"instructions": ["RULES.md"]` to `opencode.json` — that is what puts your rulebook in the model's context.

**The one trap: `--target`.** Without a plugin, Coding Flow only guesses your agent from what it can confirm: `CLAUDECODE=1` or `OPENCODE=1` in the environment, or a `.claude/` or `.codex/` folder. In a Gemini or Antigravity project (or an OpenCode started from a terminal that is also inside Claude Code) it cannot tell, so without `--target` it installs **no commands** and says `unrecognized`. If your commands do not show up, check that first: re-run `init` with `--target`.

Other things that look like a bug and are not:

- **Commands missing after a successful `init`** — restart the agent; it reads commands at startup.
- **Using several agents in one repo** — run `init --target …` once per agent; each keeps its own guard, and Claude Code and OpenCode share one skill set.
- **OpenCode, upgrading from 0.11** — the commands in `.opencode/command/` become skills in `.opencode/skills/`. `ai-flow upgrade` (or `ai-flow upgrade --global`) moves them and removes the old files it wrote; one you edited is kept and named. Older installs in `.opencode/command/coding-flow/` (typed `/coding-flow/flow-run`): delete that folder by hand.
- **OpenCode shows no `/flow-*` after an earlier global install** — 0.12.0 wrote skills only, which OpenCode's `/` menu does not list. Run `ai-flow upgrade --global` and restart OpenCode; `doctor` says so in an OpenCode project.
- **Codex says the guard is not active** — Codex ignores a project's `.codex/config.toml` until the project is trusted. Open it once with `codex` and accept, then run `ai-flow doctor`.
- **A guard refusal** — the agent is told what was refused and asked not to retry under another name, path or tool; every refusal is logged in `.coding-flow/denials.jsonl`, and a call it could not judge in `.coding-flow/guard-unchecked.jsonl`.
- **`mode: strict`** — set `"mode": "strict"` in `.coding-flow/harness.json` for a hard boundary (a team repo, a client codebase, an unattended agent): a call the guard could not check is refused (`not checked, refused in strict mode: …`) instead of allowed and logged, on Claude Code and OpenCode alike. The cost is the occasional refusal of a command the guard cannot read (`$VAR` targets, `xargs sh -c`); the way out is to write the path out. Without it (`standard`) such calls stay allowed and visible in `ai-flow report`. `ai-flow doctor` prints the posture in force. Strict alone never refuses a write to `harness.json`, so you can always switch back — which also means an agent can: for a boundary the agent cannot lower, add `.coding-flow/harness.json` to `blockedPaths` and edit it yourself.
- **`ai-flow: command not found`** — use `npx @landry_pouth/coding-flow <command>`, or `npm install -g @landry_pouth/coding-flow` once.

## Getting Started

Coding Flow has **two layers**, installed in **two different places**. This split is the key to using the tool correctly — and the source of most early confusion.

| Layer | What it is | Where it lives | How often |
| --- | --- | --- | --- |
| **Tooling** | The skills (`/flow-plan`, `/flow-run`, …) and the `guard` hook | Your Claude Code config — **global** | **Once**, ever |
| **Project scaffold** | `RULES.md`, `docs/`, `epics/`, `.coding-flow/`, CI | The project's own Git repo — **per project** | **Once per repo** |

The **tooling** is *how you work*, so it follows you everywhere. The **scaffold** *describes one project*, so it is committed, reviewed in PRs, and shared with teammates and CI.

**Step 1 — install the tooling (global, once).** In the Claude Code prompt:

```text
/plugin marketplace add LandryPouth/coding-flow
/plugin install coding-flow
```

`marketplace add` registers this repository as a plugin source (the model is decentralized — nothing to submit to a central store); `install` activates the plugin. The skills and `guard` hook are then available in **every** project, updated through the marketplace.

**Step 2 — scaffold each project (per repo, once).** Easiest, without leaving Claude Code:

```text
/flow-setup
```

It runs `init` for you (non-destructive) and points you to `/flow-plan`. The terminal equivalent is `npx @landry_pouth/coding-flow init`, which writes `RULES.md`, `docs/`, `epics/`, `.coding-flow/config.json`, and the `flow:*` scripts into the repo, ready to commit.

**Step 3 — work.**

```text
/flow-plan     break a capability into vertical stories
/flow-run      implement a story; the guard blocks secrets automatically
```

**Do I need both steps?** If you use Claude Code, yes — Step 1 once, Step 2 per repo. If you only use the CLI/CI (no Claude Code), skip Step 1 and just run `init` per repo. Two misconceptions to avoid:

- **"I installed the plugin, so my project is ready."** No — the plugin gives you the commands globally, but a fresh repo has nothing for them to act on until `init` runs inside it.
- **"I need to install the npm package myself."** No — `npx` fetches it automatically (Step 2). The `guard` hook then runs that package's binary **directly from disk** (bundled with the plugin, or resolved when `init` runs) — it never re-fetches through `npx` on every write, so it stays fast even offline.

### One Skill, One Name

The skills can reach you through either layer — the plugin (as `coding-flow:flow-run`) or the project's own `.claude/skills/` (as `/flow-run`). Getting **both** would leave you with two commands doing the exact same thing, so you never do:

- `init` detects the plugin. Installed → it skips the copy, and the plugin serves the skills. Absent → it copies them into the repo, so a teammate who clones without the plugin still gets the workflow.
- The decision is written to `.coding-flow/config.json` as `"skills": "plugin" | "project"` and **committed**. Every later command reads that record instead of re-detecting, so the install cannot behave differently on your machine and your teammate's.
- Override it whenever you want: `init --with-skills` / `--no-skills`, or `upgrade --with-skills` / `--no-skills` to switch an existing repo. Switching to the plugin removes the project copies (a file you edited yourself is reported and kept, never deleted).
- **Already installed? Just `upgrade`.** A project from before this release has no recorded choice, so the first `upgrade` makes it — detecting, recording it, and removing the now-duplicated copies. No second `init`, no flag. A project that *has* a recorded choice is never second-guessed, even on a machine that would detect otherwise.

**What if the detection is wrong?** It is built to fail in the harmless direction. A plugin counts as installed only when the skills it would serve are visible on disk — a name in Claude Code's registry is a claim, not evidence. So a corrupt or unfamiliar config, a registry entry left behind by an uninstall, a half-finished install, or a cache directory that survived a removal all resolve to "no plugin", and you get the project copy: at worst two names for one skill, never zero. The reverse — skipping the copy while nothing serves the skills — is the outcome that would actually break your workflow, and it takes a real plugin, with real skills, declaring itself in its own manifest. `init` and `upgrade` always print which channel won and why. Every one of these cases is a test in `test/plugin-detect.test.js`.

**Why `flow-` at all?** Claude Code ships its own `/run` and `/review`. A skill named `run` would sit right next to a built-in that does something completely different — "launch the app" versus "execute a story". The prefix makes each command mean exactly one thing.

## Choosing The Mode

`/flow-run` picks its intensity from the story's risk, but you can name it. One skill, four intensities:

| Situation | Command | Why |
| --- | --- | --- |
| Small isolated fix, text, local styling | `/flow-run` (QUICK/FAST) | Lowest context cost. No ceremony. |
| Normal product feature | `/flow-run STANDARD` | Balance of one-shot, validation, and cost. |
| Auth, permissions, admin, payment, migration | `/flow-run STRICT` | Stronger validation and security checks. |
| Edit point unclear or cross-module | `/flow-run` (scout pre-step) | Maps the context without polluting the implementation. |
| Plan several stories | `/flow-plan` | Creates a vertical epic and implementation-ready stories. |
| Clarify a fuzzy requirement | `/flow-plan` (Clarify First) | Asks the blocking questions before coding. |

`SCOUT` is not an execution mode — it is an optional pre-step inside `/flow-run` for unclear or cross-module edit points. Context is reduced to save tokens, never to split the feature: once the edit points are clear, the agent implements, tests, validates, and documents in the **same pass**.

## Core Concepts

- **Epic** — a small shippable product capability, short enough to start shipping quickly. Folders: `epics/epic-NN-name/`.
- **Vertical story** — delivers an observable user or system outcome; never split by technical layer ("Admin can create and publish a post", not "Create DTOs / Build backend / Build frontend"). Folders: `story-NN-MM-name/`.
- **Execution Packet** *(STANDARD/STRICT only)* — scope, exclusions, validations, stop conditions, rollback notes. Keeps the agent from coding with a fuzzy scope.
- **Context Map** *(STANDARD/STRICT only)* — the anti-token-waste artifact: likely files, searches to run first, probable edit points, risks, zones to avoid, context budget.
- **Implementation Context** — a short block in each generated story that helps the agent start in the right place without re-reading the whole project.

## Skills Catalog

A small, flat set. You pick any of them directly; there is no macro/atomic hierarchy to chain by hand.

| Skill | Use |
| --- | --- |
| `/flow-setup` | Scaffold Coding Flow into the current repo from Claude Code (once per repo). |
| `/flow-plan` | Turn an objective into a vertical epic and implementation-ready stories. Includes opt-in sections for clarifying fuzzy requirements and bootstrapping a brownfield codebase. |
| `/flow-run` | Execute one story end-to-end. Picks QUICK/FAST/STANDARD/STRICT by risk; STRICT adds security validation. Context scout and TDD are inline modes. |
| `/flow-review` | Findings-first pre-merge review. Each dimension (architecture, tests, security, quality, E2E) has an opt-in deep section for high-risk work. |
| `/flow-ship` | Commit a dirty tree, push the branch, and open/update one PR, with the latest verify evidence attached. |

The five above follow the workflow stage by stage. Three more are read-only,
not tied to any stage — reach for them any time, in parallel with everything else:

| Skill | Use |
| --- | --- |
| `/flow-status` | Where every epic and story actually stands — proof-derived state, worktree links, branch policy. |
| `/flow-next` | The one command worth running right now, ranked from that same state. |
| `/flow-recover` | Assess an existing codebase into `docs/recovery/map.md` and `findings.md`: hotspots, test gaps, secrets in the tree and history, then per-dimension inventories with every finding traced, refuted, mitigated or accepted. Read-only on application code. |

The depth that used to live in separate `agent-*` and `*-check` skills — the deep
validators, the multi-agent worker roles, the context scout, TDD — is **not gone**;
it moved into opt-in sections of `/flow-run` and `/flow-review`, so nothing capable was lost
while the front door shrank from thirty skills to eight.

**Why no `verify` skill?** Because verification is not a decision you make — it is
something the machine owes you. `/flow-run` runs it on every story, `ai-flow status`
and CI read its result, and `ship` attaches it to the PR. You never have to ask for
it. When you do want it on demand — re-proving a story that went `stale` after a
one-line edit — that is `ai-flow verify --story <path>` in the terminal, not a slash
command. A skill is a verb you need; verify is a fact you need to trust.

## The Reliability Layer

The harness turns *advisory* guardrails into *executed* ones, attached to an identity and verified out of the agent's hands. It does **not** sandbox the agent, intercept every shell command, replace your tests/lint/reviews, or guarantee an app is secure — it catches obvious mistakes and leaves usable proof.

- **`guard` — deterministic enforcement.** A PreToolUse hook refuses writing a `.env`, a key, or content containing a secret **before** it reaches the disk (exit 2). It watches both doors: the editing tools (`Write`/`Edit`/`MultiEdit`/`NotebookEdit`) and `Bash` — redirections and heredocs (`> .env`), `tee`, `sed -i`, `cp`/`mv`/`ln`/`install`, `dd of=`. It parses shell text, not program semantics, so a write a script performs, or a path computed at run time, is out of reach ([What the guard does not see](#what-the-guard-does-not-see)) and the after-the-fact `harness check` stays the net for it. Wired into `.claude/settings.json` by `init`; also travels with the plugin. It runs the package's own binary, resolved locally at install — no `npx` in the write path, so enforcement costs milliseconds.
  - **Detectors are the project's, not ours.** `harness.json` carries the patterns in full, so you can read, edit, extend, or delete them. Each is `exact` (a real credential *format* — Stripe, AWS, GitHub, a private-key block) or `heuristic` (a *shape*, like `password: "…"`). Only heuristics are relaxed by `secretScanAllowlist`, which covers docs, story files, tests, and fixtures by default — so an example in your documentation is allowed while an AWS key in that same file is still refused. A pattern you write wrong is reported by `harness check` instead of silently scanning nothing.
- **`verify` — executed proof.** Runs the declared validation commands (config `validation.commands`, the `## Commands` block of `plan.md`, or `package.json` scripts), captures their exit codes verbatim into `.coding-flow/runs/*-verify.json`, and fails if one breaks or none ran. Declare `validation.quality` (lint, format-check, `jscpd`) and it runs in the same pass; `validation.security` (`npm audit`, `govulncheck`, `pip-audit`, `gitleaks`, `semgrep`) runs after it, and a scanner that could not run (missing, offline, timed out) is reported **not examined** — a warning, a failure under strict — never a pass. Declare `validation.fix` (`eslint --fix`, `prettier --write`) and those fixers run first: the checks judge the fixed files, and verify lists what they changed, uncommitted. `bootstrap --scan` suggests the recipes that fit the repository. Each proof binds to a content token of the working tree and a toolchain fingerprint, so a green run that no longer matches the code reads as `stale` until re-verified.
  - **Coverage gate — a green suite is not a covered change.** On risky work, `verify` also reads the branch's diff: if behavior changed and no test file did, it reports `NOT PROVEN` (exit 1) instead of `verified`, because a suite that was already green before the edit proves nothing about it. Narrow on purpose — low-risk work, docs/story/lockfile-only diffs, and repos where the diff cannot be read never trip it. A change that genuinely cannot carry a test declares a `## Test Exemption` section in its story, or `--test-exemption "<reason>"`; the reason is copied verbatim into the evidence and the PR body, so the escape hatch leaves a mark. Off with `requireTestChange: false`.
  - **Would the tests notice the changed lines being broken?** Opt in with `mutation: { command, maxMutants }` in `.coding-flow/harness.json` (`command` takes `{files}`, e.g. `node --test {files}`; `link: ["node_modules"]` symlinks dependencies into the throwaway tree; `timeoutMs`, default 30 min, bounds the whole probe). JavaScript and TypeScript only. On a `high` risk diff, or under `--claim refactor`, `verify` mutates the diff's added lines one operator at a time (`<` → `<=`, `===` → `!==`, `&&` → `||`, `true` → `false`…) in a throwaway worktree, sampling at most `maxMutants` sites with the tree token as the seed, and runs the command per mutant: the test files the diff touched, or — when it touched none, as in a refactor — every committed file matching `testGlobs`. Each surviving mutant is listed by `file:line` and operator; it is a contrary signal, so it lowers the verdict to NOT PROVEN only under `mode: strict` (or `failOnContrarySignals` on a high-risk diff), and a `## Mutation Exemption` section naming `file:line` excuses it, its text kept in the evidence. The mutants run on the committed HEAD: with uncommitted changes to a tracked file (prose and Coding Flow's own files aside), with no site in the diff's committed JS/TS lines, or when the budget runs out, the probe is reported as not examined (a failure under strict, never replayed from the cache). A probe that ran records the HEAD it mutated, and its proof is not replayed at another HEAD. The scan is heuristic (strings and comments skipped by a line scanner, equivalent mutants are a human call), and the throwaway worktree shares the repository's refs, stash and git config.
  - **A bug fix needs negative evidence.** `verify --red-at-base` runs the diff's added or modified test files (`testGlobs`) at the merge base and at HEAD in two throwaway worktrees, set up identically — the HEAD test files copied into the base tree, dependency directories and `.env` symlinked — and passes only when the test **fails at base and passes at HEAD**. Declare the targeted command as `redAtBase.command` in `.coding-flow/harness.json` (`bootstrap --scan` suggests `node --test --test-reporter=tap {files}` for a Node project); `{files}` becomes the test paths. Only node's own test runner is read, in TAP. Passing at both sides means the test never demonstrated the finding; failing at both means it does not run on the fix. The base side counts as red only when the TAP output shows a test from the diff that started and failed (a red from another test, or a diff that changes no JavaScript/TypeScript code, is refused): a file that never reached its tests (a missing module or export, a syntax error, a failed hook), a timeout, or any other runner's output (Jest, Vitest, Go, pytest) is refused, and so is a diff that changes anything but plain JS/TS code and tests — fixtures, config, test setup, a file the command or a `package.json` script names, a symlink. Both worktrees are removed on every path, and the flag needs the test and the fix committed — HEAD is one side of the comparison.
  - **Monorepos: one report per package is fine.** `verify` reads every fresh report under `coverageReports` (globs allowed, e.g. `apps/*/coverage/lcov.info`; in a pnpm/npm workspace `*/*/coverage/lcov.info` is tried by default), resolves each against its package root and merges them. Your suite must emit them, e.g. with turbo: `"test": "turbo run test -- --coverage"`. A changed file in a package with no report is *unmeasured* (never "uncovered"): it needs a test file changed in its package and caps the run at `evidence`.
  - **It names how strong the proof is.** "A test file changed" and "92% of the added lines ran" are not the same claim, so they are not printed in the same voice. Every verdict lands on a named rung — `verified` (the added lines were measured and enough of them executed), `evidence` (a test file moved, nothing measured it), `exempted` (a human wrote down why), `not-required`, `missing` — and the rung travels into the evidence JSON, the PR body, and the `run` report. `evidence` also says how to earn `verified`: emit a coverage report (`lcov.info`, `coverage-final.json`) from the suite this run executes.
  - **A weakened test is not a test.** `evidence` is earned when a test file moves alongside a behavior file — so the cheapest way past the gate was to touch a test, and deleting an assertion, adding `.skip`, or removing the file all count as touching one. The direction is now read: a diff whose test changes are *only* weakening lands where a diff with no test change lands. `.only` counts as weakening, because it does not skip the test it marks — it silently skips every other one in the file. Weakening is reported at **every** rung, including `verified` and including under an exemption: a measured 92% next to three deleted tests is still three deleted tests. Regexes over a diff, not a parse — which is why the finding informs the rung and reports itself rather than blocking on its own.
  - **It shows the claims it cannot prove.** `verify` proves that the declared commands ran and passed — it says nothing about the story's acceptance criteria, so a story could go green with every criterion unimplemented. A green verify now lists the criteria still unticked in `spec.md`, under the verdict. It is information, not a gate: no configuration, no effect on the exit code, and nothing printed on a red run. It deliberately does **not** bind a criterion to a named test — that binding would be written by the same agent that writes the code, and a declaration the agent authors can safely *lower* what the tool asserts (`## Test Exemption`) but never raise it.
  - **It never asks for coverage a suite cannot give.** `nonBehaviorGlobs` excludes what no test can execute — type declarations (`*.d.ts`), build/tool config, generated code — so those are not asked to prove a unit test ran over them. A migration (`**/migrations/**`, `**/*.sql`) that also matches a `highRiskPaths` pattern, default or the project's own, is behavior all the same: a `DROP COLUMN` needs a changed test or a declared `## Test Exemption`, never a silent `not-required`. A gate that fires on a case the developer cannot legitimately fix is a gate they learn to switch off.
  - **Risk comes from the diff. Prose can only raise it a little.** Story text is written by the agent, so a score read from that text is a score the agent controls — describe an auth change as "update the login page" and every gate keyed on risk quietly stands down. The paths in `highRiskPaths` (auth, migrations, schemas, payments, secrets, webhooks) therefore raise the risk on their own, and **only** the diff can reach `high`. Prose tops out at `medium`, because a story names what it is *near* as readily as what it changes: read literally, 39 of 39 real stories once scored `high` — `auth` matching inside "author", `token` inside "design tokens", `migration` inside a story titled *color migration* — and STRICT stopped discriminating between a schema change and a heading change. Three consequences: wording a story mildly cannot lower the bar, wording it dramatically cannot buy ceremony it does not need, and the gate works on a branch with **no story at all** — so the proof layer is usable without adopting the `epics/` layout.
- **Reads your spec format, not only ours.** A [Spec Kit](https://github.com/github/spec-kit) feature directory already holds `spec.md` / `plan.md` / `tasks.md` — the same three roles a story has — so `verify` treats it as one. In a project with a `.specify/` directory, `ai-flow verify` with no `--story` scopes itself to the active feature, resolved the way Spec Kit resolves it (`SPECIFY_FEATURE_DIRECTORY`, then `.specify/feature.json`, then the branch name), and says which source it used. Risk is scored from the spec, commands still come from config or `package.json`, and no `epics/` directory is created. Nothing is imported from Spec Kit and it does not need to be installed — if the directories are there, they can be read. The point is not to define how you write specs; it is that however you define the work, the execution can be checked.
- **`run` — one report over many stories.** `ai-flow run` (all stories, one `--epic`, or one `--story`) verifies each story for real, writes its per-story proof, and emits one aggregated `*-run.json` report. It orchestrates; an executor *driver* runs the work — today only `none` (verify what's already implemented), with agent drivers a reserved, pluggable seam. Afterward `status` reflects the fresh proof.
- **`report` — the return channel.** When the tool is the problem, `ai-flow report` collects it into one file: every guard denial, every verify failure with the lines that explain it, the risk/coverage/mode distribution, and whether the install is actually wired. It measures nothing new — it reads back what the harness already recorded — and it exists because the alternative is a description. Someone who hits a bad gate remembers "it blocked something", not which pattern fired on which path, and a tool that argues executed proof beats assertion cannot collect its own bug reports by assertion. **Redacted by default**: paths relative to the project, home directory and username masked, and no secret value ever written down — only the name of the pattern that matched. `--raw` keeps everything for your own repositories. Its manual companion, `docs/DOGFOODING.md`, records the friction a machine cannot see and ships with every install, including `--minimal`.
- **`audit` / `trace` / `ship` / `ci`.** `audit` aggregates proofs into an append-only ledger (`--export` writes `docs/AUDIT.md`, `--check` is the "no merge without a green verify" gate); `audit --decisions` is a separate, read-only mode — a cross-epic view of every story's recorded `## Decisions`, `--export` writing `docs/DECISIONS.md` (generated, never hand-maintained); `trace` walks story → commits → PR → evidence → tests; `ship` injects the latest proof into the PR body; `ci init` scaffolds a clean-room workflow replaying the per-story `run` (or `verify`) + `audit --check`.

**What the proof does and does not claim.** `verify` executes your declared commands and captures their real exit codes, so the agent **cannot lie about having run them or about the result** — a green story means the machine ran the checks and they passed. The coverage gate adds the next link: on a risky story, a green run that added no test is not accepted as proof, so "verified" can no longer mean "rode along on a suite that was already passing." It still does **not** prove the *code is correct*: the agent writes both the code and the tests, so a weak suite proves only that weak tests pass, and the agent still chooses which commands `plan.md` declares. The value is removing the "did you actually check?" trust gap and forcing the change to be covered — not certifying correctness.

**Where this actually pays off** (see *Who this is for* above): a batch `ai-flow run` that verifies several stories and hands you one proof report, a CI gate that decides without you watching, a teammate reviewing a PR who wasn't there when it ran. An executed, provenance-stamped result is the only thing that survives the handover.

We are validating this claim honestly with a small vanilla-vs-coding-flow benchmark on five escalating tasks — methodology and first results (one run per cell: indicative, not a rate) in [`docs/experiments/reliability-benchmark.md`](docs/experiments/reliability-benchmark.md).

### What the guard does not see

The guard reads the tool call and the shell text, not what a program does once it runs. Out of its reach:

- **Scripts and compiled programs** — `bash script.sh`, `make`, a binary: what they write is invisible to it.
- **Computed paths** — a name built at run time (`'.e'+'nv'` inside `node -e`). A shell variable in a write target is reported `unchecked`, not allowed.
- **Network downloads** — `curl … | sh`, a package's install script.
- **TOCTOU** — a path checked now and swapped (a link replaced) before the write lands; a pre-tool hook cannot close that race.
- **Writes by the tools your validation commands run** — tests, builds and formatters launched by `verify` write wherever they write.
- **A copy into a directory the same command creates** (`mkdir d && cp .env d`), and **case-insensitive mounts on Linux** (WSL `/mnt/c`: `.ENV` is not `.env` to the guard there).
- **Nested projects** — the policy comes from where the session started: a nested project's files are judged by the outer policy from outside it; a `.coding-flow/` between the outermost and the nearest one (and its `mode`) is not read — only OpenCode's strict fallback honours that `mode`; a nested git repo with no `.coding-flow/` gets the default policy; a `$HOME` that is a git repo makes `~/.coding-flow/` govern every project under it.

When the boundary must hold, use `mode: strict` plus OS-level isolation — a container, a devcontainer, a sandboxed agent mode.

## Working Day To Day

**Story status** — `ai-flow status` (add `--json`), or `/flow-status` without leaving Claude Code, lists epics/stories and their state, backed by executed proof, not prose: an explicit `## Status` override wins, otherwise the latest `verify` (green → `verified`, red → `blocked`, code changed since → `stale`), and only then a fallback heuristic. So `verified` means the machine actually ran the validation and it passed.

**What to do next** — `status` describes state, `ai-flow next` (or `/flow-next`) decides: it ranks that same state (blocked stories first, then a "done" claim with no captured verify behind it, then stale proof, then a proven story with unshipped work, then a planned story with no worktree yet) and prints the one command worth running right now (`--all` for the whole ranked queue). It is read-only and scoped to the checkout it runs from — with several worktrees open in parallel, each terminal's `next` answers for *that* worktree, not a global view across all of them. When something only you can do is waiting — a `## Human to-do` item such as `- [ ] (before: deploy) Run the backfill in production`, a Needs you question — `next` prints it first, under **We need you**, `before: deploy` items on top; `ship` and `land` repeat the `before: deploy` ones, and `ai-flow todo done <id>` ticks one. `ai-flow todo` opens with the count per group (`Waiting on you: 8 before deploy, 14 to do later, 31 to check by hand`), prints the `before: deploy` items and summarises the rest (`--all` for every item with its id); `ai-flow todo drop <id> --reason "obsolete since epic 30"` sets aside one that no longer applies — the line is ticked and keeps the date and the reason (`- [x] (set aside 2026-11-25: obsolete since epic 30) …`); `--dry-run` shows it first. When nothing is left to run, `next` ends with **Ideas**: at most three things the repository itself names as next — an unchecked line of `docs/roadmap.md`, a deferred criterion, an unconfirmed assumption, a "Later" item of a landed epic, a code marker you declare in `ideas.markers` — each with its id, size and source. `ai-flow ideas scan` keeps them in `docs/ideas.md`; `ai-flow idea plan <id>` prints the `/flow-plan` prompt to paste, `idea park <id>` and `idea kill <id> "why"` put one aside for good.

**Parallel work (worktrees)** — *optional* support to develop genuinely independent features in parallel, each in its own Git worktree, without any runtime dependency:

```bash
ai-flow worktree add feat/payments        # worktree + branch, wires .env / deps
ai-flow worktree add --story epics/epic-03-kyc/story-03-01-kyc-upload
ai-flow worktree list
ai-flow worktree remove feat/payments     # removes the worktree, keeps the branch
```

Worktrees are placed as **siblings** (`../<repo>-worktrees/<name>`), not inside the repo, so tools like `tsc`/eslint/jest and `git clean -fdx` can't reach them. With `--story`, the worktree↔story mapping is stateless (resolved by branch name). Worktree concepts and trade-offs: [`docs/git-worktree-bare.md`](docs/git-worktree-bare.md).

**Inside [Herdr](https://herdr.dev)** (`HERDR_ENV=1`), `worktree add` and `place` also open the new worktree in Herdr's sidebar (`herdr worktree open --no-focus`, labelled with its story number), and `remove` / `land` close that workspace first — unless an agent runs in it or the command runs from it. A worktree removed another way (`git worktree remove`, a deleted folder) leaves the sidebar on the next `ai-flow` command that reads the worktrees (`worktree list`, `status`, `next`…), with the same exceptions. A worktree on a disk that is not mounted counts as gone too; `git worktree lock <path>` keeps its workspace open. Herdr is never required: outside it, without the `herdr` binary, or with `AI_FLOW_HERDR=0`, nothing changes, and a Herdr call that fails is ignored.

**A story's app has an address** — `ai-flow serve -- pnpm dev` (or `-- next dev -p {port} -H {host}`) runs the dev server on a port that belongs to the checkout (`serve.ports`, default `3100-3199`; the same worktree keeps the same port), asks it to listen on `127.0.0.1` only (`PORT`, `HOST`, `HOSTNAME`), prints `serve: http://127.0.0.1:<port>` once it answers, and warns when it listens on every interface. `worktree remove` and `land` stop what it started — only that, checked by start time (and, on Linux, cwd); where the start time cannot be read, as on Windows, nothing is signalled — and `ai-flow serve --list` shows what runs where.

**A vault that keeps what every project learned** (optional, off by default) — one Markdown folder you own, readable in Obsidian, outside every repository:

```bash
ai-flow vault init ~/notes/vault --adopt   # records the path in ~/.config/coding-flow/config.json
ai-flow vault status                       # on or off, and which source decided
ai-flow vault export                       # one row per done story not in the vault yet
```

Once a vault is provided, every `worktree land` (and `autoland`) appends a row to `coding-flow/projects/<alias>/landed/<yyyy-mm>.md` — rounds, verdicts, P0–P3 counts, PR, proof, duration — and a sanitized event to `events/<yyyy-mm>.jsonl`. Only `coding-flow/` is written; when the vault is its own git repository, those files alone are committed, never pushed. What leaves the project is an allowlist (slugs, counts, titles, repo-relative paths) checked by the secret detector; a vault failure never fails the land. `AI_FLOW_VAULT=<path>` names an initialized vault for one shell, `AI_FLOW_VAULT=0` turns it off; a project's own repository is never a vault, and a vault's git hooks never hold a land (every call is bounded). Limits: [`docs/rules-and-limits.md`](docs/rules-and-limits.md#vault-story-21-02-opt-in).

**One PR per feature** — from a worktree or any feature branch, `ship` commits any
dirty tree (behind the same secret scan as `harness check --quick`), pushes, and
opens **one** idempotent PR against the base (via `gh` if available):

```bash
ai-flow ship                       # commit + push + PR to the default branch
ai-flow ship --base develop --draft
ai-flow ship --no-commit           # push existing commits only, old behavior
ai-flow ship --all                 # commit the whole dirty tree, not only the story's files
ai-flow ship --dry-run
```

**Auto-merge** — the `ship` setting in `.coding-flow/config.json` says how a proven
story reaches the base: `"manual"` (the default: `ship` is a step you run),
`"epic"` or `"story"`. With `"epic"` (what `autoMergeEpic: true` still means),
`ship` merges its PR itself via GitHub's native auto-merge, but only once every
story in the current branch's epic has an actual captured green verify (a written
`## Status: done` alone does not count — see Auto-Merge in the `/flow-ship`
skill), and never on a draft PR or one that conflicts with the base. With
`"story"`, each story ships itself: closing it (`ai-flow worktree autoland`) runs
`ship` for its branch and arms auto-merge on that PR once the story is proven and
every story it depends on (the epic's dependency tree; directory order without
one) has shipped — `done` on `origin/<base>`, or its PR merged; anything unread
holds it — never a local merge. On a base that cannot be protected (a private
repository on GitHub Free, "Allow auto-merge" off), it watches the PR's own checks
and merges only when every one is green, never a PR with no checks, then lands.
Once GitHub merged it, `ai-flow worktree land` fast-forwards the base to the remote
and removes the worktree and branch, with no second merge (`ai-flow next` says
so); a PR `gh` cannot read is never landed by a local merge. With no GitHub origin
no PR can exist, so the story lands locally and says why (`doctor` warns
`ship_story_no_pr`). `ai-flow rules ship` shows the mode in force:

```bash
ai-flow ship --auto-merge                          # force-enable for this run
ai-flow ship --auto-merge --merge-method squash
```

GitHub's auto-merge waits only on **required** status checks: on an unprotected
base it merges at once, CI or not. So `ship` never arms it on a base with no
required check — it protects the base first when it can, otherwise it opens the
PR without auto-merge and says why. `init` protects the default branch and
`baseBranch` the same way (`--no-protect`, or `protectBranches: false`, skips it),
and `ai-flow protect` does it by hand:

```bash
ai-flow protect --dry-run          # what would change, nothing sent
ai-flow protect --branch develop   # require the CI checks develop and its pull requests both report
```

`protect` requires the check runs GitHub reports both on the branch's latest
commit and on the head commit of every one of the last 5 pull requests into it
(`strict: false`, no reviews, no force push, no deletion): a check that runs only
on push (deploy, release, pages), or only on some pull requests (forks only, a
`paths:` filter on one workflow), would keep a pull request pending forever, so it
is never required. When checks would be added and one of those pull requests ran
no checks at all (a `paths:` filter on the whole CI), it exits 2 and sends nothing
(a branch that already requires every check is left alone, exit 0, without
reading the pull requests): an unprotected
branch stays unprotected ("a recent pull request ran no checks (a `paths:` filter?) — requiring checks would block such pull requests forever"),
and a branch already protected is left as is, nothing sent: "left as is (requires …) — a recent pull request ran no checks; requiring more would block such pull requests" (with no required check: "left as is (no required check; its other rules kept) — …"); GitHub refusing the added checks on an existing protection says "left as is — GitHub refused adding required check(s) …". No pull
request into the branch yet: nothing is sent — open one first. It only adds: an
existing protection keeps its reviews, restrictions and checks, and a second run
sends nothing. No CI yet, no pull request yet, no `gh`, or no admin rights: nothing is sent, the reason
and the next command are printed (exit 2), and `init` still succeeds. A private
repository on GitHub Free has no branch protection at all: `protect`, `init`, `ship`
and `doctor` say so, and auto-merge stays off — merge each pull request once its
checks pass. `ship` also leaves auto-merge off, and writes nothing, when the
repository has "Allow auto-merge" disabled, and when it cannot read the base's
protection ("Auto-merge: not armed — "main"'s protection could not be read (…)")
or the repository itself ("… `gh` cannot read this repository (…), so "main"'s
protection could not be checked") — never that the base has no required checks.
`protect` writes only to a branch it was given: `--branch` with no name, or a bare
name (`ai-flow protect develop`), is refused (exit 1). `doctor` warns
`auto_merge_base_missing` when `baseBranch` is not on GitHub.
GitHub only, classic branch protection; a branch governed by a ruleset is reported
and left alone — when that ruleset has no required status checks rule, `protect`
exits 2 and `protect`, `ship` and `doctor` say "add a required status checks rule
to the ruleset protecting <branch>".

## Context & Story Files

| File | Holds |
| --- | --- |
| `docs/project-context.md` | Durable map of the project's current state (domains, data model, roles, constraints, risks, roadmap). **Not** implementation logs or a raw codebase audit. |
| `docs/architecture.md` | Boundaries, modules, data flow, architecture conventions, important dependencies. |
| `docs/conventions.md` | Code, test, UI, API, naming, file, and validation conventions. |
| `docs/roadmap.md` | Next product steps and milestones. |
| Story `spec.md` | What the story delivers and its acceptance criteria. |
| Story `plan.md` | How: approach, decisions and tradeoffs, the `## Commands` validation block, and the test plan. |
| Story `tasks.md` | The checklist plus `## Result` — what actually happened: files changed, tests run, rollback notes, follow-ups, remaining risks. |

## Stop Conditions

Stop and report instead of guessing when: the scope is ambiguous; acceptance criteria are not testable; the auth/role/permission model is unclear; a breaking migration is needed; an external service, secret, or API contract is unknown; the validation commands cannot run; the existing architecture contradicts the request; security depends on a client-side-only control; or the edit point stays unclear after the context budget. When one triggers, the agent explains what is blocking, why continuing is risky, what is missing, and which skill to use next.

## CLI Commands

The bare `ai-flow` form below resolves only if it is installed globally
(`npm install -g @landry_pouth/coding-flow`); `init` itself never installs
anything system-wide. Without a global install, run these via
`npx @landry_pouth/coding-flow <command>` instead. `init`, `upgrade`, and
`doctor` each print a `PATH:` line telling you which form works on the
current machine.

| Command | Use |
| --- | --- |
| `ai-flow init` | Install the templates, config (`.coding-flow/config.json`), and harness policy. `--force` reinstalls, `--dry-run` previews, `--no-guard` skips the guard, `--opencode` also wires the OpenCode guard plugin in a project whose target is another platform. `--target claude\|codex\|gemini\|opencode\|antigravity` picks the platform: Codex gets `.codex/skills/` plus a sandbox profile that `doctor`/`init` test by running `codex sandbox`; OpenCode gets skills plus the guard plugin; Gemini and Antigravity get commands only. With no flag, no `CLAUDECODE=1` and no `.claude/`/`.codex/`, the platform is recorded as `unrecognized` and **no platform commands are installed** — re-run with `--target`. |
| `ai-flow upgrade` | Update installed files without overwriting local changes, for every recorded agent, and re-wire the guards to the current version. A `--minimal` install stays minimal. |
| `ai-flow doctor` | Check files, skills, frontmatter, manifest. `--fix` restores missing files, `--strict` adds checks. |
| `ai-flow status` | List epics/stories, inferred status, and the linked worktree. |
| `ai-flow next` | Rank that state and print the one command worth running now (`--all` for the whole queue), under a **We need you** block when an action only you can take is waiting (`## Human to-do`, Needs you questions). |
| `ai-flow run [--epic\|--story <path>]` | Verify a batch of stories and emit one aggregated proof report. `--driver` is a reserved executor seam (only `none` today); `--dry-run` shows the plan. |
| `ai-flow bootstrap --scan` | Scan an existing codebase into `docs/bootstrap-scan.md`. |
| `ai-flow recover scan [--json]` | Read-only recovery scan: hotspots, test map, secrets in the tree and history (never the matched value), tracked sensitive and large files. `--history-limit N` bounds the history scan (default 2 000 commits). |
| `ai-flow harness preflight\|check\|verify\|evidence --story <path>` | Estimate risk / scan secrets / run + capture validation / write evidence. |
| `ai-flow guard` | PreToolUse hook: refuses (exit 2) writing a blocked path or secret, before the disk. Every refusal is recorded in `.coding-flow/denials.jsonl`. |
| `ai-flow report` | Collect what went wrong into one file you can send: guard denials, verify failures, risk/coverage distribution, install health. Redacted by default (`--raw` keeps absolute paths, `--json`, `--out FILE`). |
| `ai-flow scan [--changed\|--staged\|--diff <range>]` | Read-only: the defects a green suite and a linter both let through, on the lines a diff added only — a not-implemented placeholder, an import of a package that exists nowhere, a relative import to no file, a `.only`. One line per finding with its fix; `--json`, `--explain <rule>`. Exit 0 clean, 1 findings, 2 usage, 3 could not run. `verify` runs it on the diff under proof (`scan-finding`). |
| `ai-flow audit [--export\|--check\|--decisions]` | Aggregate the append-only ledger; export `docs/AUDIT.md`; CI gate on the latest verify; `--decisions` is the cross-epic `## Decisions` view instead (`--export` → `docs/DECISIONS.md`). |
| `ai-flow trace [--story <path>]` | Story → commits → PR → evidence → tests chain, with missing links. |
| `ai-flow archive <epic-dir \| NN> [--dry-run]` | A finished, merged epic leaves the checkout: staged `git rm` plus an `epics/INDEX.md` entry with its stories' proof state and the `git checkout` that brings it back. That commit is on the default branch, so fetch it first. Markdown links into the epic are listed as "still links here", and files that only name it are listed under "also named in". |
| `ai-flow archive --stories [<epic-dir \| NN>] [--dry-run]` | Finished, merged stories leave the checkout while their epic stays, under the same per-story gate (done, verified or stale, and not contradicted by its proof — a written `done` whose last verify failed or that has none is refused, and its reason names the `ai-flow verify --story <dir>` to run on this checkout: evidence stays in the checkout where verify ran, so a story verified only in a since-removed worktree has none here; no linked worktree; a clean directory identical on the default branch). A finished story the gate refuses is named with its reason; the others proceed. Each story directory is `git rm`-ed (staged), its `## Stories` line is rewritten as archived with a link to its `epics/INDEX.md` record (proof state as it stood, commit, `ai-flow archive restore <dir>`), so numbering and the dependency tree still read: `status` counts it as `archived (N)`, `next`, `worktree place` and autoland read it as finished, and `nextStoryNumber` (`status --json`) never reuses its number. With no epic, every live epic. The epic's later archive absorbs the records. |
| `ai-flow archive show <epic>/<NN> \| <NN-MM> \| <story-dir>` | Prints an archived story's files from its recorded commit, without restoring anything. |
| `ai-flow archive restore <epic>/<NN> \| <NN-MM> \| <story-dir> [--dry-run]` | Brings an archived story back whole: its files from the recorded commit (staged), its `## Stories` entry linked to the story again with only the archived mark dropped (a note added to the line on another branch or after the archive is kept), its `epics/INDEX.md` record removed — `status`, `doctor` and `archive --stories` see a live story again. A story directory already on disk is refused, never overwritten. |
| `ai-flow archive --refresh [--dry-run]` | Rewrites the live section of `epics/INDEX.md`: every epic on disk and every story's written status, between markers; text outside them is never touched. `doctor` warns `epic_index_stale` when it drifts, `doctor --fix` refreshes it. |
| `ai-flow ci init` | Scaffold a clean-room GitHub Actions workflow (per-story `run` or `verify`, then `audit --check`). |
| `ai-flow hook install\|uninstall\|status` | Opt-in local pre-push gate running `audit --check`. |
| `ai-flow worktree add\|list\|remove` | Optional Git worktrees for parallel work. |
| `ai-flow ship` | Commit a dirty tree, push, and open/update one PR against the base; can auto-merge when the epic is done, or each story on its own (`ship` setting, opt-in). |
| `ai-flow list-skills` / `commands` / `version` | Show skills / the useful project commands / the CLI version. |

After `init`, shorter local scripts are available: `npm run flow:doctor`, `flow:check`, `flow:skills`, `flow:status`, `flow:next`, `flow:harness`, `flow:commands`, `flow:upgrade`, `flow:fix`, `flow:uninstall`. All accept `-- --json` for CI.

## Uninstall

```bash
npx @landry_pouth/coding-flow uninstall            # --dry-run to preview, --force to remove local-edited files
```

It removes the files Coding Flow installed (rules, `docs/`, `.claude/skills/`, `.codex/skills/`, `.opencode/skills/` and the other agents' commands, `.coding-flow/`, matching `flow:*` scripts) and unwires every guard: the hook entry in `.claude/settings.json`, the Codex sandbox profile, the OpenCode plugin and the `RULES.md` entry in `opencode.json`. Your own settings in those files stay. It **always keeps** `epics/` and everything generated inside them. A locally modified file stops the uninstall (it lists them) unless you pass `--force`.

## Documentation

- **[docs/QUICKSTART.md](docs/QUICKSTART.md)** — the whole loop on one screen.
- **[docs/migration.md](docs/migration.md)** — upgrade an existing project safely.
- **[docs/agent-contract.md](docs/agent-contract.md)** — what Coding Flow expects from an agent, agent-neutral: the protocol every integration translates.
- **[docs/DOGFOODING.md](docs/DOGFOODING.md)** — the friction log: where the tool cost more than it returned, and what was done about it. `init` installs a blank one into your project too, and the `RULES.md` it writes tells the agent to add a row as the friction happens — above all when a check gets disabled or exempted to keep moving.
- **[docs/design-decisions.md](docs/design-decisions.md)** — what was decided, what was refused, and why: the risk scorer, the guard daemon and Go rewrite that were turned down with measurements, and what was worth taking from other skill systems.
- **[docs/rules-and-limits.md](docs/rules-and-limits.md)** — every rule, default, cap and threshold, shipped and planned, each with its source.
- **[docs/plans/multi-agent-install.md](docs/plans/multi-agent-install.md)** — what Claude Code, Codex and OpenCode each actually support for enforcement, verified, and the order the port should go in.
- **[docs/contributing.md](docs/contributing.md)** — CLI architecture, distribution channels, publishing, and the full internal-docs index (for contributors).

## License

[FSL-1.1-MIT](LICENSE) (Functional Source License) © Landry Pouth.

- **Allowed:** read, use, modify and redistribute Coding Flow, including inside a company, for your own products and for teaching.
- **Not allowed:** offering it, or a modified copy, as a competing commercial product or service.
- **Each version becomes MIT two years after it is published.**
- Versions published before 2026-11-24 (npm `0.14.0` and earlier) stay under MIT.
- "Coding Flow" is the project's name: a published fork must use another name.
