"use strict";

// The vault (story 21-02): one Markdown folder the maintainer owns, readable in
// Obsidian, where every project Coding Flow runs on writes what it learned.
//
// Opt-in, like Herdr (herdr.js): off and silent until a vault is provided —
// `ai-flow vault init <path>` records `vault.path` in the user's global config
// ($XDG_CONFIG_HOME/coding-flow/config.json, else ~/.config/coding-flow/config.json),
// or `AI_FLOW_VAULT=<absolute path>` names one for a shell. `AI_FLOW_VAULT=0`
// turns it off even when a path is recorded. Off, no command writes or prints
// anything about a vault; only `vault status` says it is off.
//
// This file is the only writer (the storage seam): callers hand it a kind, a
// subject and a content (`openVault(...).write(kind, subject, content)`), never
// a path. It writes only under `coding-flow/`, never the vault's human zones
// (Home.md, inbox/, preferences/, _templates/, AGENTS.md). Every write is a
// temp file in the same folder, then a rename. When the vault is the root of its
// own git repository, the files just written — those alone — are committed;
// nothing is ever pushed (the vault's own hook does that). Every vault git call
// is bounded (`vault.gitTimeoutSec`, 30 s by default), never prompts, and never
// follows a GIT_DIR inherited from a hook; the read, the write and the commit
// hold the vault's own lock (`coding-flow/.lock`), shared by every project.
// `coding-flow/.gitignore` keeps that lock and the temp files out of the
// owner's own commits (Obsidian Git, `git add -A`).
//
// Zero dependencies; `git` is an optional shell-out.

const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const { readJson, writeJson, samePath, canonicalPath, log } = require("./util");
const { withFileLock } = require("./placement-store");
const { readHarnessConfig } = require("./harness-config");
const { getSecretPatterns } = require("./security-policy");
const { sanitizePayload } = require("./vault-sanitize");

const LAYOUT = [
  "coding-flow",
  "coding-flow/projects",
  "coding-flow/patterns",
  "coding-flow/proposals",
  "coding-flow/experiments",
  "coding-flow/playbooks",
];
const MONTH = /^\d{4}-\d{2}$/;
const HEADER = "| Date | Story | Title | Mode | Rounds | Verdicts | P0 | P1 | P2 | P3 | PR | Proof | Duration |";

function isDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

// --- the user's global config (26-10's machine config absorbs this later) ---

function globalConfigPath(env = process.env) {
  const xdg = env.XDG_CONFIG_HOME;
  const base = xdg && path.isAbsolute(xdg) ? xdg : path.join(env.HOME || os.homedir(), ".config");
  return path.join(base, "coding-flow", "config.json");
}

// The config as an object. `strict`: a file that exists and does not parse is
// an error (it is the user's, and is never overwritten), not an empty config.
function readGlobalConfig(env = process.env, { strict = false } = {}) {
  const file = globalConfigPath(env);
  const unreadable = {};
  const config = readJson(file, unreadable);
  if (config === unreadable && strict && fs.existsSync(file)) {
    throw new Error(`${file} is not valid JSON; fix it by hand, nothing was changed`);
  }
  return config && typeof config === "object" && !Array.isArray(config) ? config : {};
}

function vaultSettings(env = process.env) {
  const vault = readGlobalConfig(env).vault;
  return vault && typeof vault === "object" && !Array.isArray(vault) ? vault : {};
}

function recordVaultPath(env, vaultPath) {
  const config = readGlobalConfig(env, { strict: true });
  const vault = config.vault && typeof config.vault === "object" ? config.vault : {};
  writeJson(globalConfigPath(env), { ...config, vault: { ...vault, path: vaultPath } });
}

// --- on / off -----------------------------------------------------------------

// `{ on, source: "env" | "config" | "off", path }`. The environment wins over
// the config, both ways.
function vaultState(env = process.env) {
  const named = env.AI_FLOW_VAULT;
  if (named === "0") return { on: false, source: "env", path: null };
  if (named) return { on: true, source: "env", path: named };
  const recorded = vaultSettings(env).path;
  if (typeof recorded === "string" && recorded) return { on: true, source: "config", path: recorded };
  return { on: false, source: "off", path: null };
}

