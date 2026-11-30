"use strict";

// `ai-flow ship`: from the current branch (typically inside a worktree), pushes
// the branch and opens/updates ONE pull request against the base. One feature =
// one branch = one PR. Idempotent: if the PR already exists, the push is enough
// to update it, we don't recreate anything.
//
// Design choices:
//   - explicit (a command), never a pre-push hook: opening a PR is an outward
//     side effect that has no business in a hook (duplicates, CI failures...).
//   - the logic keys off the BRANCH, not the local layout (worktree or not): a
//     push never carries the layout, only commits.
//   - zero dependencies: shell-out to `git` (required) and `gh` (optional).
//     Without `gh`, we push and print the compare URL to open by hand.

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const { readConfig, shipMode } = require("./config");
const { printablePath } = require("./util");
const { getStorage } = require("./storage");
const { collectHarnessReport } = require("./harness");
const { coverageTier } = require("./coverage");
const { describeMutation } = require("./mutation");
const { describeScope, resolveDiffBase } = require("./diff-base");
const { latestVerifyByStoryDir } = require("./audit");
const { ensureBaseGated } = require("./protect");
const { openDeployTodos, printDeployTodos } = require("./todo");
const { openSiblingsAhead, storyReadiness, dependencyHold, watchAndMerge, mergedPullRequest } = require("./ship-story");

// Idempotent markers: the evidence section is replaced between them, never the
// human text around it. Ship can thus refresh the proof without overwriting the
// PR description.
const EVIDENCE_START = "<!-- coding-flow:evidence:start -->";
const EVIDENCE_END = "<!-- coding-flow:evidence:end -->";
const DEPLOY_START = "<!-- coding-flow:before-deploy:start -->";
const DEPLOY_END = "<!-- coding-flow:before-deploy:end -->";

function log(message) {
  process.stdout.write(`${message}\n`);
}

function fail(message) {
  process.stderr.write(`Error: ${message}\n`);
  process.exit(1);
}

