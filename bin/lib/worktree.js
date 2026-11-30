"use strict";

// Optional Git worktree support for parallel work.
//
// Subcommands, all non-destructive by default:
//   ai-flow worktree add <name> [--from <ref>] [--deps install|link|skip] [--dry-run]
//   ai-flow worktree list
//   ai-flow worktree remove <name> [--force] [--dry-run]
//   ai-flow worktree lock --story <dir>
//   ai-flow worktree unlock [--story <dir>] [--force]
//   ai-flow worktree land <name>|--story <dir>
//
// Project constraints: zero dependencies (only Node's built-in modules and the
// `git` binary), Node >= 18. We shell out to git rather than reimplementing its
// plumbing; git is a prerequisite anyway.

const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const { hasStoryContent } = require("./story");
const { readJson, writeJson, canonicalPath, relativePath, samePath, writeTimestampedEvidence } = require("./util");
const { readConfig, shipMode } = require("./config");
const { baseBranchNames } = require("./diff-base");
const { getStorage } = require("./storage");
const {
  latestVerifyByStoryDir,
  latestLandByStoryDir,
  collectAll,
  isStale,
  scanRunFiles,
  unreadableRunsOf,
  unreadableRunReason,
} = require("./audit");
const { currentTreeToken } = require("./identity");
const { policyFingerprint } = require("./policy-fingerprint");
const { verifyStoryOnce, writeVerifyEvidence, printVerify, resolveValidationCommands } = require("./harness");
const { commandTimeoutDefault } = require("./validation-run");
// Leaf modules only (neither requires this file) — safe from here without
// creating a cycle with worktree-plan.js, which itself requires this file
// for `worktreeAdd`. See placement-store.js's own header.
const { parseBackbone, labelForDir } = require("./backbone");
const { clearChainPlacement, gitCommonDir, withFileLock } = require("./placement-store");
const { herdrReconcilePending, herdrOpenWorktree, herdrCloseWorktree, herdrCloseGone } = require("./herdr");
const { stopRecordedServers, stopLine, liveServerCount, RECORD_FILE } = require("./serve");
// Optional, like Herdr: off and silent unless a vault is provided (vault.js).
const { recordLand: recordVaultLand } = require("./vault");
const { landPayload } = require("./vault-land");
const { landGate } = require("./ship-story");

function log(message) {
  process.stdout.write(`${message}\n`);
}

function fail(message) {
  process.stderr.write(`Error: ${message}\n`);
  process.exit(1);
}

