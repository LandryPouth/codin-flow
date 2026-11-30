"use strict";

// Optional Herdr integration (https://herdr.dev), a terminal multiplexer for
// coding agents. Herdr's sidebar shows workspaces, not git worktrees: a
// worktree made with plain `git worktree add` stays invisible there until
// something opens it. When `ai-flow` runs inside Herdr, it opens each worktree
// it creates and closes the workspace of each worktree it removes.
//
// A worktree removed by another route (`git worktree remove`, a deleted
// folder) is caught on the next command that reads the worktrees: its
// workspace is closed then (`herdrCloseGone`).
//
// Zero dependencies, never required, never fatal: outside Herdr (no
// `HERDR_ENV=1`), with `AI_FLOW_HERDR=0`, or when the `herdr` binary is
// missing, slow or refuses, every function here does nothing and returns null.
// Coding Flow behaves exactly as it does without Herdr.

const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const { samePath } = require("./util");

const TIMEOUT_MS = 5000;

// Under node's test runner (`NODE_TEST_CONTEXT`, set by `node --test` and
// inherited by every process a test spawns with the test's own env), Herdr is
// off: a test file run alone, without scripts/test-env-guard.js, inside a real
// Herdr pane must not open or close the developer's workspaces. The suite's
// fake herdr is handed an env built from scratch, which does not carry it.
function herdrActive(env = process.env) {
  return env.HERDR_ENV === "1" && env.AI_FLOW_HERDR !== "0" && !env.NODE_TEST_CONTEXT;
}

// One `herdr` call, JSON in and out. Any failure (binary missing, timeout,
// non-zero exit, unparsable output) is null: the caller carries on.
function runHerdr(args, env = process.env) {
  const bin = env.HERDR_BIN_PATH || "herdr";
  try {
    const out = execFileSync(bin, args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: TIMEOUT_MS,
      env,
    });
    return out.trim() ? JSON.parse(out) : {};
  } catch {
    return null;
  }
}

// The sidebar label: the story number (`story-02-01`), or the worktree name.
function labelFor(dest) {
  const name = path.basename(dest);
  const story = /^story-\d+-\d+/.exec(name);
  return story ? story[0] : name;
}

// Opens the worktree as a Herdr workspace, linked to its repository, without
// taking the focus. Returns the workspace id, or null.
function herdrOpenWorktree({ root, dest, env = process.env }) {
  if (!herdrActive(env)) return null;
  const res = runHerdr(
    ["worktree", "open", "--cwd", root, "--path", dest, "--label", labelFor(dest), "--no-focus"],
    env,
  );
  const id = (res && res.result && res.result.workspace && res.result.workspace.workspace_id) || null;
  if (id) forgetListings();
  return id;
}

// `herdr workspace list`, asked once per process (a failure included) and
// shared by the reads of the worktrees. Only workspaces Herdr links to a git
// checkout (`worktree`, with an absolute `checkout_path`: an empty or relative
// one would resolve against the cwd) are kept. Forgotten once a workspace opens
// or closes, since the answer changed, and before the close of `remove` /
// `land`, which may come minutes after the read (the lock wait, the verify).
// (`herdr worktree list` mirrors git: a worktree removed with plain `git
// worktree remove` drops out of it while its workspace stays open.)
const listings = new Map();
const reconciled = new Set();
const binOf = (env) => env.HERDR_BIN_PATH || "herdr";

function herdrWorkspaces(env) {
  const key = binOf(env);
  if (!listings.has(key)) {
    const list = runHerdr(["workspace", "list"], env);
    const all = list && list.result && list.result.workspaces;
    const linked = Array.isArray(all)
      ? all.filter(
          (w) =>
            w &&
            w.workspace_id &&
            w.worktree &&
            typeof w.worktree.checkout_path === "string" &&
            path.isAbsolute(w.worktree.checkout_path),
        )
      : [];
    listings.set(key, linked);
  }
  return listings.get(key);
}

function forgetListings() {
  listings.clear();
}

const BUSY_STATUSES = new Set(["working", "busy"]);