function git(cwd, gitArgs, { allowFail = false } = {}) {
  try {
    const stdout = execFileSync("git", gitArgs, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { code: 0, stdout: stdout || "" };
  } catch (err) {
    const stderr = (err.stderr || err.stdout || err.message || "").toString();
    if (allowFail) {
      return { code: err.status ?? 1, stdout: (err.stdout || "").toString(), stderr };
    }
    fail(`git ${gitArgs.join(" ")} failed: ${stderr.trim()}`);
    return { code: 1, stdout: "", stderr };
  }
}

function gh(ghArgs, cwd, { allowFail = true } = {}) {
  try {
    const stdout = execFileSync("gh", ghArgs, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { code: 0, stdout: stdout || "" };
  } catch (err) {
    const stderr = (err.stderr || err.stdout || err.message || "").toString();
    if (allowFail) {
      return { code: err.status ?? 1, stdout: (err.stdout || "").toString(), stderr };
    }
    fail(`gh ${ghArgs.join(" ")} failed: ${stderr.trim()}`);
    return { code: 1, stdout: "", stderr };
  }
}

function requireRepo(cwd) {
  if (git(cwd, ["--version"], { allowFail: true }).code !== 0) {
    fail("git was not found in PATH.");
  }
  const root = git(cwd, ["rev-parse", "--show-toplevel"], { allowFail: true });
  if (root.code !== 0) {
    fail("this directory is not a git repository.");
  }
  return root.stdout.trim();
}

function currentBranch(root) {
  const res = git(root, ["rev-parse", "--abbrev-ref", "HEAD"], { allowFail: true });
  const branch = res.stdout.trim();
  if (res.code !== 0 || branch === "HEAD") {
    fail("HEAD is detached: check out a branch before you ship.");
  }
  return branch;
}

// Default base: the remote's default branch (origin/HEAD), otherwise main,
// otherwise master.
function defaultBase(root) {
  const sym = git(root, ["symbolic-ref", "refs/remotes/origin/HEAD"], { allowFail: true });
  if (sym.code === 0 && sym.stdout.trim()) {
    return sym.stdout.trim().replace("refs/remotes/origin/", "");
  }
  for (const candidate of ["main", "master"]) {
    if (git(root, ["show-ref", "--verify", "--quiet", `refs/heads/${candidate}`], { allowFail: true }).code === 0) {
      return candidate;
    }
  }
  return "main";
}

function localRefExists(root, ref) {
  return git(root, ["rev-parse", "--verify", "--quiet", ref], { allowFail: true }).code === 0;
}

function isGitHubRemote(url) {
  return /github\.com/i.test(url);
}

// Normalizes a git remote URL into a GitHub web URL (without .git).
function remoteToHttps(url) {
  let clean = url.trim().replace(/\.git$/, "");
  const sshMatch = clean.match(/^git@github\.com:(.+)$/i);
  if (sshMatch) {
    return `https://github.com/${sshMatch[1]}`;
  }
  clean = clean.replace(/^ssh:\/\/git@github\.com\//i, "https://github.com/");
  return clean;
}

function ghAvailable() {
  return (() => {
    try {
      execFileSync("gh", ["--version"], { stdio: ["ignore", "pipe", "pipe"] });
      return true;
    } catch {
      return false;
    }
  })();
}

// Latest `harness verify` evidence in the repo, best-effort. Absent/unreadable → null.
function latestVerifyEvidence(root) {
  const runsDir = path.join(root, ".coding-flow", "runs");

  if (!fs.existsSync(runsDir)) {
    return null;
  }

  const files = fs
    .readdirSync(runsDir)
    .filter((name) => name.endsWith("-verify.json"))
    .sort();

  if (files.length === 0) {
    return null;
  }

  try {
    return JSON.parse(fs.readFileSync(path.join(runsDir, files[files.length - 1]), "utf8"));
  } catch {
    return null;
  }
}

// The Result line, and why a run whose every command passed still did not prove
// anything: "FAILED" would send a reader hunting for a broken test that does not
// exist, when the run contradicts itself or the declared claim does not hold.
function resultLines(evidence) {
  const source = evidence.commandSource || "n/a";
  const count = evidence.commandsFound != null ? evidence.commandsFound : (evidence.results || []).length;
  const contraryBlocked = evidence.commandsOk && !evidence.ok && evidence.contrary && !evidence.contrary.ok;
  const claimBlocked = evidence.commandsOk && !evidence.ok && evidence.claim && !evidence.claim.ok;
  const verdict = evidence.ok ? "✅ passed" : contraryBlocked || claimBlocked ? "❌ NOT PROVEN" : "❌ FAILED";
  const lines = [`**Result:** ${verdict} — ${count} command(s), source: \`${source}\``];

  if (evidence.ok && evidence.claim && evidence.claim.ok) {
    lines.push(`**Claim held (${evidence.claim.kind}):** ${evidence.claim.unchangedTestFiles} test file(s) from the base untouched`);
  }

  if (claimBlocked) {
    for (const failure of evidence.claim.failures.slice(0, 5)) {
      lines.push(`**Claim not held (${evidence.claim.kind}):** ${failure.detail}`);
    }
  }

  if (contraryBlocked) {
    for (const failure of evidence.contrary.failures) {
      lines.push(`**Contrary signal:** ${failure.detail}`);
    }
  }

  return lines;
}

// Builds the markdown evidence section (between markers) from the verify JSON.
// One row per command, fixers labelled, then what the fixers rewrote (19-05).
// A `|` ends a Markdown table cell, even inside a code span: escaped.
const tableCell = (text) => printablePath(String(text)).replace(/\|/g, "\\|");

function resultTable(evidence) {
  const lines = [];
  const results = Array.isArray(evidence.results) ? evidence.results : [];
  if (results.length > 0) {
    lines.push("| Command | Result | Duration |", "| --- | --- | --- |");
    for (const item of results) {
      // A scanner that did not run is never a ✅, whatever its `ok` under the mode.
      const status = item.outcome === "not-examined"
        ? `⚠️ not examined (${item.notExamined})`
        : item.ok ? "✅ exit 0" : item.timedOut ? "⏱ timeout" : item.toolError ? `❌ ${item.toolError}` : `❌ exit ${item.exitCode}`;
      const replay = item.cache === "full" || item.cache === "partial" ? " (replayed from cache)" : "";
      const kind = item.kind === "fix" ? "fix: " : "";
      lines.push(`| ${kind}\`${tableCell(item.command)}\` | ${tableCell(status)}${replay} | ${item.durationMs}ms |`);
    }
    lines.push("");
  }

  for (const [field, label] of [["fixedFiles", "Fixed by the fixers"], ["reformatted", "Reformatted by the fixers, same value"], ["guardLogs", "Written by the guard during the fixers"]]) {
    if (Array.isArray(evidence[field]) && evidence[field].length > 0) {
      lines.push(`**${label}:** ${evidence[field].map((file) => `\`${tableCell(file)}\``).join(", ")}`, "");
    }
  }

  return lines;
}

function buildEvidenceBlock(evidence) {
  const lines = [EVIDENCE_START, "### 🔬 Coding Flow — verify evidence", ""];

  lines.push(...resultLines(evidence));

  const git = evidence.provenance && evidence.provenance.git;
  if (git) {
    const author = git.author && git.author.name ? git.author.name : "unknown";
    const dirty = git.dirty ? " (dirty tree)" : "";
    lines.push(`**Commit:** \`${git.shortCommit || git.commit}\`${dirty} · **Author:** ${author}`);
  }
  if (evidence.story) {
    lines.push(`**Story:** \`${evidence.story}\``);
  }
  const env = evidence.environment;
  if (env) {
    const lock = env.lockfile ? ` · lock \`${env.lockfile.name}@${(env.lockfile.sha256 || "").slice(0, 7)}\`` : "";
    lines.push(`**Toolchain:** ${env.node} · ${env.platform}/${env.arch}${lock}`);
  }
  lines.push(`**When:** ${evidence.generatedAt || "n/a"}`);

  // The coverage claim travels with the proof. An exemption especially: it is a
  // human decision to ship a risky change without a test, and the place it has to
  // be readable is the PR, in front of the reviewer, not only in a JSON file.
  //
  // The tier is named here for the same reason it is named in the terminal: a
  // green tick next to "1 test file(s) changed with this story" told a reviewer
  // the change was covered, when all anyone knew was that a test file had moved.
  const coverage = evidence.coverage;
  if (coverage && coverage.required !== false) {
    const tier = coverage.tier || coverageTier(coverage);
    const reason = coverage.reason || "";

    if (coverage.floor) {
      lines.push(`**Coverage:** ❌ not proven — reached ${tier}, ${coverage.floor.required} required — ${reason}`);
    } else if (tier === "exempted") {
      lines.push(`**Coverage:** ⚠️ exempted — ${(coverage.exemption || reason).split(/\r?\n/)[0]}`);
    } else if (tier === "verified") {
      lines.push(`**Coverage:** ✅ verified — ${reason}`);
    } else if (tier === "evidence") {
      lines.push(`**Coverage:** 🟡 evidence — ${reason}; no report measured this change`);
    } else if (tier === "missing") {
      lines.push(`**Coverage:** ❌ not proven — ${reason}`);
    }
  }

  const scopeLine = describeScope(
    evidence.diffBase,
    coverage && coverage.required !== false && Array.isArray(coverage.changedFiles) ? coverage.changedFiles.length : null,
  );
  if (scopeLine) {
    lines.push(`**${scopeLine.replace(/^Scope: /, "Scope:** ")}`);
  }

  const mutationLine = describeMutation(evidence.mutation);
  if (mutationLine) {
    lines.push(`**Mutation:** ${mutationLine}`);
  }

  lines.push("");

  lines.push(...resultTable(evidence));

  lines.push("_Generated by `ai-flow ship` from `.coding-flow/runs`._", EVIDENCE_END);
  return lines.join("\n");
}

// Inserts or replaces the evidence section in a PR body, without touching the rest.
function upsertEvidenceBlock(body, block) {
  const current = body || "";
  const startIndex = current.indexOf(EVIDENCE_START);
  const endIndex = current.indexOf(EVIDENCE_END);

  if (startIndex !== -1 && endIndex !== -1 && endIndex > startIndex) {
    const before = current.slice(0, startIndex);
    const after = current.slice(endIndex + EVIDENCE_END.length);
    return `${before}${block}${after}`;
  }

  return current.trim() ? `${current.trim()}\n\n${block}\n` : `${block}\n`;
}

// story-26-07: the open `before: deploy` items of the stories in the branch, as
// a PR body section. Null when there are none: the section is then absent.
function buildDeployBlock(entries) {
  if (entries.length === 0) {
    return null;
  }

  const lines = [DEPLOY_START, "### Before you deploy", ""];

  for (const entry of entries) {
    lines.push(`- [ ] ${entry.text} (\`${entry.story || entry.epic}\`, id \`${entry.id}\`)`);
  }

  lines.push("", "_Listed by `ai-flow ship` from the stories' `## Human to-do` sections; tick them there (`ai-flow todo done <id>`)._", DEPLOY_END);
  return lines.join("\n");
}

// Puts the section in the body, replaces it, or removes it (block null); the
// human text around it is never touched.
function upsertDeployBlock(body, block) {
  const current = body || "";
  const startIndex = current.indexOf(DEPLOY_START);
  const endIndex = current.indexOf(DEPLOY_END);

  if (startIndex !== -1 && endIndex !== -1 && endIndex > startIndex) {
    const before = current.slice(0, startIndex);
    const after = current.slice(endIndex + DEPLOY_END.length);
    if (block) {
      return `${before}${block}${after}`;
    }

    const rest = `${before.trimEnd()}\n\n${after.trimStart()}`.trim();
    return rest ? `${rest}\n` : "";
  }

  if (!block) {
    return current;
  }

  return current.trim() ? `${current.trim()}\n\n${block}\n` : `${block}\n`;
}

// The story dirs this branch carries: the story named after the branch, and
// every story whose files the branch changed since the base.
function storiesInBranch(root, config, branch, baseRef) {
  const dirs = new Set();
  const own = findStoryAndEpic(root, config, branch);

  if (own) {
    dirs.add(own.story.path);
  }

  const changed = git(root, ["diff", "--name-only", `${baseRef}...HEAD`], { allowFail: true });
  const files = changed.code === 0 ? changed.stdout.split(/\r?\n/).filter(Boolean) : [];

  try {
    for (const epic of getStorage(root, config).listEpics()) {
      for (const story of epic.stories) {
        if (files.some((file) => file.startsWith(`${story.path}/`))) {
          dirs.add(story.path);
        }
      }
    }
  } catch {
    // best effort, like findStoryAndEpic: never block ship on a storage read.
  }

  return [...dirs];
}

function deployTodosOf(root, config, branch, baseRef) {
  try {
    return openDeployTodos(root, storiesInBranch(root, config, branch, baseRef));
  } catch {
    return [];
  }
}

// Writes the Before you deploy section into the PR body, or takes it out.
function syncDeployIntoPr(root, branch, block) {
  const view = gh(["pr", "view", branch, "--json", "body"], root);

  if (view.code !== 0) {
    return false;
  }

  let body = "";
  try {
    body = JSON.parse(view.stdout).body || "";
  } catch {
    return false;
  }

  const next = upsertDeployBlock(body, block);
  return next === body || gh(["pr", "edit", branch, "--body", next], root).code === 0;
}

// Attaches/refreshes the verify proof in the PR body (idempotent), then the
// Before you deploy section — which never blocks: a to-do is not a failure, it
// only must not pass unseen.
function attachToPr(root, branch, { includeEvidence, evidence, deployTodos }) {
  if (includeEvidence && !evidence) {
    log("Note: no verify evidence — run `ai-flow verify --story <dir>` before you ship to attach the proof.");
  } else if (includeEvidence && syncEvidenceIntoPr(root, branch, buildEvidenceBlock(evidence))) {
    log(`Verify evidence (${evidence.ok ? "passed" : "FAILED"}) attached to the PR body.`);
  }

  if (syncDeployIntoPr(root, branch, buildDeployBlock(deployTodos)) && deployTodos.length > 0) {
    log(`Before you deploy: ${deployTodos.length} item(s) listed in the PR body.`);
  }
}

// Refreshes the evidence section in the PR body (gh required).
function syncEvidenceIntoPr(root, branch, block) {
  const view = gh(["pr", "view", branch, "--json", "body"], root);
  let body = "";

  if (view.code === 0) {
    try {
      body = JSON.parse(view.stdout).body || "";
    } catch {
      body = "";
    }
  }

  const next = upsertEvidenceBlock(body, block);
  const edit = gh(["pr", "edit", branch, "--body", next], root);
  return edit.code === 0;
}

// Finds the story named after this branch (worktrees are named after their
// story dir, see `worktree add --story`) and the epic it belongs to. Best
// effort: a branch with no matching story (custom name, no epics/ at all)
// simply isn't linked to one.
function findStoryAndEpic(root, config, branch) {
  try {
    for (const epic of getStorage(root, config).listEpics()) {
      const story = epic.stories.find((s) => s.name === branch);
      if (story) {
        return { epic, story };
      }
    }
  } catch {
    // best-effort only — never block ship on a storage read failure.
  }
  return null;
}

// A generic-but-meaningful commit message: the story title when the branch is
// linked to one, the branch name otherwise.
function autoCommitMessage(root, config, branch) {
  const found = findStoryAndEpic(root, config, branch);
  return `chore(ship): ${found ? found.story.title : branch}`;
}

// Dirty entries as `git status` sees them, one per file (untracked directories
// expanded). A rename is ONE entry carrying both sides, scoped as a unit.
function dirtyEntries(root) {
  const out = git(root, ["status", "--porcelain", "-z", "--untracked-files=all"], { allowFail: true }).stdout;
  const tokens = out.split("\0").filter(Boolean);
  const entries = [];

  for (let i = 0; i < tokens.length; i += 1) {
    const code = tokens[i].slice(0, 2);
    const entry = { code, path: tokens[i].slice(3), paths: [tokens[i].slice(3)] };
    if (/[RC]/.test(code)) {
      i += 1;
      entry.paths.push(tokens[i]);
    }
    entries.push(entry);
  }

  return entries;
}

// A linked worktree is isolated by construction: nothing in it belongs to
// another piece of work.
function inLinkedWorktree(root) {
  const dir = git(root, ["rev-parse", "--path-format=absolute", "--git-dir"], { allowFail: true }).stdout.trim();
  const common = git(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"], { allowFail: true }).stdout.trim();
  return Boolean(dir && common && path.resolve(dir) !== path.resolve(common));
}

// Whether a run file under .coding-flow/runs/ was produced for this story.
function runBelongsToStory(root, file, storyPath) {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));
    const story = typeof data.story === "string" ? data.story.replace(/\\/g, "/").replace(/\/+$/, "") : "";
    return story !== "" && (story === storyPath || storyPath.endsWith(`/${story}`));
  } catch {
    return false;
  }
}

