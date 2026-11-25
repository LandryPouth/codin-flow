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

const { collectAll } = require("../bin/lib/audit");
const { currentTreeToken } = require("../bin/lib/identity");
const { policyFingerprint } = require("../bin/lib/policy-fingerprint");

const ZERO = /^0+$/;

function git(root, args) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
}

function notProved(reason) {
  console.log(`pre-push: not proved yet (${reason})`);
  process.exit(1);
}

function main() {
  let root;
  try {
    root = git(process.cwd(), ["rev-parse", "--show-toplevel"]);
  } catch {
    notProved("not a git checkout");
  }

  const head = git(root, ["rev-parse", "HEAD"]);
  let input = "";
  try {
    input = fs.readFileSync(0, "utf8");
  } catch {
    // No stdin: judge HEAD alone.
  }
  const pushed = input
    .split(/\r?\n/)
    .map((line) => line.trim().split(/\s+/)[1])
    .filter((sha) => sha && !ZERO.test(sha));

  if (pushed.some((sha) => sha !== head)) {
    notProved("a pushed commit is not HEAD");
  }
  if (git(root, ["status", "--porcelain"]) !== "") {
    notProved("the working tree has changes HEAD does not");
  }

  const tree = currentTreeToken(root);
  const policy = policyFingerprint(root);
  if (!tree) {
    notProved("no tree token");
  }

  // The LAST verify of this tree under this policy decides, green or red: a red
  // run after a green one on the same tree (a flaky test, something outside the
  // tree) is what `audit --check` and `land` read too, so it is never skipped.
  const proof = collectAll(root)
    .filter((entry) => entry.type === "verify" && entry.treeToken === tree && entry.policyFingerprint === policy)
    .filter((entry) => !entry.file || fs.existsSync(path.join(root, entry.file)))
    .pop();

  if (!proof) {
    notProved(`no verify of tree ${tree.slice(0, 12)} under this policy`);
  }
  if (proof.ok !== true) {
    notProved(`the last verify of tree ${tree.slice(0, 12)} is red: ${proof.file || proof.id}`);
  }

  console.log(`pre-push: already proved — tree ${tree.slice(0, 12)} by ${proof.file || proof.id}`);
  process.exit(0);
}

main();