function vaultActive(env = process.env) {
  return vaultState(env).on;
}

// --- where a vault may live ----------------------------------------------------

function pathProblem(target, platform = process.platform) {
  if (platform !== "win32" && /^[A-Za-z]:[\\/]/.test(target)) {
    const rest = target.slice(3).replace(/\\/g, "/");
    return `"${target}" is a Windows path; from here it is /mnt/${target[0].toLowerCase()}/${rest}`;
  }
  if (!path.isAbsolute(target)) return `the vault path must be absolute, got "${target}"`;
  return null;
}

function nearestDir(dir) {
  let current = dir;
  while (!isDir(current)) {
    const up = path.dirname(current);
    if (up === current) return current;
    current = up;
  }
  return current;
}

// A timed-out rev-parse is an error, never "not in a repository": that would
// let a folder inside another repository pass as a vault.
function repoTopLevel(dir, env = process.env) {
  const res = git(nearestDir(dir), ["rev-parse", "--show-toplevel"], env);
  if (timedOut(res)) throw new Error(`git rev-parse did not finish within ${gitTimeoutMs(env) / 1000}s in ${nearestDir(dir)}`);
  return res.status === 0 && res.stdout.trim() ? res.stdout.trim() : null;
}

// What says a folder is a project, not a vault. `.coding-flow/` always does;
// the others only while the folder is not a vault yet (no marker README).
const PROJECT_FILES = ["package.json", "pyproject.toml", "Cargo.toml", "go.mod", "pom.xml", "build.gradle", "Gemfile", "composer.json", "epics"];

// Whether `coding-flow/README.md` is there and says `type: coding-flow-index`
// in its frontmatter: what `vault init` writes, and what every write requires.
function isMarkedVault(vault) {
  let text = "";
  try {
    text = fs.readFileSync(path.join(vault, "coding-flow", "README.md"), "utf8");
  } catch {
    return false;
  }
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  return Boolean(front && /^type:\s*coding-flow-index\s*$/m.test(front[1]));
}

function projectProblem(vault) {
  const project = "a project's own repository is never a vault (every land would commit onto its branch)";
  if (fs.existsSync(path.join(vault, ".coding-flow"))) return `${vault} holds .coding-flow/: ${project}`;
  const found = isMarkedVault(vault) ? null : PROJECT_FILES.find((name) => fs.existsSync(path.join(vault, name)));
  return found ? `${vault} holds ${found}: ${project}` : null;
}

// Why this folder cannot be a vault, or null. A folder inside another
// repository's working tree is refused; the root of its own repository is not.
function locationProblem(vault, env) {
  const top = repoTopLevel(vault, env);
  if (top && !samePath(top, vault)) {
    return `${vault} is inside the git working tree of ${top}; a vault lives outside every project (the root of its own repository is fine)`;
  }
  return null;
}

function initRefusal(target, { adopt, env }) {
  const problem = pathProblem(target);
  if (problem) return problem;
  const vault = path.resolve(target);
  if (fs.existsSync(vault) && !isDir(vault)) return `${vault} is a file, not a folder`;
  const elsewhere = locationProblem(vault, env) || (isDir(vault) && projectProblem(vault));
  if (elsewhere) return elsewhere;
  const occupied = isDir(vault) && fs.readdirSync(vault).some((name) => name !== ".git");
  if (occupied && !isDir(path.join(vault, "coding-flow")) && !adopt) {
    return `${vault} is not empty and has no coding-flow/ folder; run again with --adopt to keep every file there and only add what is missing`;
  }
  return null;
}

// --- writing ------------------------------------------------------------------

function atomicWrite(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  fs.writeFileSync(tmp, content);
  try {
    fs.renameSync(tmp, file);
  } catch (error) {
    fs.rmSync(tmp, { force: true });
    throw error;
  }
}