// What the automatic commit takes: the story's directory, files the branch has
// already touched since its base, new files next to those, and the run files
// produced for the story. Everything else is left out and listed.
function planStaging(root, config, branch, { all }) {
  const entries = dirtyEntries(root);
  const paths = [...new Set(entries.flatMap((entry) => entry.paths))];
  const everything = (reason) => ({ include: paths, exclude: [], entries, scoped: false, reason });

  if (paths.length === 0) return everything(null);
  if (all) return everything("--all");
  if (inLinkedWorktree(root)) return everything("story worktree");

  const found = findStoryAndEpic(root, config, branch);
  if (!found) {
    return { ...everything("no story linked"), warning: "no story is linked to this branch, cannot compute its scope — committing the whole dirty tree." };
  }

  let base = null;
  let refused = "";
  try {
    base = resolveDiffBase(root, { story: found.story.path });
  } catch (error) {
    refused = ` (${error.message})`;
  }
  if (!base || !base.mergeBase) {
    return { ...everything("no base"), warning: `no base to measure the story's scope from${refused} — committing the whole dirty tree.` };
  }

  const touched = git(root, ["diff", "--name-only", "--no-renames", "-z", `${base.mergeBase}..HEAD`], { allowFail: true })
    .stdout.split("\0")
    .filter(Boolean);
  const touchedSet = new Set(touched);
  // A file at the repo root says nothing about its siblings: "." is not a scope.
  const touchedDirs = new Set(touched.map((file) => path.posix.dirname(file)).filter((dir) => dir !== "."));
  const storyDir = `${found.story.path.replace(/\/+$/, "")}/`;
  const include = [];
  const exclude = [];
  const keptEntries = [];

  for (const entry of entries) {
    const inScope = entry.paths.some(
      (file) =>
        file.startsWith(storyDir) ||
        touchedSet.has(file) ||
        (entry.code === "??" && touchedDirs.has(path.posix.dirname(file))) ||
        (file.startsWith(".coding-flow/runs/") && runBelongsToStory(root, file, found.story.path)),
    );
    if (inScope) {
      include.push(...entry.paths);
      keptEntries.push(entry);
    } else {
      exclude.push(...entry.paths);
    }
  }

  return { include, exclude, entries: keptEntries, scoped: true, reason: null };
}

