"use strict";

// Story 29-09: each story ships itself. `ship: "story"` sends a proven story's
// branch out as its own PR with auto-merge armed (on a gated base), holds it
// behind a story it depends on, falls back to watch-and-merge on a base that
// cannot be protected, and `worktree land` recognizes a PR GitHub merged.
// Everything talks to the fake `gh` (test/fixtures/fake-gh) first on PATH —
// nothing reaches GitHub; pushes go to a local bare repository.

const { test } = require("node:test");
const assert = require("node:assert");
const { execFileSync, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const CLI = path.join(ROOT, "bin", "ai-flow.js");
const FAKE_GH = path.join(__dirname, "fixtures", "fake-gh");
const skip = process.platform === "win32" ? "the fake gh is a POSIX script on PATH" : false;

const { ancestorsOf, judgeChecks, dependencyBlockers } = require("../bin/lib/ship-story");

const ADMIN = { nameWithOwner: "acme/app", defaultBranchRef: { name: "main" }, viewerPermission: "ADMIN" };
const GATED = { required_status_checks: { strict: false, contexts: ["test"], checks: [{ context: "test" }] } };

function git(cwd, args) {
  return execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function baseState(extra = {}) {
  return {
    repo: ADMIN,
    branches: { main: { sha: "a".repeat(40), checkRuns: ["test"], protection: GATED } },
    pulls: [{ base: "main", headRefOid: `${"1".repeat(39)}p`, checkRuns: ["test"] }],
    ...extra,
  };
}

// A GitHub-looking repository whose pushes and fetches go to a local bare one.
function sandbox(t, state, { config = {}, index = null, fetchFromBare = false } = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "coding-flow-ship-story-")));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const bin = path.join(dir, "bin");
  fs.mkdirSync(bin);
  fs.copyFileSync(FAKE_GH, path.join(bin, "gh"));
  fs.chmodSync(path.join(bin, "gh"), 0o755);

  const bare = path.join(dir, "origin.git");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", bare]);
  const repo = path.join(dir, "repo");
  fs.mkdirSync(repo);
  git(repo, ["init", "-q", "-b", "main"]);
  git(repo, ["remote", "add", "origin", "https://github.com/acme/app.git"]);
  // Pushes go to the bare repository; `ship` still sees a GitHub origin URL.
  git(repo, ["config", "remote.origin.pushurl", bare]);

  fs.mkdirSync(path.join(repo, ".coding-flow", "runs"), { recursive: true });
  fs.writeFileSync(path.join(repo, ".coding-flow", "config.json"), JSON.stringify({ storage: "local", ...config }));
  fs.writeFileSync(path.join(repo, "README.md"), "app\n");
  if (index) {
    fs.mkdirSync(path.join(repo, "epics", "epic-01-x"), { recursive: true });
    fs.writeFileSync(path.join(repo, "epics", "epic-01-x", "index.md"), index);
  }
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-q", "-m", "init"]);
  git(repo, ["push", "-q", "origin", "main"]);
  // `land` fetches: every URL of origin is rewritten to the bare repository
  // (`remote.origin.url` itself still reads as GitHub).
  if (fetchFromBare) git(repo, ["config", `url.${bare}.insteadOf`, "https://github.com/acme/app.git"]);

  const stateFile = path.join(dir, "gh-state.json");
  const logFile = path.join(dir, "gh-calls.jsonl");
  // The fake reports GitHub's head from the bare repository the pushes went to.
  fs.writeFileSync(stateFile, JSON.stringify({ bare, ...state }));
  fs.writeFileSync(logFile, "");
  const env = {
    ...process.env,
    PATH: `${bin}${path.delimiter}${process.env.PATH}`,
    FAKE_GH_STATE: stateFile,
    FAKE_GH_LOG: logFile,
    CODING_FLOW_WATCH_POLL_MS: "0",
    CODING_FLOW_WATCH_GRACE_MS: "0",
    CODING_FLOW_WATCH_TIMEOUT_MS: "5000",
  };
  const calls = () => fs.readFileSync(logFile, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
  return { dir, bare, repo, env, calls, prCalls: (sub) => calls().filter((call) => call.args[0] === "pr" && call.args[1] === sub) };
}

function cli(sb, args, cwd = sb.repo) {
  const res = spawnSync(process.execPath, [CLI, ...args], { cwd, env: sb.env, encoding: "utf8" });
  return { code: res.status, out: `${res.stdout}${res.stderr}`, stdout: res.stdout };
}

// A story branch with one commit and a captured green verify for its story.
function storyBranch(sb, name, { verified = true } = {}) {
  git(sb.repo, ["checkout", "-q", "-b", name]);
  const storyPath = `epics/epic-01-x/${name}`;
  fs.mkdirSync(path.join(sb.repo, storyPath), { recursive: true });
  fs.writeFileSync(path.join(sb.repo, storyPath, "story.md"), `# ${name}\n\n## Status: done\n`);
  if (verified) {
    fs.writeFileSync(
      path.join(sb.repo, ".coding-flow", "runs", `2026-11-29T00-00-00-000Z-${name}-verify.json`),
      JSON.stringify({ generatedAt: "2026-11-29T00:00:00.000Z", story: storyPath, ok: true, commandsFound: 1, results: [] }),
    );
  }
  git(sb.repo, ["add", "-A"]);
  git(sb.repo, ["commit", "-q", "-m", `feat: ${name}`]);
  return storyPath;
}

const mainSha = (cwd) => git(cwd, ["rev-parse", "main"]).trim();
const armed = (sb) => sb.prCalls("merge").filter((call) => call.args.includes("--auto"));
// The watch's polls: the PR's head and its checks, read together.
const isPoll = (call) => call.args[0] === "pr" && call.args[1] === "view" && call.args.includes("headRefOid,statusCheckRollup");
const polls = (sb) => sb.calls().filter(isPoll);
// A test whose success is a merge never rides the 5 s default limit: under a
// loaded machine the watch would stop before the second green poll (round 4).
const MERGE_TIMEOUT_MS = "60000";

// Criterion 1 (through `ship`).
test("ship: story on a protected base opens one PR with the proof and arms auto-merge, merging nothing locally", { skip }, (t) => {
  const sb = sandbox(t, baseState(), { config: { ship: "story" } });
  storyBranch(sb, "story-01-01-a");
  const before = mainSha(sb.repo);

  const res = cli(sb, ["ship"]);

  assert.equal(res.code, 0, res.out);
  assert.equal(sb.prCalls("create").length, 1, "one PR opened");
  const edit = sb.prCalls("edit").find((call) => call.args.includes("--body"));
  assert.ok(edit, "the PR body is written");
  assert.match(edit.args[edit.args.indexOf("--body") + 1], /coding-flow:evidence:start/, "the proof is attached");
  assert.equal(armed(sb).length, 1, "auto-merge armed");
  assert.match(res.out, /Auto-merge: story "story-01-01-a" proven — merge into "main" enabled/);
  assert.equal(mainSha(sb.repo), before, "nothing merged locally");
});

// Criterion 4.
const TREE_INDEX = `# Epic X

## Backbone

\`\`\`text
s1 ── s2

s3
\`\`\`

## Stories

1. [story-01-01-a](story-01-01-a/story.md)
2. [story-01-02-b](story-01-02-b/story.md)
3. [story-01-03-c](story-01-03-c/story.md)
`;

test("ship: story holds a story behind the one it depends on, and arms a sibling with no edge", { skip }, (t) => {
  const state = baseState({ openPrs: ["story-01-01-a"] });

  const dependent = sandbox(t, state, { config: { ship: "story" }, index: TREE_INDEX });
  storyBranch(dependent, "story-01-02-b");
  const held = cli(dependent, ["ship"]);
  assert.equal(held.code, 0, held.out);
  assert.equal(dependent.prCalls("create").length, 1, "its PR still opens");
  assert.equal(dependent.prCalls("merge").length, 0, "auto-merge is not armed");
  assert.match(held.out, /Auto-merge: not armed — waiting for story-01-01-a \(a story this one depends on\) to merge first/);

  const sibling = sandbox(t, state, { config: { ship: "story" }, index: TREE_INDEX });
  storyBranch(sibling, "story-01-03-c");
  const free = cli(sibling, ["ship"]);
  assert.equal(free.code, 0, free.out);
  assert.equal(armed(sibling).length, 1, "a sibling with no edge is armed");
  assert.doesNotMatch(free.out, /waiting for/);
});

// Round 1 review, P2: the dependency order fails closed. A dependency
// unblocks only once its PR is MERGED or its story is done on the base.
test("ship: story holds a story whose dependency's PR cannot be read, or that has not shipped yet, and names why", { skip }, (t) => {
  for (const [extra, why] of [
    [{ prStateError: "gh: Server Error (HTTP 502)" }, /story-01-01-a — its PR could not be read \(gh: Server Error \(HTTP 502\)\)/],
    [{}, /story-01-01-a — it has no PR yet and is not done on "main"/],
    [{ closedPrs: ["story-01-01-a"] }, /story-01-01-a — its PR was closed without merging/],
  ]) {
    const sb = sandbox(t, baseState(extra), { config: { ship: "story" }, index: TREE_INDEX });
    storyBranch(sb, "story-01-02-b");

    const res = cli(sb, ["ship"]);

    assert.equal(res.code, 0, res.out);
    assert.equal(sb.prCalls("create").length, 1, "its PR still opens");
    assert.equal(sb.prCalls("merge").length, 0, `not armed: ${JSON.stringify(extra)}`);
    assert.match(res.out, /Auto-merge: not armed — waiting for story-01-01-a \(a story this one depends on\) to merge first/);
    assert.match(res.out, why);
  }
});