// Run git in `cwd`. By default captures stdout/stderr and fails cleanly.
// allowFail: returns { code, stdout, stderr } without exiting.
// inherit: lets git write directly to the terminal (installs, progress).
function git(cwd, gitArgs, { allowFail = false, inherit = false } = {}) {
  try {
    const stdout = execFileSync("git", gitArgs, {
      cwd,
      encoding: "utf8",
      stdio: inherit ? "inherit" : ["ignore", "pipe", "pipe"],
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

// git present + we are actually inside a repository. Returns the working tree root.
function requireRepo(cwd) {
  if (git(cwd, ["--version"], { allowFail: true }).code !== 0) {
    fail("git was not found in PATH.");
  }
  const root = git(cwd, ["rev-parse", "--show-toplevel"], { allowFail: true });
  if (root.code !== 0) {
    fail("this directory is not a git repository (git rev-parse failed).");
  }
  return root.stdout.trim();
}

function assertName(name) {
  if (!name) {
    fail('missing name. Example: ai-flow worktree add feat/payments');
  }
  if (name.startsWith("-") || name.includes("..") || !/^[A-Za-z0-9._/-]+$/.test(name)) {
    fail(`invalid name: "${name}". Allowed characters: letters, digits, . _ / -`);
  }
}

// Grouped location: ../<repo>-worktrees/<name>, to keep the parent directory
// clean instead of scattering siblings.
function worktreeDest(root, name) {
  const base = path.basename(root);
  return path.join(path.dirname(root), `${base}-worktrees`, name);
}

// Resolves a story path (epics/<epic>/story-...) passed via --story. The
// branch/worktree takes the name of the story directory, which makes the
// worktree<->story mapping deterministic and stateless (see status).
function resolveStory(root, cwd, story) {
  const full = path.resolve(cwd, story);
  const rel = path.relative(canonicalPath(root), canonicalPath(full));
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    fail(`the story must be inside the repository: ${story}`);
  }
  if (!isDir(full)) {
    fail(`story not found (a directory is expected): ${story}`);
  }
  return {
    fullPath: full,
    name: path.basename(full),
    rel: rel.split(path.sep).join("/"),
    hasStoryFile: hasStoryContent(full),
  };
}

const ENV_FILES = [".env", ".env.local"];
// Links this command creates itself in a worktree. We exclude them from the
// "dirty working tree" check (they are not uncommitted work) and we remove them
// before `git worktree remove` so the deletion is not blocked when those paths
// are not gitignored.
const MANAGED_LINKS = [...ENV_FILES, "node_modules"];

function isDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

// lstatSync that does not throw (also detects broken links).
function lstatSafe(p) {
  try {
    return fs.lstatSync(p);
  } catch {
    return null;
  }
}

// Creates an idempotent link from srcAbs to linkAbs (no copy).
// - already exists: we touch nothing.
// - directory on Windows: junction (more reliable than a private symlink).
// - otherwise: relative symlink, which survives a move of the parent.
function makeLink(srcAbs, linkAbs) {
  if (fs.existsSync(linkAbs) || lstatSafe(linkAbs)) {
    return "kept";
  }
  fs.mkdirSync(path.dirname(linkAbs), { recursive: true });
  const directory = isDir(srcAbs);
  if (process.platform === "win32" && directory) {
    fs.symlinkSync(srcAbs, linkAbs, "junction");
  } else {
    const target = path.relative(path.dirname(linkAbs), srcAbs);
    fs.symlinkSync(target, linkAbs, directory ? "dir" : "file");
  }
  return "linked";
}

function detectPackageManager(root) {
  const has = (f) => fs.existsSync(path.join(root, f));
  let pm = null;
  if (has("pnpm-lock.yaml")) pm = "pnpm";
  else if (has("yarn.lock")) pm = "yarn";
  else if (has("package-lock.json")) pm = "npm";
  else if (has("package.json")) pm = "npm";

  let workspace = has("pnpm-workspace.yaml");
  if (!workspace && has("package.json")) {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
      workspace = Boolean(pkg.workspaces);
    } catch {
      // unreadable package.json: ignore, workspace stays false.
    }
  }
  return { pm, workspace };
}

// Decides what to do with node_modules. Symlinking node_modules is safe for a
// simple project (npm) but BREAKS a pnpm/yarn monorepo (virtual store tied to
// the workspace root): in that case we install instead.
//
// `pm === null` means detectPackageManager found no JS signal at all (no
// package.json, no lockfile) — a Go/Rust/Python project opened with this tool.
// That used to fall through to "recommend-install" and print "npm install" as
// if this were a JS repo with no node_modules yet. `unknown` names what we
// actually know: nothing, so we say nothing prescriptive.
function resolveDepsStrategy(explicit, { pm, workspace }, hasNodeModules) {
  if (explicit) {
    if (!["install", "link", "skip"].includes(explicit)) {
      fail(`invalid --deps: "${explicit}". Values: install, link, skip.`);
    }
    return explicit;
  }
  if (pm === null) return "unknown";
  if (workspace || pm === "pnpm" || pm === "yarn") return "recommend-install";
  if (hasNodeModules) return "link";
  return "recommend-install";
}

// null when no JS package manager was detected — the caller must not default
// to npm just because it needs to print something.
function installCommand(pm) {
  if (pm === "pnpm") return "pnpm install";
  if (pm === "yarn") return "yarn install";
  if (pm === "npm") return "npm install";
  return null;
}

// The fork point travels with the branch in the repository's own config, so
// verify can measure the story from where it forked, not from main. The ref is
// a branch name, re-resolved on every run: a rebase keeps it valid. A base
// branch (develop, main…) has none: verify would read it as a story scope
// (story 13-07).
function recordForkPoint(root, name, from) {
  if (baseBranchNames(root, readConfig(root).baseBranch).includes(name)) return;

  const forkRef = from || git(root, ["rev-parse", "--abbrev-ref", "HEAD"], { allowFail: true }).stdout.trim();

  if (forkRef && forkRef !== "HEAD" && !forkRef.startsWith("-")) {
    git(root, ["config", `branch.${name}.codingFlowBase`, forkRef], { allowFail: true });
  }
}

// quiet: suppresses every progress line this function (and applyDeps) would
// otherwise print — for a caller that presents its own summary instead (e.g.
// worktree-plan.js's decidePlacement, whose CLI wrapper prints a consolidated
// placement summary, and whose --json output must be the only thing on
// stdout). git errors and deps-install failures still surface via `fail`/
// stderr regardless of `quiet`.
function worktreeAdd(name, { from, deps, dryRun, cwd, story, quiet }) {
  const root = requireRepo(cwd);
  let linkedStory = null;

  if (story) {
    linkedStory = resolveStory(root, cwd, story);
    if (name && name !== linkedStory.name) {
      fail(
        `name conflict: "${name}" vs story "${linkedStory.name}". ` +
          "Give either <name> or --story, but not both with different names.",
      );
    }
    name = linkedStory.name;
  }

  assertName(name);
  const dest = worktreeDest(root, name);

  if (fs.existsSync(dest)) {
    fail(`target already exists: ${dest}`);
  }

  const branchExists =
    git(root, ["show-ref", "--verify", "--quiet", `refs/heads/${name}`], { allowFail: true }).code === 0;

  const addArgs = ["worktree", "add"];
  if (branchExists) {
    addArgs.push(dest, name);
  } else {
    addArgs.push(dest, "-b", name);
    if (from) addArgs.push(from);
  }

  const { pm, workspace } = detectPackageManager(root);
  const hasNodeModules = isDir(path.join(root, "node_modules"));
  const strategy = resolveDepsStrategy(deps, { pm, workspace }, hasNodeModules);
  const envToLink = ENV_FILES.filter((f) => fs.existsSync(path.join(root, f)));

  if (dryRun) {
    if (!quiet) {
      log("Dry run — nothing is written.");
      log(`  worktree : git ${addArgs.join(" ")}`);
      log(`  branch   : ${branchExists ? `${name} (existing)` : `${name} (new, from ${from || "HEAD"})`}`);
      if (linkedStory) log(`  story    : ${linkedStory.rel}${linkedStory.hasStoryFile ? "" : " (no story content)"}`);
      for (const f of envToLink) log(`  link     : ${f}`);
      log(`  deps     : ${describeStrategy(strategy, pm, hasNodeModules)}`);
    }
    return;
  }

  fs.mkdirSync(path.dirname(dest), { recursive: true });
  git(root, addArgs);
  if (!branchExists) recordForkPoint(root, name, from);
  if (!quiet) {
    log(`Worktree created: ${dest}`);
    log(`Branch: ${name}${branchExists ? " (existing)" : ""}`);
    if (linkedStory) {
      log(`Story linked: ${linkedStory.rel}${linkedStory.hasStoryFile ? "" : " (no story content)"}`);
    }
  }

  for (const f of envToLink) {
    const status = makeLink(path.join(root, f), path.join(dest, f));
    if (!quiet) log(`  ${status} ${f}`);
  }

  applyDeps(strategy, { pm, root, dest, hasNodeModules, quiet });
  showInHerdr(root, dest, quiet);

  if (!quiet) {
    log("");
    log("Next step:");
    log(`  cd ${path.relative(cwd, dest) || dest}`);
    if (linkedStory) {
      log(`  ai-flow harness preflight --story ${linkedStory.rel}`);
    }
  }

  return { path: dest, branch: name, root, branchCreated: !branchExists };
}

// Inside Herdr, the new worktree shows in its sidebar, and the workspaces of
// worktrees gone since are closed (herdr.js). Silent elsewhere.
function showInHerdr(root, dest, quiet) {
  closeGoneInHerdr(root);
  const workspace = herdrOpenWorktree({ root, dest });
  if (workspace && !quiet) log(`  herdr: opened as workspace ${workspace}`);
}

function describeStrategy(strategy, pm, hasNodeModules) {
  if (strategy === "link") return "symlink node_modules";
  if (strategy === "install") return `${installCommand(pm) || `${pm || "npm"} install`} in the worktree`;
  if (strategy === "skip") return "skipped (--deps skip)";
  if (strategy === "unknown") return "no known JS package manager detected — install this project's dependencies manually";
  return `to install (${installCommand(pm)}) — monorepo/pnpm, symlink not advised`;
}

function applyDeps(strategy, { pm, root, dest, hasNodeModules, quiet }) {
  if (strategy === "skip" || strategy === "unknown") return;

  if (strategy === "link") {
    if (!hasNodeModules) {
      if (!quiet) {
        log(`  node_modules absent at the root — nothing to link, run: ${installCommand(pm) || `${pm || "npm"} install`}`);
      }
      return;
    }
    const status = makeLink(path.join(root, "node_modules"), path.join(dest, "node_modules"));
    if (!quiet) log(`  ${status} node_modules`);
    return;
  }

  if (strategy === "install") {
    const bin = pm || "npm";
    if (!quiet) log(`  ${installCommand(pm) || `${bin} install`} ...`);
    try {
      // quiet: still surfaces on stderr (errors stay visible) but keeps
      // stdout free for a caller whose own output must be machine-parseable
      // (e.g. `ai-flow worktree place --json`).
      execFileSync(bin, ["install"], { cwd: dest, stdio: quiet ? ["ignore", "ignore", "inherit"] : "inherit" });
    } catch {
      if (!quiet) log(`  "${installCommand(pm) || `${bin} install`}" failed — rerun it manually in the worktree.`);
    }
    return;
  }

  // recommend-install
  if (!quiet) log(`  deps : run "${installCommand(pm)}" in the worktree (symlink not advised for this project).`);
}

function parseWorktrees(root) {
  const entries = parseWorktreesFrom(git(root, ["worktree", "list", "--porcelain"]).stdout);
  closeGoneInHerdr(root, entries);
  return entries;
}

// Inside Herdr, the workspace of a worktree removed by another route (`git
// worktree remove`, a deleted folder) is closed on the first read of the
// worktrees (herdr.js, once per command). The lines are on stderr: `--json`
// output keeps stdout. Outside Herdr, or once this repository is reconciled,
// it costs nothing: no git, no herdr call.
function closeGoneInHerdr(root, entries) {
  if (!herdrReconcilePending({ root })) return;
  const listed = entries || parseWorktreesFrom(git(root, ["worktree", "list", "--porcelain"], { allowFail: true }).stdout);
  const common = git(root, ["rev-parse", "--git-common-dir"], { allowFail: true });
  const commonDir = common.code === 0 ? path.resolve(root, common.stdout.trim()) : null;
  for (const outcome of herdrCloseGone({ root, commonDir, entries: listed })) {
    process.stderr.write(`  ${herdrLine(outcome)}\n`);
  }
}

function herdrLine(outcome) {
  const gone = outcome.path ? ` (${outcome.path} is gone)` : "";
  return outcome.closed
    ? `herdr: closed workspace ${outcome.closed}${gone}`
    : `herdr: workspace ${outcome.kept} left open${gone ? ` though ${outcome.path} is gone` : ""} (${outcome.reason})`;
}

// Pure parser of `git worktree list --porcelain` output (no I/O).
function parseWorktreesFrom(out) {
  const blocks = out.split(/\n\n+/).map((b) => b.trim()).filter(Boolean);
  return blocks.map((block) => {
    const entry = { path: null, head: null, branch: null, detached: false, bare: false };
    for (const line of block.split(/\n/)) {
      if (line.startsWith("worktree ")) entry.path = line.slice("worktree ".length);
      else if (line.startsWith("HEAD ")) entry.head = line.slice("HEAD ".length, "HEAD ".length + 7);
      else if (line.startsWith("branch ")) entry.branch = line.slice("branch ".length).replace("refs/heads/", "");
      else if (line === "detached") entry.detached = true;
      else if (line === "bare") entry.bare = true;
      else if (line === "prunable" || line.startsWith("prunable ")) entry.prunable = true;
    }
    return entry;
  });
}

function worktreeList({ cwd }) {
  const root = requireRepo(cwd);
  const entries = parseWorktrees(root);
  if (entries.length === 0) {
    log("No worktrees.");
    return;
  }
  for (const e of entries) {
    const label = e.bare ? "(bare)" : e.detached ? `(detached @${e.head})` : e.branch || "(?)";
    const links = ENV_FILES.filter((f) => lstatSafe(path.join(e.path, f))).join(", ");
    const suffix = links ? `  links: ${links}` : "";
    log(`${label.padEnd(24)} ${e.path}${suffix}`);
  }
}

// `git status --porcelain` lines excluding our managed links and the serve
// record (runtime state, normally excluded through info/exclude): what remains
// is real work (modified tracked files, or unmanaged files). Where the exclude
// line could not be written and `.coding-flow/` is untracked, git shows the
// directory itself (`?? .coding-flow/`): skipped too when the record is all
// it holds.
const SERVE_RECORD = RECORD_FILE.split(path.sep).join("/");
const SERVE_RECORD_DIR = path.dirname(SERVE_RECORD);
const isServeRecordTemp = (name) => new RegExp(`^${path.basename(SERVE_RECORD).replace(/\./g, "\\.")}\\.\\d+\\.tmp$`).test(name);
function holdsOnlyServeRecord(wtPath) {
  try {
    const names = fs.readdirSync(path.join(wtPath, SERVE_RECORD_DIR));
    // The record, and any temp copy a crashed write left beside it.
    const serveFiles = names.filter((name) => name === path.basename(SERVE_RECORD) || isServeRecordTemp(name));
    return names.length > 0 && serveFiles.length === names.length;
  } catch {
    return false;
  }
}
function realDirtyLines(wtPath) {
  return git(wtPath, ["status", "--porcelain"], { allowFail: true })
    .stdout.split("\n")
    .filter(Boolean)
    .filter((line) => {
      const p = line.slice(3).replace(/\/$/, "").replace(/^"|"$/g, "");
      if (p === SERVE_RECORD_DIR && line.startsWith("??")) return !holdsOnlyServeRecord(wtPath);
      const tempOfRecord = path.dirname(p) === SERVE_RECORD_DIR && isServeRecordTemp(path.basename(p));
      return !MANAGED_LINKS.includes(p) && p !== SERVE_RECORD && !tempOfRecord;
    });
}

// Removes only the symlinks we laid down ourselves (never a real file).
function removeManagedLinks(wtPath) {
  for (const name of MANAGED_LINKS) {
    const p = path.join(wtPath, name);
    const st = lstatSafe(p);
    if (st && st.isSymbolicLink()) {
      fs.unlinkSync(p);
    }
  }
}

// Before a worktree goes: the servers `ai-flow serve` recorded in it stopped
// (serve.js, story 35-02), our symlinks out, and its Herdr workspace closed
// (optional, see herdr.js). These lines are on stderr: `autoland --json`
// keeps stdout for its JSON.
function releaseWorktree(root, wtPath) {
  for (const outcome of stopRecordedServers(wtPath)) {
    process.stderr.write(`  ${stopLine(outcome)}\n`);
  }
  removeManagedLinks(wtPath);
  const outcome = herdrCloseWorktree({ root, dest: wtPath });
  if (outcome) process.stderr.write(`  ${herdrLine(outcome)}\n`);
}

function worktreeRemove(name, { force, dryRun, cwd }) {
  assertName(name);
  const root = requireRepo(cwd);
  const dest = worktreeDest(root, name);

  const entries = parseWorktrees(root);
  const match =
    entries.find((e) => samePath(e.path, dest)) ||
    entries.find((e) => path.basename(e.path) === name) ||
    entries.find((e) => e.branch === name);

  if (!match) {
    fail(`worktree not found for "${name}". See: ai-flow worktree list`);
  }

  // git worktree remove KEEPS the branch: no commit is lost. The only real risk
  // is uncommitted work (dirty working tree) — excluding our own links.
  const dirty = realDirtyLines(match.path);
  if (dirty.length && !force) {
    fail(
      `worktree "${name}" has uncommitted changes. ` +
        "Commit/stash first, or force with --force (uncommitted changes will be lost).",
    );
  }

  if (dryRun) {
    log("Dry run — nothing is removed.");
    const servers = liveServerCount(match.path);
    if (servers) log(`  recorded servers stopped: ${servers}`);
    log(`  managed links removed: ${MANAGED_LINKS.join(", ")}`);
    log(`  git worktree remove ${force ? "--force " : ""}${match.path}`);
    log("  git worktree prune");
    log(`  branch ${match.branch || name}: kept`);
    return;
  }

  // We remove our symlinks first, otherwise git worktree remove may refuse
  // because of untracked files when those paths are not gitignored.
  releaseWorktree(root, match.path);

  const removeArgs = ["worktree", "remove"];
  if (force) removeArgs.push("--force");
  removeArgs.push(match.path);
  git(root, removeArgs);
  git(root, ["worktree", "prune"]);

  log(`Worktree removed: ${match.path}`);
  if (match.branch) {
    log(`Branch kept: ${match.branch} (git branch -D ${match.branch} to delete it).`);
  }
}

// Non-fatal worktree listing, usable outside the worktree context (e.g.
// `status`). Never exits: returns { isRepo:false, entries:[] } if git is absent
// or we are not inside a repository, instead of killing the process.
function collectWorktrees(cwd) {
  if (git(cwd, ["--version"], { allowFail: true }).code !== 0) {
    return { isRepo: false, root: null, entries: [] };
  }
  const root = git(cwd, ["rev-parse", "--show-toplevel"], { allowFail: true });
  if (root.code !== 0) {
    return { isRepo: false, root: null, entries: [] };
  }
  const repoRoot = root.stdout.trim();
  const list = git(repoRoot, ["worktree", "list", "--porcelain"], { allowFail: true });
  if (list.code !== 0) {
    return { isRepo: true, root: repoRoot, entries: [] };
  }
  const entries = parseWorktreesFrom(list.stdout);
  closeGoneInHerdr(repoRoot, entries);
  return { isRepo: true, root: repoRoot, entries };
}

// The lock is scoped to the checkout it is written in: a worktree created by
// `worktreeAdd` gets its own `.coding-flow/`, so this is naturally per-checkout
// with no extra plumbing.
const LOCK_GITIGNORE_LINE = ".coding-flow/active-story.json";

function activeStoryLockPath(root) {
  return path.join(root, ".coding-flow", "active-story.json");
}

// Whether an existing .gitignore line already covers the lock file — the exact
// line, or a directory pattern for `.coding-flow` broad enough to include it.
// Not a general gitignore engine: just the shapes this one file can plausibly
// already be covered by.
function gitignoreCoversLockFile(content) {
  return content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .some((line) => {
      if (!line || line.startsWith("#")) return false;
      const pattern = line.replace(/\/$/, "");
      return pattern === LOCK_GITIGNORE_LINE || pattern === ".coding-flow" || pattern === ".coding-flow/*";
    });
}

// Idempotently ensures the lock file is gitignored. It is runtime state, not
// proof — unlike everything else already living under the tracked
// `.coding-flow/` (runs/*.json, config.json) — so it must never be committed.
// Mirrors harness.js's non-fatal spirit for a missing .gitignore: create one
// rather than failing the lock over it.
function ensureLockIgnored(root) {
  const gitignorePath = path.join(root, ".gitignore");
  const content = fs.existsSync(gitignorePath) ? fs.readFileSync(gitignorePath, "utf8") : "";

  if (gitignoreCoversLockFile(content)) {
    return;
  }

  // A .gitignore this creates from nothing also ignores .env: otherwise the lock
  // brings the file into being and the next `harness check` warns it lets .env in.
  // An existing one is only ever appended the lock line.
  const created = fs.existsSync(gitignorePath) ? "" : ".env\n.env.*\n";
  const withNewline = content.length && !content.endsWith("\n") ? `${content}\n` : content;
  fs.writeFileSync(gitignorePath, `${created}${withNewline}${LOCK_GITIGNORE_LINE}\n`);
}

function worktreeLock(story, { cwd }) {
  const root = requireRepo(cwd);
  if (!story) {
    fail("missing --story. Example: ai-flow worktree lock --story epics/epic-01-x/story-01-01-y");
  }
  const resolved = resolveStory(root, cwd, story);
  ensureLockIgnored(root);

  const lockPath = activeStoryLockPath(root);
  const existing = readJson(lockPath, null);

  if (existing && existing.story === resolved.rel) {
    log(`Already locked: ${resolved.rel}`);
    return;
  }

  if (existing && existing.story) {
    fail(
      `checkout is occupied by "${existing.story}". Finish or isolate that story first, ` +
        `or start this one in its own worktree: ai-flow worktree add --story ${resolved.rel}`,
    );
  }

  writeJson(lockPath, { story: resolved.rel, startedAt: new Date().toISOString() });
  log(`Locked: ${resolved.rel}`);
}

function worktreeUnlock({ cwd, story, force }) {
  const root = requireRepo(cwd);
  const lockPath = activeStoryLockPath(root);
  const existing = readJson(lockPath, null);

  if (!existing) {
    log("No active lock.");
    return;
  }

  if (story && !force) {
    const resolved = resolveStory(root, cwd, story);
    if (existing.story !== resolved.rel) {
      fail(
        `lock belongs to "${existing.story}", not "${resolved.rel}". ` +
          "Use --force to clear it anyway.",
      );
    }
  }

  fs.unlinkSync(lockPath);
  log(`Unlocked: ${existing.story}`);
}

// Maps a worktree/story branch name to its story + epic, the same way
// `ship.js`'s `findStoryAndEpic` does (worktrees are named after their story
// dir — see `resolveStory`). Best effort: a branch with no matching story
// (custom name, no epics/ at all) simply isn't linked to one.
function findStoryForBranch(root, branch) {
  try {
    const config = readConfig(root);
    for (const epic of getStorage(root, config).listEpics()) {
      const story = epic.stories.find((s) => s.name === branch);
      if (story) {
        return { epic, story };
      }
    }
  } catch {
    // best-effort only — never block land on a storage read failure beyond
    // the "not linked to a known story" refusal that follows.
  }
  return null;
}

// `git status --porcelain` unmerged codes (mid-rebase/mid-merge conflict).
const UNMERGED_STATUSES = new Set(["DD", "AU", "UD", "UA", "DU", "AA", "UU"]);

function conflictingFiles(wtPath) {
  return git(wtPath, ["status", "--porcelain"], { allowFail: true })
    .stdout.split("\n")
    .filter(Boolean)
    .filter((line) => UNMERGED_STATUSES.has(line.slice(0, 2)))
    .map((line) => line.slice(3).replace(/^"|"$/g, ""));
}

// Story 21-02: `landCleanup`, with the vault's row for the story read from its
// worktree before the cleanup removes it, and returned. Off (no vault
// provided), nothing is read (null). `proof` is "fresh" when the land
// re-verified the merged result, "reused" when the target already held the
// story (a land after a merged PR). The row is written by `worktreeLand` once
// the land lock is released: a vault commit (its hooks, a push) never holds it.
function landCleanupAndRead(root, match, branch, found, proof) {
  const landed = landPayload({ root, worktree: match.path, branch, found, proof });
  landCleanup(root, match, branch, found);
  return landed;
}

// Clears the story's lock (if any), removes the worktree, and deletes its
// branch — mirrors `worktreeRemove`'s cleanup sequence, plus the lock. The
// lock lives inside the story worktree's own checkout, so it must be cleared
// BEFORE the worktree directory disappears.
//
// `found` (the `{ epic, story }` pair `findStoryForBranch` resolved, or null
// when the branch is not linked to a known story) drives the two bits of
// story-03-02 bookkeeping added here, so every land — manual or the
// automatic trigger — keeps the placement system introduced in story-03-01
// consistent, not only the new auto-land path: a chain landed by hand must
// not leave a stale entry behind either, or a later `worktree place` for the
// same chain would recommend a location that no longer exists.
function landCleanup(root, match, branch, found) {
  worktreeUnlock({ cwd: match.path, force: true });
  releaseWorktree(root, match.path);

  // `allowFail` + `throw`, not the default `git()` path: `landCleanup` always
  // runs inside `worktreeLand`'s `withFileLock` callback (both call sites
  // below), and `fail()`'s `process.exit()` terminates before that lock's own
  // `finally` can release it — the same reasoning already applied to every
  // other mutating call in that locked section (see the comment above
  // `LAND_LOCK_WAIT_TIMEOUT_MS`). By the time this runs the merge has already
  // landed (or was already merged, in the already-landed shortcut), so a
  // cleanup failure here must not be reported as a failed land, but it must
  // not silently swallow a real error either — surface it, once the lock is
  // already free, with a message that says what actually happened.
  // Windows cannot delete a directory that is some process's working directory,
  // and `autoland` runs from inside the worktree it is about to remove (this
  // moves the process's cwd; the CLI exits right after).
  try {
    if (samePath(process.cwd(), match.path) || canonicalPath(process.cwd()).startsWith(canonicalPath(match.path) + path.sep)) {
      process.chdir(root);
    }
  } catch {
    // the cwd is already gone: nothing holds the directory
  }

  let remove = git(root, ["worktree", "remove", match.path], { allowFail: true });

  // Windows releases a directory a moment after the last process using it (an
  // antivirus scan, the indexer, a just-exited child) is gone. Git may then
  // have dropped the worktree's registration and left the directory: finish
  // that deletion ourselves, retrying briefly, before calling the removal failed.
  for (let attempt = 0; process.platform === "win32" && remove.code !== 0 && attempt < 10; attempt += 1) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);

    if (/is not a working tree/.test(remove.stderr)) {
      try {
        fs.rmSync(match.path, { recursive: true, force: true });
      } catch (err) {
        remove = { ...remove, stderr: `${remove.stderr.trim()} (deleting the directory: ${err.code} ${err.path || ""})` };
        continue;
      }

      remove = { code: 0, stdout: "", stderr: "" };
      break;
    }

    remove = git(root, ["worktree", "remove", match.path], { allowFail: true });
  }

  if (remove.code !== 0) {
    throw new Error(
      `the merge for "${branch}" already landed, but removing its worktree (${match.path}) failed: ` +
        `${remove.stderr.trim()}. Fix the underlying issue and remove it manually ` +
        `(\`git worktree remove --force ${match.path}\`), or run land again — it is safe to retry.`,
    );
  }
  const prune = git(root, ["worktree", "prune"], { allowFail: true });
  if (prune.code !== 0) {
    throw new Error(`the merge for "${branch}" already landed, but \`git worktree prune\` failed: ${prune.stderr.trim()}.`);
  }
  if (branch) {
    git(root, ["branch", "-D", branch], { allowFail: true });
  }

  // The parent `<repo>-worktrees/` directory `worktreeDest` places every
  // worktree under: once the last one lands, nothing needs it until the next
  // `worktreeAdd` recreates it (`fs.mkdirSync(..., { recursive: true })`), so
  // removing it here loses nothing. Checked at the moment of removal, not a
  // count computed earlier in this run, so two chains landing near the same
  // moment don't race on it — `rmdirSync` on a non-empty directory throws
  // and is ignored, never touching a sibling worktree still there.
  const parentDir = path.dirname(match.path);
  try {
    if (fs.readdirSync(parentDir).length === 0) {
      fs.rmdirSync(parentDir);
    }
  } catch {
    // Non-empty (a sibling worktree is still there, or won a concurrent
    // land first) or already gone — either way, nothing to do.
  }

  // Clear this chain's recorded placement (story-03-01) now that its
  // worktree is gone. Best-effort: `found` is null when the branch is not
  // linked to a known story (findStoryForBranch's own "best-effort only"
  // contract already accepts that), in which case there is no chain to
  // clear; a malformed/edited backbone must not block a land that otherwise
  // already succeeded, so a parse failure here is swallowed too — worst case
  // a stale placement entry needs manual cleanup, not a failed land.
  if (found) {
    try {
      const indexPath = path.join(root, found.epic.path, "index.md");
      if (fs.existsSync(indexPath)) {
        const { storyDirs, chainId: chainIdOf } = parseBackbone(fs.readFileSync(indexPath, "utf8"));
        const label = labelForDir(storyDirs, found.story.name);
        if (label) {
          clearChainPlacement(root, path.basename(found.epic.path), chainIdOf.get(label));
        }
      }
    } catch {
      // See above: a land that already merged and removed the worktree must
      // not be reported as failed over placement-state bookkeeping.
    }
  }
}