// Closes workspace `ws`, unless an agent runs in it (its `agent_status`, or a
// pane with an agent) or this process itself runs from it: closing it would
// kill the agent doing the work. `panes` is a lazy `pane list`, asked at most
// once per call site; when it fails (null), an idle agent cannot be ruled out,
// so the workspace is kept.
function closeUnlessBusy(ws, panes, env) {
  const id = ws.workspace_id;
  if (env.HERDR_WORKSPACE_ID === id) return { kept: id, reason: "this command runs from it" };
  if (BUSY_STATUSES.has(ws.agent_status)) return { kept: id, reason: "an agent runs in it" };
  const all = panes();
  if (!all) return { kept: id, reason: "herdr pane list failed" };
  if (all.some((p) => p && p.workspace_id === id && p.agent)) return { kept: id, reason: "an agent runs in it" };
  if (!runHerdr(["workspace", "close", id], env)) return null;
  forgetListings();
  return { closed: id };
}

// null when `pane list` fails or answers garbage.
function lazyPanes(env) {
  let asked = false;
  let panes = null;
  return () => {
    if (!asked) {
      asked = true;
      const res = runHerdr(["pane", "list"], env);
      panes = (res && res.result && Array.isArray(res.result.panes) && res.result.panes) || null;
    }
    return panes;
  };
}

// Closes the Herdr workspace open on this worktree, before the directory goes.
// It lists afresh: the read's answer may be minutes old (a `land` waits for its
// lock and runs the verify), and a restarted Herdr reuses ids.
// Returns { closed: id } | { kept: id, reason } | null (nothing open, or no Herdr).
function herdrCloseWorktree({ dest, env = process.env }) {
  if (!herdrActive(env)) return null;
  forgetListings();
  const ws = herdrWorkspaces(env).find((w) => samePath(w.worktree.checkout_path, dest));
  if (!ws) return null;
  return closeUnlessBusy(ws, lazyPanes(env), env);
}

// Closes the workspaces of this repository's linked worktrees that are gone.
// A workspace qualifies when Herdr links it to this repository (`repo_key` is
// `commonDir`, git's common dir, or `repo_root` is the primary checkout), as a
// linked worktree (`is_linked_worktree`), and its `checkout_path` no longer
// exists. `entries` is `git worktree list` as parsed by worktree.js: its first
// entry is the primary checkout, never closed, nor is `root`; a worktree git
// still lists as live (a locked one on a missing disk) is left alone. Once per
// process and repository. Returns [{ closed } | { kept, reason }, with path],
// empty when nothing is gone or outside Herdr.
const reconcileKey = (root, env) => `${binOf(env)}\0${root}`;

// True when `herdrCloseGone` would still run for this repository: the caller
// checks it before the git calls that build `entries`.
function herdrReconcilePending({ root, env = process.env }) {
  return herdrActive(env) && !reconciled.has(reconcileKey(root, env));
}

function herdrCloseGone({ root, commonDir, entries = [], env = process.env }) {
  if (!herdrReconcilePending({ root, env })) return [];
  reconciled.add(reconcileKey(root, env));

  const primary = entries[0] && entries[0].path;
  const ours = (wt) =>
    (commonDir && typeof wt.repo_key === "string" && samePath(wt.repo_key, commonDir)) ||
    (primary && typeof wt.repo_root === "string" && samePath(wt.repo_root, primary));
  const liveInGit = (p) => entries.some((e) => e.path && !e.prunable && samePath(e.path, p));
  const gone = herdrWorkspaces(env).filter(({ worktree: wt }) => {
    const p = wt.checkout_path;
    return (
      wt.is_linked_worktree === true &&
      ours(wt) &&
      !samePath(p, root) &&
      !(primary && samePath(p, primary)) &&
      !fs.existsSync(p) &&
      !liveInGit(p)
    );
  });

  const panes = lazyPanes(env);
  const outcomes = [];
  for (const ws of gone) {
    const outcome = closeUnlessBusy(ws, panes, env);
    if (outcome) outcomes.push({ ...outcome, path: ws.worktree.checkout_path });
  }
  return outcomes;
}

module.exports = {
  herdrActive,
  herdrOpenWorktree,
  herdrCloseWorktree,
  herdrCloseGone,
  herdrReconcilePending,
  labelFor,
};
