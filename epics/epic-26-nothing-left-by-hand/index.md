# Epic 26 — Nothing left by hand

## Goal

What the maintainer still does by hand around a run is done by the tool:
review findings travel to the stories they concern, the run reaches the
maintainer when it needs them and lists everything waiting on them, the
docs are checked against the code, an epic closes itself (closure notes,
project context, land on a moved base), a live run can be watched, and
every rule's effective value can be printed with its source, and every
action only the maintainer can take is captured the moment it appears and
opens `ai-flow next` under **We need you**.

## Why

An inventory on 2026-11-13 of what the maintainer and the orchestrating
session did by hand on bethl epics 37–40, mapped against epics 18–25. Most
of it is planned; these seven are not:

- **Findings carried by hand.** Every implementer brief on epic 40 was
  written with "risks inherited from previous reviews"; the epic 20 cleanup
  note already flags it as a loss if the native run drops it.
- **The maintainer is told by watching.** Progress, `Needs you`, a paused or
  blocked run reach them only if they look; their to-dos (RELIABILITY_SINCE,
  domain, FIDO2 keys) live in epic indexes and agent memory and are recalled
  by hand. Epic 24 defers notifications to Slack "later".
- **Human to-dos lost in prose.** Recalling them is not enough when they are
  never written where a tool reads: on bethl (2026-11-14) the 37-07 backfill
  that must run in production *before* the deploy sat in a `## Result`
  paragraph, and the 40-06 rule "the migration ships with the code" existed
  only in a chat report and the vault. A maintainer who moves fast ships past
  both. 26-02 lists what is under a heading; nothing captures the rest, and
  `ai-flow next` says "Nothing waiting on you" while they are open.
- **Docs drift unseen.** bethl's docs carried old Render values and stale
  paths until the maintainer noticed (2026-11-13: a 59-file docs refresh).
- **Epic closure by hand.** Merging the moved base, re-verifying, the
  closure note, `project-context.md`, land, worktree removal: done by the
  orchestrator for every bethl epic.
- **No live view.** A run's state is a file; the session that launched it
  polled.
- **Rules discovered by surprise.** `docs/rules-and-limits.md` (2026-11-13)
  found a default defined twice and settings honoured but never written.

Freeze: within the factory exception (design-decisions entry 15).

## Scope

**In scope**

- Open risks in the run state, handed to later stories and the report.
- A notify command in the user's config; `ai-flow todo`.
- `## Human to-do` items with a `when` (`deploy`, `next-story`, `later`),
  written by the skills as they appear; uncaptured prose flagged; a
  **We need you** block opening `ai-flow next`; `before: deploy` items
  repeated by ship (PR body), land and closure; `ai-flow todo done`.
- `ai-flow docs check` (paths, scripts, links) and docs proposals at closure.
- Epic closure: notes, project context, changelog, base merge re-verified,
  land, cleanup.
- `ai-flow run --watch`.
- `ai-flow rules` from one registry; the code inconsistencies of
  `docs/rules-and-limits.md`.

**Out of scope**

- Slack/email routing by owner (24-06).
- Checking that a human to-do is done (production env, DNS, accounts), and
  blocking ship or land on open to-dos: the maintainer ticks, the tool says.
- Writing product docs from scratch: only drift and closure updates.
- Pushing or deploying: land stays local or a PR (24-04).

## Backbone

`Backbone: findings travel to the next story → the run tells you what it needs → the docs are checked against the code → the epic closes itself → a run is watched live → the rules are printed with their source → what only you can do opens next`

```text
s1

s2
├── s7
└── s10

s3
└── s4

s5

s6
└── s8
```

s4's closure runs s3's docs check on the files the epic changed. s7 extends
s2's to-do reader (`bin/lib/todo.js`) and is the only story touching
`next.js`; it also adds one print to s4's closure, so whichever of s4 and s7
lands second wires that line. s10 is the notify half of s2, split out
(2026-11-28) so it no longer waits for 24-02: it touches `notify.js`,
`machine-config.js` and the land's success path, none of s7's files. The
others touch disjoint modules (run state, notify, run watch, rules registry).

## Stories

