"use strict";

// `ai-flow scan` (story 29-01): the few defects a green suite and a linter both
// let through, looked for on the lines a diff ADDED only — a placeholder that
// throws "not implemented", an import of a package that exists nowhere, a
// relative import to no file, a focused test. Read-only and deterministic: the
// same tree gives the same findings in the same order. `verify` runs it on the
// diff under proof (a finding is the contrary signal `scan-finding`).
//
// Exit codes: 0 nothing found, 1 at least one finding, 2 usage or config
// error, 3 the scan could not run.

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const { readConfig } = require("./config");
const { defaultOf } = require("./rules-registry");
const { readHarnessConfig } = require("./harness-config");
const { resolveDiffBase } = require("./diff-base");
const { isScopedOut } = require("./diff-scope");
const { getSecretPatterns, findSecretsInContent } = require("./security-policy");
const { matchesPattern, normalizePortable, canonicalPath } = require("./util");
const { maskSource, importsOnLine, statementStart, createResolver } = require("./scan-imports");

const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
const CODE = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const TEST = /\.(?:test|spec|e2e-spec|integration-spec|e2e|cy)\.[cm]?[jt]sx?$|(?:^|\/)__tests__\//;
const SKIPPED = /(?:^|\/)(?:node_modules|dist|build|coverage|\.next|generated|__generated__|fixtures?|__fixtures__)\/|\.d\.[cm]?ts$|\.min\.[cm]?js$|\.generated\.[cm]?[jt]sx?$/;
// A generated file says so on its first line: `// @generated`, `/* @generated */`.
const GENERATED_HEADER = /^\s*(?:\/\/+|\/\*+|\*)\s*@generated\b/;

// What each rule matches and why it can be wrong (`scan --explain <rule>`).
const RULES = {
  "placeholder.not_implemented": {
    matches: 'an added `throw new …Error("…not implemented…")` or `("…unimplemented…")` (with or without `new`), a message that is only `"stub"`, `"stubbed"` or `"stub: …"`, or a `throw` of a `NotImplemented…` class, outside a test file (by name, or a harness `testGlobs` match such as `test/**`)',
    wrong: "an abstract method meant to be overridden, a deliberate refusal worded the same way, or a real HTTP 501 error class (`NotImplementedException(\"x\")`, `HttpNotImplementedError()`). Suppress it with a reason.",
    fix: "implement it, or remove the branch if the story does not need it",
  },
  "import.phantom_dependency": {
    matches: "an added bare import (`import`, `export … from`, `require()`, `import()`) of a package no package.json declares (the nearest, the root, the workspace's packages), no tsconfig `paths`/`baseUrl` maps, and no `node_modules` holds",
    wrong: "an alias set only in a bundler or jest config, a tsconfig that `extends` a package, a `createRequire(<another package.json>)` that resolves from that package (the scan reads the importing file's own package.json), or dependencies not installed in this checkout",
    fix: "add it to package.json or fix the name",
  },
  "import.broken_relative_path": {
    matches: "an added relative import that resolves to no file (tried as is, with the usual extensions, as a folder `index.*`, and `.js` read as `.ts`)",
    wrong: "a file a build step generates, or a bundler resolving extensions the scan does not try",
    fix: "fix the path or add the file",
  },
  "test.only": {
    matches: "an added `.only(`, `.only.each(` or `` .only.each`table` `` (`it`, `test`, `describe`, `context`, `suite`, Playwright's `test.describe.only(`, `test.describe.parallel.only(`, `test.describe.serial.only(`), `fit(` or `fdescribe(` in a test file (`.test.`, `.spec.`, `.cy.`, `__tests__/`…, or a harness `testGlobs` match such as a Mocha `test/pay.js`)",
    wrong: "a helper that happens to be named `fit` in a test file",
    fix: "remove it: the rest of the file silently stops running",
  },
};
const RULE_IDS = Object.keys(RULES);

class ScanUsageError extends Error {}