// git refuses `commit --only` while a merge or cherry-pick is unfinished.
function operationInProgress(root) {
  const dir = git(root, ["rev-parse", "--path-format=absolute", "--git-dir"], { allowFail: true }).stdout.trim();
  return Boolean(dir) && ["MERGE_HEAD", "CHERRY_PICK_HEAD"].some((name) => fs.existsSync(path.join(dir, name)));
}

// Literal pathspecs: a file named `*.ts` must not capture its siblings. Only
// entries with a working-tree change need an add — a deletion or rename already
// in the index has nothing to match (and would make `git add` fail).
function addEntries(root, entries) {
  const paths = entries.filter((entry) => entry.code[1] !== " ").map((entry) => entry.path);
  for (let i = 0; i < paths.length; i += 200) {
    git(root, ["--literal-pathspecs", "add", "-A", "--", ...paths.slice(i, i + 200)]);
  }
}

// Commits what sits dirty in the tree before ship pushes it, so "ship" is
// really the last step of a story instead of requiring a manual commit first.
// Only the story's own changes by default (see planStaging); `--all` takes the
// lot. Gated by the secret/sensitive-file scan of exactly the files being
// committed: an automatic commit must never be the thing that leaks a
// credential a human would have caught in review — and a secret in a file
// that stays out of the commit is not this commit's business.
function autoCommitDirtyTree(root, config, branch, { dryRun, all = false }) {
  const plan = planStaging(root, config, branch, { all });
  const dirty = plan.include.length + plan.exclude.length > 0;

  if (!dirty) {
    return { committed: false, dirty: false };
  }

  const message = autoCommitMessage(root, config, branch);
  const leftOut = plan.exclude;

  if (dryRun) {
    return { committed: false, dirty: true, message, include: plan.include, exclude: leftOut, warning: plan.warning };
  }

  if (plan.warning) log(`Warning: ${plan.warning}`);

  if (plan.include.length === 0) {
    log(`Nothing in this story's scope to commit.${listLeftOut(leftOut)}`);
    return { committed: false, dirty: false, exclude: leftOut };
  }

  const present = plan.include
    .map((file) => path.join(root, file))
    .filter((file) => {
      try {
        return fs.statSync(file).isFile();
      } catch {
        return false;
      }
    });
  const report = collectHarnessReport({ quick: true, files: present });
  if (!report.ok) {
    fail(
      "dirty working tree, but the secret/sensitive-file check found issues — not committing.\n" +
        "  Run `ai-flow harness check` for details, fix them, then ship again (or commit by hand and re-run).",
    );
  }

  if (plan.scoped && operationInProgress(root)) {
    fail(
      "a merge or cherry-pick is in progress, so ship cannot commit only the story's files (git refuses a partial commit).\n" +
        "Finish it first, or re-run with --all to commit the whole tree.",
    );
  }

  addEntries(root, plan.entries);
  if (plan.scoped) {
    // --only: files staged beforehand by hand and left out stay out.
    git(root, ["--literal-pathspecs", "commit", "-m", message, "--only", "--", ...plan.include]);
  } else {
    git(root, ["commit", "-m", message]);
  }
  log(`Committed: ${message}`);
  if (leftOut.length > 0) log(listLeftOut(leftOut).trim());
  return { committed: true, dirty: false, message, exclude: leftOut };
}

