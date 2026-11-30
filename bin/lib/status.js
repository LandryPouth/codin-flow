"use strict";

// State of the epics/stories (via the configured storage backend), enriched with
// the worktree linked to each story and the branch policy. The story content
// comes from storage; the worktree link and the policy are the git layer, orthogonal.

const fs = require("fs");
const path = require("path");

const { cwd } = require("./context");
const { log, toPortable, relativePath, samePath } = require("./util");
const { collectWorktrees, realDirtyLines, storyWorkElsewhere } = require("./worktree");
const { inferStoryStatus } = require("./storage/local");
const { latestVerifyByStoryDir, latestLandByStoryDir, latestReviewByStoryDir, latestVerifyScopeByStoryDir, isStale, staleReason } = require("./audit");
const { currentTreeToken } = require("./identity");
const { policyFingerprint } = require("./policy-fingerprint");
const { getStorage } = require("./storage");
const { readConfig } = require("./config");
const { defaultOf } = require("./rules-registry");
const { evaluateBranchPolicy } = require("./policy");
const {
  readHarnessConfig,
  riskPathsInDiff,
  readStoryBundle,
  scoreStoryRisk,
  scoreDiffRisk,
  combineRisk,
} = require("./harness");
const { collectRecovery } = require("./recover");
const { epicNumbers } = require("./epic-numbers");
const { archivedStories } = require("./epic-index");
const { withReadMemo } = require("./read-memo");

// Indexes the worktrees by branch name. The worktree<->story mapping is
// stateless: `worktree add --story` names the branch after the story directory,
// so we link a story to a worktree when branch === basename. Keeps both the
// portable path (existing `worktree` field, display/JSON) and the absolute
// path (needed to inspect that worktree's own lock file / dirty state / verify
// evidence for `landReady`, all of which live inside it, not in `cwd`).
function buildWorktreeIndex() {
  const { isRepo, entries } = collectWorktrees(cwd);
  const byBranch = new Map();

  for (const entry of entries) {
    if (entry.bare || !entry.branch) {
      continue;
    }
    byBranch.set(entry.branch, {
      path: relativePath(cwd, entry.path),
      fullPath: entry.path,
    });
  }

  return { isRepo, byBranch, entries };
}

// Whether a story's linked worktree is still active, ready to land, or not
// there yet — the same preconditions `worktree land` itself checks (story-02-02):
// no lock, a clean worktree, and a green, non-stale verify recorded *for that
// worktree* (verify evidence lives under `<worktree>/.coding-flow/runs`, so it
// is read from the worktree's own path, not from `cwd`).
function computeLandReady(worktreePath, storyPath) {
  const lockPath = path.join(worktreePath, ".coding-flow", "active-story.json");
  if (fs.existsSync(lockPath)) {
    return "active";
  }

  if (realDirtyLines(worktreePath).length > 0) {
    return "unverified";
  }

  const verifyEntry = latestVerifyByStoryDir(worktreePath).get(storyPath);
  const currentToken = currentTreeToken(worktreePath);

  if (!verifyEntry || !verifyEntry.ok || isStale(verifyEntry, currentToken, policyFingerprint(worktreePath))) {
    return "unverified";
  }

  return "landable";
}

// Story-04-01: `"pass"` (fresh), `"stale"` (evidence exists, tree moved
// since), `"fail"`, or `"none"` (no evidence ever captured). Read from the
// same location `computeLandReady` reads verify from — the story's own
// worktree when it has one, `cwd` (the primary checkout) otherwise, since a
// review capture is not gated on a worktree existing at all. `isStale`
// itself already requires `entry.ok` to be true (audit.js), so a failed
// review can never register as stale here — checking staleness first is
// still correct, not just convenient: it lets the two checks read in the
// same "freshest signal first" order the states are documented in.
//
// Story 19-09: `"confirming"` — a STRICT story (`strict`) whose passing review
// follows a fail with fewer than two passing rounds in a row since: one clean
// round after a fail is not enough at that risk. A pass the user accepted
// (`acceptedRisk`) is their decision and is not held back.
// What `status --json` says about a story's latest review: who, which round,
// the passes in a row since the last fail, whether a fail came before, and the
// failed review it cleared, if any (story 19-09).
function reviewFields(entry) {
  return {
    reviewer: entry.reviewer,
    reviewRound: entry.round,
    reviewCleanInARow: entry.passesInRow,
    reviewHadFail: entry.followsFail,
    ...(entry.after ? { reviewAfter: entry.after } : {}),
  };
}