function readmeText() {
  return [
    "---",
    "type: coding-flow-index",
    "---",
    "",
    "# Coding Flow",
    "",
    "Written by `ai-flow`, one way: nothing here is read back by a run. Only this",
    "folder is written; the rest of the vault is yours.",
    "",
    "- `projects/<alias>/<alias>.md`: one note per project, linked from its other notes.",
    "- `projects/<alias>/landed/<yyyy-mm>.md`: one row per landed story (rounds, findings, PR, duration).",
    "- `projects/<alias>/events/<yyyy-mm>.jsonl`: the same, as sanitized events.",
    "- `projects/<alias>/insights/` and `epics/`: insights and epic reports, once those exports exist.",
    "- `patterns/`, `proposals/`, `experiments/`, `playbooks/`: what is learned across projects.",
    "",
    "Only repo-relative paths, metrics, categories, ids, slugs and titles are written:",
    "no source, command output, transcript, env value, absolute path, host or user name.",
    "",
  ].join("\n");
}

const IGNORE_TEXT = [
  "# Written by ai-flow: the vault lock and half-written temp files are never committed.",
  ".lock",
  "*.tmp",
  "",
].join("\n");

function landedNote(alias, month) {
  return [
    "---",
    "type: coding-flow-landed",
    `project: ${alias}`,
    `month: ${month}`,
    "---",
    "",
    `# ${alias}: stories landed in ${month}`,
    "",
    `Project: [[coding-flow/projects/${alias}/${alias}|${alias}]] · Index: [[coding-flow/README|Coding Flow]]`,
    "",
    HEADER,
    `|${" --- |".repeat(13)}`,
    "",
  ].join("\n");
}

function projectNote(alias, id) {
  return [
    "---",
    "type: coding-flow-project",
    `project: ${alias}`,
    `project-id: ${id}`,
    "---",
    "",
    `# ${alias}`,
    "",
    "What Coding Flow learned on this project. Its landed stories are in `landed/`, one note a month,",
    "each linking back here. Index: [[coding-flow/README|Coding Flow]].",
    "",
  ].join("\n");
}

function cell(value) {
  return value === undefined || value === null || value === "" ? "—" : String(value).replace(/\|/g, "\\|");
}