function listLeftOut(files) {
  if (files.length === 0) return "";
  return ` Left out of the commit (not in this story's scope): ${files.join(", ")}.  Re-run with --all to include them.`;
}

// Whether every story of the branch's epic is proof-backed, so the PR is safe to
// auto-merge. Not linked to a known story → never eligible.
//
// Deliberately reads captured verify evidence directly, NOT `story.status`: an
// explicit `## Status: done` in a story file wins over the machine signal
// everywhere else in the tool (`inferStoryStatus`), by design — a human override
// must stick. But that same shortcut lets an agent (or a human) claim "done" in
// prose without ever having run anything real. Auto-merge is the one decision
// that puts a PR into the base branch on its own, so it is the one place a
// written label is not enough — every story must have an actual captured green
// verify, or auto-merge stays off.
function epicCompleteness(root, config, branch) {
  const found = findStoryAndEpic(root, config, branch);
  if (!found) {
    return { eligible: false, reason: "branch is not linked to a known story" };
  }

  const { epic } = found;
  const verifyByDir = latestVerifyByStoryDir(root);
  const unproven = epic.stories.filter((s) => {
    const entry = verifyByDir.get(s.path);
    return !entry || entry.ok !== true;
  });

  if (unproven.length > 0) {
    return {
      eligible: false,
      epicName: epic.name,
      reason:
        `epic "${epic.name}" has ${unproven.length}/${epic.stories.length} stor${unproven.length === 1 ? "y" : "ies"} ` +
        `with no captured green verify (a written "done" is not proof): ${unproven.map((s) => s.name).join(", ")}`,
    };
  }

  return { eligible: true, epicName: epic.name, epic };
}

