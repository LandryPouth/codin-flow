"use strict";

// `ai-flow archive <epic-dir | NN>` (story 17-01): a finished, merged epic
// leaves the checkout. The gate is "finished and merged", not "proven" (epic 17,
// Decisions): every story done, verified or stale, no linked worktree, a clean
// directory identical on the default branch. The proof state each story had is
// copied into `epics/INDEX.md` as it stands — never upgraded — next to the
// default branch's commit, where the text still exists, and the `git checkout`
// that brings it back. The deletion is staged with `git rm`, never committed:
// the user commits.

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const { cwd } = require("./context");
const { log, toPortable } = require("./util");
const { readConfig } = require("./config");
const { defaultBranch } = require("./policy");
const { buildStatusModel } = require("./status");
const { getStorage } = require("./storage");
const { writtenStatus } = require("./storage/local");
const {
  INDEX_FILE,
  indexPath,
  indexKind,
  readIndex,
  archivedEpics,
  withArchivedEntry,
  parseEpicName,
  sameEpic,
  renderLiveSection,
  liveSectionOf,
  liveSectionBroken,
  withLiveSection,
  inert,
  archivedStories,
  storyRecord,
  withArchivedStories,
  withoutStoryGroup,
} = require("./epic-index");
const { parseStoryEntries } = require("./backbone");
const { markArchived } = require("./story-links");
const { epicNumbers } = require("./epic-numbers");
const { FINISHED_STATUSES } = require("./story");

// The only states that mean "finished" (story.js); anything else refuses.
const FINISHED = FINISHED_STATUSES;
const NAMED_UNFINISHED = new Set(["planned", "in-progress", "blocked"]);

