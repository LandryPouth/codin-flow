"use strict";

// Generic helpers with no business logic: terminal I/O, hashing, JSON, paths,
// glob, file walking. Reused by every command.

const fs = require("fs");
const path = require("path");

const { cwd } = require("./context");

// `crypto` (OpenSSL bindings) and `child_process` are the two expensive requires
// in this file — together ~20 ms, measured — and the two that `guard` never
// reaches: it uses the pure string helpers only. Loading them where they are
// used keeps that cost off the one command Claude Code runs before every tool
// call. Node caches the module, so the repeat calls in a hashing loop are free.

// `ai-flow status | head` closes the pipe under us, and an unhandled EPIPE on
// stdout crashes Node with a stack trace over whatever the user was reading.
// Paging output is normal use, so a closed pipe is a normal end, not an error.
process.stdout.on("error", (error) => {
  if (error.code === "EPIPE") {
    process.exit(0);
  }

  throw error;
});

function log(message) {
  process.stdout.write(`${message}\n`);
}

function fail(message) {
  process.stderr.write(`Error: ${message}\n`);
  process.exit(1);
}

function toPortable(filePath) {
  return filePath.split(path.sep).join("/");
}

// Whether a command resolves on PATH right now, checked by actually invoking
// it rather than `which`/`command -v` (no separate shell dependency, and it
// works the same on Windows) — the same technique `ship.js` already uses for
// `gh`. Used to tell a user whether the short `ai-flow <command>` form will
// work on this machine, or whether they need `npx @landry_pouth/coding-flow`.
function isCommandAvailable(name, versionFlag = "--version") {
  try {
    require("child_process").execFileSync(name, [versionFlag], { stdio: ["ignore", "pipe", "pipe"] });
    return true;
  } catch {
    return false;
  }
}

// One message, reused by `doctor` and by `init`/`upgrade`'s end-of-run summary,
// so a user sees the identical answer to "will the short form work here"
// whichever command told them.
function binaryPathNote(onPath) {
  return onPath
    ? "PATH: `ai-flow` resolves directly on this machine — the short form works."
    : "PATH: `ai-flow` is not on this machine's PATH — use `npx @landry_pouth/coding-flow <command>` " +
        "(works with no install), or run `npm install -g @landry_pouth/coding-flow` once for the short form.";
}

function normalizePortable(filePath) {
  return toPortable(filePath).replace(/^\.\//, "");
}

// A file name as one printable line: a newline or other control character in it
// (git allows them) is shown escaped, never acted on by a terminal or a table.
function printablePath(file) {
  return /[\u0000-\u001f\u007f]/.test(file) ? JSON.stringify(file).slice(1, -1) : file;
}

function walkFiles(dir) {
  if (!fs.existsSync(dir)) {
    return [];
  }

  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      files.push(...walkFiles(fullPath));
    } else {
      files.push(fullPath);
    }
  }

  return files;
}

function hashBuffer(buffer) {
  return require("crypto").createHash("sha256").update(buffer).digest("hex");
}

function hashFile(filePath) {
  return hashBuffer(fs.readFileSync(filePath));
}

function parseFrontmatter(content) {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);

  if (!match) {
    return null;
  }

  const data = {};

  for (const line of match[1].split(/\r?\n/)) {
    const trimmed = line.trim();

    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }

    const separatorIndex = trimmed.indexOf(":");

    if (separatorIndex === -1) {
      continue;
    }

    const key = trimmed.slice(0, separatorIndex).trim();
    let value = trimmed.slice(separatorIndex + 1).trim();

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    data[key] = value;
  }

  return data;
}

function readJson(filePath, fallback = null) {
  if (!fs.existsSync(filePath)) {
    return fallback;
  }

  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8").replace(/^﻿/, ""));
  } catch {
    return fallback;
  }
}