// story-04-02: a STRICT-tier story (`reviewRequired`) that isn't a fresh pass
// gets "(required)" — the same distinction `chainIsFinished`/`next`'s tier-4
// check act on, so a human reading this line does not have to separately
// re-derive the story's own risk tier. A STRICT story passed only by its own
// author says so: `pass (self)`. Story 19-09: one clean round after a fail is
// not enough for STRICT — `confirming` says a round is still owed.
function reviewSuffixOf(story) {
  if (story.review === "confirming") return "  review: pass — one more round required (STRICT)";
  if (story.reviewRequired && story.review !== "pass") return `  review: ${story.review} (required)`;
  if (story.review === "none") return "";
  const selfMarker = story.reviewRequired && story.review === "pass" && story.reviewer === "self" ? " (self)" : "";
  return `  review: ${story.review}${selfMarker}`;
}

function computeReviewStatus(root, storyPath, { strict = false } = {}) {
  const entry = latestReviewByStoryDir(root).get(storyPath);
  if (!entry) {
    return "none";
  }

  if (isStale(entry, currentTreeToken(root))) {
    return "stale";
  }

  if (!entry.ok) {
    return "fail";
  }

  const roundAccepted = Array.isArray(entry.acceptedFor) && entry.acceptedFor.includes("round");
  return strict && entry.followsFail && entry.passesInRow < defaultOf("review.strictCleanRounds") && !roundAccepted ? "confirming" : "pass";
}

// The diff-risk half of a story's score only depends on `root` (every story
// sharing a checkout shares one diff), not on the story itself — cached per
// root so a project with many done stories on the same checkout (the common
// case: most stories share `cwd`, since worktrees are the exception) pays for
// `riskPathsInDiff`'s several `git` spawns once, not once per story.
// A `/flow-review` measured `ai-flow status`/`next` going from ~0.1s to
// ~0.5-0.7s on this repository's own 7 done stories before this cache existed.
function diffRiskForRoot(root, cache) {
  if (cache.has(root)) {
    return cache.get(root);
  }

  const { config } = readHarnessConfig(root);
  const diffRisk = scoreDiffRisk(riskPathsInDiff(root), config, root);
  const entry = { config, diffRisk };
  cache.set(root, entry);
  return entry;
}

// Story-04-02: whether this story's own risk tier resolves to STRICT
// (`combineRisk(...).level === "high"`, computed the same way `ai-flow
// harness preflight` already does — never a second, independent risk model),
// so a human reading `status`'s `review` field can tell "green but this one
// doesn't actually need a review" from "green and it does." Read from the
// same location `computeReviewStatus` reads from. `cache` defaults to a
// fresh, call-scoped Map so a standalone call (a test, a future caller with
// only one story) needs no setup; `buildStatusModel` passes one shared Map
// so every story in the same run reuses the same per-root diff-risk work.
function computeReviewRequired(root, story, cache = new Map()) {
  const { config, diffRisk } = diffRiskForRoot(root, cache);
  const storyText = Object.values(readStoryBundle(path.join(root, story.path))).join("\n");
  const risk = combineRisk(scoreStoryRisk(storyText, config), diffRisk);
  return risk.level === "high";
}

// A story with a linked worktree is judged where its work is: the story files,
// the verify evidence and the tree token of that worktree, not this checkout's
// copy — which, before the work lands, is the story as planned. A worktree
// holding commits this checkout lacks, or uncommitted changes, is at least
// in progress even when its story files say nothing yet. Local storage only:
// another backend's status does not live in the tree. `null` keeps the status
// the storage already gave.
function statusInWorktree(config, wtRoot, story, verifyByRoot) {
  if (config.storage && config.storage !== "local") return null;
  const storyDir = path.join(wtRoot, story.path);
  if (!fs.existsSync(storyDir)) return null;

  if (!verifyByRoot.has(wtRoot)) {
    verifyByRoot.set(wtRoot, latestVerifyByStoryDir(wtRoot));
  }
  const entry = verifyByRoot.get(wtRoot).get(story.path);
  const verify = entry ? (entry.ok ? "pass" : "fail") : null;
  const fresh = !entry || !isStale(entry, currentTreeToken(wtRoot), policyFingerprint(wtRoot));
  const status = inferStoryStatus(storyDir, { verify, fresh });

  if (status === "planned" && storyWorkElsewhere(cwd, story.path)) {
    return "in-progress";
  }
  return status;
}

