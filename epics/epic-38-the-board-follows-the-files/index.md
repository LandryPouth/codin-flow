# Epic 38 — The board follows the files

## Goal

A project that asks for it gets a Trello board that people who never read the
code can follow and answer on, and the board is only a projection of the
project's files:

- one card per story, in the column its real state says;
- the PR and the verify evidence `ship` already attached, on what waits for a
  human;
- the human prerequisites `ai-flow todo` already lists;
- a human comment on a card comes back into the story file as feedback with a
  severity, and `ai-flow next` ranks it.

The board is off by default. It is set up only when the user asks and access
to Trello exists; otherwise the tool says what is missing and stops. No daemon,
no webhook: every pass is a command someone (or a heartbeat) runs.

## Why

- **It already exists outside the tool.** The maintainer runs a personal
  prototype, a `trello-flow` skill plus a ~400-line `flow-trello` script
  (board model, idempotent `load` by key, `move`, `deliver`, a comment `watch`
  that keeps the seen comment ids and looks back 24 h). Every step is driven
  by hand from the orchestrating session ("at each step, without being
  asked"), the card state is typed in, not derived, and none of it is tested
  in this repository.
- **The state is re-typed, so it drifts.** The prototype moves a card because
  the orchestrator remembers to; Coding Flow already knows each story's state
  (`ai-flow status --json`), its PR and proof (`ship`'s evidence block), and
  every human prerequisite (`ai-flow todo`). The board should read those, not
  be told.
- **Human review has no way back in.** A comment found by `watch` reaches the
  orchestrator's chat, and from there a `### Round N — human` written by hand.
  `ai-flow next` and `story brief` never see it.
- **Asked by the maintainer** (2026-11-30, during the binah-shelf pause):
  Trello is optional, set up only on request, through whatever access exists
  (a CLI, an MCP, the API).

Freeze: this is a layer, not the core (design decisions 12 and 15). It adds no
dependency, no resident process, no skill to the front door, and nothing
changes for a project that never runs `ai-flow board init`.

## Scope

**In**

- A `trello` section in the user global config (26-10's `machine-config.js`,
  next to `notify`): on/off, where the credentials come from. Never read from
  a project config.
- `ai-flow board init | sync | watch`, each one pass, each with `--dry-run`.
- REST through Node's built-in `fetch`; `sync --dry-run --json` prints the
  desired board for any other route (an MCP the agent holds, another CLI).
- Card state derived from `status --json` and one `gh pr list` call;
  prerequisites derived from `ai-flow todo`; proof copied from the PR body.
- `## Human feedback` in the story file, ranked by `next`, carried by
  `story brief`.
- A fake Trello (a loopback `node:http` server) for every test.

**Out**

- A daemon, a `--loop` flag, a webhook, a listening port.
- Deleting or closing any card. Cards a human validated long ago move to an
  Archived list (s8), never closed.
- Status labels other than `current`, `blocked` and `feedback`: follow-up.
- Prototype cards outside the model (a human action with no `ai-flow todo`
  id): left untouched. The prototype's boards themselves are adopted
  (`board init --adopt`, s7) and their `NN-MM · ` / `ENN · ` cards updated in
  place (s2, s8), so the prototype can be deleted once binah-shelf's board
  moved.
- Any provider other than Trello (the command is named `board` so a second
  provider does not rename it, but none is planned).
- A skill, now or later (the maintainer, 2026-12-01: "on a peu de skills pour une
  bonne raison"). The board is machinery (`ai-flow board`); the agent route is
  documented in `docs/board.md`, and setup offers the board (s7).

## Backbone

Backbone: the user asks for a board → one story's card follows its state →
every story sits in its real column → what waits for a human shows its PR and
proof → a human comments → the comment becomes feedback in the story file →
`next` ranks it → the human prerequisites are the same list as `ai-flow todo`.

```text
s1
├── s2 ── s3 ── s6 ── s8
├── s4 ── s5
└── s7
```

s2, s3 and s6 all edit the sync module (`bin/lib/board-sync.js`): a chain,
never in parallel. s4 and s5 touch the watch module, `story-brief.js` and
`next.js`, none of the sync files: the s4 → s5 branch runs beside s2 once s1
has landed. s3 reads the PR list s2 fetches; s6 runs last only because it
shares s2's file; s8 too (epic cards, archive moves, language). s7 touches `init`, the `flow-setup` skill and `board init`'s
list set, none of the sync or watch files: it runs beside them once s1 has
landed.

## Stories

1. [story-38-01-one-card-follows-one-story](story-38-01-one-card-follows-one-story/spec.md) — opt-in in the user config, `board init` creates the board or says what is missing, `board sync --story` creates or updates that story's card through REST *(STANDARD — walking skeleton; handles a token, calls an external API)*
2. [story-38-02-every-story-sits-in-its-column](story-38-02-every-story-sits-in-its-column/story.md) — `board sync` projects every story, idempotent, PR open and merged from `gh`, never deletes, never fights a human move; land, ship and place sync their story *(STANDARD)*
3. [story-38-03-what-waits-for-you-shows-its-proof](story-38-03-what-waits-for-you-shows-its-proof/story.md) — the PR link and `ship`'s evidence summary copied from the PR body onto the card, never recomputed *(FAST)*
4. [story-38-04-a-comment-becomes-feedback](story-38-04-a-comment-becomes-feedback/spec.md) — `board watch`, one pass: each human comment becomes one `## Human feedback` line with a severity, counted once *(STRICT — writes external text into files agents read)*
5. [story-38-05-next-ranks-what-you-said](story-38-05-next-ranks-what-you-said/story.md) — open human feedback ranks in `next`, shows in `status --json`, and is carried by `story brief` *(STANDARD)*
6. [story-38-06-your-prerequisites-are-the-todo-list](story-38-06-your-prerequisites-are-the-todo-list/story.md) — the prerequisites column is `ai-flow todo`, one way; a closed item leaves for Done, never deleted *(STANDARD)*
7. [story-38-07-setup-asks-for-a-board](story-38-07-setup-asks-for-a-board/story.md) — greenfield `init` and `/flow-setup` ask once whether to follow the project on a board (no skill); an Ideas list with its rules, `board idea` / `board ideas`, `/flow-plan` rereads it; `board init` adopts an older board's missing lists *(STANDARD)*
8. [story-38-08-the-board-reads-as-a-roadmap](story-38-08-the-board-reads-as-a-roadmap/story.md) — one card per epic with its stories, validated cards move to Archived (never closed), the board's text in the reader's language (`trello.language`: en, fr) *(STANDARD)*

## Decisions

- **The board is a projection; the files are the truth.** Every column, card
  text and prerequisite is derived at sync time. Nothing the board says is
  read back as state, except human comments (s4), which come back as data.
- **Prerequisites are one-way, from `ai-flow todo` to the board** (point 4).
  The board cannot tick a to-do: `before: deploy` items are repeated by ship
  and land, and a drag on a board must not silence them. A prerequisite card a
  human moved to Done while the item is still open is reported by `sync`
  with the `ai-flow todo done <id>` command; it is not applied.
- **Card identity is the story id in the card name** (`38-02 · …`), with the
  state file as a cache. A lost state file, or another route (an MCP),
  converges on the same cards instead of duplicating them.
- **A human move sticks until the story changes.** `sync` moves a card only
  when its derived column differs from the one it recorded at its last sync.
  Done is the human's column: `sync` never moves a card into it or out of it
  (s6's closed prerequisites are the one exception: they go to Done because
  the files closed them).
- **No delete call exists.** The client has no `DELETE` and never sets
  `closed`; a test asserts the fake Trello saw neither.
- **Proof is copied, not recomputed** (point 5): the evidence block `ship`
  wrote between its markers in the PR body is the source; `.coding-flow/runs/`
  is not read by the board, and `verify` is never run by it.
- **One pass per command, no loop** (point 6). The heartbeat is the caller's:
  the epic-run heartbeat, `/loop`, cron. `worktree place|add`, `ship` and
  `worktree land` sync their own story, best-effort, bounded like notify.
- **Credentials never leave the user config's declaration.** The `trello`
  section names environment variables or a `KEY=VALUE` file the user chose;
  the tool reads the two values, never prints, logs or writes them, and
  `doctor` reports only where they come from.
- **No skill: setup asks** (the maintainer, 2026-12-01). The board is offered
  where a project starts, greenfield `init` and `/flow-setup`, one yes/no
  question, default no, never asked without a terminal; afterwards everything
  is `ai-flow board`.
- **Ideas wait on the board, the human decides** (asked from the binah-shelf
  run, 2026-12-01). One card per idea; `/flow-plan` rereads the list at each
  epic planning; a kept idea becomes a story, a refused one keeps its reason;
  both leave for Done, never archived.
- **What a reader who never opens the code needs is on the card** (the
  prototype's lesson, 2026-12-01): acceptance criteria as a checklist ticked
  from the file (s3), « How to check » and « Risks » from the Result (s3), a
  `feedback` label and a `🤖 Done` reply derived from the feedback line (s4),
  epic cards and an Archived list (s8), the text in their language (s8).
  Eight stories, one over the soft cap: s8 is the one to split off into a
  follow-up epic if the run wants a smaller epic.
- **Severity follows the review findings shape**: `P0`–`P3`, a leading `P1`
  in the comment sets it, default `P2`; the line is a checkbox like a review
  finding, so the existing readers tick and count it the same way.

## Dependencies outside this epic

26-10 (`machine-config.js`, notify's bounded runner) and 26-07 / 34-01
(`ai-flow todo`, ids, secret masking) have landed. 31-01 (`story brief`) is
needed by s5. 29-09's `ship: "story"` changes nothing here: the board reads
whatever PR exists.

## Delivery

Paused with the rest of the backlog during the binah-shelf pause (from
2026-11-30). Not before wave 2e (19-03, 19-12); the maintainer orders it
against epics 32, 33, 30 and 37 when the pause ends
(`docs/plans/autonomous-run.md`, wave 2f).

## Readiness

ready. The open choices are settled below as assumptions the maintainer can
overturn; the two feasibility ones are checked first by s1.

- **A1 (feasibility, s1):** Trello's REST API accepts the key and token in an
  `Authorization: OAuth oauth_consumer_key="…", oauth_token="…"` header, so
  they never sit in a URL. If not, they go in the query string and every URL
  the tool prints or logs is redacted; a test greps all output for the
  fixture's token either way.
- **A2 (feasibility, s1):** Node 18's global `fetch` is enough (the package
  already requires `node >= 18`).
- **A3:** list names are English by default and can be renamed in the user
  config (`trello.lists`), because the people reading the board may not read
  English.
- **A4:** a comment's author is stored as the Trello username, the name the
  team already sees on the card; never an email.
- **A5:** human feedback is written to the same file `story brief` reads
  findings from (`plan.md` when it exists, else `story.md`), in the story's
  worktree when it has one.
