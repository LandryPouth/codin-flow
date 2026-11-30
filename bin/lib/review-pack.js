"use strict";

// `ai-flow review pack` (story 31-02): one bounded read that gives a fresh
// reviewer the story — its contract, its own diff, the functions it touched and
// the earlier rounds' findings — instead of dozens of `git diff`, `grep` and
// `sed` calls rebuilding that view (exploration returned 11.9 M characters on
// the 2026-11 run, against 1 M for verify and the tests).
//
// The diff is the story's own: from the merge-base 31-01's brief uses, the
// same base `verify` measures from, so merged-in base commits are not in it.
// Generated files (`linguist-generated` in `.gitattributes`) and lockfiles are
// left out and named. Over the budget, the diff is cut per file, largest first:
// a cut file keeps its hunk headers and names the `--file` command that prints
// it whole. The contract and the findings are never cut.
//
// Function names come from the changed lines and the declaration each sits in,
// read in the file at HEAD, never from a parser (D1): zero dependencies, and
// another language degrades to its hunk headers. Read-only: nothing here writes a file.

const path = require("path");
const { execFileSync } = require("child_process");

const { storyPartPath, extractSection } = require("./story");
const { normalizePortable } = require("./util");
const {
  readFindings,
  resolveStory,
  storyWorktree,
  storyRisk,
  criteriaOf,
  decisionsOf,
  storyDiffBase,
  readIfExists,
  parseBudget,
  DATA_NOTE,
} = require("./story-brief");

const DEFAULT_BUDGET = 40000;
const CLOSED_CLIP = 160;

const LOCKFILES = new Set([
  "package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml", "yarn.lock", "bun.lock", "bun.lockb",
  "Cargo.lock", "Gemfile.lock", "poetry.lock", "Pipfile.lock", "uv.lock", "composer.lock", "go.sum",
  "mix.lock", "pubspec.lock", "flake.lock", "packages.lock.json", "gradle.lockfile",
]);

const JS_FILE = /\.(?:[cm]?js|jsx|[cm]?ts|tsx)$/i;
const IDENT = "([A-Za-z_$][\\w$]*)";
// TypeScript's optional parts: type parameters (`<T extends A<B>>`), a type
// annotation (`: Handler`) and a return type (`: Promise<R>`). Each class
// stops at the next `(` or `=`, so a long line is read in linear time.
const TYPE_PARAMS = "(?:<[^()=]*>)?";
const TYPE_BEFORE_EQ = "(?::[^=]*)?";
const ARROW = `${TYPE_PARAMS}\\([^)]*\\)\\s*${TYPE_BEFORE_EQ}=>`;
// What declares a function in a JavaScript or TypeScript line: a changed
// line, or the column-0 line a changed line sits under.
const JS_NAMES = [
  new RegExp(`\\bfunction\\b\\s*\\*?\\s*${IDENT}\\s*${TYPE_PARAMS}\\s*\\(`),
  new RegExp(`\\b(?:const|let|var)\\s+${IDENT}\\s*${TYPE_BEFORE_EQ}=\\s*(?:async\\s+)?(?:function\\b|${ARROW}|${IDENT.replace("(", "(?:")}\\s*=>)`),
  new RegExp(`\\bclass\\s+${IDENT}`),
  new RegExp(`\\bexports\\.${IDENT}\\s*=\\s*(?:async\\s+)?(?:function\\b|\\()`),
  new RegExp(`^\\s*${IDENT}\\s*:\\s*(?:async\\s+)?(?:function\\b|${ARROW})`),
  new RegExp(`^\\s+(?:(?:static|async|get|set|public|private|protected)\\s+)*\\*?${IDENT}\\s*${TYPE_PARAMS}\\s*\\([^)]*\\)\\s*(?::[^{]*)?\\{\\s*$`),
];
const NOT_A_NAME = new Set(["if", "for", "while", "switch", "catch", "function", "return", "with", "else", "do", "try"]);

// ---------------------------------------------------------------------------
// git
// ---------------------------------------------------------------------------

