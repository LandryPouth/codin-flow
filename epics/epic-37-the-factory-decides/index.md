# Epic 37 — The factory decides

## Goal

An agent driven by Coding Flow makes every decision it can make alone, writes each one down, and keeps working. It hands the maintainer only the calls that are theirs: a secret, production, money, deleting data, publishing, or an irreversible product choice. Even then, only the story that needs the answer waits; the run goes on with the others. Afterwards, the maintainer reads what was decided alone instead of being asked mid-run.

## Why

- **Asked by the maintainer on 2026-11-30:** "Je veux qu'il soit le plus autonome possible (le but d'une software factory)", and "laisser les décisions très sensibles et urgentes au user (truc comme besoin de secret, etc.)".
- **The unattended run does this today by hand, in the orchestrator's prompt, not in the tool:**
  - narrowing a claim at the review cap and planning the follow-up (epic 36);
  - choosing "land locally when there is no GitHub origin" (29-09);
  - adding story 36-06 after an incident.
  
  None of these is written in a shape the tool reads. A fresh agent has none of them, and nothing tells the maintainer afterwards what was decided.
- **Epic 20 needs the line drawn first.** 20-05 parks a story on `## Needs you`, but nothing says *when* an agent must write it rather than decide. Without a policy, a driven agent either asks too much, which stops the run, or too little: a secret pasted into a chat, or a production action taken alone.
- **What already exists and is reused:**
  - 26-07's `## Human to-do` and the *We need you* block in `next`;
  - 26-02, the run tells you what it needs;
  - the guard's refusals;
  - 26-10's notifications (planned).

## Scope

- **In:**
  - one decision record shape and its log;
  - a policy with three classes and defaults the repository cannot loosen;
  - parking one story without stopping the others;
  - skill instructions that decide instead of asking;
  - a "decided alone" section in what the maintainer reads after a run.
- **Out:**
  - the driver and the headless batch (epic 20, which consumes this);
  - notifications transport (26-10);
  - any automatic production, payment or secret handling. Those stay the maintainer's, by design.

Backbone: an agent meets a choice → the policy says whose call it is → it decides and writes it down, or parks only that story → the run goes on → the maintainer reads the decisions after.

```text
s1
├── s2 ──┐
│        ├── s3
└── s4 ──┘
s5 (after s1)
```

## Stories

1. [story-37-01-a-decision-is-written-down](story-37-01-a-decision-is-written-down/story.md) — `ai-flow decide` records one decision, and `next` shows it *(STANDARD — walking skeleton: skill line → CLI → story file and log → `next`)*
2. [story-37-02-the-policy-says-whose-call-it-is](story-37-02-the-policy-says-whose-call-it-is/story.md) — three classes, defaults only the user can loosen *(STRICT — the line between agent and human)*
3. [story-37-03-a-parked-story-does-not-stop-the-run](story-37-03-a-parked-story-does-not-stop-the-run/story.md) — the maintainer's call parks one story, and `ai-flow answer` unparks it *(STANDARD)*
4. [story-37-04-the-skills-decide-instead-of-asking](story-37-04-the-skills-decide-instead-of-asking/story.md) — flow-run, flow-review and flow-plan say when to decide, and how *(STANDARD — skills and evals)*
5. [story-37-05-what-was-decided-alone-is-read-after](story-37-05-what-was-decided-alone-is-read-after/story.md) — `ai-flow decisions` and the run report list them, newest first *(FAST)*

Delivery: before wave 3 (20-01), on the maintainer's word, 2026-11-30: "passe-la avant l'epic 20".

## Readiness

ready. Every open choice is settled below as a labeled assumption the maintainer can overturn.

- **Assumption A1:** the default "human" class is fixed: secrets and credentials, production, money, deleting or migrating real data, publishing (npm, a release, a public post), legal or terms, and product choices marked irreversible. The user config can add classes or move one to "agent"; a repository can only add.
- **Assumption A2:** a secret is never asked for in chat. The decision names the variable and where to set it, and the story goes on with a stub where tests allow.
- **Assumption A3:** "urgent" means "blocks the next story of a chain or a deploy". That routes to 26-10 when it exists, and to the *We need you* block meanwhile.