// Story 19-11: the evidence that proved the tree a land brought in, and how.
function landedFields(record) {
  const provedBy = record.provedBy || {};
  return { at: record.generatedAt || null, evidence: provedBy.evidence || null, reused: provedBy.reused === true };
}

// Story 19-11: what proved each landed story's tree, from land's records in this
// checkout — only for a story no worktree holds any more.
function withLanded(epics) {
  const landByStory = latestLandByStoryDir(cwd);
  return epics.map((epic) => ({
    ...epic,
    stories: epic.stories.map((story) =>
      !story.worktree && landByStory.has(story.path) ? { ...story, landed: landedFields(landByStory.get(story.path)) } : story,
    ),
  }));
}

const PLANS_DIR = "docs/plans";

// A design doc under docs/plans/ that no epic's index.md references yet — a
// decision written down but never turned into work `ai-flow status` can show.
// The link is deliberately loose: an epic "covers" a plan simply by
// mentioning its path (`docs/plans/<name>.md`) anywhere in its index.md, the
// way epic-01-multi-platform-support's index.md already references
// docs/plans/multi-agent-install.md while explaining why it supersedes part
// of it. No new frontmatter/convention to keep in sync by hand — one
// substring check against text a human already writes for other reasons.
function listUntrackedPlans(epics) {
  const plansDir = path.join(cwd, PLANS_DIR);

  if (!fs.existsSync(plansDir)) {
    return [];
  }

  const planFiles = fs
    .readdirSync(plansDir)
    .filter((name) => name.endsWith(".md"))
    .sort();

  const epicText = epics
    .map((epic) => {
      const indexPath = path.join(cwd, epic.path, "index.md");
      return fs.existsSync(indexPath) ? fs.readFileSync(indexPath, "utf8") : "";
    })
    .join("\n");

  return planFiles
    .filter((name) => !epicText.includes(`${PLANS_DIR}/${name}`))
    .map((name) => toPortable(path.join(PLANS_DIR, name)));
}

// Active worktrees that don't match any story (loose branches, main/master,
// etc.). Useful to see all the parallel work in progress.
function looseWorktreeList(entries, mappedBranches) {
  return entries
    .filter((entry) => !entry.bare && entry.branch && !mappedBranches.has(entry.branch))
    .map((entry) => ({
      branch: entry.branch,
      path: relativePath(cwd, entry.path),
    }));
}

// An epic's archived stories (story 31-04), from `epics/INDEX.md`, and the
// number a new story of it takes: past every story on disk and every archived
// one, so an archived number is never handed out again.
function archivedOf(records, epicName) {
  return records
    .filter((record) => record.epic === epicName)
    .map((record) => ({ name: record.dir, path: record.rel, status: record.status, commit: record.sha }));
}

function nextStoryNumber(names) {
  const numbers = names.map((name) => (name.match(/^story-\d+-(\d+)-/) || [])[1]).filter(Boolean);
  const width = numbers.reduce((max, number) => Math.max(max, number.length), 2);
  const highest = numbers.reduce((max, number) => Math.max(max, Number(number)), 0);
  return String(highest + 1).padStart(width, "0");
}

function readArchivedRecords() {
  try {
    return archivedStories(cwd);
  } catch {
    return []; // an unreadable index hides no live story
  }
}

function withArchiveFields(epics) {
  const records = readArchivedRecords();
  return epics.map((epic) => {
    const archived = archivedOf(records, epic.name);
    return {
      ...epic,
      archivedStories: archived,
      nextStoryNumber: nextStoryNumber([...epic.stories.map((story) => story.name), ...archived.map((story) => story.name)]),
    };
  });
}