// `land`'s own mutating sequence below (merge/rebase/reset/the post-merge
// re-verify's real validation commands) all run directly against the shared
// main checkout — nothing else in this file's own working directory. Two
// chains auto-landing near the same moment (story-03-02's whole reason to
// exist: parallel chains finishing independently) would otherwise race
// destructively on that one directory with no serialization at all — a
// `/flow-review` pass reproduced this as the story's one remaining gap.
// `land`'s critical section can run a real, unbounded test suite (unlike
// `placement-store.js`'s own JSON read+write, which is fast and bounded), so
// both timeouts below are floors, not the values actually used — see
// `landLockTimeouts` just below, which scales them up from the project's own
// configured validation commands.
const LAND_LOCK_WAIT_TIMEOUT_MS = 10 * 60 * 1000;
const LAND_LOCK_STALE_MS = 15 * 60 * 1000;

// The per-command ceiling the post-merge re-verify below is bound by is the
// runner's own default (`commandTimeoutDefault`, from the rules registry —
// story 26-06: it used to be copied here as a second 600000). The fixed floors
// above were once picked as "generous" without being checked against it:
// `verifyStoryOnce` runs every configured validation command SEQUENTIALLY, so
// a project declaring as few as two or three ordinary commands (none near its
// own 10-minute cap) can legitimately run longer than a fixed 15-minute
// `staleMs` — at which point a concurrent land would see the still-working
// holder's lock as abandoned, steal it, and race its own merge/rebase/reset
// against the same shared checkout the first land's commands are still
// reading, the exact interleaving this lock exists to prevent.
const LAND_LOCK_WAIT_MARGIN_MS = 2 * 60 * 1000;
const LAND_LOCK_STALE_MARGIN_MS = 5 * 60 * 1000;