function duration(minutes) {
  if (!Number.isInteger(minutes)) return undefined;
  return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`;
}

function rowOf(entry) {
  const findings = entry.findings;
  const count = (key) => (findings ? findings[key] || 0 : undefined);
  return `| ${[
    entry.date && entry.date.slice(0, 10), entry.story, entry.title, entry.mode, entry.rounds,
    entry.verdicts && entry.verdicts.join(", "), count("p0"), count("p1"), count("p2"), count("p3"),
    entry.pr && `#${entry.pr}`, entry.proof, duration(entry.durationMin),
  ].map(cell).join(" | ")} |`;
}

const KINDS = {
  landed: (alias, month) => `coding-flow/projects/${alias}/landed/${month}.md`,
  event: (alias, month) => `coding-flow/projects/${alias}/events/${month}.jsonl`,
  project: (alias) => `coding-flow/projects/${alias}/${alias}.md`,
  ignore: () => "coding-flow/.gitignore",
};

// The file's next content for this kind, or null when there is nothing to add.
function nextContent(kind, before, { alias, subject, content }) {
  if (kind === "landed") {
    const base = before === null ? landedNote(alias, subject) : before.endsWith("\n") ? before : `${before}\n`;
    return `${base}${rowOf(content)}\n`;
  }
  if (kind === "event") return `${before || ""}${JSON.stringify(content)}\n`;
  return before === null ? content : null;
}

function writeKind(vault, alias, kind, subject, content, dryRun) {
  if (!KINDS[kind]) throw new Error(`unknown vault kind "${kind}"`);
  if ((kind === "landed" || kind === "event") && !MONTH.test(subject)) throw new Error(`a ${kind} note needs a yyyy-mm month, got "${subject}"`);
  const rel = KINDS[kind](alias, subject);
  const file = path.join(vault, ...rel.split("/"));
  const before = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
  const after = nextContent(kind, before, { alias, subject, content });
  if (after === null) return null;
  if (!dryRun) atomicWrite(file, after);
  return rel;
}

// --- git, bounded ------------------------------------------------------------------

// Set by git for its hooks: inherited (a land run from a project's hook), they
// would point the vault's git at the project's repository and index. The same
// list as red-at-base.js's `treeEnvironment`.
const REPOSITORY_ENV = ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_COMMON_DIR", "GIT_PREFIX"];
const GIT_TIMEOUT_SEC = 30;

function gitEnvironment(env) {
  const clean = { ...env, GIT_TERMINAL_PROMPT: "0" };
  for (const name of REPOSITORY_ENV) delete clean[name];
  return clean;
}

function gitTimeoutMs(env = process.env) {
  const sec = vaultSettings(env).gitTimeoutSec;
  return (typeof sec === "number" && sec > 0 ? sec : GIT_TIMEOUT_SEC) * 1000;
}

// Every git call of the vault (and of vault-land.js on the project): bounded,
// with no prompt and no inherited repository. On POSIX, SIGTERM, not SIGKILL:
// git removes its own lock files on SIGTERM. On Windows any kill is
// TerminateProcess, which gives git no such chance (SIGKILL here is the same
// thing, and is how a test plays it): `releasingLock` cleans up after it.
function killSignalFor(platform) {
  return platform === "win32" ? "SIGKILL" : "SIGTERM";
}

function git(cwd, args, env = process.env, { stdio = ["ignore", "pipe", "pipe"], platform = process.platform } = {}) {
  return spawnSync("git", args, { cwd, encoding: "utf8", env: gitEnvironment(env), stdio, timeout: gitTimeoutMs(env), killSignal: killSignalFor(platform) });
}

function timedOut(res) {
  return Boolean(res.error && res.error.code === "ETIMEDOUT");
}

// --- the project ----------------------------------------------------------------

// The main checkout, also from one of its worktrees: its name is the alias.
function mainCheckout(root) {
  const res = git(root, ["rev-parse", "--git-common-dir"]);
  return res.status === 0 && res.stdout.trim() ? path.dirname(path.resolve(root, res.stdout.trim())) : root;
}

function slugify(name) {
  return name.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[-.]+|-+$/g, "") || "project";
}

function projectAlias(root) {
  const config = readJson(path.join(root, ".coding-flow", "config.json"), {});
  const alias = config && config.vault && config.vault.alias;
  return slugify(typeof alias === "string" && alias.trim() ? alias.trim() : path.basename(mainCheckout(root)));
}

// Who the alias belongs to, without naming a path: the repository's first
// commit, hashed (the same in every clone and worktree).
function projectId(root) {
  const res = git(root, ["rev-list", "--max-parents=0", "HEAD"]);
  const first = res.status === 0 ? res.stdout.trim().split(/\s+/).sort()[0] : "";
  return crypto.createHash("sha256").update(first || canonicalPath(mainCheckout(root))).digest("hex").slice(0, 16);
}

function claimProject(vault, root, dryRun) {
  const id = projectId(root);
  const note = path.join(vault.path, ...KINDS.project(vault.alias).split("/"));
  if (fs.existsSync(note)) {
    const owner = /^project-id:\s*(\S+)/m.exec(fs.readFileSync(note, "utf8"));
    if (owner && owner[1] !== id) {
      throw new Error(
        `the alias "${vault.alias}" belongs to another project in the vault; ` +
          'set "vault": { "alias": "<another name>" } in .coding-flow/config.json',
      );
    }
    return;
  }
  vault.write("project", vault.alias, projectNote(vault.alias, id), { dryRun });
}

// The vault named by the env or the config, ready to write, or null when off.
function openVault({ root, env = process.env }) {
  const state = vaultState(env);
  if (!state.on) return null;
  const problem = pathProblem(state.path);
  if (problem) throw new Error(problem);
  const vaultPath = path.resolve(state.path);
  if (!isDir(vaultPath)) throw new Error(`the vault folder ${vaultPath} does not exist; run \`ai-flow vault init <path>\``);
  const elsewhere = locationProblem(vaultPath, env) || projectProblem(vaultPath);
  if (elsewhere) throw new Error(elsewhere);
  if (!isMarkedVault(vaultPath)) {
    throw new Error(`${vaultPath} is not a vault yet (no coding-flow/README.md of type coding-flow-index); run \`ai-flow vault init ${vaultPath}\``);
  }
  const alias = projectAlias(root);
  const written = [];
  return {
    path: vaultPath,
    alias,
    source: state.source,
    written,
    write(kind, subject, content, { dryRun = false } = {}) {
      const rel = writeKind(vaultPath, alias, kind, subject, content, dryRun);
      if (rel && !written.includes(rel)) written.push(rel);
      return rel;
    },
  };
}