// The read model behind `status` — epics/stories enriched with their linked
// worktree, loose worktrees, and the branch policy. Extracted so other reporting
// commands (`next`) can read the exact same state without re-deriving it.
// Read-only: the checkout's facts (tree token, run files) are read once, not
// once per story (story 34-02, read-memo.js).
function buildStatusModel(config) {
  return withReadMemo(() => readStatusModel(config));
}

function readStatusModel(config) {
  const storage = getStorage(cwd, config);
  const wt = buildWorktreeIndex();
  const mappedBranches = new Set();
  const shared = {
    wt,
    mappedBranches,
    // Shared across every story in this one model build — see `diffRiskForRoot`.
    diffRiskCache: new Map(),
    // One scan of the run files per worktree root, not one per story.
    scopeByRoot: new Map(),
    verifyByRoot: new Map(),
  };

  const epics = withLanded(withArchiveFields(storage.listEpics()).map((epic) => ({
    ...epic,
    stories: epic.stories.map((listed) => storyModel(config, listed, shared)),
  })));

  const looseWorktrees = looseWorktreeList(wt.entries, mappedBranches);

  const policy = evaluateBranchPolicy(cwd, config);
  const untrackedPlans = listUntrackedPlans(epics);
  const recovery = collectRecovery(cwd);

  return { epics, looseWorktrees, worktreesActive: wt.isRepo, policy, untrackedPlans, recovery };
}

// One story of the status model: its listed state enriched with its worktree,
// proof, review and land readiness.
function storyModel(config, listed, { wt, mappedBranches, diffRiskCache, scopeByRoot, verifyByRoot }) {
  const wtEntry = wt.byBranch.get(listed.name) || null;
  const inWorktree = wtEntry && !samePath(wtEntry.fullPath, cwd) ? statusInWorktree(config, wtEntry.fullPath, listed, verifyByRoot) : null;
  const story = inWorktree && inWorktree !== listed.status ? { ...listed, status: inWorktree, statusFrom: "worktree" } : listed;

  if (wtEntry) {
    mappedBranches.add(story.name);
  }

  const landReady = wtEntry ? computeLandReady(wtEntry.fullPath, story.path) : undefined;
  const storyRoot = wtEntry ? wtEntry.fullPath : cwd;
  const reviewEntry = latestReviewByStoryDir(storyRoot).get(story.path);
  if (!scopeByRoot.has(storyRoot)) {
    scopeByRoot.set(storyRoot, latestVerifyScopeByStoryDir(storyRoot));
  }
  const proof = scopeByRoot.get(storyRoot).get(story.path);
  // Only a scope other than "story" is worth a word: it is the one that
  // makes a coverage verdict mean something different.
  const scope = proof && proof.scope && proof.scope !== "story" ? proof.scope : null;
  const { staleWhy, contradicted } = proofVerdicts(story, storyRoot, verifyByRoot);
  // Only computed for a story claiming to be finished — the same subset
  // `chainIsFinished`/`next`'s tier-4 check actually gate on; a
  // planned/in-progress/blocked story can't be landed regardless, so
  // there is nothing for this field to usefully say yet.
  const claimsDone = story.status === "done" || story.status === "verified";
  const reviewRequired = claimsDone ? computeReviewRequired(storyRoot, story, diffRiskCache) : undefined;
  const review = computeReviewStatus(storyRoot, story.path, { strict: reviewRequired === true });

  return {
    ...story,
    worktree: wtEntry ? wtEntry.path : null,
    ...(wtEntry ? { landReady } : {}),
    review,
    ...(proof && proof.tier ? { coverageTier: proof.tier } : {}),
    ...(proof && proof.warnings && !(proof.treeToken && proof.treeToken !== currentTreeToken(storyRoot)) ? { warnings: proof.warnings } : {}),
    ...(staleWhy ? { staleReason: staleWhy } : {}),
    ...(contradicted ? { contradicted } : {}),
    ...(review !== "none" && reviewEntry ? reviewFields(reviewEntry) : {}),
    ...(scope ? { scope, coverage: proof.tier } : {}),
    ...(claimsDone ? { reviewRequired } : {}),
  };
}