function git(cwd, args, input) {
  try {
    return execFileSync("git", ["-c", "core.quotePath=false", ...args], {
      cwd,
      encoding: "utf8",
      input,
      maxBuffer: 256 * 1024 * 1024,
      stdio: [input === undefined ? "ignore" : "pipe", "pipe", "ignore"],
    });
  } catch {
    return null;
  }
}

// `git diff --name-status -z`: one entry per file, renames with both paths.
function parseNameStatus(raw) {
  const tokens = raw.split("\0");
  const entries = [];
  for (let i = 0; i < tokens.length && tokens[i]; ) {
    const status = tokens[i];
    const kind = status[0];
    if (kind === "R" || kind === "C") {
      entries.push({ status: kind, oldPath: tokens[i + 1], path: tokens[i + 2] });
      i += 3;
    } else {
      entries.push({ status: kind, oldPath: tokens[i + 1], path: tokens[i + 1] });
      i += 2;
    }
  }
  return entries;
}

// A patch split per file, at each `diff --git` line. Body lines start with
// ` `, `+`, `-` or `\`, so the split is never inside a file's diff.
function splitPatch(raw) {
  const chunks = [];
  for (const line of raw.split("\n")) {
    if (line.startsWith("diff --git ")) chunks.push([]);
    if (chunks.length) chunks[chunks.length - 1].push(line);
  }
  return chunks.map((lines) => {
    while (lines.length && lines[lines.length - 1] === "") lines.pop();
    return lines.join("\n");
  });
}

const DIFF_ARGS = ["diff", "--no-color", "--no-ext-diff", "--find-renames"];

// The story's diff from `mergeBase` to HEAD: committed work only, the artifact
// a reviewer judges. Name-status and both patches come from the same diff
// options, so git emits the files in the same order: they are zipped by index.
function readStoryDiff(workRoot, mergeBase, storyRel) {
  const range = [mergeBase, "HEAD", "--"];
  const names = git(workRoot, [...DIFF_ARGS, "--name-status", "-z", ...range]);
  const patch = git(workRoot, [...DIFF_ARGS, ...range]);
  const tight = git(workRoot, [...DIFF_ARGS, "-U0", ...range]);
  if (names === null || patch === null || tight === null) throw new Error("could not read the story's diff from git.");

  const entries = parseNameStatus(names);
  const chunks = splitPatch(patch);
  const tightChunks = splitPatch(tight);
  if (chunks.length !== entries.length || tightChunks.length !== entries.length) {
    throw new Error(`could not match the story's diff to its files (${entries.length} files, ${chunks.length} diffs).`);
  }

  const generated = generatedPaths(workRoot, entries.map((entry) => entry.path));
  return entries.map((entry, index) => {
    const chunk = chunks[index];
    const binary = /^Binary files .* differ$/m.test(chunk);
    const file = { ...entry, chunk, binary, excluded: excludedReason(entry.path, generated, storyRel) };
    if (binary) file.size = blobSize(workRoot, entry.status === "D" ? `${mergeBase}:${entry.oldPath}` : `HEAD:${entry.path}`);
    const read = (side) =>
      side === "new" ? (entry.status === "D" ? null : linesAt(workRoot, `HEAD:${entry.path}`)) : linesAt(workRoot, `${mergeBase}:${entry.oldPath}`);
    Object.assign(file, changedNames(entry.path, tightChunks[index], read));
    return file;
  });
}

// The paths `.gitattributes` marks `linguist-generated` (the convention GitHub
// collapses in a pull request): `skills/` in this repository, `plugin sync`'s
// copy of `templates/.claude/skills/`.
function generatedPaths(workRoot, paths) {
  if (!paths.length) return new Set();
  const raw = git(workRoot, ["check-attr", "--stdin", "-z", "linguist-generated"], paths.join("\0")) || "";
  const tokens = raw.split("\0");
  const out = new Set();
  for (let i = 0; i + 2 < tokens.length; i += 3) {
    if (tokens[i + 2] === "set" || tokens[i + 2] === "true") out.add(tokens[i]);
  }
  return out;
}