test("ship: story arms a story once its dependency's PR is merged, or its story is done on the base", { skip }, (t) => {
  const merged = sandbox(t, baseState({ mergedPrs: { "story-01-01-a": { base: "main", number: 3, head: "c".repeat(40) } } }), { config: { ship: "story" }, index: TREE_INDEX });
  storyBranch(merged, "story-01-02-b");
  const viaGitHub = cli(merged, ["ship"]);
  assert.equal(viaGitHub.code, 0, viaGitHub.out);
  assert.equal(armed(merged).length, 1, viaGitHub.out);

  const onBase = sandbox(t, baseState({ prStateError: "gh: must not be asked" }), { config: { ship: "story" }, index: TREE_INDEX });
  fs.mkdirSync(path.join(onBase.repo, "epics", "epic-01-x", "story-01-01-a"), { recursive: true });
  fs.writeFileSync(path.join(onBase.repo, "epics", "epic-01-x", "story-01-01-a", "story.md"), "# a\n\n## Status: done\n");
  git(onBase.repo, ["add", "-A"]);
  git(onBase.repo, ["commit", "-q", "-m", "land a"]);
  git(onBase.repo, ["push", "-q", "origin", "main"]);
  storyBranch(onBase, "story-01-02-b");
  const viaBase = cli(onBase, ["ship"]);
  assert.equal(viaBase.code, 0, viaBase.out);
  assert.equal(armed(onBase).length, 1, viaBase.out);
  assert.ok(!onBase.calls().some((call) => call.args[1] === "view" && call.args[2] === "story-01-01-a"), "a story done on the base needs no gh read");
});