// --- committing its own files --------------------------------------------------

function firstLine(text) {
  return (text || "").trim().split(/\r?\n/)[0] || "no output";
}

// `git commit` with no pipe a hook's children could hold open (a push left
// running in the background would keep a pipe, and so the land, waiting): its
// stdout is ignored, its stderr goes to a temp file read afterwards.
function commitQuietly(vaultPath, files, message, env, opts) {
  const errFile = path.join(os.tmpdir(), `coding-flow-vault-commit-${process.pid}-${crypto.randomBytes(4).toString("hex")}.err`);
  const fd = fs.openSync(errFile, "w");
  try {
    const res = git(vaultPath, ["commit", "-q", "-m", message, "--", ...files], env, { ...opts, stdio: ["ignore", "ignore", fd] });
    return { ...res, stderr: fs.readFileSync(errFile, "utf8") };
  } finally {
    fs.closeSync(fd);
    fs.rmSync(errFile, { force: true });
  }
}

function commitFailure(commit, env) {
  if (timedOut(commit)) return `the vault commit did not finish within ${gitTimeoutMs(env) / 1000}s (a hook waiting on the network or a prompt?)`;
  return `the vault commit failed: ${firstLine(commit.stderr)}`;
}

// A git call that only reads the vault: a timeout is an error, never an
// answer (a slow rev-parse is not "not a repository").
function askVault(vaultPath, args, env, opts) {
  const res = git(vaultPath, args, env, opts);
  if (timedOut(res)) throw new Error(`git ${args[0]} did not finish within ${gitTimeoutMs(env) / 1000}s in the vault; its files are written, not committed (commit them in the vault by hand; vault export does not retry them)`);
  return res;
}

function headOf(vaultPath, env, opts) {
  const res = askVault(vaultPath, ["rev-parse", "-q", "--verify", "HEAD"], env, opts);
  return res.status === 0 ? res.stdout.trim() : null;
}

// Runs a git call that writes the vault's index. On Windows only, an
// `index.lock` that was not there before and is there after a timeout was left
// by the killed git (TerminateProcess gives it no chance to clean up); it is
// removed and named, or every later vault commit would fail. On POSIX git
// removes its own lock on SIGTERM, so a lock found there belongs to someone
// else (the owner's own git, or a hook's) and is never touched.
function releasingLock(vaultPath, platform, run) {
  const lock = path.join(vaultPath, ".git", "index.lock");
  const before = fs.existsSync(lock);
  const res = run();
  if (platform === "win32" && timedOut(res) && !before && fs.existsSync(lock)) {
    fs.rmSync(lock, { force: true });
    process.stderr.write(`vault: removed ${lock}, left by a git call killed at its timeout\n`);
  }
  return res;
}

