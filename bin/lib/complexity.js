"use strict";

// Story 14-07: per-function CRAP and length from an lcov report, in any language
// whose coverage tool emits one. Used twice: `recover scan` ranks hotspots by
// churn × CRAP, and `verify` reports a touched function that got riskier or
// longer (`complexity-grew`).
//
// Everything here is a heuristic, and says so in every output: a function ends at
// its closing brace in C-like sources, else where the next `FN` starts; decision
// points are the distinct `BRDA` lines inside it, plus one; coverage is the hit
// share of its `DA` lines. V8 block coverage only approximates decisions.
//
// The length at the base is measured in the base file (`git show`), the function
// found there by mapping its start through the diff's hunks. CRAP at the base is
// estimated — there is no base coverage — over the lines the diff did not add.

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const { loadCoverageReports, reportCandidates, toRepoRelative, packageRootOf } = require("./coverage");
const { normalizePortable } = require("./util");
const { currentDiffBase } = require("./diff-scope");
const { baseBranchNames } = require("./diff-base");
const { readConfig } = require("./config");
const { currentBranch } = require("./policy");
const { matchesPattern } = require("./util");

const CRAP_THRESHOLD = 30;
const DEFAULT_MAX_LINES = 80;
// Sources whose functions close with a brace: their end is found by matching it.
// Kotlin, Scala, Swift and Rust are left out: expression bodies (`fun a() = 1`)
// and lifetimes (`'a`) break the matching, so the next `FN` bounds them instead.
const BRACE_SOURCE = /\.(c|m)?(j|t)sx?$|\.(c|cc|cpp|cxx|h|hpp|cs|java|go|dart|php)$/;
const REGEX_AFTER = "(,=:[!&|?{};+-*%<>~^";
const REGEX_AFTER_WORD = new Set(["return", "typeof", "case", "do", "else", "in", "of", "void", "yield", "await", "throw", "delete", "new"]);
// V8 lists a class's field initializers as a function starting at the class line:
// measured by its braces, the whole class would read as one function.
const SYNTHETIC_FUNCTION = /^<[a-z_]+>$/;

function crapScore(decisions, coverage) {
  return Math.round((decisions * decisions * (1 - coverage) ** 3 + decisions) * 10) / 10;
}

// --- lcov: SF -> { functions, branchLines, lines } --------------------------------

// `FN:<start>,<name>` (lcov 1) and `FN:<start>,<end>,<name>` (lcov 2, coverage.py).
function parseFunctionRecord(record) {
  const withEnd = /^(\d+),(\d+),(.*)$/.exec(record);
  const plain = /^(\d+),(.*)$/.exec(record);

  if (withEnd) {
    return { line: Number(withEnd[1]), end: Number(withEnd[2]), name: withEnd[3] };
  }

  return plain ? { line: Number(plain[1]), end: null, name: plain[2] } : null;
}

function parseLcovFunctions(content) {
  const files = new Map();
  let current = null;

  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim();
    const [tag, value = ""] = [line.slice(0, line.indexOf(":")), line.slice(line.indexOf(":") + 1)];

    if (line.startsWith("SF:")) {
      current = files.get(value.trim()) || emptyFile();
      files.set(value.trim(), current);
    } else if (line === "end_of_record") {
      current = null;
    } else if (current && tag === "FN") {
      addFunction(current, parseFunctionRecord(value));
    } else if (current && tag === "BRDA") {
      current.branchLines.add(Number.parseInt(value, 10));
    } else if (current && tag === "DA") {
      const [lineNumber, hits] = value.split(",").map((part) => Number.parseInt(part, 10));
      current.lines.set(lineNumber, Math.max(current.lines.get(lineNumber) || 0, Number.isFinite(hits) ? hits : 0));
    }
  }

  return files;
}

function emptyFile() {
  return { functions: [], branchLines: new Set(), lines: new Map() };
}

// A function listed twice (two `SF` sections, two reports) is one function.
function addFunction(data, fn) {
  if (fn && !SYNTHETIC_FUNCTION.test(fn.name) && !data.functions.some((other) => other.line === fn.line && other.name === fn.name)) {
    data.functions.push(fn);
  }
}

function mergeFile(into, data) {
  data.functions.forEach((fn) => addFunction(into, fn));
  data.branchLines.forEach((line) => into.branchLines.add(line));

  for (const [line, hits] of data.lines) {
    into.lines.set(line, Math.max(into.lines.get(line) || 0, hits));
  }

  return into;
}

// The fresh lcov reports among the project's coverage candidates, re-read for the
// records `parseLcov` drops on purpose. Every listed file is kept, a module with no
// function included (it was loaded, which is what tells it from a file no test
// ran). Null when none lists a function.
function loadFunctionReport(root, { config, since = null } = {}) {
  const found = loadCoverageReports(root, { candidates: reportCandidates(root, config.coverageReports), since });
  const files = new Map();
  const reports = [];
  const packageRoots = new Set();

  for (const report of found ? found.reports.filter((item) => item.format === "lcov") : []) {
    const full = path.join(root, report.path);
    const base = packageRootOf(root, full);
    packageRoots.add(normalizePortable(path.relative(root, base)));

    for (const [file, data] of parseLcovFunctions(fs.readFileSync(full, "utf8"))) {
      const relative = toRepoRelative(file, root, base);

      if (relative) {
        files.set(relative, mergeFile(files.get(relative) || emptyFile(), data));
      }
    }

    reports.push(report.path);
  }

  const listsAFunction = [...files.values()].some((data) => data.functions.length > 0);

  return listsAFunction ? { reports, files, packageRoots: [...packageRoots], generatedAt: found.generatedAt } : null;
}

