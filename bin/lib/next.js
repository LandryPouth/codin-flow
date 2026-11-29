"use strict";

// `ai-flow next`: turns the exact state `status` already reads (epics, stories,
// worktrees, captured proof) into ONE ranked suggestion — the single command
// worth running right now. Pure aggregation: read-only, no LLM call, nothing to
// fool. Scoped to the checkout it runs from, same as `status` — it is not a
// live cross-worktree dashboard (each worktree has its own working tree; run
// `next` from wherever you are to get the answer for THAT checkout).
//
// Tiers, highest priority first:
//   1. blocked      — a story's own status says blocked. Needs a human, not a command.
//   2. recovery     — an open high security finding from the dossier, outranking
//                       new work until it is fixed.
//   3. unproven      — status claims done/verified but no matching green verify was
//                       captured (or the last one failed). A written label is not proof.
//   4. stale         — a green verify exists but the code moved on since.
//   5. needs-review  — a STRICT story missing a fresh, passing review.
//   6. ready-to-ship — proven green, and its branch has commits or a dirty tree
//                       ship would push.
//   7. planned       — nothing started yet, no worktree.
// With no command in any tier, an Ideas block (story 28-01) says what the
// repository itself names as next: three sourced lines at most.
// "in-progress" stories are not surfaced: they are not blocked on a command, they
// are blocked on the work itself.

const path = require("path");
const { execFileSync } = require("child_process");

const { cwd } = require("./context");
const { log } = require("./util");
const { readConfig, shipMode } = require("./config");
const { mergedPullRequest } = require("./ship-story");
const { buildStatusModel, computeReviewStatus } = require("./status");
const { latestVerifyByStoryDir, isStale } = require("./audit");
const { currentTreeToken } = require("./identity");
const { policyFingerprint } = require("./policy-fingerprint");
const { defaultOf } = require("./rules-registry");
const { defaultBranch, currentBranch } = require("./policy");
const { resolveDiffBase } = require("./diff-base");
const { collectNeedsYou } = require("./todo");
const { shownIdeas, printIdeasBlock } = require("./ideas");
const { withReadMemo } = require("./read-memo");

const TIER_LABELS = {
  1: "blocked",
  2: "recovery",
  3: "unproven",
  4: "stale",
  // story-04-02: a distinct tier, never folded into "ready-to-ship" — a
  // STRICT story missing a fresh, passing review is not ready to ship.
  5: "needs-review",
  6: "ready-to-ship",
  7: "planned",
};