function commitOwnFiles(vaultPath, files, message, env = process.env, { platform = process.platform } = {}) {
  if (files.length === 0 || vaultSettings(env).commit === false) return false;
  const opts = { platform };
  const top = askVault(vaultPath, ["rev-parse", "--show-toplevel"], env, opts);
  if (top.status !== 0 || !samePath(top.stdout.trim(), vaultPath)) return false;
  const staged = askVault(vaultPath, ["diff", "--cached", "--name-only"], env, opts);
  if (staged.status === 0 && staged.stdout.trim()) {
    throw new Error("the vault's index already holds staged changes ai-flow did not make; its files are written, not committed (commit them in the vault by hand; vault export does not retry them)");
  }
  const head = headOf(vaultPath, env, opts);
  const add = releasingLock(vaultPath, platform, () => git(vaultPath, ["add", "--", ...files], env, opts));
  if (add.status !== 0) throw new Error(`git add failed in the vault: ${timedOut(add) ? "timed out" : firstLine(add.stderr)}`);
  const commit = releasingLock(vaultPath, platform, () => commitQuietly(vaultPath, files, message, env, opts));
  if (commit.status === 0) return true;
  // A post-commit hook that hangs or fails comes after the commit: HEAD says
  // whether it was made, not git's exit.
  if (headOf(vaultPath, env, opts) !== head) {
    process.stderr.write(`vault: committed, but the vault's hook did not finish${timedOut(commit) ? ` within ${gitTimeoutMs(env) / 1000}s` : ` (${firstLine(commit.stderr)})`}\n`);
    return true;
  }
  releasingLock(vaultPath, platform, () => git(vaultPath, ["reset", "-q", "--", ...files], env, opts));
  throw new Error(`${commitFailure(commit, env)}; its files are written, not committed (commit them in the vault by hand; vault export does not retry them)`);
}

// The vault lock's stale age outlasts every bounded git call it can hold over
// (about seven: rev-parse, diff, HEAD, add, commit, HEAD, reset, and the
// project's rev-list), and a writer waits a little longer than that.
function vaultLockTimes(env = process.env) {
  const staleMs = 8 * gitTimeoutMs(env) + 10000;
  return { staleMs, waitTimeoutMs: staleMs + 5000 };
}

// The vault's own lock, shared by every project and clone writing to it: held
// over the read of what is there, the writes and the commit. A writer that
// finds it taken says so before it waits.
function withVaultLock(vaultPath, env, fn) {
  const lock = path.join(vaultPath, "coding-flow", ".lock");
  const times = vaultLockTimes(env);
  if (fs.existsSync(lock)) {
    process.stderr.write(`vault: waiting for the vault lock ${lock} (another writer, or one killed: taken over after ${Math.round(times.staleMs / 1000)}s)\n`);
  }
  return withFileLock(lock, fn, times);
}

// --- exporting -------------------------------------------------------------------

// The defaults, always, plus the project's own patterns: a project's
// `secretPatterns` add to the check here, they never replace it.
function secretPatternsOf(root) {
  const defaults = getSecretPatterns(null);
  try {
    const config = readHarnessConfig(root).config;
    return config && Array.isArray(config.secretPatterns) ? [...defaults, ...getSecretPatterns(config)] : defaults;
  } catch {
    return defaults;
  }
}

// The story slugs already in this project's event files.
function eventStories(vaultPath, alias) {
  const dir = path.join(vaultPath, "coding-flow", "projects", alias, "events");
  const stories = new Set();
  if (!isDir(dir)) return stories;
  for (const name of fs.readdirSync(dir).filter((n) => n.endsWith(".jsonl"))) {
    for (const line of fs.readFileSync(path.join(dir, name), "utf8").split(/\r?\n/)) {
      const event = readEvent(line);
      if (event && typeof event.story === "string") stories.add(event.story);
    }
  }
  return stories;
}

function readEvent(line) {
  try {
    return line.trim() ? JSON.parse(line) : null;
  } catch {
    return null;
  }
}