const PLACEHOLDER_THROW = /\bthrow\s+(?:new\s+)?\w*Error\s*\(/g;
// A class named for the placeholder needs no message: `throw new NotImplementedError()`.
const PLACEHOLDER_CLASS = /\bthrow\s+(?:new\s+)?\w*NotImplemented\w*\b/;
// "not implemented" anywhere in the message; "stub" only as the whole message
// or its label ("stub", "stubbed", "stub: pay"), never inside a sentence
// ("Cannot restore a stub that was never wrapped").
const PLACEHOLDER_TEXT = /^\s*\(\s*(["'`])(?:[^"'`]*\b(?:not\s+(?:yet\s+)?implemented|unimplemented)\b|\s*stub(?:bed)?\s*(?:[.!]?\s*\1|:))/i;
// `test.describe.only(` and `test.describe.parallel|serial.only(` (Playwright),
// `.only.each(` and `` .only.each`table` `` count; `foo.it.only(` does not.
const ONLY = /(?<![\w.$])(?:(?:(?:test|it)\.)?(?:it|test|describe|context|suite)\.(?:(?:parallel|serial)\.)?only(?:\.each\s*[(`]|\s*\()|(?:fit|fdescribe)\s*\()/;

// --- configuration ------------------------------------------------------------

// `scan` in .coding-flow/config.json: `rules.<id>: "off"|"on"`, `exclude: [globs]`.
// Anything else is a config error (exit 2), never silently ignored.
function readScanConfig(root) {
  const raw = readConfig(root).scan;
  if (raw === undefined) return { rules: {}, exclude: defaultOf("scan.exclude") };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new ScanUsageError("config.json `scan` must be an object");

  const rules = raw.rules === undefined ? {} : raw.rules;
  if (!rules || typeof rules !== "object" || Array.isArray(rules)) throw new ScanUsageError("config.json `scan.rules` must be an object");
  for (const [id, value] of Object.entries(rules)) {
    if (!RULE_IDS.includes(id)) throw new ScanUsageError(`config.json \`scan.rules\` names an unknown rule "${id}" (rules: ${RULE_IDS.join(", ")})`);
    if (value !== "off" && value !== "on") throw new ScanUsageError(`config.json \`scan.rules.${id}\` must be "off" or "on"`);
  }

  const exclude = raw.exclude === undefined ? defaultOf("scan.exclude") : raw.exclude;
  if (!Array.isArray(exclude) || exclude.some((g) => typeof g !== "string" || !g.trim())) {
    throw new ScanUsageError("config.json `scan.exclude` must be a list of non-empty globs");
  }

  return { rules, exclude };
}

// --- the diff -------------------------------------------------------------------

function git(root, args) {
  return execFileSync("git", ["-c", "core.quotePath=false", ...args], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 256 * 1024 * 1024,
  });
}

const DIFF_ARGS = ["diff", "-U0", "--no-color", "--no-ext-diff", "--find-renames", "--src-prefix=a/", "--dst-prefix=b/"];

// Added lines per file, from `git diff -U0`: `{ file: [{ line, text }] }`.
// A deleted file has none; a pure rename has none. Three entries carry a mark
// the scan acts on: `renamedFrom` (the old path: a rename from a path the scan
// skips brings its whole file in), `wholeFile` (git called the file binary, so
// no line was listed), `symlink` (an added link: its target is not examined).
function parseDiff(text) {
  const byFile = new Map();
  let current = null;
  let next = 0;
  // `+++ ` is a header only before the file's first hunk: inside one it is an
  // added line whose text begins `++ `.
  let inHeader = false;
  let marks = {};
  const open = (target) => {
    current = target === "/dev/null" ? null : normalizePortable(target.replace(/^b\//, ""));
    if (current && !byFile.has(current)) byFile.set(current, []);
  };

  for (const line of text.split("\n")) {
    if (line.startsWith("diff --git ")) { current = null; inHeader = true; marks = {}; continue; }
    const header = inHeader ? diffHeader(line) : null;
    if (header) {
      const { open: target, ...mark } = header;
      Object.assign(marks, mark);
      if (target !== undefined) open(target);
      if (current) Object.assign(byFile.get(current), marks);
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) { next = Number(hunk[1]); inHeader = false; continue; }
    if (current && line.startsWith("+")) {
      byFile.get(current).push({ line: next, text: line.slice(1).replace(/\r$/, "") });
      next += 1;
    }
  }

  return byFile;
}

// One header line of a file's diff: the path it opens (`+++`, `rename to`,
// `Binary files … and b/<path> differ`), or a mark for the file.
function diffHeader(line) {
  if (line.startsWith("+++ ")) return { open: line.slice(4).replace(/\t$/, "") };
  if (line.startsWith("rename from ")) return { renamedFrom: normalizePortable(line.slice(12)) };
  if (line.startsWith("rename to ")) return { open: line.slice(10) };
  if (/^(?:new (?:file )?mode 120000|index \S+ 120000)$/.test(line)) return { symlink: true };
  const binary = /^Binary files (?:a\/.*|\/dev\/null) and (b\/.*|\/dev\/null) differ$/.exec(line);
  if (binary) return binary[1] === "/dev/null" ? { open: "/dev/null" } : { wholeFile: true, open: binary[1] };
  return null;
}

// The diff a mode names, and how to read a file's new content for it.
// `--changed` (default): the merge base of the diff base to the working tree,
// untracked files included. `--staged`: HEAD to the index. `--diff <range>`:
// what `git diff <range>` shows.
function collectDiff(root, { mode = "changed", range = null, mergeBase } = {}) {
  if (mode === "staged") {
    return { base: "HEAD (staged)", byFile: parseDiff(git(root, [...DIFF_ARGS, "--cached"])), read: blobReader(root, "") };
  }

  if (mode === "range") return collectRange(root, range);

  const against = mergeBase || headOrEmpty(root);
  const byFile = parseDiff(git(root, [...DIFF_ARGS, against]));
  // An untracked file that cannot be read is named, not skipped: the scan
  // decides whether it was one to look at (`scanDiff` throws for it then).
  const unreadable = [];
  for (const file of git(root, ["ls-files", "--others", "--exclude-standard", "--full-name"]).split("\n").filter(Boolean)) {
    const portable = normalizePortable(file);
    if (!CODE.test(portable)) continue;
    let content;
    try {
      // A link is read as its target: named as one, the scan does not examine it.
      if (fs.lstatSync(path.join(root, portable)).isSymbolicLink()) { byFile.set(portable, Object.assign([], { symlink: true })); continue; }
      content = fs.readFileSync(path.join(root, portable), "utf8");
    } catch (error) {
      unreadable.push({ file: portable, reason: (error && error.code) || String(error) });
      continue;
    }
    byFile.set(portable, content.split("\n").map((text, i) => ({ line: i + 1, text: text.replace(/\r$/, "") })));
  }
  // With no diff base, only what the working tree changed since HEAD is read: said.
  const base = mergeBase || `${against === "HEAD" ? "HEAD" : "an empty tree"} (no diff base resolved)`;
  return { base, byFile, unreadable, read: (file) => fs.readFileSync(path.join(root, file), "utf8") };
}

function gitTop(root) {
  try {
    return path.resolve(git(root, ["rev-parse", "--show-toplevel"]).trim());
  } catch {
    throw new Error("not a git repository");
  }
}

function changedBase(root) {
  try {
    return resolveDiffBase(root, {}).mergeBase || null;
  } catch {
    return null;
  }
}

function headOrEmpty(root) {
  try {
    git(root, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]);
    return "HEAD";
  } catch {
    return EMPTY_TREE;
  }
}

// Reads `<rev>:<file>` blobs (`:<file>` is the index). `prefetch` reads every
// file of the scan in one `git cat-file --batch`: one spawn per file measured
// 7 s of a 16 s scan of 556 files.
function blobReader(root, rev) {
  const cache = new Map();
  const read = (file) => {
    if (!cache.has(file)) read.prefetch([file]);
    const content = cache.get(file);
    if (content === null) throw new Error(`${rev}:${file} is not in git`);
    return content;
  };
  read.prefetch = (files) => {
    const wanted = files.filter((f) => !cache.has(f) && !f.includes("\n"));
    if (wanted.length === 0) return;
    const out = execFileSync("git", ["cat-file", "--batch"], {
      cwd: root,
      input: wanted.map((f) => `${rev}:${f}`).join("\n") + "\n",
      stdio: ["pipe", "pipe", "pipe"],
      maxBuffer: 1024 * 1024 * 1024,
    });
    let at = 0;
    for (const file of wanted) {
      const eol = out.indexOf(10, at);
      const header = out.toString("utf8", at, eol).split(" ");
      at = eol + 1;
      if (header[1] !== "blob") { cache.set(file, null); continue; }
      const size = Number(header[2]);
      cache.set(file, out.toString("utf8", at, at + size));
      at += size + 1;
    }
  };
  return read;
}

function collectRange(root, range) {
  if (!range || range.startsWith("-")) throw new ScanUsageError("--diff needs a range, such as main..HEAD");
  let text;
  try {
    text = git(root, [...DIFF_ARGS, range, "--"]);
  } catch (error) {
    const said = String(error.stderr || error.message).split("\n")[0];
    throw new ScanUsageError(`--diff ${range}: ${said}`);
  }
  const parts = range.split(/\.\.\.?/);
  const to = range.includes("..") ? parts[1] || "HEAD" : null;
  const read = to ? blobReader(root, to) : (file) => fs.readFileSync(path.join(root, file), "utf8");
  return { base: range, byFile: parseDiff(text), read };
}

// --- the rules ----------------------------------------------------------------------

// `// ai-flow-scan-ignore <rule> -- <reason>`, also as a block comment and as a
// JSX one (`{/* … -- reason */}`): the closing `*/` and `}` are not the reason.
const IGNORE = /ai-flow-scan-ignore\s+([\w.-]+)(?:\s+--\s*(.*?))?\s*(?:\*\/\s*\}?\s*)?$/;

// The ignore comments on each of `lineNumbers` (1-based) or the line above it:
// `[{ rule, reason, text }]`, `reason` null when it gives none.
function ignoresNear(lines, lineNumbers) {
  const found = [];
  const seen = new Set();
  for (const lineNumber of lineNumbers) {
    for (const index of [lineNumber - 1, lineNumber - 2]) {
      const text = lines[index];
      const match = text && !seen.has(index) ? IGNORE.exec(text) : null;
      seen.add(index);
      if (match) found.push({ rule: match[1], reason: match[2] && match[2].trim() ? match[2].trim() : null, text: text.trim() });
    }
  }
  return found;
}

// What an unsuppressed finding says about the ignore comments next to it.
function ignoreHint(ignore, near) {
  if (ignore) return " (the ai-flow-scan-ignore here gives no `-- reason`, so it does not suppress)";
  const unknown = near.filter((i) => !RULE_IDS.includes(i.rule)).map((i) => `"${i.rule}"`);
  if (unknown.length === 0) return "";
  return ` (the ai-flow-scan-ignore here names an unknown rule ${unknown.join(", ")}, so it does not suppress; rules: ${RULE_IDS.join(", ")})`;
}

function lineFindings({ file, line, original, masked, isTest, judge, abs }) {
  const found = [];

  if (!isTest) {
    PLACEHOLDER_THROW.lastIndex = 0;
    let match;
    if (PLACEHOLDER_CLASS.test(masked)) {
      found.push({ rule: "placeholder.not_implemented", message: `a placeholder only throws: \`${original.trim().slice(0, 120)}\`` });
    }
    while (found.length === 0 && (match = PLACEHOLDER_THROW.exec(masked))) {
      if (PLACEHOLDER_TEXT.test(original.slice(match.index + match[0].length - 1))) {
        found.push({ rule: "placeholder.not_implemented", message: `a placeholder only throws: \`${original.trim().slice(0, 120)}\`` });
        break;
      }
    }
  }

  if (isTest && ONLY.test(masked)) {
    found.push({ rule: "test.only", message: `a focused test: \`${original.trim().slice(0, 120)}\`` });
  }

  for (const entry of importsOnLine(original, masked)) {
    const verdict = judge(abs, entry);
    const closing = entry.closing === true;
    if (verdict && verdict.rule === "import.phantom_dependency") {
      found.push({ rule: verdict.rule, message: `package \`${verdict.name}\` is neither declared nor installed`, closing });
    } else if (verdict) {
      found.push({ rule: verdict.rule, message: `\`${entry.spec}\` resolves to no file`, closing });
    }
  }

  return found.map((f) => ({ ...f, file, line }));
}

function scannedFile(file, { exclude }, harness) {
  return CODE.test(file) && !SKIPPED.test(file) && !isScopedOut(file, harness) && !exclude.some((glob) => matchesPattern(file, glob));
}

// `null` when the file says it is generated (`// @generated` on its first line).
function scanFile({ root, file, added, diff, judge, scanConfig, mask, isTest }) {
  let source;
  try { source = diff.read(file); } catch { source = null; }
  const lines = source === null ? [] : source.split("\n").map((l) => l.replace(/\r$/, ""));
  const firstLine = lines.length ? lines[0] : (added.find((a) => a.line === 1) || { text: "" }).text;
  if (GENERATED_HEADER.test(firstLine)) return null;
  const masked = source === null ? [] : maskSource(source);
  const findings = [];
  const suppressed = [];

  for (const { line, text } of added) {
    const original = lines[line - 1] !== undefined ? lines[line - 1] : text;
    const maskedLine = masked[line - 1] !== undefined ? masked[line - 1] : original;
    const raw = lineFindings({ file, line, original, masked: maskedLine, isTest, judge, abs: path.join(root, file) });

    for (const finding of raw) {
      if (scanConfig.rules[finding.rule] === "off") continue;
      // A multi-line import's finding sits on its closing `from` line; a
      // suppression above the statement's first line holds for it too.
      const start = finding.closing ? statementStart(masked, line) : null;
      const near = ignoresNear(lines.length ? lines : added.map((a) => a.text), start ? [line, start] : [line]);
      const ignore = near.find((i) => i.rule === finding.rule);
      if (ignore && ignore.reason) {
        suppressed.push({ rule: finding.rule, file, line, reason: mask(ignore.reason), text: mask(ignore.text) });
        continue;
      }
      const { closing, ...shown } = finding;
      findings.push({ ...shown, message: mask(finding.message) + ignoreHint(ignore, near), fix: RULES[finding.rule].fix });
    }
  }

  return { findings, suppressed };
}

// The files whose every line is new to the scan, made so: a rename from a path
// it skips (`src/pay.txt`, `fixtures/`, an excluded or ignored path) and a
// file git calls binary (a NUL in a string). Not `--text`: that would also pour
// every image of the diff into the buffer. Returns what cannot be examined: an
// added symlink (its target is not the diff), a whole file that cannot be read.
function widenWholeFiles(diff, examined) {
  const cannot = [];
  for (const [file, added] of diff.byFile) {
    if (added.symlink) { cannot.push({ file, reason: "a symlink: its target is not examined" }); continue; }
    const unseen = added.wholeFile || (added.renamedFrom !== undefined && !examined(added.renamedFrom));
    if (!unseen || !examined(file)) continue;
    let content;
    try { content = diff.read(file); } catch (error) { cannot.push({ file, reason: String((error && error.message) || error) }); continue; }
    diff.byFile.set(file, content.split("\n").map((text, i) => ({ line: i + 1, text: text.replace(/\r$/, "") })));
  }
  return cannot;
}

const byPosition = (a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line || (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0));

// The scan of one diff: `{ base, scanned, findings, suppressed }`. Throws a
// ScanUsageError for a bad range or config, any other error when it cannot run.
function scanDiff(projectRoot, options = {}) {
  const scanConfig = readScanConfig(projectRoot);
  const harness = readHarnessConfig(projectRoot).config;
  // git names every path from the repository top, which may sit above the project.
  const root = gitTop(projectRoot);
  // Native on both sides: git prints long names, while a Windows cwd can be an
  // 8.3 short name (RUNNER~1) that plain realpathSync keeps (`../../runneradmin/...`).
  const fromProject = (file) => normalizePortable(path.relative(canonicalPath(projectRoot), path.join(canonicalPath(root), file)));
  const changed = !options.mode || options.mode === "changed";
  const mergeBase = changed && options.mergeBase === undefined ? changedBase(projectRoot) : options.mergeBase;
  const diff = collectDiff(root, { ...options, mergeBase });
  const patterns = getSecretPatterns(harness);
  const mask = (text) => (findSecretsInContent(text, patterns).length > 0 ? maskSecretsIn(text, patterns) : text);
  const judge = createResolver(root, () => git(root, ["ls-files", "--", "*package.json"]).split("\n").filter(Boolean));
  const findings = [];
  const suppressed = [];
  let scanned = 0;

  const examined = (file) => scannedFile(fromProject(file), scanConfig, harness);
  const unread = [...(diff.unreadable || []), ...widenWholeFiles(diff, examined)].filter(({ file }) => examined(file));
  if (unread.length > 0) throw new Error(`cannot read ${unread.map(({ file, reason }) => `${file} (${reason})`).join(", ")}`);
  const files = [...diff.byFile.entries()]
    .filter(([file, added]) => added.length > 0 && examined(file))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  if (diff.read.prefetch) diff.read.prefetch(files.map(([file]) => file));

  // A test file by its name, or by the harness `testGlobs` (from the project).
  const testGlobs = (harness.testGlobs || []).filter((glob) => typeof glob === "string");
  const isTestFile = (file) => TEST.test(file) || testGlobs.some((glob) => matchesPattern(fromProject(file), glob));

  for (const [file, added] of files) {
    const result = scanFile({ root, file, added, diff, judge, scanConfig, mask, isTest: isTestFile(file) });
    if (!result) continue;
    scanned += 1;
    findings.push(...result.findings);
    suppressed.push(...result.suppressed);
  }

  return { base: diff.base, scanned, findings: findings.sort(byPosition), suppressed: suppressed.sort(byPosition) };
}

function maskSecretsIn(text, patterns) {
  let masked = text;
  for (const pattern of patterns) {
    const flags = pattern.regex.flags.includes("g") ? pattern.regex.flags : `${pattern.regex.flags}g`;
    masked = masked.replace(new RegExp(pattern.regex.source, flags), "[masked]");
  }
  return masked;
}

// The scan as verify records it: `{ findings, suppressed }`, or
// `{ notExamined }` with the reason when it could not run — never clean.
function scanForVerify(root, mergeBase) {
  try {
    const { base, findings, suppressed } = scanDiff(root, { mode: "changed", mergeBase });
    return { base, findings, suppressed };
  } catch (error) {
    return { notExamined: String((error && error.message) || error).split("\n")[0] };
  }
}

// --- the command ------------------------------------------------------------------

function formatFinding(f) {
  return `${f.file}:${f.line} ${f.rule} — ${f.message} → ${f.fix}`;
}

function formatSuppressed(s) {
  return `${s.file}:${s.line} ${s.rule} suppressed — ${s.reason}`;
}

function parseScanArgs(commandArgs) {
  const known = new Set(["--changed", "--staged", "--diff", "--json", "--explain"]);
  const opts = { mode: "changed", range: null, json: false, explain: null };
  let modes = 0;

  for (let i = 0; i < commandArgs.length; i += 1) {
    const [name, inline] = commandArgs[i].split(/=(.*)/s);
    if (!known.has(name)) throw new ScanUsageError(`unknown argument "${commandArgs[i]}" for "scan". Run "ai-flow scan --help".`);
    const value = () => (inline !== undefined ? inline : commandArgs[++i]);
    if (name === "--json") opts.json = true;
    else if (name === "--explain") opts.explain = value() || "";
    else {
      modes += 1;
      opts.mode = name === "--diff" ? "range" : name.slice(2);
      if (name === "--diff") opts.range = value() || null;
    }
  }

  if (modes > 1) throw new ScanUsageError("choose one of --changed, --staged or --diff <range>");
  return opts;
}

function explain(rule) {
  if (!RULES[rule]) throw new ScanUsageError(`unknown rule "${rule}" (rules: ${RULE_IDS.join(", ")})`);
  const r = RULES[rule];
  return `${rule}\n  Matches: ${r.matches}.\n  Can be wrong: ${r.wrong}\n  Fix: ${r.fix}.\n  Suppress: \`// ai-flow-scan-ignore ${rule} -- <reason>\` on the line or the line above (for a multi-line import, also above its first line).`;
}

function printReport(result, json) {
  if (json) {
    process.stdout.write(`${JSON.stringify({ base: result.base, scanned: result.scanned, findings: result.findings, suppressed: result.suppressed }, null, 2)}\n`);
    return;
  }
  for (const f of result.findings) process.stdout.write(`${formatFinding(f)}\n`);
  for (const s of result.suppressed) process.stdout.write(`${formatSuppressed(s)}\n`);
  const n = result.findings.length;
  process.stdout.write(`ai-flow scan: ${n === 0 ? "no finding" : `${n} finding${n === 1 ? "" : "s"}`} in ${result.scanned} file(s) changed since ${result.base}` +
    `${result.suppressed.length ? `, ${result.suppressed.length} suppressed` : ""}.\n`);
}

function scanCommand({ root, commandArgs }) {
  let opts;
  try {
    opts = parseScanArgs(commandArgs);
    if (opts.explain !== null) {
      process.stdout.write(`${explain(opts.explain)}\n`);
      return 0;
    }
    const result = scanDiff(root, { mode: opts.mode, range: opts.range });
    printReport(result, opts.json);
    return result.findings.length > 0 ? 1 : 0;
  } catch (error) {
    const usage = error instanceof ScanUsageError;
    process.stderr.write(`ai-flow scan: ${usage ? "" : "could not run — "}${String(error.message).split("\n")[0]}\n`);
    return usage ? 2 : 3;
  }
}

module.exports = { RULES, scanDiff, scanForVerify, scanCommand, readScanConfig, formatFinding, formatSuppressed, ScanUsageError };
