"use strict";

// Story 28-01: what the repository itself says could come next.
//
// The repo already writes the signals: deferred `[~]` criteria of delivered
// stories, `Assumption (unconfirmed):` lines (story 16-01's marker), unchecked
// lines of `docs/roadmap.md`, "Out of scope"/"Later" items of landed epics, and
// code lines carrying a marker the project declares (`ideas.markers`). The scan
// turns each into one sourced candidate — no model, no network — and the ledger
// `docs/ideas.md` remembers what the maintainer did with it:
//
//   - [<status>] <what> — why: <one line> — source: <kind>:<ref> — size: story|epic — id: <id>
//
// An id hashes the normalized source (kind, file, item text): stable when the
// item moves in its file or the ledger line is reworded. An id already in the
// ledger, whatever its status, is never added again. Lines the scan did not
// write (a hand-kept ledger, other ids, extra fields) are read and kept as they
// are. `next` never writes: it reads the ledger plus what the scan would add.

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const { readConfig } = require("./config");
const { readHarnessConfig } = require("./harness-config");
const { getStorage } = require("./storage");
const { withFileLock } = require("./placement-store");
const { storyPartPath, FINISHED_STATUSES } = require("./story");
const { scanMarkdown, headingMatches, maskSecrets, secretPatternsOf } = require("./todo");
const { log, normalizePortable, matchesPattern } = require("./util");

const LEDGER = "docs/ideas.md";
const ROADMAP = "docs/roadmap.md";
const SHOWN = 3;
const WHAT_MAX = 120;
const MARKER_MAX = 50;
// The order `next` shows them in. Kinds a hand-kept ledger uses rank with the
// scan kind they mean; any other kind (user-stated, repo-observed) comes last.
const KIND_ORDER = ["roadmap", "deferred", "assumption", "later", "marker"];
const KIND_ALIASES = { criterion: "deferred", "out-of-scope": "later", code: "marker", comment: "marker" };
const LATER_HEADINGS = ["Out of scope", "Later", "Hors périmètre", "Plus tard"];
const ASSUMPTION = /^(?:[-*+]\s+)?Assumption \(unconfirmed\):\s*(.*\S)/;
// Code that is not the project's own (generated, vendored, minified, locked),
// and the workflow's own files: the marker list itself lives in config.json.
const GENERATED_GLOBS = [
  ".coding-flow/**", ".claude/**", ".opencode/**", "epics/**",
  "**/node_modules/**", "**/vendor/**", "**/dist/**", "**/build/**", "**/generated/**", "**/__generated__/**",
  "**/*.generated.*", "**/*.gen.*", "**/*.min.*", "**/*.lock", "**/package-lock.json", "**/pnpm-lock.yaml", "**/*.md",
];

const normalize = (text) => String(text).toLowerCase().replace(/\s+/g, " ").trim();
const oneLine = (text) => String(text).replace(/\s+/g, " ").trim();
// Cut on code points, not UTF-16 units: an emoji is never split in two.
const clip = (text) => {
  const chars = [...text];
  return chars.length > WHAT_MAX ? `${chars.slice(0, WHAT_MAX - 1).join("").trimEnd()}…` : text;
};
// Text that reads like a ledger field (" — id: ") would be parsed as one: the
// dash of such a separator is written as a hyphen.
const unfield = (text) => text.replace(/ — (?=[\w-]+: )/g, " - ");
const kindRank = (kind) => {
  const rank = KIND_ORDER.indexOf(KIND_ALIASES[kind] || kind);
  return rank === -1 ? KIND_ORDER.length : rank;
};
const relOf = (root, file) => normalizePortable(path.relative(root, file));
const readText = (file) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null);

function ideaId(kind, file, text) {
  const source = [kind, file, text].map(normalize).join("\n");
  return crypto.createHash("sha1").update(source).digest("hex").slice(0, 6);
}

// One candidate. `ref` is where to look (file:line, or the epic for an
// assumption); the id leaves the line number out so it survives an edit above.
function candidate(kind, { file, line = null, ref = null, text, why, size = "story" }) {
  return {
    id: ideaId(kind, file, text),
    kind,
    ref: ref || (line ? `${file}:${line}` : file),
    what: unfield(clip(oneLine(text))),
    why: unfield(oneLine(why)),
    size,
  };
}

