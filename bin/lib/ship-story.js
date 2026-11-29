"use strict";

// Story 29-09: each story ships itself. With `ship: "story"` a proven story's
// branch goes out as its own pull request, auto-merged on green:
//   - its PR is armed only once every story it depends on (the epic's
//     dependency tree; directory order without one) has shipped: done on
//     `origin/<base>`, or its PR MERGED — anything unread holds it;
//   - on a base that cannot be protected (a private repository on GitHub Free,
//     auto-merge disabled), `ship` watches the PR's own checks and merges it
//     only when every one is green — never a PR with no checks at all;
//   - `worktree land` recognizes a story whose PR GitHub merged: it
//     fast-forwards the base to the remote, never merging a second time; a PR
//     gh cannot read is never landed by a local merge.
// Every GitHub call goes through `gh`; nothing here pushes or merges locally.

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const { parseBackbone, labelForDir, dirForLabel } = require("./backbone");
const { latestVerifyByStoryDir } = require("./audit");
const { readWrittenStatus } = require("./storage/local");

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

// Whether `storyPath` is finished on the base GitHub holds, `origin/<base>`
// only (a local base can hold what never reached GitHub): its `## Status:`
// there is done or verified. A ref or file that cannot be read is not done.
function doneOnBase(root, base, storyPath) {
  const posix = storyPath.replace(/\\/g, "/");
  for (const file of ["tasks.md", "story.md"]) {
    const res = spawnSync("git", ["show", `origin/${base}:${posix}/${file}`], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    if (res.status === 0) return ["done", "verified"].includes(readWrittenStatus(res.stdout || ""));
  }
  return false;
}

// Why the dependency `name` still holds this story back, or null once it
// shipped: done on the base, or its PR MERGED on GitHub. Fails closed — a
// dependency with no PR yet, a closed one, or a PR gh cannot read, blocks.
function dependencyHold(root, base, epic, name) {
  const story = epic.stories.find((s) => s.name === name);
  if (doneOnBase(root, base, story ? story.path : `${epic.path}/${name}`)) return null;
  const res = runGh(["pr", "view", name, "--json", "state"], root);
  const data = res.code === 0 ? parse(res.stdout) : null;
  if (data && data.state === "MERGED") return null;
  if (data && data.state === "OPEN") return "its PR is still open";
  if (data && data.state === "CLOSED") return "its PR was closed without merging";
  if (/no pull requests? found/i.test(res.stderr)) return `it has no PR yet and is not done on "${base}"`;
  return `its PR could not be read (${firstLine(res.stderr) || "gh pr view failed"})`;
}

// `ship: "story"`: may this branch's PR be armed? Its own story needs a
// captured green verify (a written "done" is not proof, as for an epic), and
// no story it depends on may be held (`hold(name)`: why it is, or null).
function storyReadiness(root, found, hold) {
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
  const reasons = new Map();
  const blocks = (name) => {
    const why = hold(name);
    if (why) reasons.set(name, why === true ? "its PR is still open" : why);
    return Boolean(why);
  };
  const blockers = dependencyBlockers(root, found, blocks);
  if (blockers.length > 0) {
    return {
      ready: false,
      message:
        `Auto-merge: not armed — waiting for ${blockers.join(", ")} (a story this one depends on) to merge first: ` +
        `${blockers.map((name) => `${name} — ${reasons.get(name)}`).join("; ")}. Ship again once it has.`,
    };
  }
  return { ready: true, done: `story "${found.story.name}" proven` };
}

function envMs(name, fallback) {
  const value = Number.parseInt(process.env[name] || "", 10);
  return Number.isInteger(value) && value >= 0 ? value : fallback;
}

// How long the watch waits: for the first check to appear, then for every
// check to finish. Overridable for a slow CI (and by the tests). `maxPolls`
// bounds the watch by a number of polls as well (no bound by default): the
// limit is reached at whichever of the two comes first.
function watchTimings() {
  return {
    pollMs: envMs("CODING_FLOW_WATCH_POLL_MS", 15000),
    graceMs: envMs("CODING_FLOW_WATCH_GRACE_MS", 2 * 60 * 1000),
    timeoutMs: envMs("CODING_FLOW_WATCH_TIMEOUT_MS", 45 * 60 * 1000),
    maxPolls: envMs("CODING_FLOW_WATCH_MAX_POLLS", Infinity) || Infinity,
  };
}

function sleep(ms) {
  if (ms > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

// GitHub's statusCheckRollup entry as a `gh pr checks` bucket. Anything not
// known to be green reads as not green (the safe side).
const RUN_BUCKETS = { SUCCESS: "pass", SKIPPED: "skipping", NEUTRAL: "skipping", CANCELLED: "cancel" };
const STATUS_BUCKETS = { SUCCESS: "pass", PENDING: "pending", EXPECTED: "pending" };
function rollupBucket(entry) {
  if (entry.__typename === "StatusContext" || (entry.context && !entry.name)) return STATUS_BUCKETS[entry.state] || "fail";
  if (entry.status && entry.status !== "COMPLETED") return "pending";
  return RUN_BUCKETS[entry.conclusion] || "fail";
}

// The head GitHub reports for the PR and that head's checks, read together in
// one call: `{ head, checks: [{ name, bucket }] }`, or `{ error }`.
function readPrHead(root, branch) {
  const res = runGh(["pr", "view", branch, "--json", "headRefOid,statusCheckRollup"], root);
  const data = res.code === 0 ? parse(res.stdout) : null;
  if (!data || typeof data.headRefOid !== "string") return { error: firstLine(res.stderr) || "gh pr view failed" };
  const rollup = Array.isArray(data.statusCheckRollup) ? data.statusCheckRollup : [];
  return { head: data.headRefOid, checks: rollup.map((entry) => ({ name: entry.name || entry.context || "?", bucket: rollupBucket(entry) })) };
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

// The names of a poll's checks, as one comparable key.
const checkSet = (checks) => JSON.stringify(checks.map((check) => check.name).sort());

// Polls the PR until the checks of exactly `head` settle, or time runs out.
// A head GitHub reports other than the pushed one is "stale": its checks
// judge another commit, so the watch keeps waiting. Green counts only once
// the same set of checks is green on two polls in a row at least `graceMs`
// apart: a workflow or status that registers late is waited for, not skipped.
function waitForChecks(root, branch, head, timings) {
  const started = Date.now();
  let matchedAt = null;
  let green = null;
  for (let polls = 1; ; polls += 1) {
    const read = readPrHead(root, branch);
    if (read.error) return { state: "error", error: read.error };
    const now = Date.now();
    const pollsLeft = polls < timings.maxPolls;
    if (read.head === head && matchedAt === null) matchedAt = now;
    let verdict = read.head === head ? judgeChecks(read.checks) : { state: "stale", seen: read.head };
    if (verdict.state === "green") {
      const set = checkSet(read.checks);
      green = green && green.set === set ? { ...green, polls: green.polls + 1 } : { set, at: now, polls: 1 };
      if (green.polls < 2 || now - green.at < timings.graceMs) verdict = { state: "pending" };
    } else green = null;
    const waiting =
      (verdict.state === "none" && now - matchedAt < timings.graceMs && pollsLeft) ||
      ((verdict.state === "pending" || verdict.state === "stale") && now - started < timings.timeoutMs && pollsLeft);
    if (!waiting) return { ...verdict, count: read.checks.length };
    sleep(timings.pollMs);
  }
}

// Why GitHub's `mergeStateStatus` says the PR must not be merged now, or null.
// The watch never updates the branch itself: a merge onto a base that moved
// would land a tree no CI judged. `UNKNOWN` (GitHub still computing it, right
// after a push; it can hide `BEHIND`) is read once more, then holds too.
const MERGE_STATE_HOLDS = {
  BEHIND: (base) => `behind "${base}": update the branch and run \`ai-flow ship\` again`,
  DIRTY: (base) => `conflicts with "${base}": resolve them, push, and run \`ai-flow ship\` again`,
  BLOCKED: (base) => `GitHub reports the merge into "${base}" blocked (a rule or review it requires) — clear it, then run \`ai-flow ship\` again`,
  DRAFT: () => "a draft: mark it ready for review, then run `ai-flow ship` again",
  UNKNOWN: (base) => `not yet known by GitHub to be mergeable into "${base}" (mergeStateStatus UNKNOWN, read twice) — ${RERUN}`,
};
function readMergeState(root, branch) {
  const res = runGh(["pr", "view", branch, "--json", "mergeStateStatus"], root);
  const data = res.code === 0 ? parse(res.stdout) : null;
  if (!data || typeof data.mergeStateStatus !== "string") return { error: firstLine(res.stderr) || "gh pr view failed" };
  return { status: data.mergeStateStatus };
}
function mergeStateHold(root, branch, base, pollMs) {
  let read = readMergeState(root, branch);
  if (read.status === "UNKNOWN") {
    sleep(pollMs);
    read = readMergeState(root, branch);
  }
  if (read.error) return `could not read whether the PR can merge into "${base}" (${read.error}) — ${RERUN}`;
  const hold = MERGE_STATE_HOLDS[read.status];
  return hold ? hold(base) : null;
}

const short = (sha) => String(sha || "none").slice(0, 12);
const RERUN = "`ai-flow ship` can be run again to keep watching";

// Why the watch leaves the PR open, per settled state other than green.
const LEFT_OPEN = {
  error: (result) => `could not read the PR's checks (${result.error})`,
  none: (result, base) => `no CI runs on pull requests into "${base}" — a PR with no checks is never merged`,
  pending: () => `the checks were still running at the time limit — ${RERUN}`,
  stale: (result, base, head) =>
    `GitHub still reports head ${short(result.seen)}, not the pushed ${short(head)}, at the time limit — checks of another commit are never trusted; ${RERUN}`,
  red: (result) => `not every check is green — ${result.notGreen.map((check) => `${check.name} (${check.bucket})`).join(", ")}`,
};

// The fallback when auto-merge cannot be armed: wait for the checks of the
// pushed `head` itself, merge with `gh pr merge --<method>` only when every one
// is green, pinned to that head. Never merges a PR with no checks, and never
// watches without knowing the head.
function watchAndMerge(root, branch, base, { log, mergeMethod = "merge", head = null }) {
  if (!head) {
    log("Watch and merge: not started — the pushed head commit could not be read, so no check could be tied to it. The PR is left open; merge it once its checks pass.");
    return false;
  }
  const timings = watchTimings();
  log(`Watch and merge: waiting for the checks of ${short(head)} (up to ${Math.round(timings.timeoutMs / 60000)} min) — merged only when every check is green.`);
  const result = waitForChecks(root, branch, head, timings);

  if (LEFT_OPEN[result.state]) {
    log(`Watch and merge: ${LEFT_OPEN[result.state](result, base, head)}. The PR is left open.`);
    return false;
  }
  const hold = mergeStateHold(root, branch, base, timings.pollMs);
  if (hold) {
    log(`Watch and merge: every check is green, but the PR is ${hold.startsWith("could not") ? "not merged — " : ""}${hold}. The PR is left open.`);
    return false;
  }

  const merge = runGh(["pr", "merge", branch, `--${mergeMethod}`, "--match-head-commit", head], root);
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

// What GitHub says of the branch's PR: `{ merged: { base, number, head } }`
// once merged, `{ merged: null, open: { number } }` or `{ merged: null,
// closed: { number } }` (closed unmerged), `{ merged: null }` with no PR,
// `{ merged: null, unread }` when gh could not answer (missing,
// unauthenticated, offline, 5xx), `{ merged: null, local }` without a GitHub
// origin, where no PR can exist.
function mergedPullRequest(root, branch) {
  if (!branch) return { merged: null };
  if (!originIsGitHub(root)) return { merged: null, local: "origin is not a GitHub remote" };
  const res = runGh(["pr", "view", branch, "--json", "state,baseRefName,number,headRefOid"], root);
  if (res.code !== 0 && /no pull requests? found/i.test(res.stderr)) return { merged: null };
  const data = res.code === 0 ? parse(res.stdout) : null;
  if (!data) return { merged: null, unread: res.code === 127 ? "gh is not installed or not on PATH" : firstLine(res.stderr) || "gh pr view failed" };
  if (data.state === "OPEN") return { merged: null, open: { number: data.number } };
  if (data.state === "CLOSED") return { merged: null, closed: { number: data.number } };
  if (data.state !== "MERGED" || !data.baseRefName) return { merged: null };
  return { merged: { base: data.baseRefName, number: data.number, head: data.headRefOid || null } };
}

// Whether `land` may merge `branch` locally, per ship mode. Under `manual` and
// `epic` an unread PR reads as not merged, as before. Under `story` only a
// branch with no PR at all lands locally: an open PR is GitHub's to merge, a
// closed one is refused (`pullRequest` names which), and a PR gh cannot read
// refuses too (GitHub may have merged it: a local merge would merge it twice);
// no GitHub origin lands locally and says why.
function landGate(root, branch, mode) {
  const read = mergedPullRequest(root, branch);
  if (mode !== "story" || read.merged) return { merged: read.merged };
  if (read.open) {
    return {
      merged: null,
      pullRequest: "open",
      refuse:
        `ship is "story" and a pull request is open (#${read.open.number}); GitHub merges it; run \`ai-flow worktree land\` once it is merged — ` +
        `nothing was merged or removed for "${branch}": a local merge would merge it a second time.`,
    };
  }
  if (read.closed) {
    return {
      merged: null,
      pullRequest: "closed",
      refuse: `ship is "story" and pull request #${read.closed.number} of "${branch}" was closed without merging — nothing was merged or removed: reopen it or set \`ship: manual\` to land locally.`,
    };
  }
  if (read.unread) {
    return {
      merged: null,
      refuse:
        `ship is "story" and the pull request of "${branch}" could not be read (${read.unread}) — nothing was merged or removed: ` +
        'GitHub may already have merged it, and a local merge would merge it a second time. Make gh work here (install, `gh auth login`, network), or set "ship": "manual", then run land again.',
    };
  }
  if (read.local) return { merged: null, note: `ship: story needs a GitHub origin and gh (${read.local}) — landing locally: no pull request exists that could be merged twice.` };
  return { merged: null };
}

module.exports = {
  openSiblingsAhead,
  ancestorsOf,
  dependencyBlockers,
  dependencyHold,
  storyReadiness,
  judgeChecks,
  watchAndMerge,
  mergedPullRequest,
  sleep,
  landGate,
  originIsGitHub,
};