// What the proof says against the written status: why a green proof went
// stale, and whether a written `done` is contradicted by it.
function proofVerdicts(story, storyRoot, verifyByRoot) {
  const verifyOf = () => {
    if (!verifyByRoot.has(storyRoot)) {
      verifyByRoot.set(storyRoot, latestVerifyByStoryDir(storyRoot));
    }
    return verifyByRoot.get(storyRoot);
  };
  // Why a green proof went stale: the rules moved ("policy changed") or the code did.
  let staleWhy = null;
  if (story.status === "stale") {
    staleWhy = staleReason(verifyOf().get(story.path) || {}, currentTreeToken(storyRoot), policyFingerprint(storyRoot));
  }
  // A written `done` stays the author's word, but status must not repeat it
  // silently over a proof that says otherwise.
  let contradicted = null;
  if (story.status === "done") {
    const entry = verifyOf().get(story.path);
    if (entry && !entry.ok) {
      contradicted = "written; last verify failed";
    } else if (entry && isStale(entry, currentTreeToken(storyRoot), policyFingerprint(storyRoot))) {
      contradicted = "written; proof is stale";
    } else if (!entry) {
      contradicted = "written; no verify captured";
    }
  }
  return { staleWhy, contradicted };
}

// The order states are listed in, so a dossier reads the same way twice.
const RECOVERY_STATE_ORDER = [
  "suspected",
  "confirmed",
  "reproduced",
  "fixed",
  "mitigated",
  "accepted",
  "refuted",
  "false-positive",
  "not examined",
];

const RECOVERY_OPEN_LIMIT = 5;

function recoveryCounts(counts) {
  const seen = new Set();
  const parts = [];

  for (const state of RECOVERY_STATE_ORDER) {
    seen.add(state);
    if (counts[state]) {
      parts.push(`${state} ${counts[state]}`);
    }
  }

  for (const [state, count] of Object.entries(counts)) {
    if (!seen.has(state) && count) {
      parts.push(`${state} ${count}`);
    }
  }

  return parts.join(", ");
}

function printRecovery(recovery) {
  const sources = [
    recovery.files.tracked ? "docs/recovery/findings.md" : null,
    recovery.files.local ? ".coding-flow/recovery/findings.local.md" : null,
  ].filter(Boolean);
  log(`Recovery — ${sources.join(" + ")}`);

  const counts = recoveryCounts(recovery.counts);
  const total = Object.values(recovery.counts).reduce((sum, count) => sum + count, 0);
  log(`- ${total} finding(s)${counts ? `: ${counts}` : ""}`);

  if (recovery.open.length > 0) {
    log("- open by severity:");
    for (const finding of recovery.open.slice(0, RECOVERY_OPEN_LIMIT)) {
      const label = finding.severity > 0 ? ["low", "medium", "high", "critical"][finding.severity - 1] : "unrated";
      const location = finding.location ? ` (${finding.location})` : "";
      log(`  - [${label}] ${finding.id} — ${finding.title}${location}`);
    }
  }

  if (recovery.fixedProven.length > 0) {
    log(`- fixed (proven): ${recovery.fixedProven.join(", ")}`);
  }
  if (recovery.fixedClaimed.length > 0) {
    log(`- fixed (claimed): ${recovery.fixedClaimed.join(", ")}`);
  }
  if (recovery.unresolvedLocations.length > 0) {
    log(`- unresolved location: ${recovery.unresolvedLocations.map((entry) => `${entry.id} (${entry.location})`).join(", ")}`);
  }
  if (recovery.acceptedNoRevisit.length > 0) {
    log(`- accepted, no revisit date: ${recovery.acceptedNoRevisit.join(", ")}`);
  }
  if (recovery.revisitOverdue.length > 0) {
    log(`- revisit overdue: ${recovery.revisitOverdue.map((entry) => `${entry.id} (${entry.revisit})`).join(", ")}`);
  }
  for (const entry of recovery.unreadable) {
    log(`- unreadable block: ${entry.id || "(no id)"}${entry.reason ? ` (${entry.reason})` : ""}`);
  }

  log("");
}

