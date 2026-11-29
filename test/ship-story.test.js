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
  fs.writeFileSync(stateFile, JSON.stringify(state));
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
  sb.env.CODING_FLOW_WATCH_GRACE_MS = "5000";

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
  assert.ok(sb.prCalls("checks").length >= 3, "the checks were polled until green");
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
  assert.equal(sb.prCalls("checks").length, 0);
  assert.doesNotMatch(res.out, /Watch and merge/);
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
function mergedOnGitHub(t, { extraLocalCommit = false } = {}) {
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
  fs.writeFileSync(path.join(sb.dir, "gh-state.json"), JSON.stringify(baseState({ mergedPrs: { "story-01-01-a": { base: "main", number: 9, head } } })));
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

function closedInItsWorktree(t, config) {
  const sb = sandbox(t, baseState(), {
    config: { validation: { commands: ['node -e "process.exit(0)"'] }, ...config },
    index: SIBLINGS_INDEX,
  });
  for (const name of ["story-01-01-a", "story-01-02-b"]) {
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