// Pure: derives both timeouts from how many validation commands `land`'s
// re-verify will actually run, never below the fixed floors above (the
// common case: no configured commands, or few enough that the floors already
// cover their worst case comfortably). Kept separate from the actual
// (impure, config-reading) command count lookup below so the scaling itself
// is unit-testable with a plain number, without needing a real project
// checkout.
// `worstCaseMs` overrides the default-limit estimate when the project raised a
// command's limit (`validation.timeoutMs`): a lock sized for 10 min per command
// would be stolen from a re-verify legitimately running for 20.
function landLockTimeouts(commandCount, worstCaseMs = commandCount * commandTimeoutDefault()) {
  return {
    waitTimeoutMs: Math.max(LAND_LOCK_WAIT_TIMEOUT_MS, worstCaseMs + LAND_LOCK_WAIT_MARGIN_MS),
    staleMs: Math.max(LAND_LOCK_STALE_MS, worstCaseMs + LAND_LOCK_STALE_MARGIN_MS),
  };
}

// Reconciles a finished, verified story worktree onto the branch `land` runs
// from: ff-only merge when possible, a rebase replay when the target moved,
// a hard stop (never an auto-resolve) on a real conflict. See spec.md /
// plan.md under story-02-02 for the full contract.
// What `git merge-tree` predicts for merging `branch` into HEAD, without
// touching the index, the tree or any ref (git >= 2.38). A rebase replays
// commit by commit, so this is a prediction from the two tips, said as one.
function predictConflicts(root, branch) {
  const result = git(root, ["merge-tree", "--write-tree", "--name-only", "--no-messages", "HEAD", branch], {
    allowFail: true,
  });
  if (result.code === 0) return { known: true, files: [] };
  if (result.code === 1) {
    const files = result.stdout.split("\n").slice(1).map((line) => line.trim()).filter(Boolean);
    return { known: true, files: [...new Set(files)] };
  }
  return { known: false, files: [] };
}