// `openSiblingsAhead` (the merge order within an epic) lives in ship-story.js
// with the story mode's own order; still exported from here.
function prIsOpen(root, branchName) {
  const view = gh(["pr", "view", branchName, "--json", "state"], root);
  if (view.code !== 0) {
    return false;
  }
  try {
    return JSON.parse(view.stdout).state === "OPEN";
  } catch {
    return false;
  }
}

// The mode auto-merge runs in, or false (story 29-09). `--auto-merge` keeps a
// configured "story" mode and otherwise means "epic", what it meant before;
// `--no-auto-merge` turns it off; no flag follows the `ship` setting.
function autoMergeMode(config, flag) {
  const mode = shipMode(config);
  if (flag === false) return false;
  if (flag === true) return mode === "story" ? "story" : "epic";
  return mode === "manual" ? false : mode;
}

// Whether the PR may be armed in this mode: `{ ready, done }` or `{ message }`.
// "epic": every story of the epic proven, no earlier sibling's PR still open.
// "story": this story proven, every story it depends on shipped (merged, or
// done on the base) — fails closed on anything unread.
function mergeReadiness(root, config, branch, mode, base) {
  if (mode === "story") {
    const found = findStoryAndEpic(root, config, branch);
    return storyReadiness(root, found, (name) => dependencyHold(root, base, found.epic, name));
  }
  const isOpen = (name) => prIsOpen(root, name);

  const completeness = epicCompleteness(root, config, branch);
  if (!completeness.eligible) {
    return { ready: false, message: `Auto-merge: ${completeness.reason} — skipped.` };
  }
  const blockers = openSiblingsAhead(completeness.epic, branch, isOpen);
  if (blockers.length > 0) {
    return {
      ready: false,
      message:
        `Auto-merge: waiting for earlier ${blockers.length === 1 ? "story" : "stories"} in epic ` +
        `"${completeness.epicName}" to merge first: ${blockers.join(", ")} — skipped.`,
    };
  }
  return { ready: true, done: `epic "${completeness.epicName}" complete` };
}

function prConflicts(root, branch) {
  const view = gh(["pr", "view", branch, "--json", "mergeable"], root);
  if (view.code !== 0) return false;
  try {
    return JSON.parse(view.stdout).mergeable === "CONFLICTING";
  } catch {
    return false;
  }
}

// Merges the PR on its own once it is ready (see `mergeReadiness`) — via
// GitHub's native auto-merge (`--auto`), armed only on a base with required
// checks, so they really gate the actual merge. Never attempted on a
// conflicting PR: conflicts are a human's call, not something ship resolves
// for you. In "story" mode, a base that cannot be gated falls back to watching
// the PR's own checks and merging when every one is green (story 29-09).
function maybeAutoMerge(root, config, branch, targetBase, { autoMerge, mergeMethod }) {
  if (!autoMerge) {
    return;
  }

  const readiness = mergeReadiness(root, config, branch, autoMerge, targetBase);
  if (!readiness.ready) {
    log(readiness.message);
    return;
  }
  if (prConflicts(root, branch)) {
    log(`Auto-merge: PR conflicts with "${targetBase}" — resolve them, then ship again.`);
    return;
  }

  // Story 29-08: `--auto` waits only on REQUIRED checks. On a base with none,
  // GitHub merges at once, CI or not — so the base is protected first when it
  // can be, and auto-merge stays off when it cannot.
  const gate = ensureBaseGated(root, targetBase, { protectBranches: config.protectBranches !== false });
  if (gate.protected) {
    log(`Branch protection: ${gate.protected}`);
  }
  if (!gate.gated) {
    const watch = autoMerge === "story" && !gate.unread;
    const why = gate.why || `"${targetBase}" has no required status checks, so GitHub would merge at once (${gate.reason})`;
    log(`Auto-merge: not armed — ${why}.${gate.next && !watch ? ` Next: ${gate.next}.` : ""}${gate.manual || watch ? "" : " Merge the PR once its checks pass."}`);
    if (watch) {
      const head = git(root, ["rev-parse", "HEAD"], { allowFail: true }).stdout.trim() || null;
      watchAndMerge(root, branch, targetBase, { log, mergeMethod, head });
    }
    return;
  }

  const merge = gh(["pr", "merge", branch, `--${mergeMethod}`, "--auto", "--delete-branch"], root);
  if (merge.code === 0) {
    log(
      `Auto-merge: ${readiness.done} — merge into "${targetBase}" enabled ` +
        "(GitHub merges it once required checks pass).",
    );
  } else {
    log(`Auto-merge: could not enable — ${merge.stderr.trim() || "unknown gh error"}. Merge the PR manually.`);
  }
}

