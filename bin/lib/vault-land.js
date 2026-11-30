"use strict";

// What the vault is told about a landed story (story 21-02): the payloads,
// built from this checkout's own records — the story files, the captured
// reviews, git. Nothing here writes; `vault.js` sanitizes and writes them.
//
//   - `landPayload`: the story `worktree land` is landing, read from its
//     worktree before the land removes it.
//   - `backfillPayloads`: every story of this checkout whose written status is
//     done, for `vault export`.
//
// Findings are the sum over every review round; `proof` is "fresh" when the
// land re-verified the merged result, "reused" when nothing was re-run: the
// target already held the story (a land after a merged PR), or the story's own
// proof covered the landed tree (story 19-11); the duration runs
// from the worktree's creation to the land.

const fs = require("fs");
const path = require("path");

const { readJson } = require("./util");
const { readConfig } = require("./config");
const { getStorage } = require("./storage");
const { git, vaultActive } = require("./vault");

function localDate(now) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

// The story's captured reviews, from every checkout given (deduplicated by
// file), oldest first.
function reviewsOf(storyPath, checkouts) {
  const byName = new Map();
  for (const checkout of checkouts) {
    const dir = path.join(checkout, ".coding-flow", "runs");
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir).filter((n) => n.endsWith("-review.json"))) {
      const data = readJson(path.join(dir, name), null);
      if (data && data.story === storyPath && !byName.has(name)) byName.set(name, data);
    }
  }
  return [...byName.values()].sort((a, b) => String(a.generatedAt || "").localeCompare(String(b.generatedAt || "")));
}

function reviewFields(reviews) {
  if (reviews.length === 0) return {};
  const findings = { p0: 0, p1: 0, p2: 0, p3: 0 };
  for (const review of reviews) {
    for (const key of Object.keys(findings)) findings[key] += Number((review.findingCounts || {})[key]) || 0;
  }
  const rounds = Math.max(...reviews.map((review, index) => (Number.isInteger(review.round) ? review.round : index + 1)));
  return { rounds, verdicts: reviews.map((review) => (review.verdict === "pass" ? "pass" : "fail")), findings };
}

function executionMode(storyDir) {
  for (const name of ["plan.md", "story.md"]) {
    const file = path.join(storyDir, name);
    const text = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
    const mode = /\*\*Execution mode\*\*:?\s*`?([A-Za-z]+)/.exec(text);
    if (mode) return mode[1].toUpperCase();
  }
  return undefined;
}

// The PR a branch was merged through, read from the merge commit GitHub wrote
// ("Merge pull request #N from owner/<branch>"). Local, no network.
function prNumber(root, branch) {
  const escaped = branch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const res = git(root, ["log", "-1", "--merges", "-E", `--grep=^Merge pull request #[0-9]+ from [^ ]+/${escaped}$`, "--format=%s"]);
  const match = res.status === 0 ? /#(\d+)/.exec(res.stdout) : null;
  return match ? Number(match[1]) : undefined;
}

function minutesSinceCreated(worktree, now) {
  try {
    const stat = fs.statSync(path.join(worktree, ".git"));
    const born = stat.birthtimeMs > 0 ? stat.birthtimeMs : stat.mtimeMs;
    return Math.max(0, Math.round((now.getTime() - born) / 60000));
  } catch {
    return undefined;
  }
}

// The row for the story being landed, or null when the vault is off (nothing
// is read then). Called before the land removes the story's worktree.
function landPayload({ root, worktree, branch, found, proof, env = process.env, now = new Date() }) {
  if (!found || !found.story || !vaultActive(env)) return null;
  try {
    const storyPath = found.story.path;
    return {
      kind: "landed",
      date: localDate(now),
      month: localDate(now).slice(0, 7),
      epic: found.epic && found.epic.name,
      story: path.basename(storyPath),
      title: found.story.title,
      mode: executionMode(path.join(worktree, storyPath)),
      ...reviewFields(reviewsOf(storyPath, [worktree, root])),
      pr: prNumber(root, branch),
      proof,
      durationMin: minutesSinceCreated(worktree, now),
    };
  } catch (err) {
    process.stderr.write(`vault: reading the landed story failed: ${err.message}\n`);
    return null;
  }
}

function lastTouched(root, storyPath) {
  const res = git(root, ["log", "-1", "--format=%cs", "--", storyPath]);
  const date = res.status === 0 ? res.stdout.trim() : "";
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : localDate(new Date());
}

// One payload per story of this checkout whose written status is done.
function backfillPayloads(root) {
  const payloads = [];
  for (const epic of getStorage(root, readConfig(root)).listEpics()) {
    for (const story of epic.stories.filter((s) => s.status === "done")) {
      const date = lastTouched(root, story.path);
      payloads.push({
        kind: "landed",
        source: "backfill",
        date,
        month: date.slice(0, 7),
        epic: epic.name,
        story: story.name,
        title: story.title,
        mode: executionMode(path.join(root, story.path)),
        ...reviewFields(reviewsOf(story.path, [root])),
        pr: prNumber(root, story.name),
      });
    }
  }
  return payloads.sort((a, b) => a.date.localeCompare(b.date) || a.story.localeCompare(b.story));
}

module.exports = { landPayload, backfillPayloads, reviewsOf, reviewFields, executionMode, prNumber };
