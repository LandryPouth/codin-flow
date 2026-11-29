"use strict";

// Story 29-09: each story ships itself. With `ship: "story"` a proven story's
// branch goes out as its own pull request, auto-merged on green:
//   - its PR is armed only once no story it depends on (the epic's dependency
//     tree; directory order without one) still has an open PR;
//   - on a base that cannot be protected (a private repository on GitHub Free,
//     auto-merge disabled), `ship` watches the PR's own checks and merges it
//     only when every one is green — never a PR with no checks at all;
//   - `worktree land` recognizes a story whose PR GitHub merged: it
//     fast-forwards the base to the remote, never merging a second time.
// Every GitHub call goes through `gh`; nothing here pushes or merges locally.

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const { parseBackbone, labelForDir, dirForLabel } = require("./backbone");
const { latestVerifyByStoryDir } = require("./audit");

function runGh(args, cwd) {
  const res = spawnSync("gh", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  if (res.error) return { code: 127, stdout: "", stderr: res.error.message };
  return { code: res.status, stdout: res.stdout || "", stderr: res.stderr || "" };
}

function parse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

const firstLine = (text) => String(text || "").trim().split(/\r?\n/)[0];

// Story branches are cut independently from the base, not stacked on one
// another — so nothing stops GitHub from merging story-02 before story-01 the
// moment both happen to go green together. Pure and injectable (`isOpenPr`).
// Sorted lexicographically: story dirs are zero-padded (`story-NN-MM-name`),
// so name order is delivery order.
function openSiblingsAhead(epic, branch, isOpenPr) {
  const ordered = [...epic.stories].sort((a, b) => a.name.localeCompare(b.name));
  const index = ordered.findIndex((s) => s.name === branch);

  if (index <= 0) {
    return [];
  }

  return ordered.slice(0, index).filter((s) => isOpenPr(s.name)).map((s) => s.name);
}

// Every label `label` depends on through the tree's edges, nearest first.
function ancestorsOf(edges, label) {
  const parents = new Map(edges.map(({ from, to }) => [to, from]));
  const out = [];
  for (let at = parents.get(label); at && !out.includes(at); at = parents.get(at)) out.push(at);
  return out;
}

// The story dirs `storyName` depends on in its epic's dependency tree, or null
// when the epic has no tree (or one that cannot be read): directory order then.
function treeDependencies(root, epic, storyName) {
  try {
    const backbone = parseBackbone(fs.readFileSync(path.join(root, epic.path, "index.md"), "utf8"));
    const label = labelForDir(backbone.storyDirs, storyName);
    if (!backbone.hasTree || !label) return null;
    return ancestorsOf(backbone.edges, label).map((l) => dirForLabel(backbone.storyDirs, l)).filter(Boolean);
  } catch {
    return null;
  }
}

// The stories still open ahead of this one: its tree dependencies with an open
// PR; siblings with no edge to it never block it.
function dependencyBlockers(root, found, isOpenPr) {
  const deps = treeDependencies(root, found.epic, found.story.name);
  if (!deps) return openSiblingsAhead(found.epic, found.story.name, isOpenPr);
  return deps.filter((dir) => dir !== found.story.name && isOpenPr(dir));
}

// `ship: "story"`: may this branch's PR be armed? Its own story needs a
// captured green verify (a written "done" is not proof, as for an epic), and
// no story it depends on may still have an open PR.
function storyReadiness(root, found, isOpenPr) {
  if (!found) {
    return { ready: false, message: "Auto-merge: branch is not linked to a known story — skipped." };
  }
  const entry = latestVerifyByStoryDir(root).get(found.story.path);
  if (!entry || entry.ok !== true) {
    return {
      ready: false,
      message: `Auto-merge: story "${found.story.name}" has no captured green verify (a written "done" is not proof) — skipped.`,
    };
  }
  const blockers = dependencyBlockers(root, found, isOpenPr);
  if (blockers.length > 0) {
    return {
      ready: false,
      message:
        `Auto-merge: not armed — waiting for ${blockers.join(", ")} (a story this one depends on) to merge first; ` +
        "ship again once it has.",
    };
  }
  return { ready: true, done: `story "${found.story.name}" proven` };
}

function envMs(name, fallback) {
  const value = Number.parseInt(process.env[name] || "", 10);
  return Number.isInteger(value) && value >= 0 ? value : fallback;
}

// How long the watch waits: for the first check to appear, then for every
// check to finish. Overridable for a slow CI (and by the tests).
function watchTimings() {
  return {
    pollMs: envMs("CODING_FLOW_WATCH_POLL_MS", 15000),
    graceMs: envMs("CODING_FLOW_WATCH_GRACE_MS", 2 * 60 * 1000),
    timeoutMs: envMs("CODING_FLOW_WATCH_TIMEOUT_MS", 45 * 60 * 1000),
  };
}

function sleep(ms) {
  if (ms > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

// The PR's own checks as `{ checks: [{ name, bucket }] }`, or `{ error }`.
function readPrChecks(root, branch) {
  const res = runGh(["pr", "checks", branch, "--json", "name,bucket"], root);
  const data = parse(res.stdout);
  if (Array.isArray(data)) return { checks: data };
  if (/no checks reported/i.test(res.stderr)) return { checks: [] };
  return { error: firstLine(res.stderr) || "gh pr checks failed" };
}

// "none", "pending", "red" (with the checks that are not green) or "green".
// Green means every check passed: a failed, cancelled or skipped one is not.
function judgeChecks(checks) {
  if (checks.length === 0) return { state: "none" };
  if (checks.some((check) => check.bucket === "pending")) return { state: "pending" };
  const notGreen = checks.filter((check) => check.bucket !== "pass");
  if (notGreen.length > 0) return { state: "red", notGreen };
  return { state: "green" };
}

// Polls the PR's checks until they settle or time runs out.
function waitForChecks(root, branch, timings) {
  const started = Date.now();
  for (;;) {
    const read = readPrChecks(root, branch);
    if (read.error) return { state: "error", error: read.error };
    const verdict = judgeChecks(read.checks);
    const elapsed = Date.now() - started;
    const waiting = (verdict.state === "none" && elapsed < timings.graceMs) || (verdict.state === "pending" && elapsed < timings.timeoutMs);
    if (!waiting) return { ...verdict, count: read.checks.length };
    sleep(timings.pollMs);
  }
}

// Why the watch leaves the PR open, per settled state other than green.
const LEFT_OPEN = {
  error: (result) => `could not read the PR's checks (${result.error})`,
  none: (result, base) => `no CI runs on pull requests into "${base}" — a PR with no checks is never merged`,
  pending: () => "the checks were still running at the time limit; ship again to keep watching",
  red: (result) => `not every check is green — ${result.notGreen.map((check) => `${check.name} (${check.bucket})`).join(", ")}`,
};

// The fallback when auto-merge cannot be armed: wait for the PR's own checks,
// merge with `gh pr merge --<method>` only when every one is green, pinned to
// the head commit whose checks were read. Never merges a PR with no checks.
function watchAndMerge(root, branch, base, { log, mergeMethod = "merge", head = null }) {
  const timings = watchTimings();
  log(`Watch and merge: waiting for the PR's own checks (up to ${Math.round(timings.timeoutMs / 60000)} min) — merged only when every check is green.`);
  const result = waitForChecks(root, branch, timings);

  if (LEFT_OPEN[result.state]) {
    log(`Watch and merge: ${LEFT_OPEN[result.state](result, base)}. The PR is left open.`);
    return false;
  }

  const merge = runGh(["pr", "merge", branch, `--${mergeMethod}`, ...(head ? ["--match-head-commit", head] : [])], root);
  if (merge.code !== 0) {
    log(`Watch and merge: every check is green, but the merge failed — ${firstLine(merge.stderr) || "unknown gh error"}. The PR is left open.`);
    return false;
  }
  log(`Watch and merge: all ${result.count} check(s) green — merged into "${base}". \`ai-flow worktree land\` cleans up.`);
  return true;
}

function originIsGitHub(root) {
  const res = spawnSync("git", ["config", "--get", "remote.origin.url"], { cwd: root, encoding: "utf8" });
  return res.status === 0 && /github\.com/i.test(res.stdout || "");
}

// The branch's PR when GitHub merged it, `{ base, number, head }`, else null.
// Asked only of a GitHub origin with `gh` there; any failure reads as not merged.
function mergedPullRequest(root, branch) {
  if (!branch || !originIsGitHub(root)) return null;
  const res = runGh(["pr", "view", branch, "--json", "state,baseRefName,number,headRefOid"], root);
  const data = res.code === 0 ? parse(res.stdout) : null;
  if (!data || data.state !== "MERGED" || !data.baseRefName) return null;
  return { base: data.baseRefName, number: data.number, head: data.headRefOid || null };
}

module.exports = {
  openSiblingsAhead,
  ancestorsOf,
  dependencyBlockers,
  storyReadiness,
  judgeChecks,
  watchAndMerge,
  mergedPullRequest,
};