// --- brace matching: the code characters of a C-like source ---------------------

function skipQuoted(text, from) {
  let i = from + 1;

  while (i < text.length && text[i] !== text[from] && text[i] !== "\n") {
    i += text[i] === "\\" ? 2 : 1;
  }

  return i + 1;
}

// A `${…}` holds an expression: it is read as code, so a regex literal, a comment
// or a nested template inside it is skipped the same way as outside (story 36-02:
// `${x.replace(/[*?[{\\]/g, "\\$&")}` once counted the `{` of its regex).
function skipInterpolation(text, from) {
  let depth = 1;

  for (const [ch, index] of codeChars(text, from)) {
    depth += ch === "{" ? 1 : ch === "}" ? -1 : 0;

    if (depth === 0) {
      return index + 1;
    }
  }

  return text.length;
}

function skipTemplate(text, from) {
  let i = from + 1;

  while (i < text.length && text[i] !== "`") {
    if (text[i] === "$" && text[i + 1] === "{") {
      i = skipInterpolation(text, i + 2);
    } else {
      i += text[i] === "\\" ? 2 : 1;
    }
  }

  return i + 1;
}

function skipRegex(text, from) {
  let i = from + 1;
  let inClass = false;

  while (i < text.length && text[i] !== "\n" && (inClass || text[i] !== "/")) {
    inClass = text[i] === "[" ? true : text[i] === "]" ? false : inClass;
    i += text[i] === "\\" ? 2 : 1;
  }

  return i + 1;
}

// Yields `[char, index]` for the code only: comments, strings, templates and
// regular expression literals are skipped whole.
// A `/` after a postfix `++`/`--` (`${i++ / 2}`) is a division.
function* codeChars(text, from) {
  let previous = "";
  let previousAt = -1;
  let word = "";
  let i = from;

  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1];
    const postfix = (previous === "+" || previous === "-") && text[previousAt - 1] === previous;
    const regexMayStart = previous === "" || (REGEX_AFTER.includes(previous) && !postfix) || REGEX_AFTER_WORD.has(word);

    if (ch === "/" && next === "/") {
      i = text.indexOf("\n", i) < 0 ? text.length : text.indexOf("\n", i);
    } else if (ch === "/" && next === "*") {
      i = text.indexOf("*/", i + 2) < 0 ? text.length : text.indexOf("*/", i + 2) + 2;
    } else if (ch === '"' || ch === "'") {
      i = skipQuoted(text, i);
      previous = ch;
      previousAt = -1;
    } else if (ch === "`") {
      i = skipTemplate(text, i);
      previous = ch;
      previousAt = -1;
    } else if (ch === "/" && regexMayStart) {
      i = skipRegex(text, i);
      previous = "/";
      previousAt = -1;
      word = "";
    } else {
      yield [ch, i];
      word = /[\w$]/.test(ch) ? (/[\w$]/.test(previous) && !/\s/.test(text[i - 1] || "") ? word + ch : ch) : /\s/.test(ch) ? word : "";
      previousAt = /\s/.test(ch) ? previousAt : i;
      previous = /\s/.test(ch) ? previous : ch;
      i += 1;
    }
  }
}

// Where a function's body starts, from its first character: the index of the
// `{` that opens it, or null when it has none (an expression-bodied arrow, a
// declaration). Braces inside the parameter list, a generic (`<T extends {…}>`)
// or a TypeScript return type (`): { a: number } {`) do not open the body.
function bodyStart(text, from) {
  let parens = 0;
  let angles = 0;
  let typeBraces = 0;
  let last = "";
  let word = "";
  let afterArrow = false;

  for (const [ch, index] of codeChars(text, from)) {
    word = /[\w$]/.test(ch) ? word + ch : "";

    if (/\s/.test(ch)) {
      continue;
    }

    if (typeBraces > 0) {
      typeBraces += ch === "{" ? 1 : ch === "}" ? -1 : 0;
      last = ch;
      continue;
    }

    if (afterArrow && ch === "{") {
      return index;
    }

    // Anything but `{` after `=>` is an expression body, at any paren depth:
    // an arrow inside a call (`xs.map((x) => x)`) must not run on to a later `{`.
    if (afterArrow) {
      return null;
    }

    // An inline callback starts mid-line: what came before it is not its parameters.
    parens = word === "function" ? 0 : parens;

    if (ch === "{" && parens === 0 && angles === 0 && ":|&,".includes(last)) {
      typeBraces = 1;
      continue;
    }

    if (ch === "{" && parens === 0 && angles === 0) {
      return index;
    }

    if (ch === ";" && parens === 0) {
      return null;
    }

    afterArrow = ch === ">" && last === "=";
    angles += parens === 0 && ch === "<" ? 1 : parens === 0 && ch === ">" && last !== "=" && angles > 0 ? -1 : 0;
    parens += ch === "(" ? 1 : ch === ")" ? -1 : 0;
    last = ch;
  }

  return null;
}