const under = (block, names) => block.headings.some((heading) => names.some((name) => headingMatches(heading.text, name)));

function storyFilePaths(root, storyPath) {
  const dir = path.join(root, storyPath);
  return [...new Set(["spec", "plan", "tasks"].map((part) => storyPartPath(dir, part)))].filter((file) => fs.existsSync(file));
}

// ---------------------------------------------------------------------------
// The scan, one reader per signal. All Markdown goes through todo.js's
// scanMarkdown: code fences, comments and indented code are never content.
// ---------------------------------------------------------------------------

function roadmapIdeas(root) {
  const content = readText(path.join(root, ROADMAP));

  if (content === null) {
    return [];
  }

  return scanMarkdown(content)
    .blocks.filter((block) => block.type === "item" && block.box === " ")
    .map((block) => {
      const section = block.headings.length ? ` (${block.headings[block.headings.length - 1].text})` : "";
      return candidate("roadmap", { file: ROADMAP, line: block.line, text: block.text, why: `unchecked on the roadmap${section}`, size: "epic" });
    });
}

// A delivered story's `[~]` criteria, and the items of its `## Deferred
// Criteria` section that are not ticked.
function deferredIdeas(root, story) {
  if (!FINISHED_STATUSES.has(story.status)) {
    return [];
  }

  return storyFilePaths(root, story.path).flatMap((file) =>
    scanMarkdown(readText(file))
      .blocks.filter(
        (block) =>
          block.type === "item" &&
          ((block.box === "~" && under(block, ["Acceptance Criteria"])) ||
            (block.depth === 0 && block.box !== "x" && under(block, ["Deferred Criteria"]))),
      )
      .map((block) =>
        candidate("deferred", { file: relOf(root, file), line: block.line, text: block.text, why: `deferred when ${story.name} was delivered` }),
      ),
  );
}

// `Assumption (unconfirmed):` lines, in a list item or a paragraph.
function assumptionTexts(scan) {
  return scan.blocks.flatMap((block) => {
    const lines = block.type === "item" ? [block.text] : block.lines;
    return lines.map((line) => line.trim().match(ASSUMPTION)).filter(Boolean).map((match) => match[1]);
  });
}

// Story files and the index's `## Readiness`: the same line in both is one idea.
function assumptionIdeas(root, epic) {
  const fromStories = epic.stories.flatMap((story) => storyFilePaths(root, story.path).flatMap((file) => assumptionTexts(scanMarkdown(readText(file)))));
  const index = scanMarkdown(readText(path.join(root, epic.path, "index.md")) || "");
  const fromIndex = assumptionTexts({ blocks: index.blocks.filter((block) => under(block, ["Readiness"])) });

  return [...fromStories, ...fromIndex].map((text) =>
    candidate("assumption", { file: epic.path, ref: epic.path, text, why: `an unconfirmed assumption of ${epic.name}: answer it, or plan it` }),
  );
}

const PSEUDO_HEADING = /^\*\*([^*]+?)\*\*:?$/;

// Top-level items under a Later heading — or under a bold line standing for
// one (`**Out of scope**`), until the next paragraph or heading.
function laterBlocks(scan) {
  let pseudo = null;

  return scan.blocks.filter((block) => {
    if (block.type === "prose") {
      const bold = block.text.match(PSEUDO_HEADING);
      pseudo = bold && LATER_HEADINGS.some((name) => headingMatches(bold[1], name)) ? block.headings : null;
      return false;
    }

    const inPseudo = pseudo !== null && block.headings === pseudo;
    return block.depth === 0 && block.box !== "x" && (inPseudo || under(block, LATER_HEADINGS));
  });
}

// Only a landed epic's: every story finished. While it runs, "later" is its own plan.
function laterIdeas(root, epic) {
  const landed = epic.stories.length > 0 && epic.stories.every((story) => FINISHED_STATUSES.has(story.status));
  const file = `${epic.path}/index.md`;
  const content = landed ? readText(path.join(root, file)) : null;

  if (content === null) {
    return [];
  }

  return laterBlocks(scanMarkdown(content)).map((block) =>
    candidate("later", { file, line: block.line, text: block.text, why: `left for later by ${epic.name}, now landed` }),
  );
}