// Dry run: what the merge would do, and the protection the real run may write
// first (story 29-08: auto-merge is armed only on a base with required checks).
// Said only when the real run would write one: GitHub is read, nothing sent.
function logDryRunMerge(root, autoMergeEnabled, config, targetBase) {
  if (!autoMergeEnabled) {
    log("  merge  : auto-merge off");
    return;
  }
  log(
    autoMergeEnabled === "story"
      ? "  merge  : auto-merge on (ship: story) — armed once this story is proven, every story it depends on has shipped (done on origin/<base>, or its PR merged — anything unread holds it), and the PR is conflict-free; a base that cannot be protected is watched and merged only when every check is green"
      : "  merge  : auto-merge on — merged once the epic is fully done and the PR is conflict-free",
  );
  if (config.protectBranches !== false && ensureBaseGated(root, targetBase, { dryRun: true }).wouldProtect) {
    log(`  protect : the real run may first write a branch protection on "${targetBase}" (when it has no required checks) — \`ai-flow protect --dry-run\` shows it`);
  }
}

// What `ship --dry-run` would do, said without pushing or writing anything.
function logDryRun(root, { branch, targetBase, draft, commit, commitResult, dirty, github, canPr, includeEvidence, evidence, deployTodos, autoMergeEnabled, config }) {
  log("Dry run — nothing is pushed.");
  log(`  branch : ${branch}`);
  log(`  base   : ${targetBase}`);
  if (commitResult.dirty && commit && commitResult.include.length === 0) {
    log(`  commit : nothing in this story's scope to commit`);
    log(`  exclude: ${commitResult.exclude.join(", ")}  (--all to include)`);
  } else if (commitResult.dirty && commit) {
    if (commitResult.warning) log(`  warning: ${commitResult.warning}`);
    log(`  commit : would commit as "${commitResult.message}"`);
    log(`  include: ${commitResult.include.length ? commitResult.include.join(", ") : "(nothing)"}`);
    if (commitResult.exclude.length > 0) {
      log(`  exclude: ${commitResult.exclude.join(", ")}  (not in this story's scope; --all to include)`);
    }
  } else if (dirty) {
    log("  note   : dirty working tree (uncommitted changes will not be pushed; --no-commit).");
  }
  log(`  push   : git push -u origin ${branch}`);
  if (canPr) {
    log(`  PR     : ${draft ? "draft " : ""}${targetBase} <- ${branch} (created if absent, otherwise updated)`);
    logDryRunMerge(root, autoMergeEnabled, config, targetBase);
  } else if (github) {
    log("  PR     : gh absent — the compare URL will be printed.");
  } else {
    log("  PR     : non-GitHub remote — PR not managed, push only.");
  }
  if (includeEvidence && canPr) {
    if (evidence) {
      log(`  evidence: latest verify (${evidence.ok ? "passed" : "FAILED"}) will be attached to the PR body.`);
    } else {
      log("  evidence: none (run `ai-flow verify --story <dir>` before you ship to attach the proof).");
    }
  }
  printDeployTodos(deployTodos, (line) => log(`  ${line}`));
}

// Story 29-09: under `ship: "story"`, a branch whose PR GitHub already merged
// is not shipped again — nothing pushed, armed or watched; `land` is next. A PR
// gh cannot read is left to the steps below, which report it.
function stopsOnMergedPr(root, config, branch, remoteUrl) {
  if (shipMode(config) !== "story" || !isGitHubRemote(remoteUrl) || !ghAvailable()) return false;
  const { merged } = mergedPullRequest(root, branch);
  if (!merged) return false;
  log(
    `PR #${merged.number} of "${branch}" was already merged into "${merged.base}" on GitHub — nothing pushed, armed or watched. ` +
      `Next: \`ai-flow worktree land ${branch}\` from a checkout of "${merged.base}" (fast-forward, no second merge).`,
  );
  return true;
}