// The index of the `}` closing the body that opens at `open`; null when it never
// closes (the scan went wrong), so the caller falls back to the next `FN`.
function bodyEnd(text, open) {
  let braces = 0;

  for (const [ch, index] of codeChars(text, open)) {
    braces += ch === "{" ? 1 : ch === "}" ? -1 : 0;

    if (braces === 0) {
      return index;
    }
  }

  return null;
}

function lineStarts(text) {
  const starts = [0];

  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\n") {
      starts.push(i + 1);
    }
  }

  return starts;
}

function lineOf(starts, index) {
  let low = 0;
  let high = starts.length - 1;

  while (low < high) {
    const mid = Math.ceil((low + high) / 2);

    if (starts[mid] <= index) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }

  return low + 1;
}

// --- one function: where it ends, how long, how risky ---------------------------

const indentOf = (line) => line.length - line.trimStart().length;

// The last line of a function. lcov 2 says; a C-like source closes it with a
// brace (nested callbacks included, as the 13-06 ratchet measured); otherwise the
// next function's start bounds it, cut earlier at the first line indented no
// deeper than the definition (Python's `class` between two methods), trailing
// blank lines left out.
function functionEnd(source, fn, nextStart, starts) {
  return functionSpan(source, fn, nextStart, starts).end;
}

// `{ end, unsure, braceEnd }`: `unsure` when the brace counter could not tell
// where the function ends (story 36-02) — its body never closes, or the brace it
// closes on lies past another function starting no deeper than this one (a
// sibling it swallowed). The next function then bounds it, as in a source with
// no braces; `braceEnd` keeps where the count closed, when it did, and a body
// that never closes keeps `reachEnd`, the line before the next function's start
// (a column-0 comment may have cut the bounded span short). `starts` (a Set) are
// the lines functions start at; without them (the base file), a line declaring
// one counts (`function f`, `const f = (…) =>`).
function functionSpan(source, fn, nextStart, starts = null) {
  if (fn.end) {
    return { end: fn.end, unsure: false };
  }

  const open = source.braces ? bodyStart(source.text, source.starts[fn.line - 1] || 0) : null;
  const close = open === null ? null : bodyEnd(source.text, open);
  const closeLine = close === null ? null : lineOf(source.starts, close);

  if (closeLine !== null && !swallowsASibling(source, fn.line, closeLine, starts)) {
    return { end: closeLine, unsure: false };
  }

  const end = boundedEnd(source, fn, nextStart, open !== null);

  return { end, unsure: open !== null, braceEnd: closeLine, ...(open !== null && closeLine === null ? { reachEnd: reachEnd(source, fn, nextStart) } : {}) };
}

// The line before the next function's start, trailing blank lines left out.
function reachEnd(source, fn, nextStart) {
  return withoutBlankTail(source, fn, Math.min(nextStart - 1, source.lineCount));
}

function withoutBlankTail(source, fn, end) {
  while (end > fn.line && !source.lines[end - 1].trim()) {
    end -= 1;
  }

  return end;
}

// The lines whose first non-blank character is code — a string, a template, a
// regex or a comment opening there included, a `${…}` read as code — not the
// inside of one (a template's text at column 0): only such a line starts a
// function or ends one. Built once per source.
function codeLines(source) {
  if (!source.codeLines) {
    source.codeLines = new Set();
    markCodeLines(source, 0, source.text.length, { line: 1 });
  }

  return source.codeLines;
}

// Marks the code lines of [from, until), entering each template's interpolations.
function markCodeLines(source, from, until, at) {
  const { text, starts, lines } = source;
  const mark = (index) => {
    while (at.line < starts.length && starts[at.line] <= index) at.line += 1;
    if (index === starts[at.line - 1] + indentOf(lines[at.line - 1])) source.codeLines.add(at.line);
  };
  const skipped = (index) => {
    mark(index);

    for (let i = index + 1; text[index] === "`" && i < until && text[i] !== "`"; ) {
      const end = text[i] === "$" && text[i + 1] === "{" ? skipInterpolation(text, i + 2) : null;
      if (end !== null) markCodeLines(source, i + 2, end - 1, at);
      i = end !== null ? end : i + (text[i] === "\\" ? 2 : 1);
    }
  };
  let last = from - 1;

  for (const [ch, index] of codeChars(text, from)) {
    if (index > last + 1 && last + 1 < until) skipped(last + 1);
    if (index >= until) return;
    if (!/\s/.test(ch)) mark(index);
    last = index;
  }

  if (last + 1 < until) skipped(last + 1);
}

const DECLARES_A_FUNCTION = /^\s*(export\s+(default\s+)?)?(async\s+)?function\b|^\s*(export\s+)?(const|let|var)\s+[\w$]+\s*=\s*(async\s+)?(function\b|\([^)]*\)\s*=>|[\w$]+\s*=>)/;

function swallowsASibling(source, line, closeLine, starts) {
  const depth = indentOf(source.lines[line - 1] || "");
  const code = codeLines(source);
  const startsAt = (each) => (starts ? starts.has(each) : DECLARES_A_FUNCTION.test(source.lines[each - 1]));

  // A function starting on the closing line itself starts after the brace
  // (`}).catch((e) => {`, `}, (e) => {`): it follows, it was not swallowed.
  for (let each = line + 1; each < closeLine; each++) {
    const text = source.lines[each - 1] || "";

    if (code.has(each) && indentOf(text) <= depth && startsAt(each)) {
      return true;
    }
  }

  return false;
}