// The dry run's re-verify step: the commands it would run, and when a
// fast-forward skips it (story 19-11).
function reverifyPreviewStep(fastForward) {
  let commands = [];
  try {
    commands = resolveValidationCommands({ storyDir: null }).commands;
  } catch {
    // Reported as "the configured commands" below.
  }
  return (
    `re-run the validation commands on the merged result (${commands.length ? commands.join(", ") : "the configured commands"}) ` +
    "and reset this checkout if they fail" +
    (fastForward ? " — skipped when the landed tree token and policy fingerprint equal the story verify's, it ran each of these commands green and the target never ran that tree under that policy (--reverify runs it)" : "")
  );
}

// `land --dry-run`: the same checks as a real land, in the same order and with
// the same failure messages, then the steps it would take. Takes no lock and
// runs nothing that writes — a preview that rebases is not a preview
// (DOGFOODING, 2026-10-18).
function previewLand(root, match, branch, found) {
  const alreadyLanded = git(root, ["merge-base", "--is-ancestor", branch, "HEAD"], { allowFail: true }).code === 0;

  if (alreadyLanded) {
    refuseWhilePrOpen(root, branch, fail);
    log("Dry run — nothing was changed.");
    log(
      `Already landed: "${branch}" has nothing new for this branch. land would remove the worktree at ` +
        `${match.path} and delete the branch "${branch}".`,
    );
    return;
  }

  const pr = mergedOrRefuse(root, branch, fail);
  if (pr) {
    log("Dry run — nothing was changed.");
    log(`Merged on GitHub (PR #${pr.number}): land would fast-forward this checkout to origin/${pr.base} (no second merge), remove the worktree at ${match.path} and delete the branch "${branch}".`);
    return;
  }

  if (!found) {
    fail(
      `worktree "${path.basename(match.path)}" is not linked to a known story (no matching epics/*/story-* directory). ` +
        "land requires a story with a recorded verify.",
    );
  }

  const verifyEntry = latestVerifyByStoryDir(match.path).get(found.story.path);
  if (!verifyEntry || verifyEntry.ok !== true) {
    fail(
      `no green verify recorded for story "${found.story.path}". ` +
        `Run "ai-flow verify --story ${found.story.path}" in the worktree first.`,
    );
  }
  if (isStale(verifyEntry, currentTreeToken(match.path), policyFingerprint(match.path))) {
    fail(
      `the verify recorded for story "${found.story.path}" is stale (the tree or the policy changed since). ` +
        `Run "ai-flow verify --story ${found.story.path}" again in the worktree.`,
    );
  }

  const ahead = git(root, ["rev-list", "--count", `HEAD..${branch}`]).stdout.trim();
  const steps = [];

  const fastForward = git(root, ["merge-base", "--is-ancestor", "HEAD", branch], { allowFail: true }).code === 0;
  if (fastForward) {
    steps.push(`fast-forward this checkout to "${branch}" (${ahead} commit(s))`);
  } else {
    const behind = git(root, ["rev-list", "--count", `${branch}..HEAD`]).stdout.trim();
    const prediction = predictConflicts(root, branch);
    if (prediction.files.length) {
      fail(
        `Dry run — nothing was changed. land would stop: rebasing "${branch}" onto this checkout's tip ` +
          `(${behind} new commit(s) here) is predicted to conflict on:\n` +
          prediction.files.map((f) => `  ${f}`).join("\n"),
      );
    }
    steps.push(
      `rebase the ${ahead} commit(s) of "${branch}" onto this checkout's tip (${behind} new commit(s) here), ` +
        `inside the story worktree — ${prediction.known ? "no conflict predicted" : "conflicts not predicted (needs git >= 2.38)"}`,
    );
    steps.push(`fast-forward this checkout to the rebased "${branch}"`);
  }

  steps.push(reverifyPreviewStep(fastForward));
  const servers = liveServerCount(match.path);
  if (servers) steps.push(`stop the ${servers} server(s) ai-flow serve recorded in the worktree`);
  steps.push(`remove the worktree at ${match.path} and delete the branch "${branch}"`);

  log("Dry run — nothing was changed. land would:");
  steps.forEach((step, index) => log(`  ${index + 1}. ${step}`));
}

// Command count resolved the same way the re-verify call inside the lock
// resolves its own (`verifyStoryOnce({ story: null, ... })` → `storyDir:
// null`) — a mismatch here would size the lock's timeouts for a different
// set of commands than the ones actually about to run. Best-effort: an
// unreadable config must not block land over sizing a lock, so this falls
// back to the fixed floors in `landLockTimeouts` rather than throwing.
function landLockTimeoutsForProject() {
  let landCommandCount = 0;
  let landWorstCaseMs = 0;
  try {
    const landResolution = resolveValidationCommands({ storyDir: null });
    landCommandCount = landResolution.commands.length;
    landWorstCaseMs = landResolution.commands.reduce(
      (total, command) => total + ((landResolution.timeouts && landResolution.timeouts[command]) || commandTimeoutDefault()),
      0,
    );
  } catch {
    // Falls back to the fixed floors below.
  }
  return landLockTimeouts(landCommandCount, landWorstCaseMs);
}