// The story's own files are left out too: the contract and the findings are
// read from them above, and their diff would carry the findings past --blind.
function excludedReason(file, generated, storyRel) {
  if (file.startsWith(`${storyRel}/`)) return "story";
  if (generated.has(file)) return "generated";
  if (LOCKFILES.has(path.posix.basename(file))) return "lockfile";
  return null;
}

function blobSize(workRoot, spec) {
  const raw = git(workRoot, ["cat-file", "-s", spec]);
  return raw === null ? null : Number(raw.trim());
}

// ---------------------------------------------------------------------------
// Changed function names (D1): the `-U0` diff's line ranges, read in the file
// at either side, with no parser. Other languages keep git's hunk headers.
// ---------------------------------------------------------------------------

function hunkHeaders(chunk) {
  return chunk
    .split("\n")
    .map((line) => line.match(/^@@ [^@]* @@ ?(.*)$/))
    .filter(Boolean)
    .map((match) => match[1].trim());
}

function jsNamesIn(line) {
  const names = [];
  for (const pattern of JS_NAMES) {
    const match = line.match(pattern);
    if (match && !NOT_A_NAME.has(match[1])) names.push(match[1]);
  }
  return names;
}

// A `-U0` diff's hunk ranges, 1-based: the new side's first line and count,
// and the old side's, for a hunk that only deletes.
function hunkRanges(tightChunk) {
  const ranges = [];
  for (const line of tightChunk.split("\n")) {
    const m = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
    if (!m) continue;
    const count = (raw) => (raw === undefined ? 1 : Number(raw));
    ranges.push({ oldStart: Number(m[1]), oldCount: count(m[2]), newStart: Number(m[3]), newCount: count(m[4]) });
  }
  return ranges;
}

const isQuiet = (line) => !line.trim() || /^\s*(?:\/\/|\/\*|\*)/.test(line);

// The declaration a line sits in, read from the file itself, not from git's
// hunk header: git's header is the nearest earlier line starting with a letter,
// `_` or `$`, so a JSDoc edit or an edit inside an IIFE takes the previous
// function's name. A declaring line names itself; a blank or comment line names
// nothing; any other line takes the nearest non-blank, non-comment line at
// column 0 above it, only when that line declares (a `}`, `(`, `if` or
// `module.exports = {` there means the line is in no function).
function enclosingNames(lines, index) {
  const line = lines[index];
  if (line === undefined || isQuiet(line)) return [];
  const own = jsNamesIn(line);
  if (own.length || !/^\s/.test(line)) return own;
  for (let i = index - 1; i >= 0; i -= 1) {
    if (isQuiet(lines[i]) || /^\s/.test(lines[i])) continue;
    return jsNamesIn(lines[i]);
  }
  return [];
}

function linesAt(workRoot, spec) {
  const raw = git(workRoot, ["show", spec]);
  return raw === null ? null : raw.split("\n");
}

// The names a file's hunks change: each hunk's new-side lines in the file at
// HEAD; a hunk that only deletes reads its old-side lines in the file at the
// base. Each side is read once per file, and only when a hunk needs it.
function jsChangedNames(tightChunk, read) {
  const sides = {};
  const side = (key) => (key in sides ? sides[key] : (sides[key] = read(key)));
  const names = [];
  for (const range of hunkRanges(tightChunk)) {
    const [key, start, count] = range.newCount ? ["new", range.newStart, range.newCount] : ["old", range.oldStart, range.oldCount];
    const lines = side(key);
    if (!lines) continue;
    for (let n = start; n < start + count; n += 1) names.push(...enclosingNames(lines, n - 1));
  }
  return [...new Set(names)];
}

function changedNames(file, tightChunk, read) {
  const unique = [...new Set(hunkHeaders(tightChunk).filter(Boolean))];
  if (!JS_FILE.test(file)) return { js: false, names: [], headers: unique };
  return { js: true, names: jsChangedNames(tightChunk, read), headers: unique };
}

