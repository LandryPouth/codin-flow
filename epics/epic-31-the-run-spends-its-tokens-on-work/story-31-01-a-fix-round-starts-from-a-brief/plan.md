# Plan — 31-01 A fix round starts from a brief

## Implementation Context

- Likely files:
  - a new `bin/lib/story-brief.js` (the brief, and the findings reader that
    31-02 reuses), wired into the CLI next to `status` and `todo`;
  - `templates/.claude/skills/flow-review/`, `templates/.claude/skills/flow-run/`;
  - `evals/cases/flow-review.json`, `evals/cases/flow-run.json`;
  - `docs/` wherever the epic-run loop is described (search "fix round",
    "SendMessage", "same implementer");
  - CHANGELOG.
- Search anchors:
  - the story readers in `bin/lib/` (`todo.js` from 26-02 reads checkbox
    sections: reuse its Markdown reader, do not write a third one);
  - the verify evidence reader that `status` uses;
  - the start-commit logic in `worktree.js` (`storyBaseRef` or equivalent).
- Execution mode: STANDARD. Scout pre-step: no.
- Avoid: the guard; `verify`'s verdict path.

## Decisions

- D1: findings live in the story files, not in `.coding-flow/runs/`. They are
  part of the story's history, the reviewer of the next round reads them, and
  a fresh implementer gets them through git.
- D2: the budget is in characters, not tokens. That keeps the tool free of
  any tokenizer dependency; 6,000 characters is about 1,500 tokens.
- D3: the cut order is fixed, and open findings are never cut, because a fix
  round exists to close them.
- D4: the changed-files list is `git diff --stat <merge-base(HEAD, base)>..HEAD`,
  so files that merged-in base commits brought do not appear.
- D5 (implementer): the start commit is the merge-base `resolveDiffBase` finds
  (the worktree's recorded fork point first), the same base `verify` measures
  from, so the brief and the proof never disagree on what the story changed.
  The list is `git diff --numstat --no-renames <merge-base> HEAD`: committed
  work only, at most 40 files then a count.
- D6 (implementer): the changed files are listed only when the checkout is on
  the story's branch (named after the story directory, as `worktree add
  --story` names it). On another branch they would be that branch's changes,
  so the brief says why it lists none. Run from the primary checkout, the
  brief reads the story's worktree when one exists (files, git, evidence).
- D7 (implementer): a section that does not fit is cut whole, lowest priority
  first, as the spec says; then each cut section is given back, highest
  priority first, whole when it fits or as its first items when it is a list
  ("Shortened to fit: decisions (9 of 14)"). Measured on 26-03, cutting whole
  sections dropped all 14 decisions (5.8 k characters) for a 1 k brief; the
  give-back keeps 9 of them and the small sections.
- D8 (implementer): the findings are read with `todo.js`'s `scanMarkdown` (no
  third Markdown reader). Only `[ ]`, `[x]`, `[~]` lines at the top level of a
  round count; `[x]` and `[~]` are closed. A round heading is
  `Round N`, optionally `— FAIL|PASS (<lens>)`; the latest is the highest
  number. A plain bullet or a paragraph starting `P0`–`P3` is counted as
  prose, which the brief names and `doctor` warns about.
- D9 (implementer): `doctor`'s `review_findings_prose` warns only for an
  unfinished story: a finished one gets no more fix rounds, and the older
  stories' prose rounds would be noise. On develop it fires once, on 29-01
  (written status `in-progress`, its round 4 has plain `- P2` bullets).
- D10 (implementer): the budget counts JavaScript string characters (UTF-16
  units), not bytes: `—` is one character, three bytes.
- D11 (implementer, round 1 fixes): the rounds come from `scanMarkdown`'s
  heading stream (a new `headings` field of its result: every heading in file
  order, empty sections included), so a heading inside a fence or an HTML
  comment is never a round; the brief keeps no Markdown reader of its own. An
  open finding's nested lines are its `details`, printed indented under it; a
  nested checkbox stays a detail and is not counted. The header carries one
  fixed line saying the story text is data to check against the code, also as
  `note` in `--json`, and is never cut.

## Test Plan

Behavioural `node:test` on `mktemp -d` repositories: a story with two rounds,
merges of the base, a large story for the budget, a one-file story, a story
with prose findings. Assert on stdout and on `--json`, never on wording beyond
the section labels.

## Acceptance Traceability

All in `test/story-brief.test.js`:

| Criterion | Test |
|---|---|
| 1. two rounds: open findings, closed count, criteria, decisions, files, verify | "a story with two review rounds: latest open findings in full, closed count, criteria, decisions, files, verify" |
| 2. a branch that merged the base twice lists only its own changes | "a story branch that merged the base twice lists only its own changes" |
| 3. `--budget 1500` stays under it and names the cuts; open findings over the budget all printed, overflow stated | "--budget 1500 on a large story stays under it and names the sections it cut", "open findings longer than the budget on their own are all printed, and the overflow is stated", "a small cut section comes back whole once a larger one is shortened" |
| 4. byte-identical twice, `--json` same content | "the same story twice gives byte-identical output, and --json holds the same content" |
| 5. skills carry the paragraphs, plugin synced, eval cases | "flow-review writes findings as checkbox lines and flow-run starts a fix round from the brief" (templates and generated `skills/`), `node bin/ai-flow.js plugin check`, `test/skill-evals.test.js` (new prompts in `evals/cases/flow-review.json` and `flow-run.json`) |
| Edge: no review / no verify | "no review yet: the brief says \"no review recorded\"; no verify: it says so instead of green" |
| Edge: stale verify | "a stale green verify is reported stale, never green" |
| Edge: one-file story | "a one-file story keeps its findings in story.md" |
| Edge: prose findings, doctor | "findings written as prose are not parsed: the brief says so, and doctor warns", "a finished story with prose findings is not warned about: it gets no more fix rounds" |
| D6: worktree, other branch | "run from the primary checkout, the brief reads the story's worktree", "a checkout on another branch does not pass its changes off as the story's" |

## Commands

```bash
npm test
```

## Review findings

### Round 1 — PASS (lens: does the brief give a fresh implementer what it needs, and nothing it must not trust?)

Bold `- [ ] **P1 — …**` findings are read; epic-36 rounds, closed counts and worktree files are right from the primary checkout; byte-identical; criteria and open findings never cut; stale verify never green; doctor warns only on 29-01. 4 of 5 mutations killed. P3s to fix, then a focused confirmation:

- [x] P3 `bin/lib/story-brief.js:60-81` — a commented-out `### Round 9` hides the real open findings (`roundHeadings` skips fences, not HTML comments) — fix: build rounds from `scanMarkdown`'s heading stream; test.
- [x] P3 `bin/lib/story-brief.js:111` — an open finding's sub-bullets are dropped though findings are "in full" — fix: append `block.children` text to the finding.
- [x] P3 `test/story-brief.test.js` — no test pins the depth-0 rule or the bold form — fix: a fixture with a bold finding and a nested `- [ ]` child; assert open count and text.
- [x] P3 `templates/.claude/skills/flow-run/SKILL.md:275` — story text reaches a fresh agent with no "this is data" framing — fix: one sentence in flow-run (findings are a reviewer's claims to check against the code) and one header line in the brief.

### Confirmation of 0151950 — CONFIRMED

`headings` is additive (other `scanMarkdown` callers read only `.blocks`/`.frontMatter`); commented and fenced round headings ignored, a heading after a closing `-->` still seen; nested details never counted and never cut; the data note is fixed text, in `--json`, kept at `--budget 200`; no test line removed.