// The story slugs already in this project's landed notes.
function landedStories(vaultPath, alias) {
  const dir = path.join(vaultPath, "coding-flow", "projects", alias, "landed");
  const stories = new Set();
  if (!isDir(dir)) return stories;
  for (const name of fs.readdirSync(dir).filter((n) => n.endsWith(".md"))) {
    for (const line of fs.readFileSync(path.join(dir, name), "utf8").split(/\r?\n/)) {
      const row = /^\| [^|]+ \| ([^|\s]+) \|/.exec(line);
      if (row && row[1] !== "Story" && row[1] !== "---") stories.add(row[1]);
    }
  }
  return stories;
}

function sanitizeAll(payloads, vault, root) {
  const patterns = secretPatternsOf(root);
  const clean = payloads.map((payload) => sanitizePayload({ ...payload, project: vault.alias }, { patterns }));
  const refused = clean.find((result) => result.refused);
  if (refused) {
    throw new Error(`export refused: the secret detector fired on the field "${refused.refused.field}" (${refused.refused.pattern}); nothing was written`);
  }
  const entries = clean.map((result) => result.value);
  if (entries.some((entry) => entry.project !== vault.alias)) {
    throw new Error(`export refused: the project alias "${vault.alias}" names the user or the host; set "vault": { "alias": "<another name>" } in .coding-flow/config.json`);
  }
  return entries;
}

// Writes, for each entry, the landed row and the event the vault does not hold
// yet (each checked on its own: a row written once its event failed gets that
// event on the next export). Returns the stories whose row was written.
function writeEntries(vault, entries, dryRun) {
  const rows = landedStories(vault.path, vault.alias);
  const events = eventStories(vault.path, vault.alias);
  const written = [];
  for (const entry of entries.filter((e) => e.story && e.month)) {
    if (!events.has(entry.story)) vault.write("event", entry.month, entry, { dryRun });
    events.add(entry.story);
    if (rows.has(entry.story)) continue;
    vault.write("landed", entry.month, entry, { dryRun });
    rows.add(entry.story);
    written.push(entry.story);
  }
  return written;
}

// What was written is committed even when a later write failed; the write's
// error is the one said.
function writeAndCommit(vault, root, entries, { env, dryRun }) {
  let stories = [];
  let failure = null;
  try {
    vault.write("ignore", null, IGNORE_TEXT, { dryRun });
    claimProject(vault, root, dryRun);
    stories = writeEntries(vault, entries, dryRun);
  } catch (err) {
    failure = err;
  }
  // Built from the sanitized entries, never from a raw payload.
  const message = `vault: ai-flow ${vault.alias} ${stories.length === 1 ? stories[0] : "export"}`;
  const committed = !dryRun && commitOwnFiles(vault.path, vault.written, message, env);
  if (failure) throw failure;
  return { stories, committed };
}

// Writes one landed row and one event per payload whose story is not in the
// vault yet. Every payload is sanitized first; one the secret detector fires on
// refuses the whole export before anything is written. The vault's lock is held
// from the read of what is there to the commit.
function exportLanded(payloads, { root, env = process.env, dryRun = false }) {
  const vault = openVault({ root, env });
  if (!vault) return null;
  const entries = sanitizeAll(payloads, vault, root);
  const run = () => writeAndCommit(vault, root, entries, { env, dryRun });
  const { stories, committed } = dryRun ? run() : withVaultLock(vault.path, env, run);
  const rows = stories.length;
  const unwritable = entries.filter((entry) => !entry.story || !entry.month).map((entry) => (entry.story ? "month" : "story"));
  return { vault: vault.path, alias: vault.alias, rows, skipped: payloads.length - rows, unwritable, files: vault.written, committed, dryRun };
}