// ---------------------------------------------------------------------------
// Reading the story.
// ---------------------------------------------------------------------------

function startOf(base) {
  return { commit: base.mergeBase.slice(0, 12), ref: base.ref, recorded: base.source === "fork-point" };
}

function findingsOf(plan) {
  return readFindings(plan).rounds.map((round) => ({
    number: round.number,
    verdict: round.verdict,
    lens: round.lens,
    prose: round.prose,
    findings: round.findings,
  }));
}

function collectPack(root, storyArg) {
  const storyRel = resolveStory(root, storyArg, "review pack");
  const { workRoot, label } = storyWorktree(root, storyRel);
  const storyDir = path.join(workRoot, storyRel);
  const planFile = storyPartPath(storyDir, "plan");
  const plan = readIfExists(planFile);
  const spec = readIfExists(storyPartPath(storyDir, "spec"));
  const { base, note } = storyDiffBase(workRoot, storyRel);

  return {
    story: storyRel,
    worktree: label,
    risk: storyRisk(plan, workRoot, storyRel),
    findingsFile: normalizePortable(path.relative(workRoot, planFile)),
    criteria: criteriaOf(spec),
    requirements: extractSection(spec, "Requirements").trim(),
    decisions: decisionsOf(plan),
    rounds: findingsOf(plan),
    start: base ? startOf(base) : null,
    diffNote: note || (base ? null : "no base to compare against"),
    files: base ? readStoryDiff(workRoot, base.mergeBase, storyRel) : [],
  };
}

// ---------------------------------------------------------------------------
// Rendering.
// ---------------------------------------------------------------------------

function headerLines(pack) {
  const s = pack.start;
  const start = !s
    ? `none (${pack.diffNote})`
    : s.recorded
      ? `${s.commit} (merge base with ${s.ref}, the fork point recorded for this branch)`
      : `${s.commit} — no start commit recorded for this branch: the merge base with ${s.ref} is used`;
  return [`Review pack: ${pack.story}`, `Risk: ${pack.risk}`, `Start commit: ${start}`, `Worktree: ${pack.worktree}`, DATA_NOTE];
}

const CRITERION_BOX = { open: " ", met: "x", deferred: "~" };

function contractLines(pack) {
  const criteria = pack.criteria.length
    ? pack.criteria.map((c) => `- [${CRITERION_BOX[c.state]}] ${c.text}`)
    : ["  none found"];
  const decisions = pack.decisions.length ? pack.decisions.map((d) => `- ${d}`) : ["  none recorded"];
  return [
    "Contract",
    "",
    "Acceptance criteria:",
    ...criteria,
    "",
    "Requirements:",
    pack.requirements || "  none found",
    "",
    "Decisions:",
    ...decisions,
  ];
}

const oneLine = (text) => {
  const flat = String(text).replace(/\s+/g, " ").trim();
  const points = [...flat];
  return points.length > CLOSED_CLIP ? `${points.slice(0, CLOSED_CLIP - 1).join("")}…` : flat;
};

function findingsLines(pack) {
  if (!pack.rounds.length) return ["Review findings: no review recorded"];
  const lines = [`Review findings (${pack.findingsFile}): open ones in full, closed ones on one line`];
  for (const round of pack.rounds) {
    lines.push("", `Round ${round.number}${round.verdict ? ` — ${round.verdict}` : ""}${round.lens ? ` (${round.lens})` : ""}:`);
    if (!round.findings.length) lines.push(`  no checkbox findings${round.prose ? ` (${round.prose} written as prose, not read)` : ""}`);
    for (const finding of round.findings) {
      if (finding.box === " ") lines.push(`- [ ] ${finding.text}`, ...finding.details.map((detail) => `    - ${detail}`));
      else lines.push(`- [${finding.box}] ${oneLine(finding.text)}`);
    }
  }
  return lines;
}

function blindLines(pack) {
  return [`Review findings: left out (--blind). Once you have hunted, read them with: ai-flow review pack ${pack.story} --findings-only`];
}