// Only when the dossier exists: a project that never ran recovery gets
// byte-identical output to before this section existed.
// `nextEpicNumber` (story 17-03): what `/flow-plan` numbers a new epic with.
function statusPayload(config, { epics, looseWorktrees, worktreesActive, policy, untrackedPlans, recovery }) {
  const numbers = epicNumbers(cwd);
  return {
    storage: config.storage,
    epics,
    ...(recovery.present ? { recovery } : {}),
    worktrees: { active: worktreesActive, loose: looseWorktrees },
    policy: {
      branchPerEpic: policy.enforced,
      branch: policy.branch,
      onBase: policy.onBase,
    },
    untrackedPlans,
    nextEpicNumber: numbers.next,
    nextEpicNumberSources: numbers.sources,
  };
}

// story-26-07: one header line when anything waits on a human; the block
// itself is `ai-flow next`'s. Best effort: a read failure never blocks status.
function printNeedsYouHeader() {
  let entries = [];

  try {
    entries = require("./todo").collectNeedsYou(cwd);
  } catch {
    return;
  }

  if (entries.length > 0) {
    const deploy = entries.filter((entry) => entry.when === "deploy").length;
    log(`We need you: ${entries.length} (${deploy} before deploy) — ai-flow next`);
    log("");
  }
}

function status({ json = false } = {}) {
  const config = readConfig(cwd);
  const { epics, looseWorktrees, worktreesActive, policy, untrackedPlans, recovery } = buildStatusModel(config);

  if (json) {
    log(JSON.stringify(statusPayload(config, { epics, looseWorktrees, worktreesActive, policy, untrackedPlans, recovery }), null, 2));
    return;
  }

  printNeedsYouHeader();

  if (epics.length === 0) {
    log("No epics found.");
  } else {
    for (const epic of epics) {
      const archivedCount = epic.archivedStories ? epic.archivedStories.length : 0;
      log(archivedCount > 0 ? `${epic.name}  archived (${archivedCount})` : epic.name);

      if (epic.stories.length === 0) {
        log("- no stories");
        log("");
        continue;
      }

      for (const story of epic.stories) {
        const wtSuffix = story.worktree
          ? `  → wt: ${story.worktree} [${story.landReady}]`
          : "";
        const reviewSuffix = reviewSuffixOf(story);
        const staleSuffix = story.staleReason ? `  (${story.staleReason})` : story.contradicted ? `  (${story.contradicted})` : "";
        const scopeSuffix = story.scope ? `  coverage ${story.coverage || "?"} (${story.scope} scope)` : "";
        const warningSuffix = story.warnings
          ? `  ⚠ ${[
              story.warnings.deletedTests ? `${story.warnings.deletedTests} deleted test(s)` : "",
              story.warnings.openCriteria ? `${story.warnings.openCriteria} open criteria` : "",
            ].filter(Boolean).join(", ")}`
          : "";
        const landedSuffix = story.landed && story.landed.evidence
          ? `  landed: proved by ${story.landed.evidence} (${story.landed.reused ? "story verify reused" : "re-verified"})`
          : "";
        log(`- ${story.name.padEnd(42)} ${story.status.padEnd(12)}${staleSuffix}${wtSuffix}${reviewSuffix}${scopeSuffix}${warningSuffix}${landedSuffix}`);
      }
      log("");
    }
  }

  if (recovery.present) {
    printRecovery(recovery);
  }

  if (looseWorktrees.length > 0) {
    log("Worktrees (not linked to a story):");
    for (const entry of looseWorktrees) {
      log(`- ${entry.branch.padEnd(42)} ${entry.path}`);
    }
    log("");
  }

  // Policy reminder: never blocking from status, just a signal.
  if (policy.enforced && policy.onBase) {
    log(
      `Policy branchPerEpic: you are on "${policy.branch}" (base branch). ` +
        "Create one branch per epic (e.g. `ai-flow worktree place --epic <epic-dir> --story <story-dir>`) before coding.",
    );
    log("");
  }

  if (untrackedPlans.length > 0) {
    log("Docs not yet tracked by an epic:");
    for (const plan of untrackedPlans) {
      log(`- ${plan}`);
    }
    log("Run /flow-plan against one of these to turn it into stories.");
    log("");
  }
}

module.exports = { status, buildStatusModel, computeReviewStatus };