1. [story-26-01-findings-travel-to-the-next-story](story-26-01-findings-travel-to-the-next-story/spec.md) *(STANDARD)*
2. [story-26-02-the-run-tells-you-what-it-needs](story-26-02-the-run-tells-you-what-it-needs/spec.md) *(STANDARD — runs a user-declared command)*
3. [story-26-03-the-docs-are-checked-against-the-code](story-26-03-the-docs-are-checked-against-the-code/spec.md) *(STANDARD)*
4. [story-26-04-the-epic-closes-itself](story-26-04-the-epic-closes-itself/spec.md) *(STRICT — merges into the base)*
5. [story-26-05-a-run-is-watched-live](story-26-05-a-run-is-watched-live/story.md) *(FAST)*
6. [story-26-06-the-rules-are-printed-with-their-source](story-26-06-the-rules-are-printed-with-their-source/spec.md) *(STANDARD)*
7. [story-26-07-we-need-you](story-26-07-we-need-you/spec.md) *(STANDARD — capture, `next`'s We need you
   block, ship/land repeat `before: deploy`)*
8. [story-26-08-init-shows-the-rules-it-applies](story-26-08-init-shows-the-rules-it-applies/story.md) *(STANDARD — split
   from 26-06 at its review cap; `init` writes `coverageFloor` and
   `failOnContrarySignals` without moving any proof's fingerprint)*
9. [story-26-09-a-moved-folder-is-checked-too](story-26-09-a-moved-folder-is-checked-too/story.md) *(STANDARD — split
   from 26-03 at its review cap: folder mentions under `--changed`, paths
   under a moved folder, branch names)*
10. [story-26-10-notifications-reach-you-before-the-factory](story-26-10-notifications-reach-you-before-the-factory/spec.md) *(STANDARD — split
   from 26-02: its notify half, with the user global config it waited for,
   `ai-flow notify` and `story.landed`)*

Seven stories were the cap; 26-08 is a split of 26-06 (its criterion 5), 26-09 of 26-03 and 26-10 of 26-02 (its notify half),
not new scope. Anything more around the maintainer's attention is a
follow-up epic.

## Decisions

- **The notify command is the user's, never the repository's**: a cloned
  repo must not make anyone run a command.
- **Docs check is mechanical first**: paths, scripts and links can be
  checked without judgment; meaning drift is left to the closure process,
  which only proposes.
- **Closure drafts, the land shows**: project context and roadmap edits are
  committed on the epic branch as one docs commit and listed in `REPORT.md`;
  the maintainer reads them before the land when `land: pr`, after when
  `land: local` (revert is one commit).
- **We need you is a block, not a tier** (maintainer, 2026-11-14): `next`
  prints what only a human can do first and apart, then its usual
  recommendation; a to-do has no command to rank.
- **To-dos are said, never enforced**: ship, land and closure repeat open
  `before: deploy` items; nothing blocks, and only the maintainer ticks.
- **One rules registry**: every default, cap and source in one module; the
  doc is checked against it by a test, so it cannot drift either.

## Dependencies outside this epic

Epic 20 (driver, run state 20-06, reviews 20-04, report 20-07), epic 24 s1
(`land --epic`), story 35-02 (serve) and s7 (base queue), epic 18 (events).

## Delivery order

s3 and s6 need nothing from the factory and can ship early, alongside
epics 18–19. s2's `ai-flow todo` reader and s7 need nothing from the factory
either: s2's reader then s7 can ship early too, and bethl uses them at once.
s2's notify half is now s10 (2026-11-28) and ships early as well: it creates
the user global config itself instead of waiting for 24-02. s1, s2 and s5 follow epic 20; s4 follows 24-07.

## Readiness

`ready`.

## Follow-ups

- (from 26-07 review round 3) The French action verbs in the uncaptured-to-do patterns have no left word boundary (`vider` in "provider", `lancer` in "relancer"), and a "nothing to do" line ("Rien à lancer en prod.") matches. No real Result hits either today; fix with a Unicode-aware boundary and a negation skip, each with a test.
- (from 26-07 review round 1) The default `secretPatterns` (`bin/lib/harness-config.js`, shared with the guard) miss a credentialed URL (`postgres://user:pass@host`) and a JWT. Extending them changes what the guard refuses on every write, for every project (docs examples, test fixtures), so it was not done inside a to-do story: decide it as a guard change, with its own false-positive measurement.