// The staging file is unique per call (pid + random suffix), not a fixed
// `<filePath>.tmp`: a fixed name means two processes writing the same
// `filePath` around the same time can stage into and rename away the same
// tmp file from under each other — one call's write silently vanishes with
// no error, the other's `renameSync` throws a raw ENOENT, regardless of how
// carefully the caller sequenced its own read-decide-write (see
// worktree-plan.js's `claimChainIfPossible`, the first caller that relies on
// this surviving real concurrent writers). A unique staging name makes each
// writer's tmp file its own, so `renameSync` always succeeds for its own
// write; only the final rename can still race (last-writer-wins on the
// target path), which is the narrower, already-accepted behavior.
// `mode`: the file's permission bits, set on the staging file before the
// rename (otherwise the umask default).
function writeJson(filePath, value, { mode } = {}) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${require("crypto").randomBytes(6).toString("hex")}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(value, null, 2)}\n`);
  try {
    if (mode !== undefined) fs.chmodSync(tmpPath, mode);
    fs.renameSync(tmpPath, filePath);
  } catch (error) {
    // A failed rename (the target is a directory) must not leave the staging file.
    fs.rmSync(tmpPath, { force: true });
    throw error;
  }
}

// Shared by every evidence writer (`writeVerifyEvidence`, `writeReviewEvidence`,
// ...): a millisecond timestamp is a unique-enough filename in practice, and the
// counter only matters inside a tight batch loop where two writes land in the
// same millisecond.
//
// The clock is not monotonic: WSL2 steps it backwards every few dozen seconds
// (journald logs "Time jumped backwards"), NTP corrections do the same. Every
// reader picks the latest record by `generatedAt`, so a red verify written right
// after a green one could carry an EARLIER time and be ignored — "verified" for
// a change whose last run failed. The time used is therefore at least 1ms after
// the newest record already in `dir`, and it is written into `generatedAt` too.
function nextEvidenceTime(dir) {
  let latest = 0;

  try {
    for (const name of fs.readdirSync(dir)) {
      const match = name.match(/^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z/);

      if (match) {
        const ms = Date.parse(`${match[1]}T${match[2]}:${match[3]}:${match[4]}.${match[5]}Z`);

        if (ms > latest) {
          latest = ms;
        }
      }
    }
  } catch {
    // No directory yet: nothing to be after.
  }

  return new Date(Math.max(Date.now(), latest + 1));
}

function writeTimestampedEvidence(dir, suffix, evidence) {
  fs.mkdirSync(dir, { recursive: true });
  const at = nextEvidenceTime(dir);
  const base = at.toISOString().replace(/[:.]/g, "-");

  if (evidence && typeof evidence === "object" && "generatedAt" in evidence) {
    evidence = { ...evidence, generatedAt: at.toISOString() };
  }

  let outputPath = path.join(dir, `${base}-${suffix}.json`);
  let counter = 1;

  while (fs.existsSync(outputPath)) {
    outputPath = path.join(dir, `${base}-${counter}-${suffix}.json`);
    counter += 1;
  }

  writeJson(outputPath, evidence);
  return outputPath;
}

function removeFileIfExists(filePath, { dryRun = false } = {}) {
  if (!fs.existsSync(filePath)) {
    return false;
  }

  if (!dryRun) {
    fs.unlinkSync(filePath);
  }

  return true;
}

function isPathInside(candidate, root) {
  const relative = path.relative(path.resolve(root), path.resolve(candidate));
  return relative === "" || (Boolean(relative) && !relative.startsWith("..") && !path.isAbsolute(relative));
}

function removeEmptyDirsUpward(startDir, stopDir, { dryRun = false } = {}) {
  const removed = [];
  let current = startDir;
  const resolvedStop = path.resolve(stopDir);

  while (isPathInside(path.resolve(current), resolvedStop) && path.resolve(current) !== resolvedStop) {
    if (!fs.existsSync(current)) {
      current = path.dirname(current);
      continue;
    }

    const entries = fs.readdirSync(current);

    if (entries.length > 0) {
      break;
    }

    removed.push(normalizePortable(path.relative(cwd, current)));

    if (!dryRun) {
      fs.rmdirSync(current);
    }

    current = path.dirname(current);
  }

  return removed;
}

function globToRegExp(pattern) {
  let output = "^";

  for (let index = 0; index < pattern.length; index += 1) {
    const char = pattern[index];
    const next = pattern[index + 1];

    if (char === "*" && next === "*") {
      output += ".*";
      index += 1;
    } else if (char === "*") {
      output += "[^/]*";
    } else if (char === "?") {
      output += "[^/]";
    } else if ("\\^$+?.()|{}[]".includes(char)) {
      output += `\\${char}`;
    } else {
      output += char;
    }
  }

  output += "$";
  return new RegExp(output);
}

function matchesPattern(filePath, pattern) {
  const value = normalizePortable(filePath);
  const normalizedPattern = normalizePortable(pattern);

  if (normalizedPattern.startsWith("**/") && matchesPattern(value, normalizedPattern.slice(3))) {
    return true;
  }

  if (!normalizedPattern.includes("*") && !normalizedPattern.includes("?")) {
    return value === normalizedPattern || value.startsWith(`${normalizedPattern}/`);
  }

  return globToRegExp(normalizedPattern).test(value);
}

function isAllowedEnvExample(relativePath) {
  const name = path.basename(relativePath).toLowerCase();
  return [".env.example", ".env.sample", ".env.template"].includes(name);
}

function isLikelyTextFile(filePath) {
  const buffer = fs.readFileSync(filePath);
  const sample = buffer.subarray(0, Math.min(buffer.length, 4096));
  return !sample.includes(0);
}

function readTextFileSafely(filePath) {
  const stat = fs.statSync(filePath);

  if (stat.size > 1024 * 1024 || !isLikelyTextFile(filePath)) {
    return null;
  }

  return fs.readFileSync(filePath, "utf8");
}

function addIssue(target, code, message, file = null, line = null) {
  target.push({
    code,
    message,
    ...(file ? { file } : {}),
    ...(line ? { line } : {}),
  });
}

function walkProjectFiles(dir, { quick = false, depth = 0 } = {}) {
  if (!fs.existsSync(dir)) {
    return [];
  }

  if (quick && depth > 5) {
    return [];
  }

  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    const relativePath = normalizePortable(path.relative(cwd, fullPath));

    if (entry.isDirectory()) {
      if ([".git", "node_modules", "dist", "build", "coverage", ".next", ".turbo"].includes(entry.name)) {
        continue;
      }

      if (relativePath === ".coding-flow/runs" || relativePath.startsWith(".coding-flow/runs/")) {
        continue;
      }

      files.push(...walkProjectFiles(fullPath, { quick, depth: depth + 1 }));
    } else {
      files.push(fullPath);
    }
  }

  return files;
}

function findDirectories(dir, predicate, maxDepth = 3, depth = 0) {
  if (!fs.existsSync(dir) || depth > maxDepth) {
    return [];
  }

  const matches = [];

  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === ".git" || entry.name === "node_modules") {
      continue;
    }

    const fullPath = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      if (predicate(fullPath, entry.name)) {
        matches.push(fullPath);
      }

      matches.push(...findDirectories(fullPath, predicate, maxDepth, depth + 1));
    }
  }

  return matches;
}

// --- failure lines ----------------------------------------------------------
//
// A failed command's useful output is a handful of lines that name the failure,
// scattered anywhere inside tens of thousands of lines of progress output.
// Keeping the tail is the obvious approach and it is wrong for any verbose
// runner: with node:test's TAP output the failure scrolls off long before the
// end, and the last 4 KB are the summary counters. Selecting by content instead
// of by position is what makes a report readable by someone who was not there.

// A line a runner emits to say a test PASSED, whatever the test is called.
// Checked first, because test names are prose and prose contains the word
// "fail": `ok 395 - verify in an uninitialised directory fails cleanly` is a
// pass, and a naive /fail/ filter promotes it to the top of a bug report while
// burying the failure it was supposed to surface.
// `✔` is node:test's spec reporter, which was missing: its passes were read as
// failures whenever their name said "fails".
const PASSING_LINE = /^\s*(?:ok\b|✓|✔|√|PASS\b|# Subtest:|\d+\s*passing\b)/i;

// Counters are not failures either, but `# fail 1` carries the only count in a
// TAP summary, so it stays — unless it reports zero.
const ZERO_COUNTER = /^\s*#?\s*(?:fail|failing|failures?|errors?)\s*[:=]?\s*0\s*$/i;