// `closes`: the brace counter opened a body it could not close — the line
// closing it at the definition's depth (`}`, `)`, `]`) is then its last. An
// expression-bodied arrow ends before that line: it belongs to the parent.
// In a brace source only code lines cut (not a template's text at column 0).
function boundedEnd(source, fn, nextStart, closes = false) {
  const depth = indentOf(source.lines[fn.line - 1] || "");
  const code = source.braces ? codeLines(source) : null;
  let end = Math.min(nextStart - 1, source.lineCount);

  for (let line = fn.line + 1; line <= end; line++) {
    const text = source.lines[line - 1];

    if ((code ? code.has(line) : text.trim()) && indentOf(text) <= depth) {
      end = closes && /^[}\])]/.test(text.trim()) ? line : line - 1;
    }
  }

  return withoutBlankTail(source, fn, end);
}

function readSource(root, file, text = fs.readFileSync(path.join(root, file), "utf8")) {
  const lines = text.split("\n");
  const lineCount = lines.length - (text.endsWith("\n") ? 1 : 0);

  return { text, lines, lineCount, starts: lineStarts(text), braces: BRACE_SOURCE.test(file) };
}

// Decision points and coverage over [start, end], leaving out `skip` lines (what
// the diff added, when estimating the base).
// V8 writes a BRDA at every function's entry: a function start is not a decision.
function riskOver(data, start, end, skip = new Set()) {
  let branches = 0;
  let total = 0;
  let hit = 0;
  const entries = new Set(data.functions.map((fn) => fn.line));

  for (const line of data.branchLines) {
    branches += line >= start && line <= end && !skip.has(line) && !entries.has(line) ? 1 : 0;
  }

  for (const [line, hits] of data.lines) {
    if (line >= start && line <= end && !skip.has(line)) {
      total += 1;
      hit += hits > 0 ? 1 : 0;
    }
  }

  const coverage = total === 0 ? 0 : hit / total;

  return { decisions: branches + 1, coverage, crap: crapScore(branches + 1, coverage) };
}

// A loaded file that lists no function (a data module, top-level code) read as one.
function fileRisk(data) {
  return riskOver(data, 1, Infinity).crap;
}

// A file no test loaded: no coverage, so its decision-like lines at 0 % coverage,
// the whole file read as one function. An upper bound, labelled an estimate: it
// grows with the file, where a loaded file is scored by its worst function only.
function estimateUnloaded(root, file) {
  const decisions = fs.readFileSync(path.join(root, file), "utf8").split("\n")
    .filter((line) => !/^\s*(\/\/|#|\*|\/\*)/.test(line) && DECISION_TEXT.test(line)).length;

  return crapScore(decisions + 1, 0);
}

// Every function of one file, measured now: `[{ name, line, end, length, decisions, coverage, crap }]`.
function measureFile(root, file, data) {
  const source = readSource(root, file);
  const functions = [...data.functions].sort((a, b) => a.line - b.line);

  const nextStarts = [];

  for (let index = functions.length - 1, next = source.lineCount + 1; index >= 0; index--) {
    nextStarts[index] = next;
    next = functions[index].line < next ? functions[index].line : next;
  }

  // Siblings are looked for past the definition line only, so its own start is never one.
  const starts = new Set(functions.map((fn) => fn.line));

  return functions.map((fn, index) => {
    const span = functionSpan(source, fn, nextStarts[index], starts);
    const end = Math.max(fn.line, span.end);
    const reach = span.reachEnd ? { reachLength: span.reachEnd - fn.line + 1 } : {};

    return {
      name: fn.name, line: fn.line, end, declaredEnd: fn.end, next: nextStarts[index], length: end - fn.line + 1,
      ...(span.unsure ? { unsure: true, braceLength: span.braceEnd ? span.braceEnd - fn.line + 1 : null, ...reach } : {}),
      ...riskOver(data, fn.line, end),
    };
  });
}

// --- verify: what the diff did to the functions it touched ----------------------

function gitIn(root, args) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 1 << 28 });
}

const C_ESCAPES = { a: "\x07", b: "\b", t: "\t", n: "\n", v: "\v", f: "\f", r: "\r" };

// git C-quotes a path holding `"`, `\` or a control character (`"a/x\"y.js"`),
// octal escapes standing for UTF-8 bytes.
function unquotePath(text) {
  const raw = Buffer.from(text.slice(1, text.lastIndexOf('"')), "utf8");
  const out = [];

  for (let index = 0; index < raw.length; index++) {
    if (raw[index] !== 0x5c) {
      out.push(raw[index]);
    } else if (/[0-7]/.test(String.fromCharCode(raw[index + 1]))) {
      out.push(parseInt(raw.toString("latin1", index + 1, index + 4), 8));
      index += 3;
    } else {
      const next = String.fromCharCode(raw[++index]);
      out.push((C_ESCAPES[next] || next).charCodeAt(0));
    }
  }

  return Buffer.from(out).toString("utf8");
}

