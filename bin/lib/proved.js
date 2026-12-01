"use strict";

// `ai-flow proved [--json] [--hook pre-push|pre-commit]` (story 31-05, from
// 19-11's `scripts/tree-proved.js`, now a thin wrapper over this module): was the
// tree a git hook is about to push or commit already proved green by `verify`?
// Exit 0 when it was, 1 otherwise — so a project hook reads
// `ai-flow proved --hook pre-push || npm test` and the suite runs once per tree.
// Prints why either way. Read-only, and with --hook it never writes the git
// index (without --hook, `git stash create` refreshes it); a check that cannot
// read fails closed.
//
// - pre-push: every pushed commit (the pre-push lines on stdin, `<local ref>
//   <local sha> <remote ref> <remote sha>`) is HEAD, the working tree is clean,
//   and the last verify of this tree token under this policy fingerprint is green.
//   Or the push holds only tags, each on a commit a remote-tracking branch of
//   the remote already holds: nothing new to test (a release's tag push).
// - pre-commit: nothing tracked is left unstaged, and the tree the index would
//   commit has the token of the last green verify under this policy.
// - no --hook: the working tree as it stands.

const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const { collectAll, scanRunFiles, unreadableRunsOf, unreadableRunReason } = require("./audit");
const { currentTreeToken, stagedTreeToken, tokenOfTree, withIndexCopy, EXCLUDE_PATHSPECS } = require("./identity");
const { policyFingerprint } = require("./policy-fingerprint");

const HOOKS = ["pre-push", "pre-commit"];
const ZERO = /^0+$/;

// GIT_OPTIONAL_LOCKS=0: `git status` would otherwise refresh the index's stat
// cache and write it back (during `commit -a`, through git's own index.lock). A
// read-only check never writes the index; `git diff` ignores the variable, so
// it runs on a copy of the index (judgeIndex).
function git(root, args, env = process.env) {
  return execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    env: { ...env, GIT_OPTIONAL_LOCKS: "0" },
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
}

// The files policyFingerprint reads. They sit in `.coding-flow/`, outside the
// tree token, and the fingerprint reads the working copy: a commit that stages
// another version than the working copy would be judged under rules it does
// not commit.
const POLICY_FILES = [".coding-flow/config.json", ".coding-flow/harness.json"];

// The verdict on one tree token: `{ proved, reason }`. A ledger entry whose run
// file is gone still counts as the last verify and is no proof: an older green
// never decides past it.
function judgeToken(root, tree) {
  const policy = policyFingerprint(root);
  if (!tree) {
    return { proved: false, reason: "no tree token" };
  }

  // Story 36-01: a verify run file that cannot be read is a run that did not
  // pass, when it names this tree or its tree cannot be told. The run files are
  // listed once for both reads below.
  const scan = scanRunFiles(root);
  const unreadable = unreadableRunsOf(root, tree, policy, scan)[0];
  if (unreadable) {
    return { proved: false, reason: unreadableRunReason(root, unreadable, tree) };
  }

  // The LAST verify of this tree under this policy decides, green or red: a red
  // run after a green one on the same tree (a flaky test, something outside the
  // tree) is what `audit --check` and `land` read too, so it is never skipped.
  // Its `ok` is trusted as is: `config.validation` is inside the policy fingerprint (policy-fingerprint.js).
  const proof = collectAll(root, scan)
    .filter((entry) => entry.type === "verify" && entry.treeToken === tree && entry.policyFingerprint === policy)
    .pop();

  if (!proof) {
    return { proved: false, reason: `no verify of tree ${tree.slice(0, 12)} under this policy` };
  }
  if (proof.ok !== true || (proof.file && !fs.existsSync(path.join(root, proof.file)))) {
    const why = proof.ok !== true ? "is red" : "has no run file";
    return { proved: false, reason: `the last verify of tree ${tree.slice(0, 12)} ${why}: ${proof.file || proof.id}` };
  }
  return { proved: true, reason: `tree ${tree.slice(0, 12)} by ${proof.file || proof.id}` };
}

// A push of tags only, each on a commit a remote-tracking branch of `remote`
// already holds, adds no code: that commit was pushed (and tested) before. The
// verdict, or null when the push is not that (a branch in it, a tag on a commit
// no remote branch holds, a tag that is not on a commit, any git error): the
// branch rules below then decide. The working tree does not count: a tag pins
// a commit, not the tree. `remote` is the hook's first argument; with none
// (`ai-flow proved` is not given it), any remote-tracking branch counts.
function judgeTagPush(root, lines, remote) {
  const pushed = lines.filter((line) => line.localSha && !ZERO.test(line.localSha));
  const isTag = (ref) => typeof ref === "string" && ref.startsWith("refs/tags/");
  if (pushed.length === 0 || !pushed.every((line) => isTag(line.localRef) && isTag(line.remoteRef))) {
    return null;
  }
  try {
    const found = pushed.map((line) => {
      const commit = git(root, ["rev-parse", "--verify", "--quiet", `${line.localSha}^{commit}`]);
      const branch = git(root, ["branch", "-r", "--contains", commit, "--format=%(refname:short)"])
        .split(/\r?\n/)
        .map((name) => name.trim())
        .filter((name) => name && !name.endsWith("/HEAD") && (!remote || name.startsWith(`${remote}/`)))
        .sort()[0];
      return branch ? `tag ${line.localRef.slice("refs/tags/".length)} points at ${commit.slice(0, 7)}, already on ${branch}` : null;
    });
    if (found.some((reason) => !reason)) {
      return null;
    }
    return { proved: true, reason: `${found.join("; ")}: nothing new to test` };
  } catch {
    return null;
  }
}

