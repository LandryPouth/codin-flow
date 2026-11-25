"use strict";

// Each `## Stories` entry of an epic `index.md` opens the story's spec in the
// editor: `1. [story-…](story-…/spec.md) — outcome *(MODE)*`, or `story.md` for a
// single-file story (`/flow-plan`'s contract). Agents drift from a prompt-level
// rule — bold names, folder links, `([spec](…))` suffixes, plain bullets were all
// found in real epics — so `doctor` checks every entry against the files on disk
// and `doctor --fix` rewrites the drifted ones. The entry reading is
// `backbone.js`'s, so what is checked is exactly what `worktree place` parses.

const fs = require("fs");
const path = require("path");

const { parseStoryEntries } = require("./backbone");

// An archived story (story 31-04) keeps its numbered line, linked to its record
// in `epics/INDEX.md` and marked archived, so the s<N> labels and the tree read.
const ARCHIVED_MARK = " *(archived)*";

function archivedTarget(dir) {
  return `../INDEX.md#${dir}`;
}

// The index of an entry's last line: its own, or the last indented line that
// continues it (`/flow-plan` wraps a long `*(MODE — why)*` over several lines).
function entryEnd(lines, entry) {
  let last = entry.line;
  for (let i = entry.line + 1; i < lines.length; i += 1) {
    if (!/^\s+\S/.test(lines[i]) || /^\s*(?:\d+\.|[-*])\s/.test(lines[i])) break;
    last = i;
  }
  return last;
}

// The entry rewritten as archived, in place in `lines`: the canonical link to
// the record on its first line, the rest of its text kept, the mark added once
// after its last line — never inside a parenthetical that wraps.
function markArchived(lines, entry) {
  const last = entryEnd(lines, entry);
  const marked = lines.slice(entry.line, last + 1).some((line) => line.includes(ARCHIVED_MARK.trim()));
  lines[entry.line] = canonicalLine(lines[entry.line], entry, archivedTarget(entry.dir));
  if (!marked) lines[last] = `${lines[last]}${ARCHIVED_MARK}`;
  return lines;
}

// A spec link right after an old-style name: `**story-x** ([spec](story-x/spec.md))`.
const SPEC_SUFFIX = /^\s*\(\[[^\]]*\]\([^)]*\)\)/;
// The story number a title link often repeats: `[43-01 — Title](…)`.
const NUMBER_PREFIX = /^\d+-\d+\s*[—–:-]\s*/;

// spec.md when the story has one, else story.md, else the folder; null when the
// folder itself is missing (nothing to link to).
function expectedTarget(epicDir, dir) {
  const storyDir = path.join(epicDir, dir);

  if (fs.existsSync(path.join(storyDir, "spec.md"))) return `${dir}/spec.md`;
  if (fs.existsSync(path.join(storyDir, "story.md"))) return `${dir}/story.md`;
  if (fs.existsSync(storyDir)) return `${dir}/`;
  return null;
}

function isFile(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

// The entry line rewritten to the canonical link, the rest of its text kept: a
// title used as link text moves after the link (minus a repeated story number),
// a trailing `([spec](…))` is dropped since the link now carries it.
function canonicalLine(text, entry, target) {
  const rest = text.slice(entry.prefix.length + entry.head.length);
  let extra = "";
  let tail = rest;

  if (entry.link) {
    const title = entry.link.text.trim().replace(/^`|`$/g, "").replace(/\/$/, "");
    if (title && title !== entry.dir) {
      extra = ` — ${title.replace(NUMBER_PREFIX, "")}`;
    }
  } else {
    tail = rest.replace(SPEC_SUFFIX, "");
  }

  return `${entry.prefix}[${entry.dir}](${target})${extra}${tail}`;
}

function describe(epicDir, entry, expected) {
  const want = `[${entry.dir}](${expected})`;

  if (!entry.link) return `story entry ${entry.dir} is not a link — write ${want}`;

  const target = entry.link.target.split("#")[0];
  const resolved = path.join(epicDir, target);

  if (!fs.existsSync(resolved)) return `${entry.link.target} does not exist — link ${want}`;
  if (!isFile(resolved) && !expected.endsWith("/")) return `links to ${entry.link.target}, not to its spec — link ${want}`;
  return `links as [${entry.link.text}](${entry.link.target}) — write ${want}`;
}

// Per entry that is not the canonical link: { line (1-based), dir, message,
// fixed (the rewritten line, or null when the story folder is missing) }.
// `archived` holds the story directories `epics/INDEX.md` records as archived
// for this epic: without a folder, their canonical link is the record.
function storyLinkIssues(epicDir, indexText, archived = new Set()) {
  const lines = indexText.split(/\r?\n/);
  const issues = [];

  for (const entry of parseStoryEntries(indexText)) {
    const expected = expectedTarget(epicDir, entry.dir);
    const line = entry.line + 1;

    if (!expected && archived.has(entry.dir)) {
      const target = archivedTarget(entry.dir);
      if (entry.link && entry.link.text === entry.dir && entry.link.target === target) continue;
      const marked = markArchived(lines.slice(), entry);
      const last = entryEnd(lines, entry);
      issues.push({
        line,
        dir: entry.dir,
        message: `${entry.dir} is archived — link [${entry.dir}](${target})`,
        fixed: marked[entry.line],
        // The mark may land on a continuation line.
        ...(last !== entry.line ? { also: { line: last + 1, text: marked[last] } } : {}),
      });
      continue;
    }

    if (!expected) {
      issues.push({ line, dir: entry.dir, message: `${entry.dir} has no folder — create it or drop the entry`, fixed: null });
      continue;
    }

    if (entry.link && entry.link.text === entry.dir && entry.link.target === expected) {
      continue;
    }

    issues.push({
      line,
      dir: entry.dir,
      message: describe(epicDir, entry, expected),
      fixed: canonicalLine(lines[entry.line], entry, expected).replace(ARCHIVED_MARK, ""),
    });
  }

  return issues;
}

// Rewrites the fixable entries of one index.md in place; returns how many.
function fixStoryLinks(epicDir, archived = new Set()) {
  const indexPath = path.join(epicDir, "index.md");
  if (!fs.existsSync(indexPath)) return 0;

  const text = fs.readFileSync(indexPath, "utf8");
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  let count = 0;

  for (const issue of storyLinkIssues(epicDir, text, archived)) {
    if (issue.fixed !== null) {
      lines[issue.line - 1] = issue.fixed;
      if (issue.also) lines[issue.also.line - 1] = issue.also.text;
      count += 1;
    }
  }

  if (count > 0) fs.writeFileSync(indexPath, lines.join(eol));
  return count;
}

module.exports = { storyLinkIssues, fixStoryLinks, markArchived, entryEnd, ARCHIVED_MARK };
