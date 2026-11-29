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

// `herdr worktree list --cwd <root>`, asked once per process and repository
// (a failure included): every read of the worktrees, and the close that
// follows in `remove` / `land`, share it. Forgotten once a workspace opens or
// closes, since the answer has changed.
const listings = new Map();
const reconciled = new Set();
const cacheKey = (root, env) => `${env.HERDR_BIN_PATH || "herdr"}\0${root}`;

function herdrWorktrees(root, env) {
  const key = cacheKey(root, env);
  if (!listings.has(key)) {
    const list = runHerdr(["worktree", "list", "--cwd", root], env);
    const worktrees = list && list.result && list.result.worktrees;
    listings.set(key, Array.isArray(worktrees) ? worktrees.filter((w) => w && typeof w.path === "string") : []);
  }
  return listings.get(key);
}

function forgetListings() {
  listings.clear();
}

// Closes workspace `id`, unless a pane in it runs an agent or this process
// itself runs from it: closing it would kill the agent doing the work.
// `panes` is a lazy `pane list`, asked at most once per call site.
function closeUnlessBusy(id, panes, env) {
  if (env.HERDR_WORKSPACE_ID === id) return { kept: id, reason: "this command runs from it" };
  if (panes().some((p) => p && p.workspace_id === id && p.agent)) return { kept: id, reason: "an agent runs in it" };
  if (!runHerdr(["workspace", "close", id], env)) return null;
  forgetListings();
  return { closed: id };
}

function lazyPanes(env) {
  let panes = null;
  return () => {
    if (!panes) {
      const res = runHerdr(["pane", "list"], env);
      panes = (res && res.result && Array.isArray(res.result.panes) && res.result.panes) || [];
    }
    return panes;
  };
}

// Closes the Herdr workspace open on this worktree, before the directory goes.
// Returns { closed: id } | { kept: id, reason } | null (nothing open, or no Herdr).
function herdrCloseWorktree({ root, dest, env = process.env }) {
  if (!herdrActive(env)) return null;
  const entry = herdrWorktrees(root, env).find((w) => w.open_workspace_id && samePath(w.path, dest));
  if (!entry) return null;
  return closeUnlessBusy(entry.open_workspace_id, lazyPanes(env), env);
}

// Closes the workspaces of this repository's linked worktrees that are gone:
// the folder no longer exists and git no longer lists it (or lists it as
// prunable). `entries` is `git worktree list` as parsed by worktree.js; its
// first entry is the primary checkout, never closed, nor is `root`. A worktree
// git still lists as live (a locked one on a missing disk) is left alone.
// Once per process and repository. Returns [{ closed } | { kept, reason }, with
// path], empty when nothing is gone or outside Herdr.
function herdrCloseGone({ root, entries = [], env = process.env }) {
  if (!herdrActive(env)) return [];
  const key = cacheKey(root, env);
  if (reconciled.has(key)) return [];
  reconciled.add(key);

  const primary = entries[0] && entries[0].path;
  const liveInGit = (p) => entries.some((e) => e.path && !e.prunable && samePath(e.path, p));
  const gone = herdrWorktrees(root, env).filter(
    (w) =>
      w.open_workspace_id &&
      !samePath(w.path, root) &&
      !(primary && samePath(w.path, primary)) &&
      !fs.existsSync(w.path) &&
      !liveInGit(w.path),
  );

  const panes = lazyPanes(env);
  const outcomes = [];
  for (const w of gone) {
    const outcome = closeUnlessBusy(w.open_workspace_id, panes, env);
    if (outcome) outcomes.push({ ...outcome, path: w.path });
  }
  return outcomes;
}

module.exports = { herdrActive, herdrOpenWorktree, herdrCloseWorktree, herdrCloseGone, labelFor };