// `--- a/x` / `+++ b/x`: the path after its side's prefix, unquoted; null for
// /dev/null; undefined when the line is not that header or cannot be read.
function headerPath(line, marker, side) {
  if (!line.startsWith(`${marker} `)) {
    return undefined;
  }

  const rest = line.slice(marker.length + 1);

  if (rest === "/dev/null") {
    return null;
  }

  const file = rest.startsWith('"') ? unquotePath(rest) : rest.split("\t")[0];

  return file.startsWith(`${side}/`) ? file.slice(side.length + 1) : undefined;
}

// `git diff -U0 <base>`, renames followed: `{ files, unreadable }`, files mapping
// a new path to `{ oldPath, hunks }`, hunks `{ oldStart, oldCount, newStart,
// newCount }`, paths relative to `root`. A hunk's own lines are skipped by count,
// so a removed `-- a/x` line is never read as a header; `diff --git` starts a
// file afresh, so one path's hunks never land on the file before it. A `+++`
// header the parser cannot read is listed in `unreadable`, never skipped silently.
function parseDiff(output) {
  const files = new Map();
  const unreadable = [];
  let oldPath = null;
  let current = null;
  let pending = { old: 0, new: 0 };

  for (const line of output.split(/\r?\n/)) {
    if (pending.old > 0 && line.startsWith("-")) {
      pending.old -= 1;
    } else if (pending.new > 0 && line.startsWith("+")) {
      pending.new -= 1;
    } else if (line.startsWith("diff --git ")) {
      oldPath = null;
      current = null;
    } else if (line.startsWith("--- ")) {
      oldPath = headerPath(line, "---", "a") || null;
    } else if (line.startsWith("+++ ")) {
      const to = headerPath(line, "+++", "b");

      current = to ? { oldPath, hunks: [] } : null;
      if (to) files.set(to, current);
      if (to === undefined) unreadable.push(line.slice(4));
    } else {
      const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);

      if (hunk) {
        const counts = {
          oldStart: Number(hunk[1]),
          oldCount: hunk[2] === undefined ? 1 : Number(hunk[2]),
          newStart: Number(hunk[3]),
          newCount: hunk[4] === undefined ? 1 : Number(hunk[4]),
        };

        pending = { old: counts.oldCount, new: counts.newCount };
        if (current) current.hunks.push(counts);
      }
    }
  }

  return { files, unreadable };
}

// The diff against `base`, plus every untracked regular file added in full. A file
// that cannot be read is left out, as it was never measurable; a git failure
// throws, so the caller reports the check as not run instead of passing it.
function diffFiles(root, base) {
  const diff = ["diff", "-U0", "--no-color", "--no-ext-diff", "--src-prefix=a/", "--dst-prefix=b/", "--find-renames", "--relative", base];
  const { files: byFile, unreadable } = parseDiff(gitIn(root, ["-c", "core.quotepath=false", ...diff]));

  for (const file of gitIn(root, ["-c", "core.quotepath=false", "ls-files", "--others", "--exclude-standard"]).split(/\r?\n/).filter(Boolean)) {
    try {
      if (fs.lstatSync(path.join(root, file)).isFile()) {
        const lines = fs.readFileSync(path.join(root, file), "utf8").split("\n").length;
        byFile.set(file, { oldPath: null, hunks: [{ oldStart: 0, oldCount: 0, newStart: 1, newCount: lines }] });
      }
    } catch {
      // Unreadable: nothing to measure in it.
    }
  }

  return { byFile, unreadable };
}

// A line of the new file, mapped to the base: `{ line, added }`. An added line maps
// to the old line its hunk replaced (a changed signature), or to null when the
// hunk only inserted (a new function).
function toBaseLine(hunks, newLine) {
  let offset = 0;

  for (const { oldStart, oldCount, newStart, newCount } of hunks) {
    const firstNew = newCount > 0 ? newStart : newStart + 1;

    if (newLine < firstNew) {
      break;
    }

    if (newCount > 0 && newLine < newStart + newCount) {
      return { line: oldCount > 0 ? oldStart + Math.min(newLine - newStart, oldCount - 1) : null, added: true };
    }

    offset = (oldCount > 0 ? oldStart + oldCount : oldStart + 1) - (newCount > 0 ? newStart + newCount : newStart + 1);
  }

  return { line: newLine + offset, added: false };
}

