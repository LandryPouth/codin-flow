#!/usr/bin/env node
"use strict";

// Story 19-11: is the tree being pushed already proved? Used by this
// repository's `.githooks/pre-push` (not shipped to users: their hooks are
// theirs). Reads the pre-push lines on stdin (`<local ref> <local sha> <remote
// ref> <remote sha>`) and exits 0 only when every pushed commit is HEAD, the
// working tree is clean, and the last verify recorded here with exactly this
// tree token and this policy fingerprint is green. Exit 1 otherwise, which runs the suite
// as before. Prints why on stdout either way.

const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const { collectAll, scanRunFiles, unreadableRunsOf, unreadableRunReason } = require("../bin/lib/audit");
const { currentTreeToken } = require("../bin/lib/identity");
const { policyFingerprint } = require("../bin/lib/policy-fingerprint");

const ZERO = /^0+$/;

function git(root, args) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
}

// The verdict on `root` for the pre-push lines in `input`: `{ proved, reason }`,
// where `reason` is what the hook prints after "already proved — " or "not
// proved yet (…)". Exported for the tests; `main` is the hook's entry point.
// A ledger entry whose run file is gone still counts as the last verify and is
// no proof: an older green never decides past it.
function judgeTree(root, input) {
  const head = git(root, ["rev-parse", "HEAD"]);
  const pushed = input
    .split(/\r?\n/)
    .map((line) => line.trim().split(/\s+/)[1])
    .filter((sha) => sha && !ZERO.test(sha));

  if (pushed.some((sha) => sha !== head)) {
    return { proved: false, reason: "a pushed commit is not HEAD" };
  }
  if (git(root, ["status", "--porcelain"]) !== "") {
    return { proved: false, reason: "the working tree has changes HEAD does not" };
  }

  const tree = currentTreeToken(root);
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

function main() {
  let root;
  try {
    root = git(process.cwd(), ["rev-parse", "--show-toplevel"]);
  } catch {
    console.log("pre-push: not proved yet (not a git checkout)");
    process.exit(1);
  }

  let input = "";
  try {
    input = fs.readFileSync(0, "utf8");
  } catch {
    // No stdin: judge HEAD alone.
  }

  // A check that cannot read fails closed: the suite runs (story 36-01).
  let verdict;
  try {
    verdict = judgeTree(root, input);
  } catch (err) {
    verdict = { proved: false, reason: `the proof check failed: ${err.message}` };
  }
  const { proved, reason } = verdict;
  console.log(proved ? `pre-push: already proved — ${reason}` : `pre-push: not proved yet (${reason})`);
  process.exit(proved ? 0 : 1);
}

if (require.main === module) {
  main();
}

module.exports = { judgeTree };