// `not ok` is TAP's failure marker and was missing from this list entirely, so
// the one line that names the broken test — `not ok 396 - the cart totals VAT`
// — was dropped from every report while the assertion under it survived. It is
// anchored, because "not ok" in the middle of a sentence is prose.
const FAILURE_SIGNAL = /^\s*not ok\b|error|fail|✕|✖|✗|✘|assert|expected|exception|cannot|not found/i;

// The lines that say WHICH test failed and where: TAP's `not ok`, a runner's
// cross (`✖` is node:test's spec reporter), the spec summary's `test at
// file:line`. An assertion that dumps an object matches FAILURE_SIGNAL on every
// other line, and once filled the budget alone — the incident left a red verify
// that named no test. These are evicted last.
const NAMING_LINE = /^\s*(?:not ok\b|[✕✖✗✘]\s|test at \S+:\d+)/;

const MAX_FAILURE_LINES = 12;
const MAX_FAILURE_LINE_CHARS = 500;

// A test marked `todo` or `skip` that fails never sets the exit code, but both
// reporters print it like a failure: TAP as `not ok 12 - … # TODO reason` (a
// `#` in a title is escaped `\#`), spec as `✖ … (4873ms) # reason`. Naming it
// in a red verify sends the reader after a test that did not make it red
// The spec reason runs to the end of the line with no parenthesis, so a failing
// title holding `(5ms) # x` still ends in its own `(Nms)` and stays named.
// (story 36-05: a todo was blamed three times for a verify it never failed).
const EXCUSED_FAILURE = /^(\s*)(?:not ok \d+\b.*(?<!\\)# (?:TODO|SKIP)\b|✖ .*\(\d+(?:\.\d+)?ms\) # [^()\s][^()]*$)/i;

const indentOf = (line) => line.match(/^\s*/)[0].length;

// The lines left once each excused failure is gone with what belongs to it:
// the lines indented under it (TAP's YAML block, spec's assertion dump) and
// the `test at file:line` the spec summary prints just above it.
function withoutExcusedFailures(lines) {
  const kept = [];
  let under = -1;

  for (const line of lines) {
    if (under >= 0 && (!line.trim() || indentOf(line) > under)) {
      continue;
    }
    under = -1;
    const excused = line.match(EXCUSED_FAILURE);
    if (!excused) {
      kept.push(line);
      continue;
    }
    under = excused[1].length;
    const above = kept.findLastIndex((held) => held.trim());
    if (above >= 0 && /^\s*test at \S+:\d+/.test(kept[above])) {
      kept.splice(above);
    }
  }

  return kept;
}

function looksLikeFailure(line) {
  return NAMING_LINE.test(line) || (FAILURE_SIGNAL.test(line) && !PASSING_LINE.test(line) && !ZERO_COUNTER.test(line));
}

// Lines that name a failure, in order, bounded in both count and width.
// Returns [] when nothing matches — an empty result means "no line said why",
// which the caller reports as such rather than papering over it with the tail.
function selectFailureLines(text, { limit = MAX_FAILURE_LINES } = {}) {
  if (!text) {
    return [];
  }

  const kept = [];

  for (const line of withoutExcusedFailures(String(text).split(/\r?\n/))) {
    if (!line.trim() || !looksLikeFailure(line)) {
      continue;
    }

    const entry = line.trim().slice(0, MAX_FAILURE_LINE_CHARS);
    // The spec reporter prints each failing test twice (inline, then in its
    // summary): the second copy would only spend the budget.
    if (NAMING_LINE.test(entry) && kept.includes(entry)) {
      continue;
    }
    kept.push(entry);

    // Keep the LAST `limit` matches. A suite that fails 200 times usually has
    // one cause, and the closing failures sit nearest the summary a reader
    // recognises — the opening ones are as likely to be collateral. A line that
    // names a test goes only after every older line that does not, and the
    // line just read is never the one dropped.
    if (kept.length > limit) {
      const other = kept.findIndex((held, i) => i < kept.length - 1 && !NAMING_LINE.test(held));
      kept.splice(other === -1 ? 0 : other, 1);
    }
  }

  return kept;
}

// The real path of `p`: git reports the real one, while a project can be reached
// through a symlink (macOS: /var -> /private/var) or a Windows 8.3 short name
// (RUNNER~1). Comparing two spellings of one directory must not fail.
// A path that does not exist (yet) is its nearest existing parent made
// canonical, plus the rest: on macOS a missing file under /var/… would
// otherwise stay un-resolved beside a /private/var/… root (19-11, CI).
function canonicalPath(p) {
  try {
    return fs.realpathSync.native(p);
  } catch {
    const resolved = path.resolve(p);
    const parent = path.dirname(resolved);
    return parent === resolved ? resolved : path.join(canonicalPath(parent), path.basename(resolved));
  }
}

// `to` relative to `from`, both canonical and in forward slashes: a raw
// path.relative between a short-name cwd and git's long-name worktree climbs to
// the drive's users dir and back (`../../../../runneradmin/...`).
function relativePath(from, to) {
  return toPortable(path.relative(canonicalPath(from), canonicalPath(to))) || ".";
}

function samePath(a, b) {
  const [x, y] = [canonicalPath(a), canonicalPath(b)];
  return process.platform === "win32" ? x.toLowerCase() === y.toLowerCase() : x === y;
}

module.exports = {
  canonicalPath,
  relativePath,
  samePath,
  log,
  fail,
  toPortable,
  isCommandAvailable,
  binaryPathNote,
  normalizePortable,
  printablePath,
  walkFiles,
  hashBuffer,
  hashFile,
  parseFrontmatter,
  readJson,
  writeJson,
  writeTimestampedEvidence,
  removeFileIfExists,
  isPathInside,
  removeEmptyDirsUpward,
  globToRegExp,
  matchesPattern,
  isAllowedEnvExample,
  isLikelyTextFile,
  readTextFileSafely,
  addIssue,
  walkProjectFiles,
  findDirectories,
  selectFailureLines,
  looksLikeFailure,
};