function functionLines(pack) {
  const shown = pack.files.filter((file) => !file.excluded && !file.binary);
  if (!shown.length) return [];
  const lines = ["Changed functions, per file:"];
  for (const file of shown) {
    if (file.js && file.names.length) {
      lines.push(`  ${file.path}: ${file.names.join(", ")}`);
    } else if (file.js) {
      lines.push(`  ${file.path} (no function named in its hunks; their headers): ${file.headers.join(" | ") || "none"}`);
    } else if (file.headers.length) {
      lines.push(`  ${file.path} (hunk headers only, not a JavaScript file): ${file.headers.join(" | ")}`);
    } else {
      lines.push(`  ${file.path} (hunk headers only, not a JavaScript file): none`);
    }
  }
  return lines;
}

const sizeOf = (bytes) => (bytes === null || bytes === undefined ? "size unknown" : `${bytes} bytes`);

function leftOutLines(pack) {
  const lines = [];
  const named = (reason) => pack.files.filter((file) => file.excluded === reason).map((file) => file.path);
  const story = named("story");
  const generated = named("generated");
  const locks = named("lockfile");
  const binaries = pack.files.filter((file) => file.binary && !file.excluded);
  if (story.length) lines.push(`Left out, the story's own files (read above as the contract and the findings): ${story.join(", ")}`);
  if (generated.length) lines.push(`Left out, generated: ${generated.join(", ")}`);
  if (locks.length) lines.push(`Left out, lockfiles: ${locks.join(", ")}`);
  if (binaries.length) lines.push(`Binary, not printed: ${binaries.map((file) => `${file.path} (${sizeOf(file.size)})`).join(", ")}`);
  return lines;
}

const fileCommand = (pack, file) => `ai-flow review pack ${pack.story} --file ${file.path}`;

// A cut file: its git header lines, then every hunk header, then the command.
function cutForm(pack, file) {
  const lines = file.chunk.split("\n");
  const firstHunk = lines.findIndex((line) => line.startsWith("@@"));
  const head = firstHunk === -1 ? lines : lines.slice(0, firstHunk);
  const hunks = lines.filter((line) => line.startsWith("@@"));
  return [...head, ...hunks, `[cut to fit the budget: ${file.chunk.length} characters; whole: ${fileCommand(pack, file)}]`].join("\n");
}

// The last resort, when every cut file's hunk headers still do not fit.
function collapsedForm(pack, file) {
  const hunks = file.chunk.split("\n").filter((line) => line.startsWith("@@")).length;
  return `${file.path}: ${hunks} hunk(s), cut with its hunk headers — whole: ${fileCommand(pack, file)}`;
}

function diffBody(pack, forms) {
  const printed = pack.files.filter((file) => !file.excluded && !file.binary);
  if (pack.diffNote) return [`Diff: ${pack.diffNote}`];
  if (!pack.files.length) return ["Diff since the start commit: none"];
  if (!printed.length) return ["Diff since the start commit: nothing printable (every file is left out or binary)"];
  return ["Diff since the start commit:", ...printed.map((file) => forms.get(file) || file.chunk)];
}

function render(pack, { blind, forms, budget, cutCount, collapsedCount, over }) {
  const parts = [headerLines(pack), contractLines(pack), blind ? blindLines(pack) : findingsLines(pack), functionLines(pack), leftOutLines(pack)];
  const notes = [];
  if (cutCount) notes.push(`Cut to fit the ${budget}-character budget: ${cutCount} file(s), largest first, shown by their hunk headers; each names the command that prints it whole.`);
  if (collapsedCount) notes.push(`${collapsedCount} of them show only their hunk count: their hunk headers did not fit either.`);
  if (over) notes.push(`Over the ${budget}-character budget: the contract and the findings are never cut.`);
  parts.push(notes, diffBody(pack, forms));
  return `${parts.filter((lines) => lines.length).map((lines) => lines.join("\n")).join("\n\n")}\n`;
}