function git(dir, args) {
  try {
    return execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
}

// A story's proof, independent of its written status: "green" (last captured
// verify passed), "red" (last captured verify failed), or "none" (never captured).
// "stale": green, but the code (or the policy) moved since; it no longer proves
// what would be shipped.
function storyProof(verifyByDir, story, root) {
  const entry = verifyByDir.get(story.path);
  if (!entry) {
    return "none";
  }
  if (!entry.ok) {
    return "red";
  }
  return isStale(entry, currentTreeToken(root), policyFingerprint(root)) ? "stale" : "green";
}

// Where this story's work actually lives on disk: its linked worktree, or the
// current checkout itself when its branch is the one already checked out here
// (the common case for a project that does not use worktrees at all).
function storyLocation(story) {
  if (story.worktree) {
    return path.join(cwd, story.worktree);
  }
  if (currentBranch(cwd) === story.name) {
    return cwd;
  }
  return null;
}

// Whether `ship` would have anything to do at this location: a dirty tree (it
// would auto-commit it) or commits above the base it has not pushed yet.
function hasUnshippedWork(location, base, story) {
  if (!location) {
    return false;
  }
  const porcelain = git(location, ["status", "--porcelain"]);
  if (porcelain === null) {
    return false;
  }
  if (porcelain.length > 0) {
    return true;
  }
  // A story forked from an epic branch ships what it added since that fork, not
  // everything the epic holds above main.
  // A baseBranch naming the branch itself with no earlier base is refused
  // (story 13-07): say so, and measure from the default base instead.
  let resolved = {};
  try {
    resolved = resolveDiffBase(location, { story });
  } catch (error) {
    process.stderr.write(`warning: ${error.message} Measured from ${base} instead.\n`);
  }
  const since = resolved.mergeBase || base;
  const ahead = git(location, ["rev-list", "--count", `${since}..HEAD`]);
  return ahead !== null && ahead !== "" && ahead !== "0";
}

// story-04-02: a STRICT-tier story (`story.reviewRequired`, already computed
// by `buildStatusModel` — the same `combineRisk`/`scoreStoryRisk`/
// `scoreDiffRisk` `buildHarnessPreflight` uses, never a second, independent
// risk model, and never recomputed a second time here) is not "ready to
// ship" on a green verify alone; it also needs a fresh, passing review
// (story-04-01's `computeReviewStatus`). Returns a human-readable gap
// description when one is missing, or `null` when the story is not STRICT or
// its review is already fresh-passing. `location` is the story's own worktree
// or the primary checkout — the exact same location `buildStatusModel`
// already scored `reviewRequired` against.
function strictReviewGap(location, story) {
  if (!story.reviewRequired) {
    return null;
  }

  const state = computeReviewStatus(location, story.path, { strict: true });
  if (state === "none") return "has no captured review";
  if (state === "confirming") return `needs one more review round after a failed one (STRICT: ${defaultOf("review.strictCleanRounds")} clean rounds in a row)`;
  if (state === "stale") return "review is stale — the code moved since it was captured";
  if (state === "fail") return "review recorded a failing verdict";
  return null;
}

// An open high security finding outranks new work: fixing a known IDOR before
// starting the next planned story is the whole point of recovery.
function recoveryItems(model) {
  if (!model.recovery || !model.recovery.present) return [];

  const items = [];

  for (const finding of model.recovery.open) {
    if (finding.dimension !== "security" || finding.severity < 3) continue;
    items.push({
      tier: 2,
      epic: null,
      story: null,
      message: `open high security finding ${finding.id} — ${finding.title}`,
      command: `/flow-recover fix ${finding.id}`,
    });
  }

  return items;
}

// Proof is read where the story's work is: a story with a linked worktree
// keeps its verify evidence there, not here.
function proofReader() {
  const verifyByRoot = new Map();
  return (story) => {
    const root = story.worktree ? path.join(cwd, story.worktree) : cwd;
    if (!verifyByRoot.has(root)) verifyByRoot.set(root, latestVerifyByStoryDir(root));
    return storyProof(verifyByRoot.get(root), story, root);
  };
}

// A command for a story whose work is in another checkout runs there.
function runThere(story, command) {
  return story.worktree && path.join(cwd, story.worktree) !== cwd ? `cd ${story.worktree} && ${command}` : command;
}

// A proven story: a STRICT review still owed, or work not shipped yet.
function provenStoryItem(epic, story, { base, storyMode }) {
  const location = storyLocation(story);
  const reviewGap = location ? strictReviewGap(location, story) : null;

  if (reviewGap) {
    return {
      tier: 5,
      epic: epic.name,
      story: story.name,
      message: `"${story.name}" is STRICT-tier and ${reviewGap} — run /flow-review before landing/shipping`,
      command: null,
    };
  }
  return landOrShipItem(epic, story, location, { base, storyMode });
}

// A proven story's next step (tier 6). Under `ship: "story"`, once GitHub
// merged its PR it is landed, not shipped again: the local base has not seen
// that merge, so its work still reads as unshipped (story 29-09). A PR gh
// cannot read falls back to the unshipped-work check.
function landOrShipItem(epic, story, location, { base, storyMode }) {
  const merged = storyMode && location ? mergedPullRequest(location, story.name).merged : null;
  if (merged) {
    return {
      tier: 6,
      epic: epic.name,
      story: story.name,
      message: `"${story.name}" was merged on GitHub (PR #${merged.number}) — land it: fast-forward "${merged.base}", remove its worktree and branch`,
      command: `ai-flow worktree land ${story.worktree ? path.basename(story.worktree) : story.name}`,
    };
  }
  if (!hasUnshippedWork(location, base, story.path)) return null;
  return {
    tier: 6,
    epic: epic.name,
    story: story.name,
    message: `"${story.name}" is proven and has unshipped work`,
    command: location === cwd ? "ai-flow ship" : `cd ${story.worktree} && ai-flow ship`,
  };
}

// The one item a story ranks as, or null when there is nothing to do on it.
function storyItem(epic, story, proof, { base, storyMode }) {
  const claimsDone = story.status === "done" || story.status === "verified";

  if (story.status === "blocked") {
    return {
      tier: 1,
      epic: epic.name,
      story: story.name,
      message: `"${story.name}" is blocked`,
      command: null,
    };
  }
  if (claimsDone && proof !== "green") {
    return {
      tier: 3,
      epic: epic.name,
      story: story.name,
      message:
        proof === "red"
          ? `"${story.name}" is marked ${story.status} but its last captured verify failed`
          : proof === "stale"
            ? `"${story.name}" is marked ${story.status} but the code moved since its last green verify`
            : `"${story.name}" is marked ${story.status} but has no captured verify — a written status is not proof`,
      command: runThere(story, `ai-flow verify --story ${story.path}`),
    };
  }
  if (story.status === "stale") {
    return {
      tier: 4,
      epic: epic.name,
      story: story.name,
      message: `"${story.name}" verify is stale — the code moved since the last green run`,
      command: runThere(story, `ai-flow verify --story ${story.path}`),
    };
  }
  if (claimsDone) return provenStoryItem(epic, story, { base, storyMode });
  if (story.status === "planned" && !story.worktree) {
    return {
      tier: 7,
      epic: epic.name,
      story: story.name,
      message: `"${story.name}" is planned and has no worktree yet`,
      command: `ai-flow worktree place --epic ${epic.path} --story ${story.path}`,
    };
  }
  return null;
}

// The ranked items, and the epics they were read from (the Ideas block reuses
// them rather than listing the stories a second time).
function rankQueue() {
  const config = readConfig(cwd);
  const model = buildStatusModel(config);
  const proofOf = proofReader();
  const base = defaultBranch(cwd);
  const storyMode = shipMode(config) === "story";

  const items = recoveryItems(model);

  for (const epic of model.epics) {
    for (const story of epic.stories) {
      const item = storyItem(epic, story, proofOf(story), { base, storyMode });
      if (item) items.push(item);
    }
  }

  items.sort((a, b) => a.tier - b.tier);
  return { items, epics: model.epics };
}

// Read-only: shares one memo with the status model it builds (story 34-02).
function buildQueue() {
  return withReadMemo(rankQueue).items;
}

function printItem(item, index) {
  const label = `[${TIER_LABELS[item.tier]}]`;
  const prefix = index != null ? `${index}. ` : "";
  log(`${prefix}${label.padEnd(15)} ${item.message}`);
  if (item.command) {
    log(`    ${item.command}`);
  }
}

// story-26-07: what waits on a human is printed apart, above the ranked
// command — a to-do has no command to run, so it is not a tier. Read from every
// epic of the checkout, landed ones included: a `before: deploy` item outlives
// the land by design.
const NEEDS_YOU_LINES = 5;
const WHEN_LABELS = { deploy: "before: deploy", "next-story": "before: next-story" };
const KIND_WORDS = { "needs-you": "needs you", "human-owner": "yours to do" };

function needsYouLine(entry) {
  const label = entry.kind === "human-todo" ? WHEN_LABELS[entry.when] : KIND_WORDS[entry.kind];
  return `  - (${label}) ${entry.text} — ${entry.story || entry.epic} [${entry.id}]`;
}

// At most 5 lines (deploy first, then next-story and the questions), then one
// count line for the rest; the full list is `ai-flow todo`. Past 5 (story
// 34-01), only the `before: deploy` items are listed: the rest is the count,
// one group at a time.
function printNeedsYouLines(entries) {
  const urgent = entries.filter((entry) => entry.when !== "later");
  const later = entries.length - urgent.length;
  const listed = (urgent.length > NEEDS_YOU_LINES ? urgent.filter((entry) => entry.when === "deploy") : urgent).slice(0, NEEDS_YOU_LINES);
  const hidden = urgent.filter((entry) => !listed.includes(entry));
  const count = (test) => hidden.filter(test).length;
  // Each group the count line hides is named (round 1 of 34-01): a bare
  // "+ N more" did not say whether N was deploy work, a chained story or a
  // question waiting for an answer.
  const parts = [
    [count((entry) => entry.when === "deploy"), (n) => `${n} more before deploy`],
    [count((entry) => entry.kind === "human-todo" && entry.when === "next-story"), (n) => `${n} before the next story`],
    [count((entry) => entry.kind === "needs-you"), (n) => `${n} question${n === 1 ? "" : "s"}`],
    [count((entry) => entry.kind === "human-owner"), (n) => `${n} yours to do`],
    [later, (n) => `${n} later`],
  ]
    .filter(([n]) => n > 0)
    .map(([n, word]) => word(n));

  listed.forEach((entry) => log(needsYouLine(entry)));

  if (parts.length > 0) {
    log(`  + ${parts.join(", ")} — ai-flow todo`);
  }
}

function next({ all = false, json = false } = {}) {
  // One memo for both reads: the to-do scan lists the same epics again (story 34-02).
  const { items, epics, needsYou } = withReadMemo(() => ({ ...rankQueue(), needsYou: collectNeedsYou(cwd) }));
  // story-28-01: ideas only when no tier has a command — they never outrank work.
  const ideas = items.length === 0 ? shownIdeas(cwd, { epics }) : [];

  if (json) {
    log(JSON.stringify({ items: all ? items : items.slice(0, 1), needsYou, ideas }, null, 2));
    return;
  }

  if (items.length === 0) {
    if (needsYou.length === 0) {
      log("Nothing waiting on you — status is caught up.");
    } else {
      log("No command to run — but we need you:");
      printNeedsYouLines(needsYou);
    }
    printIdeasBlock(ideas);
    return;
  }

  if (needsYou.length > 0) {
    log(`We need you (${needsYou.length})`);
    printNeedsYouLines(needsYou);
    log("");
  }

  if (!all) {
    printItem(items[0]);
    return;
  }

  log(`Next queue (${items.length} item(s)):`);
  items.forEach((item, i) => printItem(item, i + 1));
}

function nextCommand({ flags }) {
  next({ all: flags.has("--all"), json: flags.has("--json") });
}

module.exports = { nextCommand, next, buildQueue };