function worktreeLand(name, { cwd, story, dryRun = false, reverify = false }) {
  const root = requireRepo(cwd);
  let lookupName = name;

  if (story) {
    const resolved = resolveStory(root, cwd, story);
    if (lookupName && lookupName !== resolved.name) {
      fail(
        `name conflict: "${lookupName}" vs story "${resolved.name}". ` +
          "Give either <name> or --story, but not both with different names.",
      );
    }
    lookupName = resolved.name;
  }

  assertName(lookupName);

  const entries = parseWorktrees(root);
  const dest = worktreeDest(root, lookupName);
  const match =
    entries.find((e) => samePath(e.path, dest)) ||
    entries.find((e) => path.basename(e.path) === lookupName) ||
    entries.find((e) => e.branch === lookupName);

  if (!match) {
    fail(`worktree not found for "${lookupName}". See: ai-flow worktree list`);
  }

  if (samePath(match.path, root)) {
    // entries[0] (git's primary worktree) is not reliably "the target" once
    // worktrees nest more than one level (e.g. a story worktree inside an
    // epic worktree inside the main checkout) — naming it here would point
    // at the wrong branch. Name it only when there is exactly one other
    // worktree to choose from; otherwise list every candidate instead of
    // guessing.
    const others = entries.filter((e) => !samePath(e.path, match.path));
    const hint =
      others.length === 1
        ? `Run it from the target checkout instead (${others[0].path}).`
        : "Run it from the checkout that has the branch you want to merge into checked out — candidates:\n" +
          others.map((e) => `  ${e.path}${e.branch ? ` [${e.branch}]` : ""}`).join("\n");
    fail(
      `land must be run from the checkout you want to merge into, not from the story's own worktree ` +
        `"${lookupName}". ${hint}`,
    );
  }

  const branch = match.branch || lookupName;

  const dirty = realDirtyLines(match.path);
  if (dirty.length) {
    fail(
      `worktree "${lookupName}" has uncommitted changes, refusing to land:\n` +
        dirty.map((line) => `  ${line}`).join("\n"),
    );
  }

  // Resolved once, ahead of both the already-landed and the normal path
  // below: `landCleanup` needs it (best-effort — see its own comment) to
  // clear the landed chain's placement entry regardless of which path got
  // there, and the normal path also needs it to fail loudly when the branch
  // is not linked to a known story at all.
  const found = findStoryForBranch(root, branch);

  if (dryRun) {
    previewLand(root, match, branch, found);
    return;
  }

  // Everything from here on mutates the shared main checkout (`root`) —
  // serialized so a second `land` targeting the same checkout waits its turn
  // instead of racing this one's merge/rebase/reset/validation-run. See the
  // comment above `LAND_LOCK_WAIT_TIMEOUT_MS`. Scoped by `git-common-dir` (not
  // `root` itself) so it is the same lock file regardless of which of the
  // repo's worktrees a `land` call happens to be run from.
  //
  // `throw` inside the locked callback, never `fail()`: `fail()`'s own
  // `process.exit()` terminates before `withFileLock`'s `finally` (which
  // releases the lock) gets a chance to run — confirmed directly, `process.exit()`
  // does not unwind the stack the way a thrown error does. A real land failure
  // is the COMMON case here (a conflict, a stale verify, a failed re-verify),
  // so leaking the lock on every one of them would make the very next `land`
  // retry (the normal, expected recovery — see the "retried after a rollback"
  // test) wait out `LAND_LOCK_WAIT_TIMEOUT_MS` for nothing. Thrown errors DO
  // unwind normally, so the lock is released before the message ever reaches
  // the user; `fail()` is called once, after the lock has already been freed.
  // Two calls below still go through the shared `git()` helper's own default
  // (non-`allowFail`) path, which calls `fail()` directly rather than
  // throwing: `rev-parse HEAD` and the post-failure `reset --hard`. Left as
  // the ordinary `git()` contract deliberately, not converted to `allowFail`
  // + throw like every other mutating call here — both only fail if git
  // itself is broken on a repo already proven valid moments earlier, at
  // which point a stuck lock is the least of the problem (the stale-timeout
  // reclaim below still recovers it, just not immediately).
  const { waitTimeoutMs, staleMs } = landLockTimeoutsForProject();

  let result = { landed: null, notice: null }; // see `notifyLanded`
  try {
    result = withFileLock(
      path.join(gitCommonDir(root), "coding-flow", "land.lock"),
      () => {
        // Already landed here, or merged through its PR on GitHub: cleanup
        // only (after a fast-forward to the remote), never a second merge.
        const elsewhere = landedElsewhere(root, match, branch, found);
        if (elsewhere) {
          return { landed: elsewhere.landed, notice: null };
        }

        if (!found) {
          throw new Error(
            `worktree "${lookupName}" is not linked to a known story (no matching epics/*/story-* directory). ` +
              "land requires a story with a recorded verify.",
          );
        }

        const verifyByDir = latestVerifyByStoryDir(match.path);
        const verifyEntry = verifyByDir.get(found.story.path);

        if (!verifyEntry || verifyEntry.ok !== true) {
          throw new Error(
            `no green verify recorded for story "${found.story.path}". ` +
              `Run "ai-flow verify --story ${found.story.path}" in the worktree first.`,
          );
        }

        const currentToken = currentTreeToken(match.path);
        if (isStale(verifyEntry, currentToken, policyFingerprint(match.path))) {
          throw new Error(
            `the verify recorded for story "${found.story.path}" is stale (the tree or the policy changed since). ` +
              `Run "ai-flow verify --story ${found.story.path}" again in the worktree.`,
          );
        }

        // Captured before any merge is attempted: a fast-forward moves the branch
        // pointer with no merge commit of its own, so on a failed re-verify below
        // this is the only thing to restore, not something to "revert".
        // lock-exit-ok: intentionally on the default fail()/process.exit() path —
        // this runs on `root`, a checkout already proven valid earlier in this same
        // call, so a failure here means git itself is broken, not a recoverable
        // story-side condition; scripts/check-lock-exit-reachability.js does not see
        // this call by design (it only follows named helpers, not inline callback
        // code — see that script's own header for why).
        const preMergeSha = git(root, ["rev-parse", "HEAD"]).stdout.trim();

        // Cheapest option first: ff-only either succeeds cleanly or fails fast with no side effects.
        const ffOnly = git(root, ["merge", "--ff-only", branch], { allowFail: true });

        if (ffOnly.code !== 0) {
          // The target moved since the story branched: replay the story's commits
          // onto its current tip, INSIDE the story's own worktree — the target
          // checkout is not touched until the retried ff-only merge below. A failed
          // ff-only has no side effects, so the tip to rebase onto is still preMergeSha.
          const rebase = git(match.path, ["rebase", preMergeSha], { allowFail: true });

          if (rebase.code !== 0) {
            const conflicts = conflictingFiles(match.path);
            throw new Error(
              `rebasing "${branch}" onto the current tip hit a conflict. Nothing was merged; the target branch ` +
                "is untouched. The story worktree is left mid-rebase for manual resolution:\n" +
                `  cd ${match.path}\n` +
                "  # resolve, then: git rebase --continue (or git rebase --abort)\n" +
                `Conflicting files:\n${conflicts.map((f) => `  ${f}`).join("\n")}`,
            );
          }

          const retryFf = git(root, ["merge", "--ff-only", branch], { allowFail: true });
          if (retryFf.code !== 0) {
            throw new Error(
              `fast-forward merge still failed after rebasing "${branch}": ${retryFf.stderr.trim()}. ` +
                `The story worktree at ${match.path} has already been rebased onto the new tip — nothing was ` +
                "merged, but its state changed; inspect it before retrying.",
            );
          }
        }

        // Two independently-green stories can still combine into something broken
        // (the concrete worry: two migrations that never conflict as text but are
        // incompatible once applied together) — no single story's own verify can see
        // that, since it never ran against the merged result. Re-run the project's
        // validation commands against the target checkout, unconditional on the
        // story's own risk tier: the risk lives in the combination, not in either
        // story alone. Uses the same evidence path `ai-flow verify` writes to, so a
        // failed land is not just a terminal message — it shows up wherever a
        // captured verify already does.
        //
        // skipCoverage: true — the coverage gate reads the diff from the default
        // branch to HEAD, which after this merge is every story's accumulated diff
        // since main, not just the one just landed, and it cannot see a story-scoped
        // test exemption a landed story already earned. Judging the merged result on
        // whether its commands pass, not on a heuristic scoped to the wrong diff, is
        // what this re-verify is for; coverage stays a per-story concern.
        const onProof = !reverify && ffOnly.code === 0 && landOnStoryProof(root, match, branch, found, verifyEntry, preMergeSha);
        if (onProof) return onProof;
        const evidence = verifyStoryOnce({ story: null, skipCoverage: true, unattended: true, runFix: false });
        const evidencePath = writeVerifyEvidence(evidence);
        printVerify(evidence, evidencePath);

        if (!evidence.ok) {
          // Bounded and reversible by construction: only the merge commit `land` just
          // created is undone. The story's own worktree, branch, and lock are never
          // touched, so the fix happens where the story's commits already live and
          // `land` can be retried once it is fixed.
          // lock-exit-ok: same rationale as the `rev-parse HEAD` capture above — an
          // already-proven-valid checkout, on the default fail() path, invisible to
          // check-lock-exit-reachability.js by design.
          git(root, ["reset", "--hard", preMergeSha]);
          throw new Error(
            `post-land validation failed on the merged result. The target branch was reset to its pre-merge ` +
              `commit (${preMergeSha.slice(0, 12)}). The story worktree, branch, and lock at ${match.path} are ` +
              "untouched — fix it there and land again.",
          );
        }

        return finishLand(root, match, branch, found, { evidencePath, storyEntry: verifyEntry });
      },
      { waitTimeoutMs, staleMs },
    );
  } catch (err) {
    fail(err.message);
  }
  notifyLanded(root, branch, result.notice);
  recordVaultLand(result.landed, { root });
}

// worktreeLand's lock body returns `{ landed, notice }`: `landed` is the
// vault's row (story 21-02), `notice` story-26-10's `{ story, report }` for a
// merge that landed here, null on the cleanup-only paths. Both are acted on
// once the lock is released. This sends `notice` as `story.landed` to the
// user's notify.command, if they declared one — after the lock, so a slow
// notifier never holds the next land back. Silent and bounded (10 s); never
// changes land's output or exit.
function notifyLanded(root, branch, landed) {
  if (!landed) return;
  require("./notify").notifyStoryLanded({ root, branch, story: landed.story, report: landed.report });
}

// Story 19-11: on a fast-forward the landed tree is the tree the story's verify
// proved — the re-verify is skipped then, only on an exact match (see
// `reusableStoryProof`); `--reverify` always runs it. `finishLand`'s
// `{ landed, notice }` when the land is done, false when land must re-verify.
function landOnStoryProof(root, match, branch, found, verifyEntry, preMergeSha) {
  const reused = reusableOrRollBack(root, match, verifyEntry, preMergeSha);
  if (!reused) {
    return false;
  }
  log(`re-verify skipped: tree ${reused.tree.slice(0, 12)} was proved by ${reused.file}`);
  return finishLand(root, match, branch, found, { reused, storyEntry: verifyEntry });
}