test("dependencies follow the tree's edges, transitively; without a tree, directory order", (t) => {
  const edges = [{ from: "s1", to: "s2" }, { from: "s2", to: "s4" }, { from: "s1", to: "s3" }];
  assert.deepEqual(ancestorsOf(edges, "s4"), ["s2", "s1"]);
  assert.deepEqual(ancestorsOf(edges, "s3"), ["s1"]);
  assert.deepEqual(ancestorsOf(edges, "s1"), []);

  const root = fs.mkdtempSync(path.join(os.tmpdir(), "coding-flow-ship-deps-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const epic = { path: "epics/epic-01-x", stories: [{ name: "story-01-01-a" }, { name: "story-01-02-b" }, { name: "story-01-03-c" }] };
  const found = (name) => ({ epic, story: { name } });
  const allOpen = () => true;

  // No index.md: directory order, as before 29-09.
  assert.deepEqual(dependencyBlockers(root, found("story-01-03-c"), allOpen), ["story-01-01-a", "story-01-02-b"]);

  fs.mkdirSync(path.join(root, epic.path), { recursive: true });
  fs.writeFileSync(path.join(root, epic.path, "index.md"), TREE_INDEX);
  assert.deepEqual(dependencyBlockers(root, found("story-01-02-b"), allOpen), ["story-01-01-a"]);
  assert.deepEqual(dependencyBlockers(root, found("story-01-03-c"), allOpen), [], "no edge, no blocker");
  assert.deepEqual(dependencyBlockers(root, found("story-01-02-b"), () => false), [], "a merged dependency does not block");
});

// Criterion 2 (through `ship`): manual, or no setting, arms nothing.
test("ship with ship: manual or no setting arms no auto-merge", { skip }, (t) => {
  for (const config of [{ ship: "manual" }, {}]) {
    const sb = sandbox(t, baseState(), { config });
    storyBranch(sb, "story-01-01-a");
    const res = cli(sb, ["ship"]);
    assert.equal(res.code, 0, res.out);
    assert.equal(sb.prCalls("merge").length, 0, JSON.stringify(config));
    assert.doesNotMatch(res.out, /Auto-merge/);
  }
});

// Criterion 3.
test("autoMergeEpic: true with no ship key behaves as epic, and rules shows where it came from", { skip }, (t) => {
  const sb = sandbox(t, baseState(), { config: { autoMergeEpic: true } });
  storyBranch(sb, "story-01-01-a");
  // A second story of the epic with no proof: epic mode waits for it.
  fs.mkdirSync(path.join(sb.repo, "epics", "epic-01-x", "story-01-02-b"), { recursive: true });
  fs.writeFileSync(path.join(sb.repo, "epics", "epic-01-x", "story-01-02-b", "story.md"), "# b\n");
  git(sb.repo, ["add", "-A"]);
  git(sb.repo, ["commit", "-q", "-m", "plan b"]);

  const res = cli(sb, ["ship"]);
  assert.equal(res.code, 0, res.out);
  assert.match(res.out, /Auto-merge: epic "epic-01-x" has 1\/2 story with no captured green verify/);
  assert.equal(sb.prCalls("merge").length, 0);

  const rules = JSON.parse(cli(sb, ["rules", "--json"]).stdout).rules;
  const ship = rules.find((rule) => rule.key === "ship");
  assert.deepEqual([ship.value, ship.source], ["epic", "project (autoMergeEpic: true → epic)"]);

  const plain = cli(sb, ["rules", "ship"]);
  assert.match(plain.stdout, /source: project \(autoMergeEpic: true → epic\)/);
});

test("an explicit ship key wins over autoMergeEpic, and rules says project", { skip }, (t) => {
  const sb = sandbox(t, baseState(), { config: { autoMergeEpic: true, ship: "story" } });
  const ship = JSON.parse(cli(sb, ["rules", "--json"]).stdout).rules.find((rule) => rule.key === "ship");
  assert.deepEqual([ship.value, ship.source], ["story", "project"]);
});

// Criteria 5 and 7: a base that cannot be protected.
test("ship: story on a base that cannot be protected opens the PR without auto-merge, says why, and merges once every check is green", { skip }, (t) => {
  const sb = sandbox(t, baseState({
    planLimit: true,
    prChecksSeq: [null, [{ name: "test", bucket: "pending" }], [{ name: "test", bucket: "pass" }, { name: "lint", bucket: "pass" }]],
  }), { config: { ship: "story" } });
  storyBranch(sb, "story-01-01-a");
  const before = mainSha(sb.repo);
  // Long enough to wait out the first poll with no checks yet; green then
  // counts once the same set is green twice, this far apart (round 3).
  sb.env.CODING_FLOW_WATCH_GRACE_MS = "1000";
  sb.env.CODING_FLOW_WATCH_TIMEOUT_MS = MERGE_TIMEOUT_MS;

  const res = cli(sb, ["ship"]);

  assert.equal(res.code, 0, res.out);
  assert.equal(sb.prCalls("create").length, 1, "the PR opens");
  assert.equal(armed(sb).length, 0, "auto-merge is not armed");
  assert.match(res.out, /Auto-merge: not armed — "main" cannot be protected — branch protection is not available on this plan/);
  const merges = sb.prCalls("merge");
  assert.equal(merges.length, 1, "merged once every check is green");
  assert.ok(merges[0].args.includes("--merge"));
  assert.ok(!merges[0].args.includes("--auto"));
  const head = git(sb.repo, ["rev-parse", "HEAD"]).trim();
  assert.deepEqual(merges[0].args.slice(-2), ["--match-head-commit", head], "pinned to the commit whose checks were read");
  assert.ok(polls(sb).length >= 3, "the checks were polled until green");
  assert.match(res.out, /Watch and merge: all 2 check\(s\) green — merged into "main"/);
  assert.equal(mainSha(sb.repo), before, "nothing merged locally");
});

test("watch and merge never merges a PR with no checks at all", { skip }, (t) => {
  const sb = sandbox(t, baseState({ planLimit: true, prChecks: null }), { config: { ship: "story" } });
  storyBranch(sb, "story-01-01-a");

  const res = cli(sb, ["ship"]);

  assert.equal(res.code, 0, res.out);
  assert.equal(sb.prCalls("merge").length, 0);
  assert.match(res.out, /no CI runs on pull requests into "main"/);
  assert.match(res.out, /The PR is left open/);
});

test("watch and merge leaves the PR open when a check is red, and names it", { skip }, (t) => {
  const sb = sandbox(t, baseState({ allowAutoMerge: false, prChecks: [{ name: "test", bucket: "pass" }, { name: "windows", bucket: "fail" }] }), { config: { ship: "story" } });
  storyBranch(sb, "story-01-01-a");

  const res = cli(sb, ["ship"]);

  assert.equal(res.code, 0, res.out);
  assert.equal(sb.prCalls("merge").length, 0);
  assert.match(res.out, /Auto-merge: not armed — the repository acme\/app has auto-merge disabled/);
  assert.match(res.out, /not every check is green — windows \(fail\)/);
});

test("a base with no admin rights to protect it: the PR opens without auto-merge and the output says why", { skip }, (t) => {
  const sb = sandbox(t, baseState({
    repo: { ...ADMIN, viewerPermission: "WRITE" },
    branches: { main: { sha: "a".repeat(40), checkRuns: ["test"], protection: null } },
    prChecks: null,
  }), { config: { ship: "story" } });
  storyBranch(sb, "story-01-01-a");

  const res = cli(sb, ["ship"]);

  assert.equal(res.code, 0, res.out);
  assert.equal(sb.prCalls("create").length, 1);
  assert.equal(sb.prCalls("merge").length, 0);
  assert.match(res.out, /Auto-merge: not armed — "main" has no required status checks, so GitHub would merge at once \(.*no admin rights/);
});

test("a base whose protection cannot be read is not watched and merged", { skip }, (t) => {
  const sb = sandbox(t, baseState({ protectionError: "gh: Server Error (HTTP 500)", prChecks: [{ name: "test", bucket: "pass" }] }), { config: { ship: "story" } });
  storyBranch(sb, "story-01-01-a");

  const res = cli(sb, ["ship"]);

  assert.equal(res.code, 0, res.out);
  assert.equal(sb.prCalls("merge").length, 0);
  assert.equal(polls(sb).length, 0);
  assert.doesNotMatch(res.out, /Watch and merge/);
});

// Round 1 review, P1: the checks judged are the pushed head's, never a stale
// rollup GitHub still reports for the previous commit.
test("watch and merge waits for the pushed head: green checks on a stale head never merge it", { skip }, (t) => {
  const stale = "f".repeat(40);
  const sb = sandbox(t, baseState({ planLimit: true, prHeadSeq: [stale, stale, null], prChecks: [{ name: "test", bucket: "pass" }] }), { config: { ship: "story" } });
  storyBranch(sb, "story-01-01-a");
  sb.env.CODING_FLOW_WATCH_TIMEOUT_MS = MERGE_TIMEOUT_MS;
  const head = git(sb.repo, ["rev-parse", "HEAD"]).trim();

  const res = cli(sb, ["ship"]);

  assert.equal(res.code, 0, res.out);
  const calls = sb.calls();
  const mergeAt = calls.findIndex((call) => call.args[0] === "pr" && call.args[1] === "merge");
  assert.notEqual(mergeAt, -1, `merged once GitHub reports the pushed head\n${res.out}`);
  // Two stale polls, then the pushed head green on two polls in a row (round 3).
  assert.equal(calls.slice(0, mergeAt).filter(isPoll).length, 4, "nothing merged while GitHub still reported the stale head");
  assert.deepEqual(calls[mergeAt].args.slice(-2), ["--match-head-commit", head]);
  assert.match(res.out, /Watch and merge: all 1 check\(s\) green — merged into "main"/);
});

test("watch and merge leaves the PR open when GitHub never reports the pushed head before the time limit", { skip }, (t) => {
  const stale = "f".repeat(40);
  const sb = sandbox(t, baseState({ planLimit: true, prHeadSeq: [stale], prChecks: [{ name: "test", bucket: "pass" }] }), { config: { ship: "story" } });
  storyBranch(sb, "story-01-01-a");
  Object.assign(sb.env, { CODING_FLOW_WATCH_POLL_MS: "20", CODING_FLOW_WATCH_TIMEOUT_MS: "200" });

  const res = cli(sb, ["ship"]);

  assert.equal(res.code, 0, res.out);
  assert.equal(sb.prCalls("merge").length, 0);
  assert.match(res.out, /GitHub still reports head ffffffffffff, not the pushed [0-9a-f]{12}, at the time limit/);
  assert.match(res.out, /`ai-flow ship` can be run again/);
  assert.match(res.out, /The PR is left open/);
});

test("watch and merge refuses to watch when the pushed head is unknown, and says why", { skip }, (t) => {
  const sb = sandbox(t, baseState({ planLimit: true, prChecks: [{ name: "test", bucket: "pass" }] }));
  const script = `require(${JSON.stringify(path.join(ROOT, "bin", "lib", "ship-story.js"))})` +
    `.watchAndMerge(process.cwd(), "story-01-01-a", "main", { log: console.log, head: null }) || process.exit(3);`;

  const res = spawnSync(process.execPath, ["-e", script], { cwd: sb.repo, env: sb.env, encoding: "utf8" });

  assert.equal(res.status, 3, `${res.stdout}${res.stderr}`);
  assert.match(res.stdout, /Watch and merge: not started — the pushed head commit could not be read/);
  assert.equal(sb.calls().length, 0, "gh is never asked");
});

// Round 1 review, P2: the missing watch tests.
// Round 4 review, P1: driven by a number of polls, not the clock.
test("watch and merge stops at the time limit while a check is pending: no merge, and it says so", { skip }, (t) => {
  const sb = sandbox(t, baseState({ planLimit: true, prChecks: [{ name: "test", bucket: "pass" }, { name: "windows", bucket: "pending" }] }), { config: { ship: "story" } });
  storyBranch(sb, "story-01-01-a");
  Object.assign(sb.env, { CODING_FLOW_WATCH_TIMEOUT_MS: MERGE_TIMEOUT_MS, CODING_FLOW_WATCH_MAX_POLLS: "3" });

  const res = cli(sb, ["ship"]);

  assert.equal(res.code, 0, res.out);
  assert.equal(sb.prCalls("merge").length, 0);
  assert.equal(polls(sb).length, 3, "it kept polling until the limit, and stopped there");
  assert.match(res.out, /the checks were still running at the time limit — `ai-flow ship` can be run again to keep watching\. The PR is left open/);
});

test("watch and merge reports a merge that fails after every check is green, and leaves the PR open", { skip }, (t) => {
  for (const [extra, why] of [
    [{ mergeHead: "e".repeat(40) }, /merge failed — GraphQL: Head branch was modified/],
    [{ mergeError: "gh: Pull request is not mergeable (HTTP 405)" }, /merge failed — gh: Pull request is not mergeable \(HTTP 405\)/],
  ]) {
    const sb = sandbox(t, baseState({ planLimit: true, prChecks: [{ name: "test", bucket: "pass" }], ...extra }), { config: { ship: "story" } });
    storyBranch(sb, "story-01-01-a");
    sb.env.CODING_FLOW_WATCH_TIMEOUT_MS = MERGE_TIMEOUT_MS;

    const res = cli(sb, ["ship"]);

    assert.equal(res.code, 0, res.out);
    assert.equal(sb.prCalls("merge").length, 1, "the merge was tried once");
    assert.match(res.out, /Watch and merge: every check is green, but the/);
    assert.match(res.out, why);
    assert.match(res.out, /The PR is left open/);
    assert.doesNotMatch(res.out, /merged into "main"/);
  }
});

test("epic mode on a base that cannot be protected never watches or merges", { skip }, (t) => {
  for (const config of [{ ship: "epic" }, { autoMergeEpic: true }]) {
    const sb = sandbox(t, baseState({ planLimit: true, prChecks: [{ name: "test", bucket: "pass" }] }), { config });
    storyBranch(sb, "story-01-01-a");

    const res = cli(sb, ["ship"]);

    assert.equal(res.code, 0, res.out);
    assert.match(res.out, /Auto-merge: not armed — "main" cannot be protected/);
    assert.equal(sb.prCalls("merge").length, 0, JSON.stringify(config));
    assert.equal(polls(sb).length, 0, "the PR's checks are never watched");
    assert.doesNotMatch(res.out, /Watch and merge/);
  }
});

test("judgeChecks: green only when every check passed", () => {
  assert.equal(judgeChecks([]).state, "none");
  assert.equal(judgeChecks([{ name: "a", bucket: "pass" }, { name: "b", bucket: "pending" }]).state, "pending");
  assert.equal(judgeChecks([{ name: "a", bucket: "pass" }, { name: "b", bucket: "skipping" }]).state, "red");
  assert.equal(judgeChecks([{ name: "a", bucket: "cancel" }]).state, "red");
  assert.equal(judgeChecks([{ name: "a", bucket: "pass" }]).state, "green");
});

test("protect on a plan without branch protection reports it in one line, not the raw API error", { skip }, (t) => {
  const sb = sandbox(t, baseState({ planLimit: true }));
  const res = cli(sb, ["protect"]);
  assert.equal(res.code, 2, res.out);
  assert.match(res.out, /main: .*branch protection is not available on this plan \(private repository on GitHub Free\)/);
  assert.doesNotMatch(res.out, /HTTP 403|Upgrade to GitHub Pro/);
});

// Criterion 6.
function mergedOnGitHub(t, { extraLocalCommit = false, reportHead = true } = {}) {
  const sb = sandbox(t, baseState(), { fetchFromBare: true });
  const wt = path.join(sb.dir, "repo-worktrees", "story-01-01-a");
  git(sb.repo, ["worktree", "add", "-q", "-b", "story-01-01-a", wt]);
  fs.writeFileSync(path.join(wt, "feature.txt"), "feature\n");
  git(wt, ["add", "-A"]);
  git(wt, ["commit", "-q", "-m", "feat: a"]);
  git(wt, ["push", "-q", "origin", "story-01-01-a"]);
  const head = git(wt, ["rev-parse", "HEAD"]).trim();

  // GitHub merges the PR with a merge commit on its own main.
  const github = path.join(sb.dir, "github");
  execFileSync("git", ["clone", "-q", sb.bare, github]);
  git(github, ["merge", "-q", "--no-ff", "-m", "Merge pull request #9", "origin/story-01-01-a"]);
  git(github, ["push", "-q", "origin", "main"]);
  const remoteMain = git(github, ["rev-parse", "HEAD"]).trim();

  if (extraLocalCommit) {
    fs.writeFileSync(path.join(wt, "later.txt"), "later\n");
    git(wt, ["add", "-A"]);
    git(wt, ["commit", "-q", "-m", "feat: never pushed"]);
  }
  const merged = { base: "main", number: 9, ...(reportHead ? { head } : {}) };
  fs.writeFileSync(path.join(sb.dir, "gh-state.json"), JSON.stringify(baseState({ mergedPrs: { "story-01-01-a": merged } })));
  return { sb, wt, remoteMain };
}

test("worktree land on a story whose PR GitHub merged fast-forwards to the remote and removes the worktree and branch, no second merge", { skip }, (t) => {
  const { sb, wt, remoteMain } = mergedOnGitHub(t);

  const preview = cli(sb, ["worktree", "land", "story-01-01-a", "--dry-run"]);
  assert.equal(preview.code, 0, preview.out);
  assert.match(preview.out, /Merged on GitHub \(PR #9\): land would fast-forward this checkout to origin\/main \(no second merge\)/);
  assert.ok(fs.existsSync(wt));

  const res = cli(sb, ["worktree", "land", "story-01-01-a"]);

  assert.equal(res.code, 0, res.out);
  assert.match(res.out, /Merged on GitHub \(PR #9\): "main" fast-forwarded to origin\/main, no second merge/);
  assert.equal(mainSha(sb.repo), remoteMain, "main is exactly the remote's main: no merge commit of its own");
  assert.ok(!fs.existsSync(wt), "the worktree is removed");
  assert.equal(git(sb.repo, ["branch", "--list", "story-01-01-a"]).trim(), "", "the branch is deleted");
});

test("worktree land refuses a merged PR's branch that has commits the PR never had, and removes nothing", { skip }, (t) => {
  const { sb, wt } = mergedOnGitHub(t, { extraLocalCommit: true });
  const before = mainSha(sb.repo);

  const res = cli(sb, ["worktree", "land", "story-01-01-a"]);

  assert.notEqual(res.code, 0, res.out);
  assert.match(res.out, /has commits that are not in its merged pull request #9 — nothing was removed/);
  assert.ok(fs.existsSync(wt));
  assert.equal(mainSha(sb.repo), before);
});

// Round 1 review, P3: without the PR's head, "commits the PR never had"
// cannot be checked, so nothing is removed.
test("worktree land refuses a merged PR whose head GitHub did not report, and removes nothing", { skip }, (t) => {
  const { sb, wt } = mergedOnGitHub(t, { reportHead: false });
  const before = mainSha(sb.repo);

  const res = cli(sb, ["worktree", "land", "story-01-01-a"]);

  assert.notEqual(res.code, 0, res.out);
  assert.match(res.out, /GitHub did not report the head commit of its merged pull request #9 — nothing was removed/);
  assert.ok(fs.existsSync(wt), "the worktree stays");
  assert.notEqual(git(sb.repo, ["branch", "--list", "story-01-01-a"]).trim(), "", "the branch stays");
  assert.equal(mainSha(sb.repo), before);
});

// Criteria 1 and 2 at closure: flow-run closes a story with `worktree
// autoland`, which reads the setting. Two sibling chains: s1 stays in the
// primary checkout, s2 gets its own worktree and closes there.
const SIBLINGS_INDEX = `# Epic X

## Backbone

\`\`\`text
s1

s2
\`\`\`

## Stories

1. [story-01-01-a](story-01-01-a/story.md)
2. [story-01-02-b](story-01-02-b/story.md)
`;

function closedInItsWorktree(t, config, state = baseState(), { index = SIBLINGS_INDEX, names = ["story-01-01-a", "story-01-02-b"] } = {}) {
  const sb = sandbox(t, state, {
    config: { validation: { commands: ['node -e "process.exit(0)"'] }, ...config },
    index,
  });
  for (const name of names) {
    fs.mkdirSync(path.join(sb.repo, "epics", "epic-01-x", name), { recursive: true });
    fs.writeFileSync(path.join(sb.repo, "epics", "epic-01-x", name, "story.md"), `# ${name}\n`);
  }
  git(sb.repo, ["add", "-A"]);
  git(sb.repo, ["commit", "-q", "-m", "plan"]);

  const epic = "epics/epic-01-x";
  const story = `${epic}/story-01-02-b`;
  assert.equal(cli(sb, ["worktree", "place", "--epic", epic, "--story", `${epic}/story-01-01-a`, "--json"]).code, 0);
  const placed = JSON.parse(cli(sb, ["worktree", "place", "--epic", epic, "--story", story, "--json"]).stdout);
  const wt = placed.location;

  fs.writeFileSync(path.join(wt, "feature.txt"), "b\n");
  fs.appendFileSync(path.join(wt, story, "story.md"), "\n## Status: done\n");
  git(wt, ["add", "-A"]);
  git(wt, ["commit", "-q", "-m", "feat: b"]);
  const verify = cli(sb, ["verify", "--story", story], wt);
  assert.equal(verify.code, 0, verify.out);
  git(wt, ["add", "-A"]);
  git(wt, ["commit", "-q", "-m", "chore: verify b"]);
  return { sb, wt, epic, story };
}

test("closing a story under ship: story ships its branch through one PR, arms auto-merge, and merges nothing locally", { skip }, (t) => {
  const { sb, wt, epic, story } = closedInItsWorktree(t, { ship: "story" });
  const before = mainSha(sb.repo);

  const res = cli(sb, ["worktree", "autoland", "--epic", epic, "--story", story], wt);

  assert.equal(res.code, 0, res.out);
  assert.equal(sb.prCalls("create").length, 1, "one PR for the story's branch");
  assert.ok(sb.prCalls("create")[0].args.includes("story-01-02-b"));
  const edit = sb.prCalls("edit").find((call) => call.args.includes("--body"));
  assert.match(edit.args[edit.args.indexOf("--body") + 1], /coding-flow:evidence:start/, "the proof is attached");
  assert.equal(armed(sb).length, 1, "auto-merge armed");
  assert.match(res.out, /Shipped \(ship: story\): chain s2 goes out through its own pull request — nothing was merged locally/);
  assert.equal(mainSha(sb.repo), before, "nothing merged locally");
  assert.ok(fs.existsSync(wt), "the worktree stays until the PR is merged");
});

// Round 1 review, P3: a watch that stops early (time limit, killed) says
// that `ai-flow ship` can be run again.
test("closing a story under ship: story whose watch reaches the time limit says ai-flow ship can be run again", { skip }, (t) => {
  const { sb, wt, epic, story } = closedInItsWorktree(t, { ship: "story" }, baseState({ planLimit: true, prChecks: [{ name: "test", bucket: "pending" }] }));
  Object.assign(sb.env, { CODING_FLOW_WATCH_POLL_MS: "20", CODING_FLOW_WATCH_TIMEOUT_MS: "200" });

  const res = cli(sb, ["worktree", "autoland", "--epic", epic, "--story", story], wt);

  assert.equal(res.code, 0, res.out);
  assert.equal(sb.prCalls("merge").length, 0);
  assert.match(res.out, /The PR is still open: `ai-flow ship` can be run again from .*story-01-02-b — it updates the same PR and resumes the watch/);
});

test("closing a story under ship: story whose watch is killed says ai-flow ship can be run again", { skip }, (t) => {
  const { sb, wt, epic, story } = closedInItsWorktree(t, { ship: "story" }, baseState({ planLimit: true, killWatch: true }));

  const res = cli(sb, ["worktree", "autoland", "--epic", epic, "--story", story], wt);

  assert.notEqual(res.code, 0, res.out);
  assert.equal(sb.prCalls("merge").length, 0);
  assert.match(res.out, /ship was interrupted \(SIGTERM\)/);
  assert.match(res.out, /`ai-flow ship` can be run again from .*story-01-02-b — it updates the same PR and resumes the watch/);
  assert.ok(fs.existsSync(wt), "the worktree stays");
});

test("closing a story under ship: manual (or no setting) opens no PR and lands locally, as today", { skip }, (t) => {
  for (const config of [{ ship: "manual" }, {}]) {
    const { sb, wt, epic, story } = closedInItsWorktree(t, config);

    const res = cli(sb, ["worktree", "autoland", "--epic", epic, "--story", story, "--json"], wt);

    assert.equal(res.code, 0, res.out);
    assert.equal(JSON.parse(res.stdout).landed, true, JSON.stringify(config));
    assert.equal(sb.prCalls("create").length, 0, "no PR opened");
    assert.equal(sb.prCalls("merge").length, 0);
    assert.equal(sb.calls().filter((call) => call.args[0] === "pr" && call.args[1] !== "view").length, 0);
  }
});

// "doctor names the new key": the alias is pointed at `ship`, and the gate
// warning says which key turned auto-merge on.
function doctorJson(sb, config) {
  fs.writeFileSync(path.join(sb.repo, ".coding-flow", "config.json"), JSON.stringify({ install: "minimal", ...config }));
  assert.equal(cli(sb, ["init", "--minimal", "--no-protect"]).code, 0);
  return JSON.parse(cli(sb, ["doctor", "--json"]).stdout);
}

test("doctor names the ship key: autoMergeEpic is read as ship epic, and ship: story is gated like epic", { skip }, (t) => {
  const unprotectedMain = { branches: { main: { sha: "a".repeat(40), checkRuns: ["test"], protection: null } } };

  const alias = doctorJson(sandbox(t, baseState(unprotectedMain)), { autoMergeEpic: true });
  const note = alias.notes.find((entry) => entry.code === "ship_alias");
  assert.ok(note, JSON.stringify(alias.notes));
  assert.match(note.message, /`autoMergeEpic: true` is read as `"ship": "epic"` — write `"ship": "epic"`/);
  assert.match(alias.warnings.find((entry) => entry.code === "auto_merge_ungated").message, /^autoMergeEpic is on but "main" has no required status checks/);

  const story = doctorJson(sandbox(t, baseState(unprotectedMain)), { ship: "story" });
  assert.ok(!story.notes.some((entry) => entry.code === "ship_alias"));
  assert.match(story.warnings.find((entry) => entry.code === "auto_merge_ungated").message, /^ship is "story" but "main" has no required status checks/);

  const manual = doctorJson(sandbox(t, baseState(unprotectedMain)), { ship: "manual", autoMergeEpic: true });
  assert.ok(!manual.warnings.some((entry) => /^auto_merge_/.test(entry.code)), "an explicit manual wins: no gate to check");
  assert.ok(!manual.notes.some((entry) => entry.code === "ship_alias"));
});

// Criterion 8: the maintainer's choice for this repository.
test("this repository ships each story itself, and rules shows it", () => {
  const config = JSON.parse(fs.readFileSync(path.join(ROOT, ".coding-flow", "config.json"), "utf8"));
  assert.equal(config.ship, "story");

  const res = spawnSync(process.execPath, [CLI, "rules", "--json"], { cwd: ROOT, encoding: "utf8" });
  assert.equal(res.status, 0, res.stderr);
  const ship = JSON.parse(res.stdout).rules.find((rule) => rule.key === "ship");
  assert.deepEqual([ship.value, ship.source], ["story", "project"]);
});

// Round 2 review, P1: under ship: "story", a PR gh cannot read is never landed
// by a local merge — GitHub may already have merged it. Under manual, an
// unread PR still reads as not merged, as before.
function ghLessEnv(sb) {
  const bin = path.join(sb.dir, "no-gh-bin");
  fs.mkdirSync(bin);
  const which = (name) => execFileSync("sh", ["-c", `command -v ${name}`], { encoding: "utf8" }).trim();
  fs.symlinkSync(which("git"), path.join(bin, "git"));
  fs.symlinkSync(process.execPath, path.join(bin, "node"));
  return { ...sb.env, PATH: bin };
}

test("worktree land under ship: story refuses when gh cannot read the PR: no merge commit, base unchanged, worktree kept", { skip }, (t) => {
  for (const variant of ["gh fails", "gh absent"]) {
    const state = baseState(variant === "gh fails" ? { prStateError: "gh: Server Error (HTTP 502)" } : {});
    const { sb, wt } = closedInItsWorktree(t, { ship: "story" }, state);
    if (variant === "gh absent") sb.env = ghLessEnv(sb);
    const before = mainSha(sb.repo);

    const res = cli(sb, ["worktree", "land", path.basename(wt)]);

    assert.notEqual(res.code, 0, `${variant}: ${res.out}`);
    assert.match(res.out, /ship is "story" and the pull request of "story-01-02-b" could not be read \(.+\) — nothing was merged or removed/, variant);
    assert.match(res.out, variant === "gh fails" ? /HTTP 502/ : /gh is not installed or not on PATH/, variant);
    assert.equal(mainSha(sb.repo), before, `${variant}: no merge commit, base unchanged`);
    assert.ok(fs.existsSync(wt), `${variant}: the worktree is kept`);
    assert.notEqual(git(sb.repo, ["branch", "--list", "story-01-02-b"]).trim(), "", `${variant}: the branch is kept`);
  }
});

test("worktree land under ship: manual still lands locally when gh cannot read the PR, as before", { skip }, (t) => {
  const { sb, wt } = closedInItsWorktree(t, { ship: "manual" }, baseState({ prStateError: "gh: Server Error (HTTP 502)" }));
  const before = mainSha(sb.repo);

  const res = cli(sb, ["worktree", "land", path.basename(wt)]);

  assert.equal(res.code, 0, res.out);
  assert.notEqual(mainSha(sb.repo), before, "merged locally");
  assert.ok(!fs.existsSync(wt));
});

// Round 2 review, P2: with no GitHub origin no PR can exist, so ship: story
// lands locally and says why; doctor warns ship_story_no_pr.
test("closing a story under ship: story with no GitHub origin lands locally and says why", { skip }, (t) => {
  for (const remote of ["non-GitHub", "none"]) {
    const { sb, wt, epic, story } = closedInItsWorktree(t, { ship: "story" });
    if (remote === "none") git(sb.repo, ["remote", "remove", "origin"]);
    else git(sb.repo, ["remote", "set-url", "origin", sb.bare]);
    const before = mainSha(sb.repo);

    const res = cli(sb, ["worktree", "autoland", "--epic", epic, "--story", story], wt);

    assert.equal(res.code, 0, `${remote}: ${res.out}`);
    assert.match(res.out, /ship: story needs a GitHub origin and gh \(origin is not a GitHub remote\) — landed locally: no pull request exists that could be merged twice/);
    assert.match(res.out, /Landed: chain s2/);
    assert.notEqual(mainSha(sb.repo), before, `${remote}: landed locally`);
    assert.ok(!fs.existsSync(wt), `${remote}: the worktree is removed`);
    for (const sub of ["create", "edit", "merge"]) assert.equal(sb.prCalls(sub).length, 0, `${remote}: no gh pr ${sub}`);
  }
});

test("doctor warns ship_story_no_pr under ship: story with no GitHub origin, and not with one", { skip }, (t) => {
  const local = sandbox(t, baseState());
  git(local.repo, ["remote", "set-url", "origin", local.bare]);
  const warned = doctorJson(local, { ship: "story" }).warnings.find((entry) => entry.code === "ship_story_no_pr");
  assert.ok(warned, "warned");
  assert.match(warned.message, /^ship is "story" but origin is not a GitHub remote, so no pull request is managed/);
  assert.match(warned.message, /set "ship": "manual"/);

  const github = doctorJson(sandbox(t, baseState()), { ship: "story" });
  assert.ok(!github.warnings.some((entry) => entry.code === "ship_story_no_pr"), JSON.stringify(github.warnings));

  const manual = sandbox(t, baseState());
  git(manual.repo, ["remote", "set-url", "origin", manual.bare]);
  assert.ok(!doctorJson(manual, { ship: "manual" }).warnings.some((entry) => entry.code === "ship_story_no_pr"));
});

// Round 2 review, P2: once GitHub merged the PR, `ship` reports it and stops,
// and `next` recommends `worktree land`.
test("ship: story on a branch whose PR GitHub merged reports it and stops: no push, no arm, no watch", { skip }, (t) => {
  const sb = sandbox(t, baseState({ planLimit: true, prChecks: [{ name: "test", bucket: "pass" }] }), { config: { ship: "story" } });
  storyBranch(sb, "story-01-01-a");
  const state = JSON.parse(fs.readFileSync(path.join(sb.dir, "gh-state.json"), "utf8"));
  state.mergedPrs = { "story-01-01-a": { base: "main", number: 4, head: git(sb.repo, ["rev-parse", "HEAD"]).trim() } };
  fs.writeFileSync(path.join(sb.dir, "gh-state.json"), JSON.stringify(state));

  const res = cli(sb, ["ship"]);

  assert.equal(res.code, 0, res.out);
  assert.match(res.out, /PR #4 of "story-01-01-a" was already merged into "main" on GitHub — nothing pushed, armed or watched/);
  assert.match(res.out, /Next: `ai-flow worktree land story-01-01-a`/);
  assert.equal(execFileSync("git", ["--git-dir", sb.bare, "branch", "--list", "story-01-01-a"], { encoding: "utf8" }).trim(), "", "nothing pushed");
  for (const sub of ["create", "edit", "merge"]) assert.equal(sb.prCalls(sub).length, 0, `no gh pr ${sub}`);
  assert.equal(polls(sb).length, 0, "no watch");
});

test("next under ship: story recommends worktree land once GitHub merged the story's PR", { skip }, (t) => {
  const { sb, wt } = closedInItsWorktree(t, { ship: "story" });
  const before = JSON.parse(cli(sb, ["next", "--json"]).stdout);
  assert.match(JSON.stringify(before), /ai-flow ship/, "not merged yet: ship is next");

  const state = JSON.parse(fs.readFileSync(path.join(sb.dir, "gh-state.json"), "utf8"));
  state.mergedPrs = { "story-01-02-b": { base: "main", number: 5, head: git(wt, ["rev-parse", "HEAD"]).trim() } };
  fs.writeFileSync(path.join(sb.dir, "gh-state.json"), JSON.stringify(state));

  const after = cli(sb, ["next", "--json"]);
  assert.equal(after.code, 0, after.out);
  const text = JSON.stringify(JSON.parse(after.stdout));
  assert.match(text, /was merged on GitHub \(PR #5\)/);
  assert.match(text, new RegExp(`ai-flow worktree land ${path.basename(wt)}`));
  assert.doesNotMatch(text, /ai-flow ship/);
});

// Round 2 review, P3: a watch that merged the PR lands right away, through
// the same fast-forward as `land` after a merged PR.
// A story closed in its worktree on a base that cannot be protected, whose
// watch merges the PR on "GitHub" (the bare repository) as soon as its check
// is green.
function watchMergesOnGitHub(t, extra = {}) {
  const closed = closedInItsWorktree(t, { ship: "story" }, baseState({ planLimit: true, prChecks: [{ name: "test", bucket: "pass" }] }));
  const { sb } = closed;
  const state = JSON.parse(fs.readFileSync(path.join(sb.dir, "gh-state.json"), "utf8"));
  fs.writeFileSync(path.join(sb.dir, "gh-state.json"), JSON.stringify({ ...state, mergeBare: sb.bare, ...extra }));
  // `land` fetches: origin resolves to the bare repository through a path that
  // still reads as GitHub, for `ship` (`remote get-url`) as for `land`.
  const githubPath = path.join(sb.dir, "github.com", "acme", "app.git");
  fs.mkdirSync(path.dirname(githubPath), { recursive: true });
  fs.symlinkSync(sb.bare, githubPath);
  git(sb.repo, ["config", `url.${githubPath}.insteadOf`, "https://github.com/acme/app.git"]);
  sb.env.CODING_FLOW_WATCH_TIMEOUT_MS = MERGE_TIMEOUT_MS;
  return closed;
}

test("closing a story under ship: story whose watch merges the PR lands right away by fast-forward", { skip }, (t) => {
  const { sb, wt, epic, story } = watchMergesOnGitHub(t);

  const res = cli(sb, ["worktree", "autoland", "--epic", epic, "--story", story], wt);

  assert.equal(res.code, 0, res.out);
  assert.match(res.out, /Watch and merge: all 1 check\(s\) green — merged into "main"/);
  assert.match(res.out, /Landed: chain s2/);
  const remoteMain = execFileSync("git", ["--git-dir", sb.bare, "rev-parse", "main"], { encoding: "utf8" }).trim();
  assert.equal(mainSha(sb.repo), remoteMain, "main is exactly GitHub's main: fast-forwarded, no second merge");
  assert.ok(!fs.existsSync(wt), "the worktree is removed");
  assert.equal(git(sb.repo, ["branch", "--list", "story-01-02-b"]).trim(), "", "the branch is deleted");
});

// Round 2 review, P3: a PR held by a dependency is not merged by anyone; the
// autoland message says to ship again once the dependency is merged.
// s1 forks into s2 and s3: s2 gets its own chain (its own worktree) and
// depends on s1.
const FORK_INDEX = `# Epic X

## Backbone

\`\`\`text
s1
├── s2
└── s3
\`\`\`

## Stories

1. [story-01-01-a](story-01-01-a/story.md)
2. [story-01-02-b](story-01-02-b/story.md)
3. [story-01-03-c](story-01-03-c/story.md)
`;

test("closing a story under ship: story held by a dependency says to run ai-flow ship again once it is merged", { skip }, (t) => {
  const { sb, wt, epic, story } = closedInItsWorktree(t, { ship: "story" }, baseState({ openPrs: ["story-01-01-a"] }), {
    index: FORK_INDEX,
    names: ["story-01-01-a", "story-01-02-b", "story-01-03-c"],
  });

  const res = cli(sb, ["worktree", "autoland", "--epic", epic, "--story", story], wt);

  assert.equal(res.code, 0, res.out);
  assert.equal(armed(sb).length, 0, "not armed");
  assert.match(res.out, /The PR is held — nothing will merge it yet: once the story it depends on is merged, run `ai-flow ship` again from .*story-01-02-b to arm it/);
  assert.doesNotMatch(res.out, /Once GitHub merged it/);
});

// Round 2 review, P3: a dependency counts as done only on origin/<base>; a
// local base that GitHub never saw, or no origin/<base> at all, holds it.
test("ship: story holds a dependency done on the local base only, or with no origin base to read", { skip }, (t) => {
  for (const variant of ["local only", "no origin base"]) {
    const sb = sandbox(t, baseState(), { config: { ship: "story" }, index: TREE_INDEX });
    fs.mkdirSync(path.join(sb.repo, "epics", "epic-01-x", "story-01-01-a"), { recursive: true });
    fs.writeFileSync(path.join(sb.repo, "epics", "epic-01-x", "story-01-01-a", "story.md"), "# a\n\n## Status: done\n");
    git(sb.repo, ["add", "-A"]);
    git(sb.repo, ["commit", "-q", "-m", "a done, never pushed"]);
    if (variant === "no origin base") git(sb.repo, ["update-ref", "-d", "refs/remotes/origin/main"]);
    storyBranch(sb, "story-01-02-b");

    const res = cli(sb, ["ship"]);

    assert.equal(res.code, 0, `${variant}: ${res.out}`);
    assert.equal(armed(sb).length, 0, `${variant}: not armed`);
    assert.match(res.out, /waiting for story-01-01-a \(a story this one depends on\) to merge first: story-01-01-a — it has no PR yet/, variant);
  }
});

// Round 3 review, P1: under ship: "story" a PR that is open (GitHub merges
// it) or closed unmerged is never landed by a local merge.
const LAND_OPEN = /a pull request is open \(#7\); GitHub merges it; run `ai-flow worktree land` once it is merged/;
const LAND_CLOSED = /pull request #8 of "story-01-02-b" was closed without merging — nothing was merged or removed: reopen it or set `ship: manual` to land locally/;

function assertNothingLanded(sb, wt, before, res, pattern, label) {
  assert.notEqual(res.code, 0, `${label}: ${res.out}`);
  assert.match(res.out, pattern, label);
  assert.equal(mainSha(sb.repo), before, `${label}: main unchanged`);
  assert.ok(fs.existsSync(wt), `${label}: the worktree is kept`);
  assert.notEqual(git(sb.repo, ["branch", "--list", "story-01-02-b"]).trim(), "", `${label}: the branch is kept`);
}

test("worktree land under ship: story refuses while the story's PR is open, or closed unmerged: main unchanged, worktree and branch kept", { skip }, (t) => {
  for (const [extra, pattern] of [[{ openPrs: ["story-01-02-b"] }, LAND_OPEN], [{ closedPrs: ["story-01-02-b"] }, LAND_CLOSED]]) {
    const { sb, wt } = closedInItsWorktree(t, { ship: "story" }, baseState(extra));
    const before = mainSha(sb.repo);
    const label = Object.keys(extra)[0];

    assertNothingLanded(sb, wt, before, cli(sb, ["worktree", "land", path.basename(wt), "--dry-run"]), pattern, `${label} --dry-run`);
    assertNothingLanded(sb, wt, before, cli(sb, ["worktree", "land", path.basename(wt)]), pattern, label);
  }
});

test("worktree land under ship: story keeps an already-landed branch while its PR is still open", { skip }, (t) => {
  const { sb, wt } = closedInItsWorktree(t, { ship: "story" }, baseState({ openPrs: ["story-01-02-b"] }));
  git(sb.repo, ["merge", "-q", "--ff-only", "story-01-02-b"]);
  const before = mainSha(sb.repo);

  assertNothingLanded(sb, wt, before, cli(sb, ["worktree", "land", path.basename(wt), "--dry-run"]), LAND_OPEN, "--dry-run");
  assertNothingLanded(sb, wt, before, cli(sb, ["worktree", "land", path.basename(wt)]), LAND_OPEN, "land");
});

test("closing a story under ship: story whose watch merged the PR retries a read that still says open, and never merges locally", { skip }, (t) => {
  const lagging = watchMergesOnGitHub(t, { staleOpenReads: 2 });
  lagging.sb.env.CODING_FLOW_MERGED_RETRY_MS = "0";
  const landed = cli(lagging.sb, ["worktree", "autoland", "--epic", lagging.epic, "--story", lagging.story], lagging.wt);
  assert.equal(landed.code, 0, landed.out);
  assert.match(landed.out, /Landed: chain s2/);
  const remoteMain = execFileSync("git", ["--git-dir", lagging.sb.bare, "rev-parse", "main"], { encoding: "utf8" }).trim();
  assert.equal(mainSha(lagging.sb.repo), remoteMain, "fast-forwarded to GitHub's main, no second merge");

  const stuck = watchMergesOnGitHub(t, { staleOpenReads: 1000 });
  stuck.sb.env.CODING_FLOW_MERGED_RETRY_MS = "0";
  const before = mainSha(stuck.sb.repo);
  const res = cli(stuck.sb, ["worktree", "autoland", "--epic", stuck.epic, "--story", stuck.story], stuck.wt);
  assert.equal(res.code, 0, res.out);
  assert.match(res.out, /Watch and merge: all 1 check\(s\) green — merged into "main"/);
  assert.match(res.out, /GitHub still reports the pull request of "story-01-02-b" open after the watch merged it — nothing was merged locally; run `ai-flow worktree land .+` again/);
  assert.equal(mainSha(stuck.sb.repo), before, "no local merge");
  assert.ok(fs.existsSync(stuck.wt), "the worktree is kept");
});

// Round 3 review, P2: "green" is the same set of checks, all passing, on two
// polls in a row at least the grace period apart — a check that registers
// later is waited for.
const mergeIndex = (sb) => sb.calls().findIndex((call) => call.args[0] === "pr" && call.args[1] === "merge");
const pollsBeforeMerge = (sb) => sb.calls().slice(0, mergeIndex(sb)).filter(isPoll).length;

test("watch and merge waits for a check that appears after the first green poll", { skip }, (t) => {
  const PASS = { name: "test", bucket: "pass" };
  for (const [seq, expected] of [
    [[[PASS], [PASS, { name: "lint", bucket: "pending" }], [PASS, { name: "lint", bucket: "pass" }]], 4],
    [[[PASS], [PASS, { name: "lint", bucket: "pass" }]], 3],
  ]) {
    const sb = sandbox(t, baseState({ planLimit: true, prChecksSeq: seq }), { config: { ship: "story" } });
    storyBranch(sb, "story-01-01-a");
    sb.env.CODING_FLOW_WATCH_TIMEOUT_MS = MERGE_TIMEOUT_MS;

    const res = cli(sb, ["ship"]);

    assert.equal(res.code, 0, res.out);
    assert.equal(sb.prCalls("merge").length, 1, res.out);
    assert.equal(pollsBeforeMerge(sb), expected, "merged only once the same set was green twice");
    assert.match(res.out, /Watch and merge: all 2 check\(s\) green — merged into "main"/);
  }

  const late = sandbox(t, baseState({ planLimit: true, prChecksSeq: [[PASS], [PASS, { name: "lint", bucket: "pending" }]] }), { config: { ship: "story" } });
  storyBranch(late, "story-01-01-a");
  late.env.CODING_FLOW_WATCH_TIMEOUT_MS = "1500";
  const res = cli(late, ["ship"]);
  assert.equal(res.code, 0, res.out);
  assert.equal(late.prCalls("merge").length, 0, "a pending late check never merges");
  assert.match(res.out, /the checks were still running at the time limit/);
});

// Round 3 review, P2: a PR GitHub reports behind its base, conflicting or
// blocked is left open, never updated or merged by the watch.
test("watch and merge leaves the PR open when GitHub reports it behind, conflicting or blocked, and says why", { skip }, (t) => {
  for (const [extra, pattern] of [
    [{ mergeState: "BEHIND" }, /behind "main": update the branch and run `ai-flow ship` again/],
    [{ mergeState: "DIRTY" }, /conflicts with "main": resolve them, push, and run `ai-flow ship` again/],
    [{ mergeState: "BLOCKED" }, /GitHub reports the merge into "main" blocked/],
    [{ mergeStateError: "gh: Server Error (HTTP 502)" }, /could not read whether the PR can merge into "main" \(gh: Server Error \(HTTP 502\)\)/],
  ]) {
    const sb = sandbox(t, baseState({ planLimit: true, prChecks: [{ name: "test", bucket: "pass" }], ...extra }), { config: { ship: "story" } });
    storyBranch(sb, "story-01-01-a");
    sb.env.CODING_FLOW_WATCH_TIMEOUT_MS = MERGE_TIMEOUT_MS;

    const res = cli(sb, ["ship"]);

    const label = JSON.stringify(extra);
    assert.equal(res.code, 0, res.out);
    assert.equal(sb.prCalls("merge").length, 0, `${label}: not merged`);
    assert.equal(sb.prCalls("update-branch").length, 0, `${label}: the branch is not updated`);
    assert.match(res.out, pattern, label);
    assert.match(res.out, /The PR is left open/, label);
  }
});

// Round 4 review, P1: the "at least the grace period apart" half of the
// two-green-polls rule. Green on every poll, but never that far apart.
test("watch and merge never merges green polls closer together than the grace period", { skip }, (t) => {
  const sb = sandbox(t, baseState({ planLimit: true, prChecks: [{ name: "test", bucket: "pass" }] }), { config: { ship: "story" } });
  storyBranch(sb, "story-01-01-a");
  Object.assign(sb.env, { CODING_FLOW_WATCH_GRACE_MS: "600000", CODING_FLOW_WATCH_TIMEOUT_MS: MERGE_TIMEOUT_MS, CODING_FLOW_WATCH_MAX_POLLS: "4" });

  const res = cli(sb, ["ship"]);

  assert.equal(res.code, 0, res.out);
  assert.equal(polls(sb).length, 4, "four green polls, all inside the grace period");
  assert.equal(sb.prCalls("merge").length, 0, "two green polls are not enough when they are not the grace period apart");
  assert.match(res.out, /the checks were still running at the time limit/);
  assert.match(res.out, /The PR is left open/);
});

// Round 4 review, P2: GitHub's head is what was pushed, not the local tip.
test("watch and merge never merges when the local tip differs from what was pushed", { skip }, (t) => {
  const sb = sandbox(t, baseState({ planLimit: true, prChecks: [{ name: "test", bucket: "pass" }] }));
  storyBranch(sb, "story-01-01-a");
  git(sb.repo, ["push", "-q", "origin", "story-01-01-a"]);
  const pushed = git(sb.repo, ["rev-parse", "HEAD"]).trim();
  fs.writeFileSync(path.join(sb.repo, "later.txt"), "later\n");
  git(sb.repo, ["add", "-A"]);
  git(sb.repo, ["commit", "-q", "-m", "feat: never pushed"]);
  const local = git(sb.repo, ["rev-parse", "HEAD"]).trim();
  Object.assign(sb.env, { CODING_FLOW_WATCH_TIMEOUT_MS: MERGE_TIMEOUT_MS, CODING_FLOW_WATCH_MAX_POLLS: "3" });
  const watch = (head) => spawnSync(process.execPath, ["-e",
    `require(${JSON.stringify(path.join(ROOT, "bin", "lib", "ship-story.js"))})` +
    `.watchAndMerge(process.cwd(), "story-01-01-a", "main", { log: console.log, head: ${JSON.stringify(head)} }) || process.exit(3);`,
  ], { cwd: sb.repo, env: sb.env, encoding: "utf8" });

  const res = watch(local);

  assert.equal(res.status, 3, `${res.stdout}${res.stderr}`);
  assert.equal(sb.prCalls("merge").length, 0, "the local tip never matches GitHub's head");
  assert.equal(polls(sb).length, 3);
  assert.match(res.stdout, new RegExp(`GitHub still reports head ${pushed.slice(0, 12)}, not the pushed ${local.slice(0, 12)}`));

  // The control: the head that was pushed does match, and merges.
  const control = watch(pushed);
  assert.equal(control.status, 0, `${control.stdout}${control.stderr}`);
  assert.equal(sb.prCalls("merge").length, 1);
});

// Round 4 review, P2: UNKNOWN (GitHub still computing, right after a push) is
// read once more; DRAFT is never merged.
const mergeStateReads = (sb) => sb.calls().filter((call) => call.args[0] === "pr" && call.args[1] === "view" && call.args.includes("mergeStateStatus"));

test("watch and merge re-reads an UNKNOWN merge state once, and holds on a persistent UNKNOWN or a DRAFT", { skip }, (t) => {
  const watched = (extra) => {
    const sb = sandbox(t, baseState({ planLimit: true, prChecks: [{ name: "test", bucket: "pass" }], ...extra }), { config: { ship: "story" } });
    storyBranch(sb, "story-01-01-a");
    sb.env.CODING_FLOW_WATCH_TIMEOUT_MS = MERGE_TIMEOUT_MS;
    return { sb, res: cli(sb, ["ship"]) };
  };

  const once = watched({ mergeStateSeq: ["UNKNOWN", "CLEAN"] });
  assert.equal(once.res.code, 0, once.res.out);
  assert.equal(mergeStateReads(once.sb).length, 2, "UNKNOWN is read once more");
  assert.equal(once.sb.prCalls("merge").length, 1, once.res.out);
  assert.match(once.res.out, /merged into "main"/);

  for (const [extra, reads, pattern] of [
    [{ mergeState: "UNKNOWN" }, 2, /not yet known by GitHub to be mergeable into "main" \(mergeStateStatus UNKNOWN, read twice\) — `ai-flow ship` can be run again/],
    [{ mergeState: "DRAFT" }, 1, /the PR is a draft: mark it ready for review, then run `ai-flow ship` again/],
  ]) {
    const { sb, res } = watched(extra);
    const label = JSON.stringify(extra);
    assert.equal(res.code, 0, res.out);
    assert.equal(mergeStateReads(sb).length, reads, label);
    assert.equal(sb.prCalls("merge").length, 0, `${label}: not merged`);
    assert.match(res.out, pattern, label);
    assert.match(res.out, /The PR is left open/, label);
  }
});

// Story 36-04: the fake gh answers like GitHub. Raw rollup entries (with a
// `__typename`) reach the watch as GitHub sends them.
const watchShip = (t, extra) => {
  const sb = sandbox(t, baseState({ planLimit: true, ...extra }), { config: { ship: "story" } });
  storyBranch(sb, "story-01-01-a");
  Object.assign(sb.env, { CODING_FLOW_WATCH_TIMEOUT_MS: MERGE_TIMEOUT_MS, CODING_FLOW_WATCH_MAX_POLLS: "3" });
  return { sb, res: cli(sb, ["ship"]) };
};
const RUN_OK = { __typename: "CheckRun", name: "test", status: "COMPLETED", conclusion: "SUCCESS" };

test("watch and merge reads a StatusContext in ERROR, FAILURE or PENDING as red or pending, never green", { skip }, (t) => {
  for (const [state, pattern] of [
    ["ERROR", /not every check is green — ci\/legacy \(fail\)/],
    ["FAILURE", /not every check is green — ci\/legacy \(fail\)/],
    ["PENDING", /the checks were still running at the time limit/],
  ]) {
    const { sb, res } = watchShip(t, { prChecks: [RUN_OK, { __typename: "StatusContext", context: "ci/legacy", state }] });
    assert.equal(res.code, 0, res.out);
    assert.equal(sb.prCalls("merge").length, 0, `${state}: not merged`);
    assert.match(res.out, pattern, state);
    assert.match(res.out, /The PR is left open/, state);
  }

  // The control: the same shapes, all green, do merge.
  const { sb, res } = watchShip(t, { prChecks: [RUN_OK, { __typename: "StatusContext", context: "ci/legacy", state: "SUCCESS" }] });
  assert.equal(sb.prCalls("merge").length, 1, res.out);
  assert.match(res.out, /Watch and merge: all 2 check\(s\) green — merged into "main"/);
});

test("watch and merge merges nothing on a check run TIMED_OUT, ACTION_REQUIRED, STARTUP_FAILURE, CANCELLED, QUEUED or WAITING", { skip }, (t) => {
  for (const [run, pattern] of [
    [{ status: "COMPLETED", conclusion: "TIMED_OUT" }, /windows \(fail\)/],
    [{ status: "COMPLETED", conclusion: "ACTION_REQUIRED" }, /windows \(fail\)/],
    [{ status: "COMPLETED", conclusion: "STARTUP_FAILURE" }, /windows \(fail\)/],
    [{ status: "COMPLETED", conclusion: "CANCELLED" }, /windows \(cancel\)/],
    [{ status: "QUEUED", conclusion: "" }, /the checks were still running at the time limit/],
    [{ status: "WAITING", conclusion: "" }, /the checks were still running at the time limit/],
  ]) {
    const { sb, res } = watchShip(t, { prChecks: [RUN_OK, { __typename: "CheckRun", name: "windows", ...run }] });
    const label = JSON.stringify(run);
    assert.equal(res.code, 0, res.out);
    assert.equal(sb.prCalls("merge").length, 0, `${label}: not merged`);
    assert.match(res.out, pattern, label);
    assert.match(res.out, /The PR is left open/, label);
  }
});

test("watch and merge restarts the two-green streak at a pending poll: merged at the fourth poll, not the third", { skip }, (t) => {
  const PASS = { name: "test", bucket: "pass" };
  const sb = sandbox(t, baseState({ planLimit: true, prChecksSeq: [[PASS], [{ name: "test", bucket: "pending" }], [PASS]] }), { config: { ship: "story" } });
  storyBranch(sb, "story-01-01-a");
  sb.env.CODING_FLOW_WATCH_TIMEOUT_MS = MERGE_TIMEOUT_MS;

  const res = cli(sb, ["ship"]);

  assert.equal(res.code, 0, res.out);
  assert.equal(sb.prCalls("merge").length, 1, res.out);
  // Green, pending (streak reset), green (1), green (2): a streak carried
  // across the pending poll would have merged at the third.
  assert.equal(pollsBeforeMerge(sb), 4, "the streak restarted at the pending poll");
});

// The fake itself, called as `gh pr merge` would be.
function fakeMerge(t, state, extraArgs = []) {
  const sb = sandbox(t, state);
  const res = spawnSync(path.join(sb.dir, "bin", "gh"), ["pr", "merge", "story-01-01-a", "--merge", ...extraArgs], { cwd: sb.repo, env: sb.env, encoding: "utf8" });
  const saved = JSON.parse(fs.readFileSync(path.join(sb.dir, "gh-state.json"), "utf8"));
  return { code: res.status, stderr: res.stderr, saved };
}

test("the fake gh pr merge answers as GitHub does on a MERGED, CLOSED, DIRTY, BLOCKED or BEHIND PR, and merges a clean open one", { skip }, (t) => {
  for (const [extra, pattern] of [
    [{ closedPrs: ["story-01-01-a"] }, /is closed and GitHub refuses to merge it/],
    [{ mergeState: "DIRTY" }, /is not mergeable: the merge commit cannot be cleanly created/],
    [{ mergeState: "BLOCKED" }, /is not mergeable: the base branch policy prohibits the merge/],
    [{ mergeState: "BEHIND" }, /^X Pull request acme\/app#7 is not mergeable: the head branch is not up to date with the base branch\.$/m],
    [{ mergeStateSeq: ["BLOCKED", "CLEAN"] }, /the base branch policy prohibits the merge/],
  ]) {
    const label = JSON.stringify(extra);
    const { code, stderr, saved } = fakeMerge(t, baseState({ openPrs: ["story-01-01-a"], ...extra }));
    assert.notEqual(code, 0, `${label}: refused`);
    assert.match(stderr, pattern, label);
    assert.equal((saved.mergedPrs || {})["story-01-01-a"], undefined, `${label}: nothing recorded as merged`);
    if (extra.mergeStateSeq) assert.deepEqual(saved.mergeStateSeq, ["BLOCKED", "CLEAN"], "the merge peeks the merge state, never consumes it");
  }
  assert.notEqual(fakeMerge(t, baseState({ closedPrs: ["story-01-01-a"] }), ["--auto"]).code, 0, "a closed PR: --auto refused too");
  // Arming is what --auto is for: a BEHIND PR is armed, not refused.
  const armedBehind = fakeMerge(t, baseState({ openPrs: ["story-01-01-a"], mergeState: "BEHIND" }), ["--auto"]);
  assert.equal(armedBehind.code, 0, armedBehind.stderr);
  assert.equal((armedBehind.saved.mergedPrs || {})["story-01-01-a"], undefined, "armed, not merged");

  // Already merged: gh warns and returns early, with or without --auto.
  const merged = { "story-01-01-a": { base: "main", number: 3, head: "c".repeat(40) } };
  for (const extraArgs of [[], ["--auto"]]) {
    const again = fakeMerge(t, baseState({ mergedPrs: merged }), extraArgs);
    assert.equal(again.code, 0, `${JSON.stringify(extraArgs)}: ${again.stderr}`);
    assert.match(again.stderr, /^! Pull request acme\/app#7 was already merged$/m);
    assert.deepEqual(again.saved.mergedPrs, merged, "no second merge recorded");
  }

  const clean = fakeMerge(t, baseState({ openPrs: ["story-01-01-a"] }));
  assert.equal(clean.code, 0, clean.stderr);
  assert.ok(clean.saved.mergedPrs["story-01-01-a"], "a clean open PR merges");
  const second = fakeMerge(t, clean.saved);
  assert.equal(second.code, 0, second.stderr);
  assert.match(second.stderr, /was already merged/, "a second merge of the same PR only warns");
  assert.deepEqual(second.saved.mergedPrs, clean.saved.mergedPrs, "and records no second merge");
});

test("watch and merge reports GitHub refusing a PR that turned DIRTY between its read and the merge", { skip }, (t) => {
  const { sb, res } = watchShip(t, { prChecks: [{ name: "test", bucket: "pass" }], mergeStateSeq: ["CLEAN", "DIRTY"] });
  assert.equal(res.code, 0, res.out);
  assert.equal(sb.prCalls("merge").length, 1, "the merge was tried once");
  assert.match(res.out, /merge failed — X Pull request acme\/app#7 is not mergeable: the merge commit cannot be cleanly created/);
  assert.match(res.out, /The PR is left open/);
  assert.doesNotMatch(res.out, /merged into "main"/);
});