// pre-push: the verdict on `root` for the pre-push lines in `input`, pushed to
// `remote` (the hook's first argument, null when unknown).
function judgeTree(root, input, remote = null) {
  const lines = input
    .split(/\r?\n/)
    .map((line) => line.trim().split(/\s+/))
    .filter((fields) => fields[0])
    .map(([localRef, localSha, remoteRef, remoteSha]) => ({ localRef, localSha, remoteRef, remoteSha }));
  const tags = judgeTagPush(root, lines, remote);
  if (tags) {
    return tags;
  }

  const head = git(root, ["rev-parse", "HEAD"]);
  const pushed = lines.map((line) => line.localSha).filter((sha) => sha && !ZERO.test(sha));

  if (pushed.some((sha) => sha !== head)) {
    return { proved: false, reason: "a pushed commit is not HEAD" };
  }
  if (git(root, ["status", "--porcelain"]) !== "") {
    return { proved: false, reason: "the working tree has changes HEAD does not" };
  }
  // A clean working tree is HEAD's tree, so its token is HEAD's: the same value
  // currentTreeToken gives, without its `git stash create` refreshing the index.
  return judgeToken(root, tokenOfTree(root, head));
}

// pre-commit: the index is what gets committed, so its tree is what must have
// been proved. An unstaged change to a tracked file means the tree verify saw
// (and a hook's suite would see) is not the one committed. The evidence and
// story dirs are outside the token, so their unstaged edits do not count.
function judgeIndex(root) {
  const unstaged = withIndexCopy(root, (env) => ({
    source: git(root, ["diff", "--name-only", "--", ".", ...EXCLUDE_PATHSPECS], env),
    policy: git(root, ["diff", "--name-only", "--", ...POLICY_FILES], env),
  }));
  if (!unstaged) {
    return { proved: false, reason: "the index could not be read" };
  }
  if (unstaged.source !== "") {
    return { proved: false, reason: "a tracked file has changes not staged for this commit" };
  }
  if (unstaged.policy !== "") {
    return { proved: false, reason: "the policy in .coding-flow/ has changes not staged for this commit" };
  }
  return judgeToken(root, stagedTreeToken(root));
}

// The stdin of a pre-push hook; nothing from a terminal (it would wait).
function readHookInput() {
  if (process.stdin.isTTY) return "";
  try {
    return fs.readFileSync(0, "utf8");
  } catch {
    return "";
  }
}

// `{ proved, reason, label }` for `hook` (null: the working tree) run from `cwd`.
// Never throws: a check that cannot read is no proof (story 36-01).
function provedVerdict(cwd, hook, readInput = readHookInput, remote = null) {
  const label = hook || "proved";
  let root;
  try {
    root = git(cwd, ["rev-parse", "--show-toplevel"]);
  } catch {
    return { proved: false, reason: "not a git checkout", label };
  }
  try {
    const verdict =
      hook === "pre-push" ? judgeTree(root, readInput(), remote) : hook === "pre-commit" ? judgeIndex(root) : judgeToken(root, currentTreeToken(root));
    return { ...verdict, label };
  } catch (err) {
    return { proved: false, reason: `the proof check failed: ${err.message}`, label };
  }
}

function describe({ proved, reason, label }) {
  return proved ? `${label}: already proved — ${reason}` : `${label}: not proved yet (${reason})`;
}

// The CLI entry point. Exit code 0 when proved, 1 otherwise; an unknown hook is
// refused (exit 1 too, so `proved --hook typo || npm test` still runs the suite).
// So is a `--hook` with no value (last, before another flag, or an empty
// `$HOOK`): falling back to the working tree would skip the hook's own rules.
function provedCommand({ cwd, getFlagValue, flags, log, fail }) {
  const given = flags.has("--hook") || [...flags].some((flag) => flag.startsWith("--hook="));
  const hook = getFlagValue("--hook", null);
  if (given && !hook) {
    fail(`--hook needs a value, one of ${HOOKS.join(", ")}.`);
  }
  if (hook !== null && !HOOKS.includes(hook)) {
    fail(`--hook must be one of ${HOOKS.join(", ")} — got "${hook}".`);
  }
  const verdict = provedVerdict(cwd, hook);
  if (flags.has("--json")) {
    log(JSON.stringify({ proved: verdict.proved, hook, reason: verdict.reason }, null, 2));
  } else {
    log(describe(verdict));
  }
  if (!verdict.proved) {
    process.exitCode = 1;
  }
}

module.exports = { HOOKS, judgeToken, judgeTree, judgeIndex, provedVerdict, describe, provedCommand };