// Story 36-01: a reuse check that throws (a run file or ledger it cannot read)
// fails closed. The fast-forward already happened, so it is undone the way a red
// re-verify is — back to the pre-merge commit — and the reason is said.
function reusableOrRollBack(root, match, verifyEntry, preMergeSha) {
  try {
    return reusableStoryProof(root, match.path, verifyEntry, (reason) => log(`re-verify needed: ${reason}`));
  } catch (err) {
    const reset = git(root, ["reset", "--hard", preMergeSha], { allowFail: true });
    const where =
      reset.code === 0
        ? `The target branch was reset to its pre-merge commit (${preMergeSha.slice(0, 12)}).`
        : `Resetting the target branch to its pre-merge commit (${preMergeSha.slice(0, 12)}) failed too: ${reset.stderr.trim()}.`;
    throw new Error(
      `checking whether the story's proof covers the landed tree failed: ${err.message}. ${where} The story worktree, ` +
        `branch, and lock at ${match.path} are untouched — fix what cannot be read and land again.`,
    );
  }
}

// Story 19-11: a retry after a crash between the fast-forward and `recordLand`
// lands here. With no land record for the story yet, the same reuse check runs
// and, when it holds, the proof is copied and recorded before the worktree (and,
// runs gitignored, the proof with it) goes. Otherwise nothing is recorded —
// and no re-verify runs here, so an unreadable run file is said as such.
// Returns the vault's row, read before the cleanup (story 21-02).
function recordThenCleanUp(root, match, branch, found) {
  try {
    if (found && !latestLandByStoryDir(root).has(found.story.path)) {
      const verifyEntry = latestVerifyByStoryDir(match.path).get(found.story.path);
      const notRecorded = (reason) => log(`land not recorded: ${reason}`);
      const reused = verifyEntry && verifyEntry.ok === true ? reusableStoryProof(root, match.path, verifyEntry, notRecorded) : null;
      if (reused) {
        recordLand(root, found, branch, { reused, storyEntry: verifyEntry });
      }
    }
  } catch (err) {
    // Best effort: the merge is already in the target; cleanup proceeds as before,
    // and the reason nothing was recorded is said (review round 3).
    log(`land not recorded: ${err.message}`);
  }
  return landCleanupAndRead(root, match, branch, found, "reused");
}

// The landed merge stays: say what proved it, clean the story worktree up
// (reading the vault's row first — story 21-02), say so. Returns
// `{ landed, notice }`: `landed` is that row; `notice` is story-26-10's
// `{ story, report }` for `notifyLanded`, where `report` is the evidence that
// proved the tree: the re-verify's file, or the reused proof's copy in this
// checkout (its story-side name when recording it failed).
function finishLand(root, match, branch, found, proof) {
  const recorded = recordLand(root, found, branch, proof);
  const landed = landCleanupAndRead(root, match, branch, found, proof.reused ? "reused" : "fresh");
  const notice = announceLanded(root, branch, found, proof.evidencePath || recorded || (proof.reused && proof.reused.file));
  return { landed, notice };
}

// Story 19-11: the story's proof, when it proves the tree this checkout now
// holds — the same tree token and policy fingerprint, both recorded (evidence
// from before either field is never reused), and every command the re-verify
// would run among the commands it ran green. Anything else: null, and land
// re-verifies as before. Read after the fast-forward, in this checkout, so a
// local config or a dirty file here that the story never saw is a mismatch.
// The story text and `.coding-flow/` are outside the tree token and are not
// compared: the re-verify this replaces reads neither (`story: null`, no fixers),
// and flow-run writes `## Status: done` after the green verify. Gitignored files
// and a hand-edited run file are not seen either: see docs/rules-and-limits.md.
// And only on a tree the target never ran under that policy: any verify of it in
// the target besides the story's own (red, newer, or simply another run) means
// a full re-verify, so no later run can contradict a reused proof. A run file
// that cannot be read blocks the reuse too: `onBlocked` is told why (story 36-01).
function reusableStoryProof(root, storyRoot, verifyEntry, onBlocked = () => {}) {
  if (!verifyEntry.file || !verifyEntry.treeToken || !verifyEntry.policyFingerprint) {
    return null;
  }

  const tree = currentTreeToken(root);
  const policy = policyFingerprint(root);
  if (tree !== verifyEntry.treeToken || policy !== verifyEntry.policyFingerprint) {
    return null;
  }
  const scan = scanRunFiles(root);
  if (targetRanTree(root, tree, policy, verifyEntry, scan)) {
    return null;
  }
  const blocked = unreadableRunBlock(root, storyRoot, tree, policy, scan);
  if (blocked) {
    onBlocked(blocked);
    return null;
  }

  try {
    const source = path.join(storyRoot, verifyEntry.file);
    const proof = JSON.parse(fs.readFileSync(source, "utf8"));
    const ranGreen = new Set((proof.results || []).filter((item) => item.ok).map((item) => item.command));
    const commands = resolveValidationCommands({ storyDir: null }).commands;

    if (proof.ok !== true || commands.length === 0 || !commands.every((command) => ranGreen.has(command))) {
      return null;
    }
    return { tree, file: verifyEntry.file, source };
  } catch {
    return null;
  }
}

// True when the target holds a verify of this tree and policy that is not the
// story's own run (same file and, when known, the same content id).
function targetRanTree(root, tree, policy, verifyEntry, scan) {
  const own = (entry) => entry.file === verifyEntry.file && (!verifyEntry.id || entry.id === verifyEntry.id);
  return collectAll(root, scan).some(
    (entry) => entry.type === "verify" && entry.treeToken === tree && entry.policyFingerprint === policy && !own(entry),
  );
}

// Story 36-01: a verify run file that cannot be read, in the target or in the
// story worktree (its runs are often gitignored, so a later red run there is
// never in the target), counts as a run of this tree that did not pass when it
// names this tree or its tree cannot be told. Returns why for the first one, or
// null. The target's run files were listed by the caller (`scan`; a target it
// cannot read throws, and land rolls back). Review round 2: a story worktree
// whose run files (or ledger) cannot be read blocks the reuse — land re-verifies —
// rather than aborting a land the target can still verify itself.
function unreadableRunBlock(root, storyRoot, tree, policy, scan) {
  const [inTarget] = unreadableRunsOf(root, tree, policy, scan);
  if (inTarget) {
    return unreadableRunReason(root, inTarget, tree, "the target");
  }
  if (samePath(root, storyRoot)) {
    return null;
  }
  try {
    const [inStory] = unreadableRunsOf(storyRoot, tree, policy);
    return inStory ? unreadableRunReason(storyRoot, inStory, tree, "the story worktree") : null;
  } catch (err) {
    return `the story worktree's run files or ledger cannot be read and may hold a verify of tree ${tree.slice(0, 12)} (${err.message})`;
  }
}

// Story 19-11: what proved the landed tree, written next to the target's other
// run files (`<ts>-land.json`; `status` shows the latest per story). A reused
// proof is copied here first when this checkout does not already have it (the
// run files are often gitignored): the story worktree is about to be removed,
// and a record naming a file that no longer exists is no proof chain.
// The merge has landed by then: a failure to record it is said, never a failed land.
// Returns the recorded evidence path (relative to `root`), null when not recorded.
function recordLand(root, found, branch, { reused = null, evidencePath = null, storyEntry }) {
  try {
    const evidence = reused ? copyProof(root, reused) : relativePath(root, evidencePath);

    writeTimestampedEvidence(path.join(root, ".coding-flow", "runs"), "land", {
      generatedAt: new Date().toISOString(),
      story: found.story.path,
      branch,
      commit: git(root, ["rev-parse", "HEAD"], { allowFail: true }).stdout.trim() || null,
      provedBy: { evidence, reused: Boolean(reused) },
      storyEvidence: storyEntry.file || null,
    });
    return evidence;
  } catch (err) {
    log(`Landed, but recording which evidence proved it failed: ${err.message}`);
    return null;
  }
}

// The reused proof in the target, under its own name when that file is absent or
// holds the same bytes; another run already there under that name keeps its file,
// and the proof goes to a fresh `*-verify.json` name. Written through a temporary
// file and a rename, as `writeJson` does, so a crash never leaves half a proof.
function copyProof(root, reused) {
  const content = fs.readFileSync(reused.source);
  let evidence = reused.file;
  const existing = path.join(root, evidence);
  if (fs.existsSync(existing)) {
    if (fs.readFileSync(existing).equals(content)) {
      return evidence;
    }
    const stem = evidence.replace(/-verify\.json$/, "");
    let n = 1;
    while (fs.existsSync(path.join(root, `${stem}-${n}-verify.json`))) n += 1;
    evidence = `${stem}-${n}-verify.json`;
  }
  const target = path.join(root, evidence);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmpPath = `${target}.${process.pid}.${require("crypto").randomBytes(6).toString("hex")}.tmp`;
  fs.writeFileSync(tmpPath, content);
  try {
    fs.renameSync(tmpPath, target);
  } catch (error) {
    fs.rmSync(tmpPath, { force: true });
    throw error;
  }
  return evidence;
}