// The land's export point: one row for the story just landed. Never throws and
// never changes the land's exit code: a failure is one line on stderr. Off, it
// does nothing at all.
function recordLand(payload, { root, env = process.env } = {}) {
  if (!payload || !vaultActive(env)) return null;
  try {
    const result = exportLanded([payload], { root, env });
    if (result && result.rows > 0) {
      log(`vault: ${payload.story} recorded in ${result.files.find((file) => file.includes("/landed/"))}${result.committed ? " (committed)" : ""}`);
    }
    if (result && result.unwritable.length > 0) {
      process.stderr.write(`vault: no row written (the field "${result.unwritable[0]}" was dropped: not its shape, or it names the user or the host)\n`);
    }
    return result;
  } catch (err) {
    process.stderr.write(`vault: ${err.message}\n`);
    return null;
  }
}

// --- init and status ------------------------------------------------------------

// Creates what is missing of the layout and `coding-flow/README.md`, never
// touching a file already there, and records the path in the global config.
function vaultInit(target, { adopt = false, dryRun = false, env = process.env } = {}) {
  const refusal = initRefusal(target, { adopt, env });
  if (refusal) throw new Error(refusal);
  const vaultPath = path.resolve(target);
  const created = LAYOUT.filter((rel) => !isDir(path.join(vaultPath, ...rel.split("/"))));
  const readme = path.join(vaultPath, "coding-flow", "README.md");
  const writesReadme = !fs.existsSync(readme);
  const ignore = path.join(vaultPath, "coding-flow", ".gitignore");
  const writesIgnore = !fs.existsSync(ignore);
  const own = [writesReadme && "coding-flow/README.md", writesIgnore && "coding-flow/.gitignore"].filter(Boolean);
  const records = vaultSettings(env).path !== vaultPath;
  if (records) readGlobalConfig(env, { strict: true });

  let committed = false;
  if (!dryRun) {
    for (const rel of created) fs.mkdirSync(path.join(vaultPath, ...rel.split("/")), { recursive: true });
    if (writesReadme) atomicWrite(readme, readmeText());
    if (writesIgnore) atomicWrite(ignore, IGNORE_TEXT);
    if (records) recordVaultPath(env, vaultPath);
    if (own.length) committed = withVaultLock(vaultPath, env, () => commitOwnFiles(vaultPath, own, "vault: ai-flow init", env));
  }
  return { path: vaultPath, created, readme: writesReadme, ignore: writesIgnore, configFile: globalConfigPath(env), recorded: records, committed, dryRun };
}

function countLines(dir, suffix, keep) {
  if (!isDir(dir)) return 0;
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(suffix))
    .reduce((total, name) => total + fs.readFileSync(path.join(dir, name), "utf8").split(/\r?\n/).filter(keep).length, 0);
}

// On or off and which source decided; when on, the path, this project's alias,
// its last landed date and its counts.
function vaultStatus({ root, env = process.env }) {
  const state = vaultState(env);
  if (!state.on) return { on: false, source: state.source };
  const vaultPath = path.isAbsolute(state.path) ? path.resolve(state.path) : state.path;
  const alias = projectAlias(root);
  const project = path.join(vaultPath, "coding-flow", "projects", alias);
  const dates = [];
  const landed = countLines(path.join(project, "landed"), ".md", (line) => {
    const row = /^\| (\d{4}-\d{2}-\d{2}) \|/.exec(line);
    if (row) dates.push(row[1]);
    return Boolean(row);
  });
  return {
    on: true,
    source: state.source,
    path: vaultPath,
    exists: isDir(vaultPath),
    problem: pathProblem(state.path),
    alias,
    landedRows: landed,
    events: countLines(path.join(project, "events"), ".jsonl", (line) => line.trim() !== ""),
    lastExport: dates.sort().pop() || null,
  };
}

module.exports = {
  LAYOUT,
  globalConfigPath,
  readGlobalConfig,
  recordVaultPath,
  vaultState,
  vaultActive,
  pathProblem,
  initRefusal,
  isMarkedVault,
  atomicWrite,
  readmeText,
  openVault,
  projectAlias,
  commitOwnFiles,
  vaultLockTimes,
  landedStories,
  exportLanded,
  recordLand,
  git,
  vaultInit,
  vaultStatus,
};