function addedLines(hunks, start, end) {
  const added = new Set();

  for (const { newStart, newCount } of hunks) {
    for (let line = Math.max(newStart, start); line <= Math.min(newStart + newCount - 1, end); line++) {
      added.add(line);
    }
  }

  return added;
}

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// The name to look for in source: the last segment of a qualified lcov name
// (`exports.build`, `module.exports.run`, `K.m`), or null for a function V8 or
// another tool lists without one (`anonymous_0`, `(anonymous_3)`, `<anonymous>`).
function sourceName(name) {
  const short = String(name).split(/[.#:]/).pop();

  return /^[\w$]+$/.test(short) && !/^anonymous(_\d+)?$/.test(short) ? short : null;
}

// A test for a line that starts the function `name`: a declaration, an
// assignment of a function or arrow (`exports.build = function`), a method,
// `def`/`func`/`fn`; `default` is `export default`, and a class's name is also
// its constructor (V8 lists `constructor()` under the class name). Null when
// the function has no name to find.
function startsFunction(name) {
  const short = sourceName(name);

  if (!short) {
    return null;
  }

  const n = escapeRegex(short);
  const forms = [
    `\\bfunction\\s*\\*?\\s*${n}\\b`,
    `\\b(def|func|fn|fun|sub)\\s+(\\([^)]*\\)\\s*)?${n}\\b`,
    `(^|[^\\w$])${n}\\s*[:=]\\s*(async\\s+)?(function\\b|\\([^)]*\\)\\s*(:[^=]*)?=>|[\\w$]+\\s*=>)`,
    `^\\s*([\\w$<>\\[\\],]+\\s+)*${n}\\s*(<[^>]*>)?\\s*\\([^;]*$`,
    ...(short === "default" ? ["\\bexport\\s+default\\b"] : []),
    ...(/^[A-Z]/.test(short) ? ["^\\s*constructor\\s*\\("] : []),
  ];
  const pattern = new RegExp(forms.join("|"));

  return (line) => pattern.test(line) && !/^\s*(return|if|while|for|switch|throw|await|yield|new)\b/.test(line);
}

// Any line that reads like a function start, for a function with no name.
const LOOKS_LIKE_A_START = /\bfunction\b|=>|\)\s*(:[^{]*)?\{\s*$/;

// The base line `fn` started at, or null when it is new. An unchanged start maps
// through the hunks; an added one is the same function only when its hunk
// replaced a line starting a function of the same name (a changed signature) —
// never whatever base function the hunk happened to replace. With no name, the
// replaced lines must hold exactly one function start, and only one function of
// the head claims it (`claimsStart`); the others are new.
function baseStartOf(hunks, fn, baseSource, functions = [fn]) {
  const mapped = toBaseLine(hunks, fn.line);

  if (!mapped.added || mapped.line === null) {
    return mapped.line;
  }

  const hunk = hunks.find(({ newStart, newCount }) => fn.line >= newStart && fn.line < newStart + newCount);
  const starts = startsFunction(fn.name);
  const replaced = Array.from({ length: hunk.oldCount }, (_, index) => hunk.oldStart + index);

  if (!starts) {
    const candidates = replaced.filter((line) => LOOKS_LIKE_A_START.test(baseSource.lines[line - 1] || ""));
    return candidates.length === 1 && claimsStart(hunk, fn, candidates[0], functions) ? candidates[0] : null;
  }

  const named = replaced.filter((line) => starts(baseSource.lines[line - 1] || ""));

  return named.length === 0 ? null : named.reduce((best, line) => (Math.abs(line - mapped.line) < Math.abs(best - mapped.line) ? line : best));
}

// Which unnamed head function, of those starting in the hunk's added lines,
// owns the one base start the hunk replaced: the first whose body runs on past
// the hunk (the base body kept as context), else the one at the same position
// in the hunk. A new function inserted above or below it is new.
function claimsStart(hunk, fn, candidate, functions) {
  const inHunk = functions.filter((each) => !sourceName(each.name) && each.line >= hunk.newStart && each.line < hunk.newStart + hunk.newCount);
  const pastHunk = inHunk.find((each) => each.end >= hunk.newStart + hunk.newCount);
  const position = candidate - hunk.oldStart;
  const nearest = inHunk.reduce((best, each) => (Math.abs(each.line - hunk.newStart - position) < Math.abs(best.line - hunk.newStart - position) ? each : best), fn);

  return (pastHunk || nearest) === fn;
}

// The function's span in the base file, measured there; null when it is new.
function baseSpan(baseSource, fn, hunks, functions) {
  const start = baseSource ? baseStartOf(hunks, fn, baseSource, functions) : null;

  if (start === null) {
    return null;
  }

  const mappedNext = fn.next > baseSource.lineCount ? null : toBaseLine(hunks, fn.next).line;
  const next = Math.max(mappedNext || baseSource.lineCount + 1, start + 1);
  const measured = fn.declaredEnd
    ? { end: toBaseLine(hunks, fn.declaredEnd).line || start, unsure: false }
    : functionSpan(baseSource, { line: start }, next);

  return { start, end: Math.max(start, measured.end), unsure: measured.unsure, ...reachOf(measured) };
}

// A base body that never closes keeps its own reach (base lines, the next
// function mapped through the hunks): the head's reach is compared with it.
const reachOf = (measured) => (measured.reachEnd ? { reachEnd: measured.reachEnd } : {});

// A function that reads as new may have moved: a function of that name that the
// diff removed whole (every line of its base span), from any touched file, is
// where it came from, and its span there is its length before. One only edited
// (a changed signature) is still in place, so nothing is borrowed from it.
function movedSpan(removed, fn) {
  const starts = startsFunction(fn.name);

  for (const { baseSource, line, lines } of starts ? removed : []) {
    if (starts(baseSource.lines[line - 1] || "")) {
      const measured = functionSpan(baseSource, { line }, baseSource.lineCount + 1);
      const end = Math.max(line, measured.end);

      if (Array.from({ length: end - line + 1 }, (_, index) => line + index).every((each) => lines.has(each))) {
        return { start: line, end, moved: true, unsure: measured.unsure, ...reachOf(measured) };
      }
    }
  }

  return null;
}

// Every line the diff removed, with its base file and the file's other removed
// lines: where moved functions came from.
function removedLines(changes) {
  const removed = [];

  for (const { baseSource, hunks } of changes) {
    const lines = new Set();

    for (const { oldStart, oldCount } of baseSource ? hunks : []) {
      for (let line = oldStart; line < oldStart + oldCount; line++) {
        lines.add(line);
        removed.push({ baseSource, line, lines });
      }
    }
  }

  return removed;
}

// A pure deletion inside the function (git places it after line `newStart`):
// growth by removing the lines that separated it from the next function.
function deletedInside(hunks, fn) {
  return hunks.some(({ oldCount, newStart, newCount }) => oldCount > 0 && newCount === 0 && newStart >= fn.line && newStart < fn.end);
}

// A line that reads like a decision: the base has no coverage, so the removed
// lines' own text is the only witness of the branches they held.
const DECISION_TEXT = /\b(if|for|while|case|catch)\b|\?|&&|\|\|/;

// Decision-like lines the diff removed inside the base span.
function removedDecisions(baseSource, span, hunks) {
  let count = 0;

  for (const { oldStart, oldCount } of hunks) {
    for (let line = Math.max(oldStart, span.start); line <= Math.min(oldStart + oldCount - 1, span.end); line++) {
      count += DECISION_TEXT.test(baseSource.lines[line - 1] || "") ? 1 : 0;
    }
  }

  return count;
}

// One touched function, before and after; null when it did not cross a line.
function grewPastLine(change, fn, data, max) {
  const added = addedLines(change.hunks, fn.line, fn.end);
  // A body that never closes is touched up to the next function: the lines a
  // column-0 comment cut off its bounded span belong to no other function.
  const reach = { line: fn.line, end: fn.line - 1 + Math.max(fn.reachLength || 0, fn.end - fn.line + 1) };

  if (added.size === 0 && addedLines(change.hunks, reach.line, reach.end).size === 0 && !deletedInside(change.hunks, reach)) {
    return null;
  }

  const span = baseSpan(change.baseSource, fn, change.hunks, change.functions) || movedSpan(change.removed, fn);
  // A rewritten `if` is one decision before and after: an added branch line is
  // only new beyond the decision-like lines the diff removed in the function.
  const addedBranches = [...added].filter((line) => data.branchLines.has(line));
  const rewritten = new Set(addedBranches.slice(0, span && !span.moved ? removedDecisions(change.baseSource, span, change.hunks) : 0));
  const length = span ? span.end - span.start + 1 : 0;
  const before = {
    length,
    reach: span && span.reachEnd ? span.reachEnd - span.start + 1 : length,
    crap: riskOver(data, fn.line, fn.end, new Set([...added].filter((line) => !rewritten.has(line)))).crap,
  };
  // An unsure function is listed when any reading of it — bounded, brace count,
  // or (a body that never closes) up to the next function — crossed the line:
  // when unsure, list rather than stay silent. A reach is compared with the
  // base's own reach, like for like: the same unclosed body, untouched, is not
  // listed because an edit to the code after it falls in its reach.
  const crosses = (after, was = before.length) => after > max && (was <= max || after > was);
  const longer = crosses(fn.length) || Boolean(fn.unsure && ((fn.braceLength && crosses(fn.braceLength)) || (fn.reachLength && crosses(fn.reachLength, before.reach))));
  const riskier = fn.crap > CRAP_THRESHOLD && before.crap <= CRAP_THRESHOLD;

  if (!longer && !riskier) {
    return null;
  }

  // Where the function ends decides both its length and the lines its CRAP is
  // read over: a head span the brace counter could not find is said so, never a
  // growth. An unsure base alone does not: the head is judged against its bounded span.
  return {
    file: change.file,
    line: fn.line,
    name: fn.name,
    length: { before: before.length, after: fn.length },
    crap: { before: before.crap, after: fn.crap },
    reasons: [...(longer ? ["length"] : []), ...(riskier ? ["crap"] : [])],
    ...(fn.unsure ? { unsure: true, braceLength: fn.braceLength, ...(fn.reachLength ? { reachLength: fn.reachLength } : {}) } : {}),
  };
}

function readBase(root, base, oldPath) {
  if (!oldPath) {
    return null;
  }

  try {
    return readSource(root, oldPath, gitIn(root, ["show", `${base}:./${oldPath}`]));
  } catch {
    return null;
  }
}

// An unusable `max` is not silently replaced: the report names it, and the limit
// is the stricter of 80 and what it meant (`"40"`, `50.5`), never looser.
function settings(config) {
  const size = config.functionSize || {};
  const valid = Number.isInteger(size.max) && size.max > 0;
  const meant = Math.floor(Number(size.max));

  return {
    max: valid ? size.max : Math.min(DEFAULT_MAX_LINES, meant > 0 ? meant : DEFAULT_MAX_LINES),
    enforced: size.enforce === true,
    ...(size.max === undefined || valid ? {} : { invalidMax: size.max }),
  };
}

// A touched file the lcov should list but does not: inside a package a report
// speaks for (another package's absence is not this report's to judge, as in the
// coverage gate), a language it covers, not a test, not generated output, and the
// diff added lines to it. No test loaded it — under `enforce`, not a pass.
function isUnlisted(file, hunks, report, config, extensions) {
  const excluded = [...(config.testGlobs || []), ...(config.nonBehaviorGlobs || [])];
  const insideAPackage = report.packageRoots.some((pkg) => pkg === "" || file.startsWith(`${pkg}/`));

  return !report.files.has(file)
    && insideAPackage
    && extensions.has(path.extname(file))
    && hunks.some((hunk) => hunk.newCount > 0)
    && !excluded.some((pattern) => matchesPattern(file, pattern));
}

// The `complexity-grew` signal: functions overlapping the diff's added lines whose
// CRAP crosses 30, or whose length crosses `functionSize.max` or grows while above
// it. With no lcov from this run listing a function there is no signal — unless
// `functionSize.enforce: true`, where a check that could not run is never a pass.
// The same holds per file: a touched file the lcov does not list is `unlisted`.
function evaluateComplexity({ root, config, since }) {
  const { max, enforced, invalidMax } = settings(config);
  const report = loadFunctionReport(root, { config, since });
  const result = {
    signal: "complexity-grew", heuristic: true, enforced, max, crapThreshold: CRAP_THRESHOLD,
    ...(invalidMax === undefined ? {} : { invalidMax }),
  };

  if (!report) {
    if (enforced) {
      return { ...result, reports: [], items: [], unlisted: [], unavailable: "this run wrote no lcov that lists a function", ok: false };
    }

    return invalidMax === undefined ? null : { ...result, reports: [], items: [], unlisted: [], ok: true };
  }

  const mergeBase = currentDiffBase(root).mergeBase;
  const base = mergeBase || "HEAD";
  const notRun = (reason) => ({ ...result, reports: report.reports, items: [], unlisted: [], unavailable: reason, ok: !enforced });
  let diff;

  if (!mergeBase && enforced && !onBaseBranch(root)) {
    return notRun("no merge base with a base branch: the branch's committed changes could not be measured");
  }

  try {
    diff = diffFiles(root, base);
  } catch {
    return notRun(`git could not diff against ${base}`);
  }

  if (diff.unreadable.length > 0) {
    return notRun(`git printed a path the diff reader could not read: ${diff.unreadable.join(", ")}`);
  }

  const { items, unlisted, unsure } = measureChanges(root, base, diff.byFile, { report, config, max });

  return {
    ...result,
    reports: report.reports,
    ...(mergeBase ? {} : { scope: "no merge base: only uncommitted changes were checked" }),
    items,
    unlisted: unlisted.sort(),
    unsure,
    ok: !(enforced && (items.length > 0 || unlisted.length > 0)),
  };
}

// On a base branch (`main`, `develop`, the configured one) verify measures the
// uncommitted work against HEAD, the scope it states; anywhere else, no merge base
// means the branch's commits could not be measured.
function onBaseBranch(root) {
  const branch = currentBranch(root);
  let configured = null;

  try {
    configured = readConfig(root).baseBranch || null;
  } catch {
    configured = null;
  }

  return Boolean(branch) && baseBranchNames(root, configured).includes(branch);
}

// Each touched file the lcov lists, its functions measured before and after.
function measureChanges(root, base, byFile, { report, config, max }) {
  const items = [];
  const unlisted = [];
  const unsure = [];
  const extensions = new Set([...report.files.keys()].map((listed) => path.extname(listed)).filter(Boolean));
  const changes = [...byFile].map(([file, { oldPath, hunks }]) => ({ file, hunks, baseSource: readBase(root, base, oldPath) }));
  const removed = removedLines(changes);

  for (const change of changes) {
    if (!fs.existsSync(path.join(root, change.file))) {
      continue;
    }

    if (!report.files.has(change.file)) {
      if (isUnlisted(change.file, change.hunks, report, config, extensions)) unlisted.push(change.file);
      continue;
    }

    const functions = measureFile(root, change.file, report.files.get(change.file));

    for (const fn of functions) {
      const item = grewPastLine({ ...change, removed, functions }, fn, report.files.get(change.file), max);
      if (item) (item.unsure ? unsure : items).push(item);
    }
  }

  return { items, unlisted, unsure };
}

// `src/a.js:12 build 85→90 lines, CRAP 12→45` — the reasons it was listed.
function describeGrowth(item) {
  const parts = [
    ...(item.reasons.includes("length") ? [`${item.length.before}→${item.length.after} lines`] : []),
    ...(item.reasons.includes("crap") ? [`CRAP ${item.crap.before}→${item.crap.after}`] : []),
  ];

  return `${item.file}:${item.line} ${item.name} ${parts.join(", ")}`;
}

// `src/a.js:12 build — where it ends could not be found (read as 452 lines)`.
function describeUnsure(item) {
  const braces = item.braceLength ? `, ${item.braceLength} by its braces` : "";
  const reach = item.reachLength > item.length.after ? `, ${item.reachLength} up to the next function` : "";

  return `${item.file}:${item.line} ${item.name} — where it ends could not be found (read as ${item.length.after} lines${braces}${reach})`;
}

module.exports = {
  CRAP_THRESHOLD,
  DEFAULT_MAX_LINES,
  crapScore,
  parseLcovFunctions,
  loadFunctionReport,
  measureFile,
  fileRisk,
  estimateUnloaded,
  evaluateComplexity,
  describeGrowth,
  describeUnsure,
  functionSizeSettings: settings,
};