function git(args, { allowFail = false } = {}) {
  try {
    return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (error) {
    if (allowFail) return null;
    throw error;
  }
}

function epicDirsOnDisk() {
  const root = path.join(cwd, "epics");
  if (!fs.existsSync(root)) return [];
  return fs
    .readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

// The argument, read as a number (`08`, `8`) or a directory directly under
// `epics/` (`epics/epic-08-x`, `epic-08-x`). Anything else — `..`, an absolute
// path, a deeper path — is refused before a single file is read.
function readArgument(arg) {
  const portable = toPortable(String(arg || "").trim()).replace(/\/+$/, "");

  if (/^\d+$/.test(portable)) {
    return { number: portable };
  }

  const parts = portable.split("/");
  if (!portable || path.isAbsolute(portable) || parts.includes("..") || parts.includes(".")) {
    return { refused: `"${arg}" is not an epic directory under epics/` };
  }

  const name = parts.length === 2 && parts[0] === "epics" ? parts[1] : parts.length === 1 ? parts[0] : null;
  return name ? { name } : { refused: `"${arg}" is not an epic directory under epics/` };
}

function displayName(entry) {
  return entry.number === "-" ? entry.slug : `epic-${entry.number}-${entry.slug}`;
}

// { name } for an epic on disk, { alreadyArchived } for one only the index
// remembers, or { refused }.
function resolveEpic(arg) {
  const read = readArgument(arg);
  if (read.refused) return read;

  const onDisk = epicDirsOnDisk();
  const archived = archivedEpics(cwd);

  if (read.number) {
    const wanted = Number(read.number);
    const matches = onDisk.filter((name) => Number(parseEpicName(name).number) === wanted && parseEpicName(name).number !== null);
    if (matches.length > 1) {
      return { refused: `epic number ${read.number} names ${matches.length} directories: ${matches.map((m) => `epics/${m}`).join(", ")} — pass the directory` };
    }
    if (matches.length === 1) return { name: matches[0] };
    const entry = archived.find((item) => item.number !== "-" && Number(item.number) === wanted);
    return entry ? { alreadyArchived: displayName(entry) } : { refused: `no epic numbered ${read.number} under epics/` };
  }

  if (onDisk.includes(read.name)) return { name: read.name };

  const epic = parseEpicName(read.name);
  const entry = archived.find((item) => sameEpic(item, epic));
  return entry ? { alreadyArchived: displayName(entry) } : { refused: `no epic directory epics/${read.name}` };
}

function storyRefusals(epic) {
  const reasons = [];
  for (const story of epic ? epic.stories : []) {
    if (NAMED_UNFINISHED.has(story.status)) {
      reasons.push(`${story.name} is ${story.status}`);
    } else if (!FINISHED.has(story.status)) {
      reasons.push(`${story.name} has an unrecognised status "${story.status}" (only done, verified or stale can be archived)`);
    }
    if (story.worktree) {
      reasons.push(`${story.name} has a linked worktree at ${story.worktree} (land or remove it first)`);
    }
  }
  return reasons;
}

// A subdirectory that is not a story is content the gate cannot read the state
// of: it refuses rather than deleting work nobody judged.
function strayDirectories(name) {
  const dir = path.join(cwd, "epics", name);
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("story-"))
    .map((entry) => `epics/${name}/${entry.name} is not a story directory (story-*): move it out or make it a story`);
}

// Every reason the epic cannot leave the checkout, named one by one, and the
// default branch commit the recovery line will name.
function refusals(name, epic) {
  const rel = `epics/${name}`;
  const reasons = [...storyRefusals(epic), ...strayDirectories(name)];

  const dirty = git(["status", "--porcelain", "--untracked-files=all", "--ignored", "--", rel]).trim();
  if (dirty) {
    const files = dirty.split("\n").map((line) => line.slice(3));
    reasons.push(`${rel} has uncommitted, untracked or ignored files: ${files.join(", ")}`);
  }

  if (git(["check-ignore", "-q", "--", INDEX_FILE], { allowFail: true }) !== null) {
    reasons.push(`${toPortable(INDEX_FILE)} is ignored by git: the archive entry could never be committed`);
  }
  reasons.push(...indexRefusals());

  const merge = mergeCheck(rel);
  return { reasons: [...reasons, ...merge.reasons], baseSha: merge.baseSha };
}

// INDEX.md is written only when it is a plain file (or absent) that git sees
// as committed as is, or as new and untracked. A deleted copy would be
// recreated without its earlier entries; an edited one would mix the user's
// edits into the archive.
function indexRefusals() {
  const file = toPortable(INDEX_FILE);
  const kind = indexKind(cwd);
  if (kind === "symlink") return [`${file} is a symbolic link: the entry would be written outside the repository`];
  if (kind === "other") return [`${file} is not a regular file`];
  if (liveSectionBroken(readIndex(cwd))) return [`${file} has a broken live section: fix its index:start / index:end markers by hand`];
  const state = git(["status", "--porcelain", "--", INDEX_FILE]).replace(/\n$/, "");
  // Clean, untracked, or staged with nothing more in the work tree (a previous
  // archive in the same uncommitted batch) is fine.
  if (!state || state.startsWith("??") || (state[1] === " " && state[0] !== "D")) return [];
  const deleted = state.slice(0, 2).includes("D");
  return [`${file} has ${deleted ? "been deleted" : "unstaged changes"} in the work tree: commit or restore it first`];
}

// The first base that exists, locally or as last fetched: the configured
// remote default, then main, master, develop.
function baseRef() {
  const names = [...new Set([defaultBranch(cwd), "main", "master", "develop"])];
  for (const name of names) {
    for (const ref of [name, `origin/${name}`]) {
      if (git(["rev-parse", "--verify", "-q", `${ref}^{commit}`], { allowFail: true })) return { name, ref };
    }
  }
  return null;
}

// The directory's tree at HEAD must be the one on the default branch: archive
// what is merged, never a branch-only state. The recovery line then names the
// default branch's commit, which a squash merge or a deleted branch cannot lose.
function mergeCheck(rel) {
  const base = baseRef();
  const headTree = git(["rev-parse", "-q", "--verify", `HEAD:./${rel}`], { allowFail: true });

  if (!base) {
    return { reasons: ["no default branch found (origin's default, main, master, develop): nothing to compare with"] };
  }
  const baseTree = git(["rev-parse", "-q", "--verify", `${base.ref}:./${rel}`], { allowFail: true });
  const baseSha = git(["rev-parse", `${base.ref}^{commit}`]).trim();

  if (!headTree) {
    return { reasons: [`${rel} is not committed at HEAD`] };
  }
  if (!baseTree) {
    return { reasons: [`${rel} is absent from ${base.name}: merge it into ${base.name} first`] };
  }
  if (headTree.trim() !== baseTree.trim()) {
    return { reasons: [`${rel} differs from ${base.name}: merge it into ${base.name} first`] };
  }
  return { reasons: [], baseSha };
}

function epicTitle(name) {
  const file = path.join(cwd, "epics", name, "index.md");
  const heading = fs.existsSync(file) ? fs.readFileSync(file, "utf8").split(/\r?\n/).find((line) => line.startsWith("# ")) : null;
  const text = heading ? heading.replace(/^#\s+/, "").trim() : "";
  const after = text.split(/\s+[—–]\s+|:\s+/).slice(1).join(" — ");
  return after || text || parseEpicName(name).slug;
}

function storyRow(story) {
  const number = (story.name.match(/^story-(\d+-\d+)/) || [])[1] || story.name;
  const title = String(story.title || "").replace(/^Story\s+[\d-]+\s*[—–:-]\s*/i, "") || story.name;
  return {
    name: story.name,
    number,
    title,
    status: story.status,
    ...(story.contradicted ? { contradicted: story.contradicted } : {}),
  };
}

function cell(text) {
  return inert(text).replace(/\|/g, "\\|");
}

function buildEntry({ name, sha, stories, date, earlier = [] }) {
  const { number, slug } = parseEpicName(name);
  const rel = `epics/${name}`;
  const lines = [
    // The marker sits on its own line: on the heading it would end up in the
    // heading's anchor, and links to the entry would miss it.
    `<!-- coding-flow:archived ${number || "-"} ${slug} -->`,
    `### ${number ? `Epic ${number}` : name} — ${cell(epicTitle(name))}`,
    "",
    `- Archived ${date}; the text is at \`${sha.slice(0, 7)}\` (\`${rel}\`).`,
    `- Recover: \`git checkout ${sha} -- ${rel}\``,
    "",
    "| Story | Title | Status when archived |",
    "| --- | --- | --- |",
    ...stories.map((s) => `| ${s.number} | ${cell(s.title)} | ${s.status}${s.contradicted ? ` (${s.contradicted})` : ""} |`),
    "",
    // Stories archived before the epic (story 31-04): each keeps its own commit,
    // since the epic's commit above no longer holds them.
    ...(earlier.length > 0 ? ["Archived before the epic, each at its own commit:", "", ...earlier, ""] : []),
  ];
  return lines.join("\n");
}

// Tracked files outside the epic that still name it. Listed, never edited.
// `links` are Markdown files with a link whose target resolves into the epic:
// those dangle once it is gone. `mentions` only name it (a path in prose or in
// code, a test fixture). epics/INDEX.md is left out: it names every epic, and
// archive maintains it.
// `cache` (one per command run) keeps the percent-encoded candidates and each
// file's link targets across calls: `archive --stories` asks once per story.
function linksInto(rel, cache = { percent: null, targets: new Map() }) {
  const name = path.posix.basename(rel);
  // `-z` and quotePath off: a non-ASCII path comes back as written, not quoted.
  const grep = (args) =>
    (git(["-c", "core.quotePath=false", "grep", "-l", "-z", "-F", ...args], { allowFail: true }) || "")
      .split("\0")
      .filter(Boolean)
      .map(toPortable);
  const namedFiles = new Set(grep(["-e", name, "--", "."]));
  // A percent-encoded link never shows the name as written: read those too.
  if (cache.percent === null) cache.percent = grep(["-e", "%", "--", "*.md", "*.markdown"]);
  const candidates = new Set([...namedFiles, ...cache.percent]);
  const links = [];
  const mentions = [];
  for (const file of [...candidates].sort()) {
    if (file.startsWith(`${rel}/`) || file === toPortable(INDEX_FILE)) continue;
    if (!cache.targets.has(file)) {
      let text = "";
      if (/\.(md|markdown)$/i.test(file)) {
        try { text = fs.readFileSync(path.join(cwd, file), "utf8"); } catch { text = ""; }
      }
      cache.targets.set(file, linkTargets(text));
    }
    if (cache.targets.get(file).some((target) => resolvesInto(target, file, rel))) links.push(file);
    else if (namedFiles.has(file)) mentions.push(file);
  }
  return { links, mentions };
}

// Every link target in a Markdown text: inline `[x](t "title")` and `(<t>)`,
// reference definitions `[x]: t`, and HTML `href`/`src`. Fenced code blocks and
// code spans are dropped first: a link shown as an example is not a link.
function linkTargets(markdown) {
  let text = "";
  let fence = null;
  for (const line of markdown.split(/\r?\n/)) {
    const open = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (open && open[1][0] === fence[0] && open[1].length >= fence.length && line.trim() === open[1].trim()) fence = null;
      continue;
    }
    if (open) {
      fence = open[1];
      continue;
    }
    text += `${line}\n`;
  }
  // A code span closes within its paragraph: a stray backtick must not pair
  // with one past a blank line and hide the links in between.
  text = text.replace(/(`+)(?:(?!\n[ \t]*\n)[\s\S])*?\1/g, "");
  const targets = [];
  const inline = /\]\(\s*(<[^>\n]*>|[^\s)]+)(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/g;
  const reference = /^\s{0,3}\[[^\]\n]+\]:\s*(<[^>\n]*>|\S+)/gm;
  const html = /\b(?:href|src)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
  for (const match of text.matchAll(inline)) targets.push(match[1]);
  for (const match of text.matchAll(reference)) targets.push(match[1]);
  for (const match of text.matchAll(html)) targets.push(match[1] ?? match[2]);
  return targets;
}

// Whether a link target written in `file` points at `rel` or inside it.
function resolvesInto(target, file, rel) {
  let link = target.replace(/^<|>$/g, "").replace(/[?#].*$/, "");
  if (!link || /^[a-z][a-z0-9+.-]*:/i.test(link)) return false;
  try { link = decodeURIComponent(link); } catch { /* keep it as written */ }
  const resolved = link.startsWith("/")
    ? path.posix.normalize(link.slice(1))
    : path.posix.normalize(path.posix.join(path.posix.dirname(file), link));
  const clean = resolved.replace(/\/+$/, "");
  return clean === rel || clean.startsWith(`${rel}/`);
}

function plan(name) {
  const config = readConfig(cwd);
  if (config.storage && config.storage !== "local") {
    return { name, rel: `epics/${name}`, reasons: [`the storage backend is "${config.storage}": archive only knows local epics`], stories: [] };
  }
  const model = buildStatusModel(config);
  const epic = model.epics.find((item) => item.path === `epics/${name}` || item.name === name) || null;
  const { reasons, baseSha } = refusals(name, epic);
  const stories = (epic ? epic.stories : []).map(storyRow);
  return { name, rel: `epics/${name}`, reasons, stories, sha: baseSha };
}

const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

// The live section's input (story 17-02): every epic on disk, each story with
// its written status, in directory order. Null when the storage backend is not
// local: a Spec Kit or remote backend has no epic directories to list.
function liveEpics() {
  const config = readConfig(cwd);
  if (config.storage && config.storage !== "local") return null;
  const archivedCount = new Map();
  for (const record of archivedStories(cwd)) archivedCount.set(record.epic, (archivedCount.get(record.epic) || 0) + 1);
  return getStorage(cwd, config)
    .listEpics()
    .sort(byName)
    .map((epic) => ({
      name: epic.name,
      title: epicTitle(epic.name),
      ...(archivedCount.get(epic.name) ? { archived: archivedCount.get(epic.name) } : {}),
      stories: epic.stories
        .slice()
        .sort(byName)
        .map((story) => ({ ...storyRow(story), status: writtenStatus(path.join(cwd, story.path)) })),
    }));
}

// What `doctor` reports: null when there is nothing to judge (no local epics,
// no index and no epic, an INDEX.md archive already refuses to touch), else
// { stale, reason }.
function indexFreshness() {
  const epics = liveEpics();
  const kind = indexKind(cwd);
  if (!epics || kind === "symlink" || kind === "other") return null;
  const existing = readIndex(cwd);
  if (existing === null) {
    return epics.length > 0 ? { stale: true, reason: `epics/ holds ${epics.length} epic(s) and has no ${toPortable(INDEX_FILE)}` } : null;
  }
  const file = toPortable(INDEX_FILE);
  if (liveSectionBroken(existing)) {
    return { stale: true, reason: `${file} has a broken live section — fix its index:start / index:end markers by hand` };
  }
  const current = liveSectionOf(existing);
  // A hand-written INDEX.md, no markers, no epic on disk: nothing to judge.
  if (current === null && epics.length === 0) return null;
  if (current === renderLiveSection(epics)) return { stale: false };
  return { stale: true, reason: current === null ? `${file} has no live section` : `${file} no longer matches the epics on disk` };
}

// The refresh, computed: { skip } (nothing to write), { refused }, or
// { existing, next, section }. Writes nothing.
function planRefresh() {
  const epics = liveEpics();
  if (!epics) return { skip: "the storage backend is not local: there are no epic directories to index" };
  const kind = indexKind(cwd);
  const file = toPortable(INDEX_FILE);
  if (kind === "symlink") return { refused: `${file} is a symbolic link: the index would be written outside the repository` };
  if (kind === "other") return { refused: `${file} is not a regular file` };
  const existing = readIndex(cwd);
  if (existing === null && epics.length === 0) return { skip: "no epic directory under epics/: no index to write" };
  const section = renderLiveSection(epics);
  try {
    return { existing, next: withLiveSection(existing, section), section, count: epics.length };
  } catch (error) {
    return { refused: error.message };
  }
}

// `archive --refresh` (and `doctor --fix`): rewrites the live section only,
// never stages. `quiet` prints only a change or a refusal.
function refreshIndex({ dryRun = false, json = false, quiet = false } = {}) {
  const planned = planRefresh();
  const file = toPortable(INDEX_FILE);
  const changed = Boolean(planned.next) && planned.next !== planned.existing;
  const result = { file, dryRun, changed, ...(planned.skip ? { skip: planned.skip } : {}), ...(planned.refused ? { refused: planned.refused } : {}) };

  if (changed && !dryRun) {
    fs.mkdirSync(path.dirname(indexPath(cwd)), { recursive: true });
    fs.writeFileSync(indexPath(cwd), planned.next);
  }
  if (planned.refused && !quiet) process.exitCode = 1;
  // `doctor --fix` (quiet) has no use for it; `archive --refresh` prints it.
  const nextEpicNumber = quiet ? null : epicNumbers(cwd).next;

  if (json) {
    log(JSON.stringify({ ...result, ...(nextEpicNumber ? { nextEpicNumber } : {}), ...(dryRun && planned.section ? { section: planned.section } : {}) }, null, 2));
  } else if (planned.refused) {
    log(`Refresh refused: ${planned.refused}`);
  } else if (dryRun && planned.section) {
    log(`Dry run — nothing was written. The live section of ${file} would be:`);
    log(planned.section);
  } else if (changed) {
    log(`Refreshed ${file}: live section lists ${planned.count} epic(s).`);
  } else if (!quiet) {
    log(planned.skip ? `Nothing to refresh: ${planned.skip}.` : `${file} is current.`);
  }
  if (nextEpicNumber && !json) log(`Next epic number: ${nextEpicNumber}.`);
  return result;
}

// `git rm`, then the entry, then staging the entry. Any failure puts the
// directory, the index and INDEX.md back as they were.
function writeArchive(state) {
  const existing = readIndex(cwd);
  // Committed or staged as is, or absent: stage the entry with the deletion.
  // An untracked INDEX.md is the user's own new file: written, left unstaged.
  const indexWasClean = existing === null || !git(["status", "--porcelain", "--", INDEX_FILE]).startsWith("??");
  // What the git index held for INDEX.md before, so a rollback restores a
  // previous archive's staged entry instead of dropping it.
  const stagedBlob = (git(["rev-parse", "-q", "--verify", `:./${toPortable(INDEX_FILE)}`], { allowFail: true }) || "").trim();

  try {
    git(["rm", "-r", "-q", "--", state.rel]);
    fs.mkdirSync(path.dirname(indexPath(cwd)), { recursive: true });
    // After the `git rm`: the live section no longer lists the archived epic.
    // Its stories archived earlier move into its entry, so each is named once.
    const withEntry = withArchivedEntry(withoutStoryGroup(existing, path.posix.basename(state.rel)).text, state.entry);
    const epics = liveEpics();
    fs.writeFileSync(indexPath(cwd), epics ? withLiveSection(withEntry, renderLiveSection(epics)) : withEntry);
    if (indexWasClean) git(["add", "--", INDEX_FILE]);
  } catch (error) {
    git(["checkout", "HEAD", "--", state.rel], { allowFail: true });
    if (stagedBlob) git(["update-index", "--cacheinfo", `100644,${stagedBlob},${toPortable(INDEX_FILE)}`], { allowFail: true });
    else git(["rm", "-q", "--cached", "--ignore-unmatch", "--", INDEX_FILE], { allowFail: true });
    try {
      if (existing === null) {
        if (fs.existsSync(indexPath(cwd))) fs.unlinkSync(indexPath(cwd));
      } else if (fs.readFileSync(indexPath(cwd), "utf8") !== existing) {
        fs.writeFileSync(indexPath(cwd), existing);
      }
    } catch {
      // the entry was never written (the write itself failed)
    }
    throw error;
  }
  return indexWasClean;
}

function report(state, { json, dryRun }) {
  if (json) {
    log(JSON.stringify(state, null, 2));
    return;
  }
  if (state.alreadyArchived) {
    log(`epics/${state.alreadyArchived} is already archived (see ${toPortable(INDEX_FILE)}).`);
    return;
  }
  if (state.reasons.length > 0) {
    log(`Archive refused for ${state.rel || state.argument}:`);
    for (const reason of state.reasons) log(`  - ${reason}`);
    return;
  }

  if (dryRun) {
    log(`Dry run — nothing was written or staged. archive would:`);
    log(`  1. git rm -r -q -- ${state.rel} (${state.files} file(s), staged, not committed)`);
    log(`  2. append this entry to ${toPortable(INDEX_FILE)}:`);
    log(state.entry.trimEnd().split("\n").map((line) => `       ${line}`).join("\n"));
    log(`  3. refresh the live section of ${toPortable(INDEX_FILE)} (the epic leaves it)`);
  } else {
    log(`Archived ${state.rel}: ${state.files} file(s) staged for deletion.`);
    log(`  Entry appended to ${toPortable(INDEX_FILE)}${state.indexStaged ? " (staged)" : " (not staged: the file is new and untracked — add it with the deletion)"}.`);
    log(`  Recover: git checkout ${state.sha} -- ${state.rel}`);
    log("  Nothing is committed: review `git status`, then commit.");
  }

  if (state.links.length > 0) {
    log("Still links here (tracked files, not edited):");
    for (const file of state.links) log(`  - ${file}`);
  }
  if (state.mentions.length > 0) {
    log("Also named in (no link to fix):");
    for (const file of state.mentions) log(`  - ${file}`);
  }
}

function refuse(state, options) {
  report(state, options);
  process.exitCode = 1;
  return state;
}

function archive({ target, dryRun = false, json = false } = {}) {
  if (!git(["rev-parse", "--git-dir"], { allowFail: true })) {
    return refuse({ argument: target, reasons: ["not a git repository (or git is missing): without history the deletion could not be recovered"] }, { json, dryRun });
  }

  const resolved = resolveEpic(target);
  if (resolved.refused) return refuse({ argument: target, reasons: [resolved.refused] }, { json, dryRun });
  if (resolved.alreadyArchived) {
    const state = { alreadyArchived: resolved.alreadyArchived, reasons: [] };
    report(state, { json, dryRun });
    return state;
  }

  const state = plan(resolved.name);
  if (state.reasons.length > 0) return refuse(state, { json, dryRun });

  state.date = new Date().toISOString().slice(0, 10);
  state.earlier = withoutStoryGroup(readIndex(cwd), resolved.name).records;
  state.entry = buildEntry({ name: resolved.name, sha: state.sha, stories: state.stories, date: state.date, earlier: state.earlier });
  Object.assign(state, linksInto(state.rel));
  state.files = git(["ls-files", "--", state.rel]).split("\n").filter(Boolean).length;
  state.dryRun = dryRun;
  if (!dryRun) {
    try {
      state.indexStaged = writeArchive(state);
    } catch (error) {
      const message = String(error.stderr || error.message || error).trim().split("\n")[0];
      return refuse({ ...state, reasons: [`archive failed and was rolled back: ${message}`] }, { json, dryRun });
    }
  }
  report(state, { json, dryRun });
  return state;
}

// `ai-flow archive --stories [<epic>]` (story 31-04): a finished, merged story
// leaves the checkout while its epic stays — under the epic's gate, applied
// per story: done, verified or stale; no linked worktree; a clean directory
// identical on the default branch. A story that is not finished is not a
// candidate (left alone, not named); a finished one the gate refuses is named
// with its reasons, and the others proceed. The epic's `index.md` keeps the
// numbered line, rewritten as archived, so numbering and the tree still read.

function fileBytes(files) {
  return files.reduce((sum, file) => {
    try {
      return sum + fs.lstatSync(path.join(cwd, file)).size;
    } catch {
      return sum;
    }
  }, 0);
}

// What the gate reads about every story at once — the trees of `epics/` at HEAD
// and on the default branch, the dirty paths, the tracked files — so a run
// over a few hundred stories costs a handful of git calls, not several each.
function epicsSnapshot() {
  const trees = (ref) => {
    const out = new Map();
    const listing = git(["-c", "core.quotePath=false", "ls-tree", "-r", "-d", "-z", ref, "--", "epics"], { allowFail: true }) || "";
    for (const line of listing.split("\0").filter(Boolean)) {
      const tab = line.indexOf("\t");
      out.set(toPortable(line.slice(tab + 1)), line.slice(0, tab).split(" ")[2]);
    }
    return out;
  };
  const base = baseRef();
  const prefix = (git(["rev-parse", "--show-prefix"], { allowFail: true }) || "").trim();
  const strip = (file) => (prefix && file.startsWith(prefix) ? file.slice(prefix.length) : file);
  const status = git(["-c", "core.quotePath=false", "status", "--porcelain", "-z", "--untracked-files=all", "--ignored", "--", "epics"]);
  const dirty = [];
  const entries = status.split("\0");
  for (let i = 0; i < entries.length; i += 1) {
    if (!entries[i]) continue;
    dirty.push(strip(entries[i].slice(3)));
    if (/^[RC]/.test(entries[i])) i += 1; // a rename's source path follows
  }
  const tracked = git(["-c", "core.quotePath=false", "ls-files", "-z", "--", "epics"]).split("\0").filter(Boolean).map(toPortable);
  return {
    base,
    baseSha: base ? git(["rev-parse", `${base.ref}^{commit}`]).trim() : null,
    head: trees("HEAD"),
    atBase: base ? trees(base.ref) : new Map(),
    dirty,
    tracked,
  };
}

const under = (rel) => (file) => file === rel || file.startsWith(`${rel}/`);

// A written `done` the proof contradicts: once archived, its red run or its
// missing one would stop counting (`audit --check`, autoland's chain), so it
// stays until a green verify backs it. A stale proof is still a finished story.
const CONTRADICTED = /last verify failed|no verify captured/;

// The epic gate, per story, read from the snapshot: the same reasons as
// `refusals` and `mergeCheck`, named without the story's path.
function storyGate(story, epicIndexDirty, snap) {
  const rel = story.path.replace(/\/+$/, "");
  const reasons = [];
  if (story.contradicted && CONTRADICTED.test(story.contradicted)) {
    // Evidence lives where verify ran: a story verified in a worktree that was
    // then removed has none on this checkout, so the next step names it here.
    reasons.push(`its status is contradicted (${story.contradicted}): run \`ai-flow verify --story ${rel}\` on this checkout first (evidence captured in a worktree stays there)`);
  }
  if (story.worktree) reasons.push(`has a linked worktree at ${story.worktree} (land or remove it first)`);
  const dirty = snap.dirty.filter(under(rel));
  if (dirty.length > 0) reasons.push(`has uncommitted, untracked or ignored files: ${dirty.join(", ")}`);
  if (epicIndexDirty) reasons.push(`${epicIndexDirty} has uncommitted changes: commit it first (its line is rewritten as archived)`);
  if (!snap.base) {
    reasons.push("no default branch found (origin's default, main, master, develop): nothing to compare with");
  } else if (!snap.head.has(rel)) {
    reasons.push("is not committed at HEAD");
  } else if (!snap.atBase.has(rel)) {
    reasons.push(`is absent from ${snap.base.name}: merge it into ${snap.base.name} first`);
  } else if (snap.head.get(rel) !== snap.atBase.get(rel)) {
    reasons.push(`differs from ${snap.base.name}: merge it into ${snap.base.name} first`);
  }
  return { rel, reasons, sha: snap.baseSha };
}

// { reasons } for the whole run, or { epics: [{ name, title, archive: [...],
// refused: [...] }] }. Writes nothing.
function planStories(names) {
  const config = readConfig(cwd);
  if (config.storage && config.storage !== "local") {
    return { reasons: [`the storage backend is "${config.storage}": archive only knows local epics`] };
  }
  const reasons = [];
  if (git(["check-ignore", "-q", "--", INDEX_FILE], { allowFail: true }) !== null) {
    reasons.push(`${toPortable(INDEX_FILE)} is ignored by git: the archive record could never be committed`);
  }
  reasons.push(...indexRefusals());
  if (reasons.length > 0) return { reasons };

  const model = buildStatusModel(config);
  const snap = epicsSnapshot();
  const epics = [];
  for (const epic of model.epics.filter((item) => names.includes(item.name)).sort(byName)) {
    const indexRel = `epics/${epic.name}/index.md`;
    const indexDirty = snap.dirty.includes(indexRel) ? indexRel : null;
    const archive = [];
    const refused = [];
    for (const story of epic.stories.slice().sort(byName)) {
      if (!FINISHED.has(story.status)) continue;
      const gate = storyGate(story, indexDirty, snap);
      if (gate.reasons.length > 0) {
        refused.push({ rel: gate.rel, status: story.status, reasons: gate.reasons });
        continue;
      }
      const files = snap.tracked.filter(under(gate.rel));
      archive.push({ ...storyRow(story), rel: gate.rel, sha: gate.sha, files: files.length, bytes: fileBytes(files) });
    }
    epics.push({ name: epic.name, title: epicTitle(epic.name), archive, refused });
  }
  return { reasons: [], epics };
}

// The epic's `index.md` with each archived story's `## Stories` line rewritten
// as archived. null when nothing changes (no index, or no line for them).
function rewrittenEpicIndex(epicName, dirs) {
  const file = path.join(cwd, "epics", epicName, "index.md");
  if (!fs.existsSync(file)) return null;
  const text = fs.readFileSync(file, "utf8");
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  let changed = false;
  for (const entry of parseStoryEntries(text)) {
    if (!dirs.has(entry.dir)) continue;
    markArchived(lines, entry);
    changed = true;
  }
  return changed ? lines.join(eol) : null;
}

// `git rm` of every story, the epic index lines, then the records. Any failure
// puts the directories, the epic indexes and INDEX.md back as they were.
function writeStoryArchive(epics, date) {
  const existing = readIndex(cwd);
  const indexWasClean = existing === null || !git(["status", "--porcelain", "--", INDEX_FILE]).startsWith("??");
  const stagedBlob = (git(["rev-parse", "-q", "--verify", `:./${toPortable(INDEX_FILE)}`], { allowFail: true }) || "").trim();
  const rels = epics.flatMap((epic) => epic.archive.map((story) => story.rel));
  const touchedIndexes = [];

  try {
    for (const rel of rels) git(["rm", "-r", "-q", "--", rel]);
    let next = existing;
    for (const epic of epics) {
      if (epic.archive.length === 0) continue;
      const rewritten = rewrittenEpicIndex(epic.name, new Set(epic.archive.map((story) => story.rel.split("/").pop())));
      if (rewritten !== null) {
        const rel = `epics/${epic.name}/index.md`;
        touchedIndexes.push(rel);
        fs.writeFileSync(path.join(cwd, rel), rewritten);
        git(["add", "--", rel]);
      }
      const { number } = parseEpicName(epic.name);
      const heading = `### ${number ? `Epic ${number}` : epic.name} — ${cell(epic.title)}: archived stories`;
      next = withArchivedStories(next, epic.name, heading, epic.archive.map((story) => storyRecord(story, { sha: story.sha, date })));
    }
    fs.mkdirSync(path.dirname(indexPath(cwd)), { recursive: true });
    // The records first: the live section counts each epic's archived stories.
    fs.writeFileSync(indexPath(cwd), next);
    const live = liveEpics();
    if (live) fs.writeFileSync(indexPath(cwd), withLiveSection(next, renderLiveSection(live)));
    if (indexWasClean) git(["add", "--", INDEX_FILE]);
  } catch (error) {
    // Each path was clean at HEAD (the gate refuses otherwise): HEAD is what it was.
    for (const rel of [...rels, ...touchedIndexes]) git(["checkout", "HEAD", "--", rel], { allowFail: true });
    if (stagedBlob) git(["update-index", "--cacheinfo", `100644,${stagedBlob},${toPortable(INDEX_FILE)}`], { allowFail: true });
    else git(["rm", "-q", "--cached", "--ignore-unmatch", "--", INDEX_FILE], { allowFail: true });
    try {
      if (existing === null) {
        if (fs.existsSync(indexPath(cwd))) fs.unlinkSync(indexPath(cwd));
      } else if (fs.readFileSync(indexPath(cwd), "utf8") !== existing) {
        fs.writeFileSync(indexPath(cwd), existing);
      }
    } catch {
      // the record was never written
    }
    throw error;
  }
  return indexWasClean;
}

function reportStories(state, { json, dryRun }) {
  if (json) {
    log(JSON.stringify(state, null, 2));
    return;
  }
  if (state.reasons && state.reasons.length > 0) {
    log(`Archive refused for ${state.argument || "the stories"}:`);
    for (const reason of state.reasons) log(`  - ${reason}`);
    return;
  }
  if (state.alreadyArchived) {
    log(`epics/${state.alreadyArchived} is already archived, with its stories (see ${toPortable(INDEX_FILE)}).`);
    return;
  }
  const files = state.archived.reduce((sum, story) => sum + story.files, 0);
  if (state.archived.length === 0) {
    log("Nothing to archive: no finished story passes the gate.");
  } else if (dryRun) {
    log(`Dry run — nothing was written or staged. archive would remove ${state.archived.length} story(ies), ${files} file(s), ${state.bytes} bytes:`);
  } else {
    log(`Archived ${state.archived.length} story(ies): ${files} file(s), ${state.bytes} bytes staged for deletion.`);
  }
  for (const story of state.archived) log(`  - ${story.rel} (${story.status}, ${story.files} file(s), ${story.bytes} bytes)`);
  if (state.archived.length > 0) {
    log(
      dryRun
        ? `  Each story's line in its epic's index.md would read archived; ${toPortable(INDEX_FILE)} would record its state, commit and restore command.`
        : `  Records written to ${toPortable(INDEX_FILE)}${state.indexStaged ? " (staged)" : " (not staged: the file is new and untracked — add it with the deletion)"}; epic index lines rewritten as archived.`,
    );
  }
  if (state.refused.length > 0) {
    log(`Refused (${state.refused.length}):`);
    for (const story of state.refused) log(`  - ${story.rel}: ${story.reasons.join("; ")}`);
  }
  if (state.links.length > 0) {
    log("Still links here (tracked files, not edited):");
    for (const file of state.links) log(`  - ${file}`);
  }
  if (state.mentions.length > 0) {
    // Many stories are named by their own run files: the first ten, then a count.
    log("Also named in (no link to fix):");
    for (const file of state.mentions.slice(0, 10)) log(`  - ${file}`);
    if (state.mentions.length > 10) log(`  - and ${state.mentions.length - 10} more (--json lists them all)`);
  }
  if (!dryRun && state.archived.length > 0) log("  Nothing is committed: review `git status`, then commit. Read one later with `ai-flow archive show <story>`.");
}

function archiveStories({ target = null, dryRun = false, json = false } = {}) {
  const fail = (state) => {
    reportStories(state, { json, dryRun });
    process.exitCode = 1;
    return state;
  };
  if (!git(["rev-parse", "--git-dir"], { allowFail: true })) {
    return fail({ argument: target, reasons: ["not a git repository (or git is missing): without history the deletion could not be recovered"] });
  }
  let names = epicDirsOnDisk();
  if (target) {
    const resolved = resolveEpic(target);
    if (resolved.refused) return fail({ argument: target, reasons: [resolved.refused] });
    if (resolved.alreadyArchived) {
      const state = { alreadyArchived: resolved.alreadyArchived, reasons: [] };
      reportStories(state, { json, dryRun });
      return state;
    }
    names = [resolved.name];
  }

  const planned = planStories(names);
  if (planned.reasons.length > 0) return fail({ argument: target, reasons: planned.reasons });

  const archived = planned.epics.flatMap((epic) => epic.archive);
  const state = {
    dryRun,
    archived: archived.map(({ rel, number, title, status, files, bytes, sha }) => ({ rel, number, title, status, files, bytes, commit: sha })),
    refused: planned.epics.flatMap((epic) => epic.refused),
    bytes: archived.reduce((sum, story) => sum + story.bytes, 0),
    links: [],
    mentions: [],
  };
  // The epic indexes are rewritten here, and a file inside a story leaving too
  // has nothing left to fix.
  const own = new Set(planned.epics.map((epic) => `epics/${epic.name}/index.md`));
  const leaving = (file) => own.has(file) || archived.some((story) => file.startsWith(`${story.rel}/`));
  const links = new Set();
  const mentions = new Set();
  const cache = { percent: null, targets: new Map() };
  for (const story of archived) {
    const found = linksInto(story.rel, cache);
    for (const file of found.links) if (!leaving(file)) links.add(file);
    for (const file of found.mentions) if (!leaving(file)) mentions.add(file);
  }
  state.links = [...links].sort();
  state.mentions = [...mentions].filter((file) => !links.has(file)).sort();

  if (!dryRun && archived.length > 0) {
    try {
      state.indexStaged = writeStoryArchive(planned.epics, new Date().toISOString().slice(0, 10));
    } catch (error) {
      const message = String(error.stderr || error.message || error).trim().split("\n")[0];
      return fail({ ...state, reasons: [`archive failed and was rolled back: ${message}`] });
    }
  }
  reportStories(state, { json, dryRun });
  return state;
}

// `ai-flow archive show <epic>/<NN> | NN-MM | story-dir` (story 31-04): an
// archived story's files, printed from the commit its record names, without
// restoring anything — what an agent building on it reads.
function matchArchivedStory(arg) {
  const portable = toPortable(String(arg || "").trim()).replace(/\/+$/, "");
  const records = archivedStories(cwd);
  const numbersOf = (record) => {
    const match = record.dir.match(/^story-(\d+)-(\d+)-/);
    return match ? { epic: Number(match[1]), story: Number(match[2]) } : null;
  };
  let matches;
  const slash = portable.match(/^(?:epics\/)?([^/]+)\/(\d+)$/);
  const id = portable.match(/^(\d+)-(\d+)$/);
  if (slash) {
    const epicArg = slash[1];
    matches = records.filter((record) => {
      const numbers = numbersOf(record);
      if (!numbers || numbers.story !== Number(slash[2])) return false;
      if (/^\d+$/.test(epicArg)) return Number(parseEpicName(record.epic).number) === Number(epicArg) && parseEpicName(record.epic).number !== null;
      return record.epic === epicArg;
    });
  } else if (id) {
    matches = records.filter((record) => {
      const numbers = numbersOf(record);
      return numbers && numbers.epic === Number(id[1]) && numbers.story === Number(id[2]);
    });
  } else {
    matches = records.filter((record) => record.dir === portable || record.rel === portable);
  }
  // A story archived twice (restored, then archived again) shows its last record.
  const byRel = new Map(matches.map((record) => [record.rel, record]));
  return [...byRel.values()];
}

function archiveShow({ target, json = false } = {}) {
  const refuse = (message) => {
    if (json) log(JSON.stringify({ argument: target, reasons: [message] }, null, 2));
    else log(`archive show: ${message}`);
    process.exitCode = 1;
  };
  if (!target) return refuse("name the story: ai-flow archive show <epic>/<NN> | <NN-MM> | <story-dir>");
  if (!git(["rev-parse", "--git-dir"], { allowFail: true })) return refuse("not a git repository");
  const matches = matchArchivedStory(target);
  if (matches.length === 0) return refuse(`no archived story matches "${target}" in ${toPortable(INDEX_FILE)}`);
  if (matches.length > 1) return refuse(`"${target}" matches ${matches.length} archived stories: ${matches.map((m) => m.rel).join(", ")} — pass the story directory`);
  const [record] = matches;
  if (git(["cat-file", "-e", `${record.sha}^{commit}`], { allowFail: true }) === null) {
    return refuse(`commit ${record.sha.slice(0, 7)} is not in this clone: fetch the default branch first`);
  }
  const files = git(["-c", "core.quotePath=false", "ls-tree", "-r", "-z", "--name-only", record.sha, "--", record.rel], { allowFail: true });
  const names = (files || "").split("\0").filter(Boolean);
  if (names.length === 0) return refuse(`${record.rel} is not in commit ${record.sha.slice(0, 7)}`);
  const contents = names.map((file) => ({ path: file, content: git(["show", `${record.sha}:${file}`]) }));
  if (json) {
    log(JSON.stringify({ story: record.rel, commit: record.sha, status: record.status, files: contents }, null, 2));
    return;
  }
  log(`${record.rel} — archived (${record.status}), shown from ${record.sha.slice(0, 7)}; nothing restored.`);
  log(`Restore: ai-flow archive restore ${record.rel}`);
  for (const file of contents) {
    log("");
    log(`==> ${file.path} <==`);
    log(file.content.replace(/\n$/, ""));
  }
}

function archiveCommand({ commandArgs, flags }) {
  if (flags.has("--refresh")) {
    refreshIndex({ dryRun: flags.has("--dry-run"), json: flags.has("--json") });
    return;
  }
  const positional = commandArgs.filter((arg) => !arg.startsWith("-"));
  if (positional[0] === "show") {
    archiveShow({ target: positional[1], json: flags.has("--json") });
    return;
  }
  if (positional[0] === "restore") {
    // Required here: archive-restore reads the records through this module.
    require("./archive-restore").archiveRestore({ target: positional[1], dryRun: flags.has("--dry-run"), json: flags.has("--json") });
    return;
  }
  if (flags.has("--stories")) {
    archiveStories({ target: positional[0] || null, dryRun: flags.has("--dry-run"), json: flags.has("--json") });
    return;
  }
  const target = positional[0];
  if (!target) {
    log("Usage: ai-flow archive <epic-dir | NN> [--dry-run] [--json]");
    log("       ai-flow archive --stories [<epic-dir | NN>] [--dry-run] [--json]");
    log("       ai-flow archive show <epic>/<NN> | <NN-MM> | <story-dir> [--json]");
    log("       ai-flow archive restore <epic>/<NN> | <NN-MM> | <story-dir> [--dry-run] [--json]");
    log("       ai-flow archive --refresh [--dry-run] [--json]");
    process.exitCode = 1;
    return;
  }
  archive({ target, dryRun: flags.has("--dry-run"), json: flags.has("--json") });
}

module.exports = { archive, archiveStories, archiveShow, archiveCommand, resolveEpic, refreshIndex, indexFreshness, matchArchivedStory, liveEpics, git };