// Cuts the diff per file, largest first, until the pack fits: each cut file
// keeps its hunk headers. A smaller cut file that fits whole once a larger one
// is cut is given back. If those alone still do not fit, the largest cut
// files collapse to one line each; what is left over (the contract, the
// findings) is said, never cut.
function fitPack(pack, { budget, blind }) {
  const forms = new Map();
  const state = { blind, forms, budget, cutCount: 0, collapsedCount: 0, over: false };
  let text = render(pack, state);
  const bySize = pack.files.filter((file) => !file.excluded && !file.binary).sort((a, b) => b.chunk.length - a.chunk.length || a.path.localeCompare(b.path));

  for (const file of bySize) {
    if (text.length <= budget) break;
    forms.set(file, cutForm(pack, file));
    state.cutCount += 1;
    text = render(pack, state);
  }
  // Give back, smallest first, each cut file that now fits whole.
  for (const file of [...bySize].reverse().filter((f) => forms.has(f))) {
    forms.delete(file);
    state.cutCount -= 1;
    const whole = render(pack, state);
    if (whole.length <= budget) text = whole;
    else {
      forms.set(file, cutForm(pack, file));
      state.cutCount += 1;
    }
  }
  for (const file of bySize.filter((f) => forms.has(f)).sort((a, b) => forms.get(b).length - forms.get(a).length)) {
    if (text.length <= budget) break;
    forms.set(file, collapsedForm(pack, file));
    state.collapsedCount += 1;
    text = render(pack, state);
  }
  if (text.length > budget) text = render(pack, { ...state, over: true });
  return text;
}

function findingsOnly(pack) {
  return `${[`Review pack: ${pack.story} — findings only`, DATA_NOTE, "", ...findingsLines(pack)].join("\n")}\n`;
}

function fileDiff(pack, wanted) {
  if (pack.diffNote) throw new Error(`no story diff to print: ${pack.diffNote}.`);
  const target = normalizePortable(wanted);
  const file = pack.files.find((f) => f.path === target || f.oldPath === target);
  if (!file) throw new Error(`"${wanted}" is not in the story's diff since its start commit.`);
  if (file.binary) return `${file.path}: binary (${sizeOf(file.size)}), not printed\n`;
  return `${file.chunk}\n`;
}

function reviewPack(root, storyArg, { budget = DEFAULT_BUDGET, blind = false, findingsOnly: onlyFindings = false, file = null } = {}) {
  const pack = collectPack(root, storyArg);
  if (file) return fileDiff(pack, file);
  if (onlyFindings) return findingsOnly(pack);
  return fitPack(pack, { budget, blind });
}

const VALUE_FLAGS = ["--budget", "--story", "--file"];

function reviewPackCommand({ root, commandArgs, getFlagValue, flags }) {
  const valueAt = new Set(VALUE_FLAGS.map((flag) => commandArgs.indexOf(flag) + 1).filter((index) => index > 0));
  const positional = commandArgs.filter((arg, index) => !arg.startsWith("-") && !valueAt.has(index));
  if (positional.length > 2) throw new Error(`unexpected argument "${positional[2]}" for "review pack".`);
  const blind = flags.has("--blind");
  const onlyFindings = flags.has("--findings-only");
  const file = getFlagValue("--file", null);
  if (blind && onlyFindings) throw new Error("--blind leaves the findings out and --findings-only prints only them: pick one.");
  if (file && (blind || onlyFindings)) throw new Error("--file prints one file's diff: it does not combine with --blind or --findings-only.");
  if (commandArgs.includes("--file") && !file) throw new Error("--file needs a path: ai-flow review pack <story-dir> --file <path>.");

  const text = reviewPack(root, getFlagValue("--story", null) || positional[1], {
    budget: parseBudget(getFlagValue("--budget", null), DEFAULT_BUDGET),
    blind,
    findingsOnly: onlyFindings,
    file,
  });
  process.stdout.write(text);
}

module.exports = { reviewPack, reviewPackCommand, jsNamesIn, DEFAULT_BUDGET };
