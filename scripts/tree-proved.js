#!/usr/bin/env node
"use strict";

// Story 19-11: is the tree being pushed already proved? Used by this
// repository's `.githooks/pre-push`. Since story 31-05 the judgement is
// `bin/lib/proved.js`, shipped as `ai-flow proved --hook pre-push`; this script
// stays a thin wrapper so the hook behaves exactly as before. Reads the pre-push
// lines on stdin and exits 0 only when every pushed commit is HEAD, the working
// tree is clean, and the last verify recorded here with exactly this tree token
// and this policy fingerprint is green. Exit 1 otherwise, which runs the suite
// as before. A push of tags only, each on a commit a remote-tracking branch of
// the remote (the hook's "$1", this script's first argument) already holds, is
// proved too: it adds no code. Prints why on stdout either way.

const { judgeTree, provedVerdict, describe } = require("../bin/lib/proved");

function main() {
  const verdict = provedVerdict(process.cwd(), "pre-push", undefined, process.argv[2] || null);
  console.log(describe(verdict));
  process.exit(verdict.proved ? 0 : 1);
}

if (require.main === module) {
  main();
}

module.exports = { judgeTree };