function declaredMarkers(config) {
  const markers = config && config.ideas && config.ideas.markers;
  return Array.isArray(markers) ? markers.filter((marker) => typeof marker === "string" && marker.trim()) : [];
}

function gitGrep(root, markers) {
  try {
    return execFileSync("git", ["grep", "-n", "-I", "--no-color", "-F", ...markers.flatMap((marker) => ["-e", marker])], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      maxBuffer: 16 * 1024 * 1024,
    });
  } catch {
    // Exit 1 is "no match"; outside a git repository there is nothing to grep.
    return "";
  }
}

// Tracked code lines holding a declared marker, outside tests and generated code.
function markerIdeas(root, markers) {
  if (markers.length === 0) {
    return [];
  }

  const skip = [...readHarnessConfig(root).config.testGlobs, ...GENERATED_GLOBS];
  const found = gitGrep(root, markers)
    .split("\n")
    .map((line) => line.match(/^(.*?):(\d+):(.*)$/))
    .filter((match) => match && !skip.some((glob) => matchesPattern(match[1], glob)));

  return found.slice(0, MARKER_MAX).map(([, file, line, code]) => {
    const marker = markers.find((entry) => code.includes(entry));
    const text = code.trim().replace(/^(?:\/\/+|#+|\/\*+|\*+|--|<!--)\s*/, "").replace(/\s*(?:\*\/|-->)$/, "");
    return candidate("marker", { file, line: Number(line), text, why: `the code says "${marker}"` });
  });
}

// Every candidate the repository holds now, in the order `next` ranks them,
// each id once. Text that looks like a secret is masked.
function collectCandidates(root, { epics: known = null } = {}) {
  const epics = [...(known || getStorage(root).listEpics())].sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
  const all = [
    ...roadmapIdeas(root),
    ...epics.flatMap((epic) => epic.stories.flatMap((story) => deferredIdeas(root, story))),
    ...epics.flatMap((epic) => assumptionIdeas(root, epic)),
    ...epics.flatMap((epic) => laterIdeas(root, epic)),
    ...markerIdeas(root, declaredMarkers(readConfig(root))),
  ];
  const patterns = secretPatternsOf(root);
  const seen = new Set();

  return all
    .filter((entry) => !seen.has(entry.id) && seen.add(entry.id))
    .map((entry) => ({ ...entry, what: maskSecrets(entry.what, patterns).text }));
}

// ---------------------------------------------------------------------------
// The ledger.
// ---------------------------------------------------------------------------

const LEDGER_LINE = /^(\s*[-*+]\s+\[)([^\]\n]*)(\].*)$/;
const FIELD = / — (?:why|source|size|id): /;

function field(rest, name) {
  const match = rest.match(new RegExp(` — ${name}: (.+?)(?= — [\\w-]+: |$)`));
  return match ? match[1].trim() : null;
}

// One ledger line, or null when the line is not one (a heading, prose).
function parseLine(line, index) {
  const match = line.match(LEDGER_LINE);
  const rest = match ? match[3].slice(1).trim() : "";
  // The last id field: the scan writes it last, after the item's own text.
  const id = match ? [...rest.matchAll(/ — id: ([^\s—]+)/g)].pop() : null;

  if (!id) {
    return null;
  }

  const source = field(rest, "source") || "";
  const colon = source.indexOf(":");
  const statusText = match[2].trim();
  const cut = rest.search(FIELD);

  return {
    index,
    id: id[1],
    status: (statusText.match(/^[a-z]+/i) || ["proposed"])[0].toLowerCase(),
    statusText,
    what: (cut === -1 ? rest : rest.slice(0, cut)).trim(),
    why: field(rest, "why"),
    source,
    kind: colon === -1 ? source : source.slice(0, colon),
    size: field(rest, "size"),
  };
}

function readLedger(root) {
  const file = path.join(root, LEDGER);
  const content = readText(file);
  // A CRLF ledger (Windows, core.autocrlf) reads like an LF one. Each line keeps
  // its own ending (`ends[i]` follows `lines[i]`); a new line takes the CRLF of
  // a ledger that has one.
  const parts = content === null ? [] : content.split(/(\r?\n)/);
  const lines = parts.filter((part, i) => i % 2 === 0);
  const ends = parts.filter((part, i) => i % 2 === 1);
  const eol = ends.includes("\r\n") ? "\r\n" : "\n";
  return { file, content, eol, lines, ends, entries: lines.map(parseLine).filter(Boolean) };
}

const formatLine = (idea, status) =>
  `- [${status}] ${idea.what} — why: ${idea.why} — source: ${idea.kind}:${idea.ref} — size: ${idea.size} — id: ${idea.id}`;

const LEDGER_HEADER = [
  "# Ideas",
  "",
  "What the repository says could come next, one line per idea. `ai-flow ideas scan`",
  "appends what it finds; `ai-flow idea plan|park|kill <id>` changes a status. Lines",
  "are matched by id: reword or reorder them freely.",
  "",
].join("\n");

// The idea already named in the ledger by its wording (a hand-kept line with
// another id): one normalized text starts with the other, 12 characters at least.
function namedAlready(idea, entries) {
  const what = normalize(idea.what);
  return entries.some((entry) => {
    const known = normalize(entry.what);
    return Math.min(known.length, what.length) >= 12 && (what.startsWith(known) || known.startsWith(what));
  });
}

function unrecorded(candidates, ledger) {
  const ids = new Set(ledger.entries.map((entry) => entry.id));
  return candidates.filter((idea) => !ids.has(idea.id) && !namedAlready(idea, ledger.entries));
}

function lockPath(root) {
  try {
    const common = execFileSync("git", ["rev-parse", "--git-common-dir"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return path.join(path.resolve(root, common), "coding-flow", "ideas.lock");
  } catch {
    return path.join(root, ".coding-flow", "ideas.lock");
  }
}

// Appends lines (and the header on first write), or rewrites one status. Only
// what changes is touched: every other line is written back as it was read,
// with its own line ending. New lines go after the last non-blank line, so the
// user's trailing blank lines stay where they were.
function writeLedger(ledger, { append = [], replace = null }) {
  const eol = ledger.eol || "\n";
  const lines = ledger.content === null ? LEDGER_HEADER.split("\n") : [...ledger.lines];
  const ends = ledger.content === null ? lines.slice(1).map(() => eol) : [...ledger.ends];

  if (replace) {
    lines[replace.index] = replace.line;
  }

  if (append.length > 0) {
    let last = lines.length - 1;
    while (last >= 0 && lines[last].trim() === "") last -= 1;
    const added = last >= 0 && !parseLine(lines[last], 0) ? ["", ...append] : [...append];
    if (last >= 0 && ends[last] === undefined) ends[last] = eol;
    lines.splice(last + 1, 0, ...added);
    ends.splice(last + 1, 0, ...added.map(() => eol));
  }

  fs.mkdirSync(path.dirname(ledger.file), { recursive: true });
  fs.writeFileSync(ledger.file, lines.map((line, i) => line + (ends[i] || "")).join(""));
}

// A stale idea: written by the scan (a scan kind, a 6-hex id) and no longer in
// the repository. It stays in the ledger, and is not shown.
function isStale(entry, liveIds) {
  return KIND_ORDER.includes(entry.kind) && /^[0-9a-f]{6}$/.test(entry.id) && !liveIds.has(entry.id);
}

// ---------------------------------------------------------------------------
// What `next` shows: proposed and live, from the ledger and from what the scan
// would add, by kind then oldest first. Read-only.
// ---------------------------------------------------------------------------

function proposedIdeas(root, options) {
  const candidates = collectCandidates(root, options);
  const ledger = readLedger(root);
  const liveIds = new Set(candidates.map((idea) => idea.id));
  const counts = idCounts(ledger.entries);
  // An id on several lines is not shown: "ai-flow ideas" flags it, "idea" refuses it.
  const recorded = ledger.entries
    .filter((entry) => entry.status === "proposed" && entry.source && counts.get(entry.id) === 1 && !isStale(entry, liveIds))
    .map((entry, order) => ({ id: entry.id, what: entry.what, size: entry.size, source: entry.source, kind: entry.kind, order }));
  const fresh = unrecorded(candidates, ledger).map((idea, order) => ({
    id: idea.id, what: idea.what, size: idea.size, source: `${idea.kind}:${idea.ref}`, kind: idea.kind, order: recorded.length + order,
  }));

  return [...recorded, ...fresh]
    .sort((a, b) => kindRank(a.kind) - kindRank(b.kind) || a.order - b.order)
    .map(({ order, ...idea }) => idea);
}

function shownIdeas(root, options = {}) {
  return proposedIdeas(root, options).slice(0, SHOWN);
}

function printIdeasBlock(ideas, write = log) {
  if (ideas.length === 0) {
    return;
  }

  write("");
  write("Ideas — what the repository says could come next:");
  ideas.forEach((idea) => write(`  ${idea.id} ${idea.what} (${idea.size || "story"}) — ${idea.kind}`));
  write(`    ai-flow idea plan ${ideas[0].id}`);
}

// ---------------------------------------------------------------------------
// Commands.
// ---------------------------------------------------------------------------

function scanIdeas(root, { dryRun = false } = {}) {
  const candidates = collectCandidates(root);
  const add = (write) => {
    const ledger = readLedger(root);
    const fresh = unrecorded(candidates, ledger);
    if (fresh.length > 0 && write) writeLedger(ledger, { append: fresh.map((idea) => formatLine(idea, "proposed")) });
    return fresh;
  };
  const pending = add(false);

  // The lock is taken only when there is something to write: a scan with
  // nothing new creates no directory.
  return dryRun || pending.length === 0 ? pending : withFileLock(lockPath(root), () => add(true));
}

function scanCommand(root, { dryRun }) {
  const added = scanIdeas(root, { dryRun });

  if (added.length === 0) {
    log(readLedger(root).content === null ? `No idea found; ${LEDGER} not created.` : `No new idea: ${LEDGER} already holds everything the repository says.`);
    return;
  }

  log(`${dryRun ? "Would add" : "Added"} ${added.length} idea(s) to ${LEDGER}${dryRun ? " (dry run: nothing written)" : ""}:`);
  added.forEach((idea) => log(`  ${idea.id} ${idea.what} — ${idea.kind}:${idea.ref}`));
}

function listCommand(root, { json }) {
  const candidates = collectCandidates(root);
  const ledger = readLedger(root);
  const liveIds = new Set(candidates.map((idea) => idea.id));
  const counts = idCounts(ledger.entries);
  const ideas = ledger.entries.map((entry) => ({
    id: entry.id, status: entry.status, statusText: entry.statusText, what: entry.what, source: entry.source, size: entry.size, stale: isStale(entry, liveIds),
    duplicate: counts.get(entry.id) > 1,
  }));
  const pending = unrecorded(candidates, ledger);

  if (json) {
    log(JSON.stringify({ ledger: LEDGER, ideas, unrecorded: pending.map((idea) => ({ ...idea, source: `${idea.kind}:${idea.ref}` })) }, null, 2));
    return;
  }

  if (ideas.length === 0 && pending.length === 0) {
    log("No idea: the repository names nothing to build next.");
    return;
  }

  ideas.forEach((idea) => log(`${(idea.stale ? "stale" : idea.status).padEnd(9)} ${idea.id}  ${idea.what} — ${idea.source || "no source"}${idea.duplicate ? ` — duplicate id (${counts.get(idea.id)} lines)` : ""}`));

  if (pending.length > 0) {
    log(`+ ${pending.length} new idea(s) not in ${LEDGER} yet — ai-flow ideas scan`);
  }
}

// The reason goes inside the status brackets: one line, no bracket.
function checkReason(reason) {
  if (typeof reason !== "string" || !reason.trim()) {
    throw new Error('"idea kill" needs a reason: ai-flow idea kill <id> "why it will not be built".');
  }
  if (/[[\]\r\n]/.test(reason)) {
    throw new Error("the reason must be one line without [ or ]: it is written inside the status brackets.");
  }
  return oneLine(reason);
}

function idCounts(entries) {
  const counts = new Map();
  entries.forEach((entry) => counts.set(entry.id, (counts.get(entry.id) || 0) + 1));
  return counts;
}

// A status the tool may replace without --force: one it writes itself, with no
// word of the user's in it (an empty box `[ ]` included).
const BARE_STATUS = /^(?:|proposed|planned|parked)$/i;

// The ledger line `id` names, refused when it is ambiguous (the id on several
// lines) or holds a status the user wrote (`killed: <reason>`, `parked: until
// Q3`, `wip`): only --force replaces the user's text.
function changeableEntry(ledger, id, force) {
  const matches = ledger.entries.filter((known) => known.id === id);

  if (matches.length > 1) {
    throw new Error(`id "${id}" appears ${matches.length} times in ${LEDGER}: give each line its own id, then retry.`);
  }
  if (matches[0] && !BARE_STATUS.test(matches[0].statusText) && !force) {
    throw new Error(`idea "${id}" is [${matches[0].statusText}]: that text would be lost — add --force to change it.`);
  }
  return matches[0] || null;
}

// Sets one idea's status: its ledger line, or a candidate not recorded yet
// (appended with that status). Unknown ids are refused.
function setIdeaStatus(root, id, status, { dryRun = false, force = false } = {}) {
  const candidates = collectCandidates(root);
  const change = (write) => {
    const ledger = readLedger(root);
    const entry = changeableEntry(ledger, id, force);
    const idea = entry ? null : unrecorded(candidates, ledger).find((known) => known.id === id);

    if (!entry && !idea) {
      throw new Error(`no idea "${id}" — ids are printed by "ai-flow ideas" and "ai-flow next".`);
    }

    const line = entry ? ledger.lines[entry.index].replace(LEDGER_LINE, (all, open, old, rest) => `${open}${status}${rest}`) : formatLine(idea, status);
    if (write) writeLedger(ledger, entry ? { replace: { index: entry.index, line } } : { append: [line] });
    return { line, idea: entry ? { what: entry.what, why: entry.why, source: entry.source } : { ...idea, source: `${idea.kind}:${idea.ref}` } };
  };

  // Checked before the lock: a refused id creates no directory.
  const planned = change(false);
  return dryRun ? planned : withFileLock(lockPath(root), () => change(true));
}

const VERBS = { plan: "planned", park: "parked", kill: "killed" };

function ideaCommand(root, verb, id, { reason, dryRun, force }) {
  const status = verb === "kill" ? `killed: ${checkReason(reason)}` : VERBS[verb];
  const result = setIdeaStatus(root, id, status, { dryRun, force });

  log(`${dryRun ? "Would write" : "Wrote"} in ${LEDGER}${dryRun ? " (dry run: nothing written)" : ""}:`);
  log(`  ${result.line}`);

  if (verb === "plan") {
    const why = result.idea.why ? ` Why: ${result.idea.why}.` : "";
    log("");
    log("Paste into your agent to plan it (it still asks before writing stories):");
    log(`  /flow-plan ${result.idea.what} — source: ${result.idea.source}.${why}`);
  }
}

const IDEAS_FLAGS = { ideas: new Set(["--json", "--dry-run"]), idea: new Set(["--dry-run", "--force"]) };

// `ai-flow ideas [scan] [--json|--dry-run]` and `ai-flow idea plan|park|kill <id> ["reason"] [--dry-run] [--force]`.
function ideasCli(root, command, args) {
  const unknown = args.find((arg) => arg.startsWith("-") && !(IDEAS_FLAGS[command] || IDEAS_FLAGS.ideas).has(arg));
  const words = args.filter((arg) => !arg.startsWith("-"));
  const dryRun = args.includes("--dry-run");

  if (unknown) {
    throw new Error(`unknown flag "${unknown}" for "${command}".`);
  }

  if (command === "ideas") {
    if (words.length > 1 || (words.length === 1 && words[0] !== "scan")) {
      throw new Error(`unexpected argument "${words[words.length - 1]}": ai-flow ideas [scan].`);
    }
    if (words[0] === "scan" && args.includes("--json")) throw new Error('--json only applies to "ai-flow ideas": "ideas scan" prints what it adds.');
    if (words[0] === "scan") return scanCommand(root, { dryRun });
    if (dryRun) throw new Error('--dry-run only applies to "ideas scan": "ai-flow ideas" writes nothing.');
    return listCommand(root, { json: args.includes("--json") });
  }

  const [verb, id, reason, ...extra] = words;

  if (!VERBS[verb] || !id || extra.length > 0 || (verb !== "kill" && reason !== undefined)) {
    throw new Error('usage: ai-flow idea plan|park <id>, or ai-flow idea kill <id> "<reason>" (ids are printed by "ai-flow ideas").');
  }

  return ideaCommand(root, verb, id, { reason, dryRun, force: args.includes("--force") });
}

module.exports = { ideasCli, shownIdeas, printIdeasBlock, collectCandidates, readLedger, parseLine, ideaId, LEDGER };