function ship({
  base = null,
  draft = false,
  title = null,
  web = false,
  dryRun = false,
  includeEvidence = true,
  commit = true,
  all = false,
  autoMerge = null,
  mergeMethod = "merge",
  cwd,
}) {
  const root = requireRepo(cwd);
  const branch = currentBranch(root);
  const targetBase = base || defaultBase(root);

  if (branch === targetBase) {
    fail(`you are on the base "${targetBase}". Check out a feature branch before you ship.`);
  }

  const config = readConfig(root);
  const autoMergeEnabled = autoMergeMode(config, autoMerge);

  const originUrl = git(root, ["remote", "get-url", "origin"], { allowFail: true });
  if (originUrl.code !== 0) {
    fail("no 'origin' remote. Add it with: git remote add origin <url>.");
  }
  const remoteUrl = originUrl.stdout.trim();
  if (stopsOnMergedPr(root, config, branch, remoteUrl)) return;

  const commitResult = commit ? autoCommitDirtyTree(root, config, branch, { dryRun, all }) : { committed: false, dirty: false };

  // Commits to ship: above the base (local if present, otherwise origin).
  const baseRef = localRefExists(root, targetBase)
    ? targetBase
    : localRefExists(root, `origin/${targetBase}`)
      ? `origin/${targetBase}`
      : targetBase;
  const ahead = git(root, ["rev-list", "--count", `${baseRef}..HEAD`], { allowFail: true });
  if (ahead.code === 0 && ahead.stdout.trim() === "0" && !commitResult.dirty) {
    fail(`no commits to ship: "${branch}" has nothing above "${targetBase}".`);
  }

  const dirty = git(root, ["status", "--porcelain"], { allowFail: true }).stdout.trim().length > 0;
  const deployTodos = deployTodosOf(root, config, branch, baseRef);
  const github = isGitHubRemote(remoteUrl);
  const canPr = github && ghAvailable();
  const evidence = includeEvidence ? latestVerifyEvidence(root) : null;

  if (dryRun) {
    logDryRun(root, { branch, targetBase, draft, commit, commitResult, dirty, github, canPr, includeEvidence, evidence, deployTodos, autoMergeEnabled, config });
    return;
  }

  if (dirty) {
    log("Note: dirty working tree — only commits are pushed, not the uncommitted changes (--no-commit).");
  }

  const push = git(root, ["push", "-u", "origin", branch], { allowFail: true });
  if (push.code !== 0) {
    fail(`push failed: ${push.stderr.trim()}`);
  }
  log(`Pushed: origin/${branch}`);
  printDeployTodos(deployTodos);

  if (!github) {
    log("Non-GitHub remote: branch pushed, PR not managed.");
    return;
  }

  if (!canPr) {
    const compare = `${remoteToHttps(remoteUrl)}/compare/${targetBase}...${branch}?expand=1`;
    log("gh CLI absent: open the PR here:");
    log(`  ${compare}`);
    return;
  }

  // gh present: existing PR? (idempotent — the push already updated it)
  const existing = gh(["pr", "view", branch, "--json", "url,state"], root);
  if (existing.code === 0) {
    let url = "";
    try {
      url = JSON.parse(existing.stdout).url || "";
    } catch {
      url = "";
    }
    log(`PR already open (updated by the push)${url ? `: ${url}` : "."}`);
    attachToPr(root, branch, { includeEvidence, evidence, deployTodos });
    maybeAutoMerge(root, config, branch, targetBase, { autoMerge: autoMergeEnabled, mergeMethod });
    if (web && url) {
      gh(["pr", "view", branch, "--web"], root);
    }
    return;
  }

  // PR creation.
  const createArgs = ["pr", "create", "--base", targetBase, "--head", branch];
  if (title) {
    createArgs.push("--title", title, "--body", "");
  } else {
    createArgs.push("--fill");
  }
  if (draft) {
    createArgs.push("--draft");
  }
  const created = gh(createArgs, root);
  if (created.code !== 0) {
    fail(`PR creation failed: ${created.stderr.trim()}`);
  }
  const url = created.stdout.trim().split(/\s+/).find((token) => token.startsWith("http")) || created.stdout.trim();
  log(`PR ${draft ? "(draft) " : ""}created: ${url}`);
  attachToPr(root, branch, { includeEvidence, evidence, deployTodos });
  if (!draft) {
    maybeAutoMerge(root, config, branch, targetBase, { autoMerge: autoMergeEnabled, mergeMethod });
  }
  if (web && url) {
    gh(["pr", "view", branch, "--web"], root);
  }
}

const MERGE_METHODS = new Set(["merge", "squash", "rebase"]);

function shipCommand({ getFlagValue, flags, cwd }) {
  const mergeMethod = getFlagValue("--merge-method", "merge");
  if (!MERGE_METHODS.has(mergeMethod)) {
    fail(`--merge-method must be one of: ${[...MERGE_METHODS].join(", ")} (got "${mergeMethod}").`);
  }

  ship({
    base: getFlagValue("--base", null),
    title: getFlagValue("--title", null),
    draft: flags.has("--draft"),
    web: flags.has("--web"),
    dryRun: flags.has("--dry-run"),
    includeEvidence: !flags.has("--no-evidence"),
    commit: !flags.has("--no-commit"),
    all: flags.has("--all"),
    autoMerge: flags.has("--auto-merge") ? true : flags.has("--no-auto-merge") ? false : null,
    mergeMethod,
    cwd,
  });
}

module.exports = {
  shipCommand,
  buildEvidenceBlock,
  upsertEvidenceBlock,
  buildDeployBlock,
  upsertDeployBlock,
  latestVerifyEvidence,
  epicCompleteness,
  openSiblingsAhead,
};