// Truthy (`{ landed }`, the vault row read before cleanup — story 21-02) when there is nothing to merge: the target already has the branch
// (cleanup only, as always), or — story 29-09 — GitHub merged the branch's PR:
// this checkout fast-forwards to the remote base, then the worktree and branch
// go. Throws, nothing removed, when that cannot be done safely — or when,
// under `ship: "story"`, gh cannot say whether GitHub merged it.
function landedElsewhere(root, match, branch, found) {
  if (git(root, ["merge-base", "--is-ancestor", branch, "HEAD"], { allowFail: true }).code === 0) {
    refuseWhilePrOpen(root, branch, (message) => {
      throw new Error(message);
    });
    const landed = recordThenCleanUp(root, match, branch, found);
    log(`Already landed: "${branch}" had nothing new for this branch. Worktree and branch cleaned up.`);
    return { landed };
  }

  const pr = mergedOrRefuse(root, branch, (message) => {
    throw new Error(message);
  });
  if (!pr) return false;

  fastForwardToMergedPr(root, branch, pr);
  const landed = landCleanupAndRead(root, match, branch, found, "reused");
  log(
    `Merged on GitHub (PR #${pr.number}): "${pr.base}" fast-forwarded to origin/${pr.base}, no second merge. ` +
      "Worktree removed and branch deleted.",
  );
  sayDeployTodos(root, found);
  return { landed };
}

// The branch's merged PR, or null; `refuse(message)` when the ship mode says a
// local land is not safe (story 29-09, `landGate`), and says why it lands
// locally when there is no GitHub origin.
function mergedOrRefuse(root, branch, refuse) {
  const gate = landGate(root, branch, shipMode(readConfig(root)));
  if (gate.refuse) refuse(gate.refuse);
  if (gate.note) log(gate.note);
  return gate.merged;
}

// Under `ship: "story"`, the already-landed cleanup keeps the worktree and
// branch while the branch's PR is open (GitHub merges it) or closed unmerged:
// `refuse(message)` says so. An unread PR does not stop it: nothing is merged.
function refuseWhilePrOpen(root, branch, refuse) {
  if (shipMode(readConfig(root)) !== "story") return;
  const gate = landGate(root, branch, "story");
  if (gate.pullRequest) refuse(gate.refuse);
}

// Brings this checkout to the remote base that holds the merged PR. Refuses a
// checkout on another branch, a PR whose head GitHub did not report, a branch
// with commits its PR never had (they would be lost with the branch), and a
// base that cannot fast-forward.
function fastForwardToMergedPr(root, branch, pr) {
  const here = git(root, ["rev-parse", "--abbrev-ref", "HEAD"], { allowFail: true }).stdout.trim();
  if (here !== pr.base) {
    throw new Error(`"${branch}"'s pull request was merged into "${pr.base}" on GitHub, but this checkout is on "${here}" — run land from a checkout of "${pr.base}".`);
  }
  if (!pr.head) {
    throw new Error(`"${branch}": GitHub did not report the head commit of its merged pull request #${pr.number} — nothing was removed; the branch may hold commits the PR never had. Check the PR, then run land again.`);
  }
  const tip = git(root, ["rev-parse", branch], { allowFail: true }).stdout.trim();
  if (tip !== pr.head && git(root, ["merge-base", "--is-ancestor", branch, pr.head], { allowFail: true }).code !== 0) {
    throw new Error(`"${branch}" has commits that are not in its merged pull request #${pr.number} — nothing was removed; ship them in a new pull request first.`);
  }
  const fetch = git(root, ["fetch", "origin", pr.base], { allowFail: true });
  if (fetch.code !== 0) {
    throw new Error(`"${branch}"'s pull request was merged on GitHub, but \`git fetch origin ${pr.base}\` failed: ${fetch.stderr.trim()}`);
  }
  const ff = git(root, ["merge", "--ff-only", "FETCH_HEAD"], { allowFail: true });
  if (ff.code !== 0) {
    throw new Error(`"${pr.base}" cannot fast-forward to origin/${pr.base} (it has commits GitHub does not) — nothing was merged or removed: ${ff.stderr.trim()}`);
  }
}

// Says the land and returns what landed, for the notification sent once the
// land lock is released (story 26-10).
function announceLanded(root, branch, found, report) {
  log(`Landed: "${branch}" merged. Worktree removed and branch deleted.`);
  sayDeployTodos(root, found);
  return { story: found.story.path, report };
}

// story-26-07: the landed stories' open `before: deploy` items, said out loud
// after the land — `found.story` for a land, `found.stories` (every story of
// the chain) for an autoland. Never blocks, never fails the land: a read error
// says nothing.
function sayDeployTodos(root, found) {
  try {
    const { openDeployTodos, printDeployTodos } = require("./todo");
    const stories = found && found.stories ? found.stories : found && found.story ? [found.story.path] : [];
    printDeployTodos(openDeployTodos(root, stories));
  } catch {
    // best effort only
  }
}

// Extracts positional arguments, ignoring flags and the value of flags that take
// one (--from/--deps/--story). Without this, `add --story x` would take
// "--story" as the positional name.
function positionalArgs(args) {
  const valueFlags = new Set(["--from", "--deps", "--story"]);
  const out = [];
  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];
    if (token.startsWith("-")) {
      if (!token.includes("=") && valueFlags.has(token)) {
        i += 1;
      }
      continue;
    }
    out.push(token);
  }
  return out;
}

// `place` and `autoland` are deliberately NOT handled here — `ai-flow.js`
// intercepts both before a call ever reaches this dispatcher (see its own
// comments next to those two branches), to avoid a circular require between
// this file and worktree-plan.js. The fallback message below still lists
// them: they are valid `ai-flow worktree <sub>` subcommands from a user's
// point of view, even though this function's own `sub` branches never see
// them in practice.
// Where a story's work lives when it is not here: its linked worktree (branch
// named after the story directory, the mapping `status` uses), when that
// worktree holds commits this checkout does not have, or uncommitted changes.
// `null` when the story has no other worktree, or nothing there is missing
// here. Read-only. Lets every story-targeted command say "the work is over
// there" instead of judging this checkout's copy (DOGFOODING, 2026-10-16:
// `/flow-review` concluded a story was unimplemented while its work sat in a
// worktree).
function storyWorkElsewhere(cwd, storyPath) {
  if (!storyPath) return null;
  const branch = path.basename(String(storyPath).replace(/[\\/]+$/, ""));
  const { isRepo, root, entries } = collectWorktrees(cwd);
  if (!isRepo || !branch.startsWith("story-")) return null;

  const entry = entries.find((e) => !e.bare && e.branch === branch);
  if (!entry || samePath(entry.path, root)) return null;

  const count = git(root, ["rev-list", "--count", `HEAD..${branch}`], { allowFail: true });
  const ahead = count.code === 0 ? Number(count.stdout.trim()) || 0 : 0;
  const dirty = realDirtyLines(entry.path).length;
  if (ahead === 0 && dirty === 0) return null;

  return { path: entry.path, relative: relativePath(cwd, entry.path), branch, ahead, dirty };
}

// A subcommand that writes and has no preview must refuse `--dry-run`, never
// ignore it: ignoring it runs the real thing for someone who asked to look.
function refuseDryRun(sub, dryRun) {
  if (dryRun) {
    fail(`worktree ${sub} does not support --dry-run; nothing was done.`);
  }
}

function worktreeCommand({ commandArgs, from, deps, dryRun, force, cwd, story, reverify = false }) {
  const sub = commandArgs[0];
  const name = positionalArgs(commandArgs.slice(1))[0];

  if (sub === "add") {
    worktreeAdd(name, { from, deps, dryRun, cwd, story });
  } else if (sub === "list" || sub === "ls") {
    worktreeList({ cwd });
  } else if (sub === "remove" || sub === "rm") {
    worktreeRemove(name, { force, dryRun, cwd });
  } else if (sub === "lock") {
    refuseDryRun(sub, dryRun);
    worktreeLock(story, { cwd });
  } else if (sub === "unlock") {
    refuseDryRun(sub, dryRun);
    worktreeUnlock({ cwd, story, force });
  } else if (sub === "land") {
    worktreeLand(name, { cwd, story, dryRun, reverify });
  } else {
    fail(`unknown worktree subcommand: "${sub || ""}". Use add, list, remove, lock, unlock, land, place or autoland.`);
  }
}

module.exports = {
  sayDeployTodos,
  worktreeCommand,
  collectWorktrees,
  realDirtyLines,
  storyWorkElsewhere,
  worktreeAdd,
  worktreeDest,
  requireRepo,
  resolveStory,
  landLockTimeouts,
  reusableStoryProof,
  recordLand,
};
