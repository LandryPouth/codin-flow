"use strict";

// "local" storage backend: epics/stories live as versioned directories under
// epics/. This is the historical behavior and the default. This module is the
// only thing that knows the layout of the story files; the rest of the tool
// goes through the interface returned by createLocalStorage.

const fs = require("fs");
const path = require("path");

const { toPortable } = require("../util");
const { latestVerifyByStoryDir, isStale } = require("../audit");
const { currentTreeToken } = require("../identity");
const { policyFingerprint } = require("../policy-fingerprint");
const { readStoryPart, storyPartPath } = require("../story");

// Extracts the body of the `## Result` section (with its ### children) from a
// tasks.md. The checklist above Result must not influence status, so only the
// executed-outcome part counts as "notes". A tasks.md without a Result section
// (e.g. a bare unit-test fixture) is read whole.
//
// A single-file story.md opens with its own description (title, paragraph, mode
// line) before any `##` heading; that is the brief, not progress, so with no
// `## Result` the text before the first `##` is skipped. A split tasks.md keeps
// being read whole.
function resultNotes(raw, { singleFile = false } = {}) {
  let lines = raw.split(/\r?\n/);
  const start = lines.findIndex((line) => /^##\s+Result\s*$/i.test(line));

  if (start === -1) {
    if (singleFile) {
      const firstSection = lines.findIndex((line) => /^##\s/.test(line));
      lines = firstSection === -1 ? [] : lines.slice(firstSection);
    }

    // No `## Result`: the prose is whatever is not the plan. Headings and
    // unchecked items are the plan — a fresh `## Validation Tasks` /
    // `- [ ] npm test passes` read as "validation … pass" and called an
    // untouched story done.
    // In a single-file story the wrapped lines of an unchecked item are the plan
    // too (its criteria wrap); a split tasks.md is read as it always was.
    let inPlanItem = false;

    return lines
      .filter((line) => {
        if (/^\s*[-*]\s+\[ \]/.test(line)) {
          inPlanItem = true;
          return false;
        }

        if (singleFile && inPlanItem && /^\s+\S/.test(line)) {
          return false;
        }

        inPlanItem = false;
        return !/^\s*#/.test(line);
      })
      .join("\n");
  }

  const section = [];

  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^##\s+/.test(lines[index])) {
      break;
    }

    section.push(lines[index]);
  }

  return section.join("\n");
}

// Derives a story's status. Resolution order, from most to least authoritative:
//   1. an explicit `## Status <x>` in tasks.md (human/author override);
//   2. the latest captured `verify` evidence for this story — green -> "verified",
//      red -> "blocked". This is the anti-drift point: a proven status beats prose,
//      so the agent can no longer claim "done" without an executed check behind it;
//   3. the legacy prose heuristic over the tasks.md Result, only when no evidence
//      exists at all.
//
// `verify` is "pass" | "fail" | null, resolved by the caller from the run files
// (kept out of this function so it stays pure and directly unit-testable).
// `fresh` says whether a "pass" verify still describes the current code: a green
// but stale proof (the code changed since) is not "verified" but "stale". It
// defaults to true so a caller that cannot assess freshness keeps the old
// behavior.
// The `## Status:` a person or an agent wrote, normalised (`in review` →
// `in-review`), or null when the story carries none. Three forms are accepted:
// `## Status: done` (what the skill mandates), `## Status done`, and `## Status`
// with the value on the following line.
function readWrittenStatus(raw) {
  const statusMatch = raw.match(/^##[ \t]+Status[ \t]*:?[ \t\r\n]*([a-zA-Z][a-zA-Z -]*)/im);
  return statusMatch ? statusMatch[1].trim().toLowerCase().replace(/\s+/g, "-") : null;
}

// What `epics/INDEX.md` prints for a story (story 17-02): the written status
// only, never the proof-derived one.
function writtenStatus(storyDir) {
  return readWrittenStatus(readStoryPart(storyDir, "tasks"));
}

function inferStoryStatus(storyDir, { verify = null, fresh = true } = {}) {
  // A single-file story answers the "tasks" role from story.md, so `## Status`
  // and `## Result` are read from wherever this story actually keeps them.
  const raw = readStoryPart(storyDir, "tasks");

  // 1. Explicit status wins, anywhere in the file: a person can mark a story
  //    blocked/wontfix/done regardless of the machine signal.
  //
  //    The colon is optional because `flow-run` tells agents to write
  //    `## Status: done` — the one form the previous `\s+` could not match. The
  //    most authoritative of the three signals was silently inert for the exact
  //    syntax the skill mandates, so a story marked blocked after a red verify
  //    quietly fell through to the prose heuristic.
  //    Three forms are accepted: `## Status: done` (what the skill mandates),
  //    `## Status done`, and `## Status` with the value on the following line.
  const written = readWrittenStatus(raw);

  if (written) {
    return written;
  }

  // The prose heuristic (step 3) only sees the executed outcome, not the checklist.
  const notes = resultNotes(raw, { singleFile: path.basename(storyPartPath(storyDir, "tasks")) === "story.md" });

  // 2. Evidence-backed: a captured verify is proof, prose is not. A green proof
  //    that no longer matches the code is "stale" (re-verify), not "verified".
  if (verify === "pass") {
    return fresh ? "verified" : "stale";
  }

  if (verify === "fail") {
    return "blocked";
  }

  // 3. Legacy prose heuristic (fallback only).
  if (!notes) {
    return "planned";
  }

  const lower = notes.toLowerCase();

  if (lower.includes("blocked") || lower.includes("stop condition")) {
    return "blocked";
  }

  if (lower.includes("pass") && lower.includes("validation")) {
    return "done";
  }

  if (notes.trim().length > 160) {
    return "in-progress";
  }

  return "planned";
}

function storyTitle(storyDir) {
  const heading = readStoryPart(storyDir, "spec")
    .split(/\r?\n/)
    .find((line) => line.startsWith("# "));

  return heading ? heading.replace(/^#\s+/, "").trim() : path.basename(storyDir);
}

function createLocalStorage(cwd) {
  return {
    kind: "local",

    listEpics() {
      const epicsRoot = path.join(cwd, "epics");
      const epics = [];

      if (!fs.existsSync(epicsRoot)) {
        return epics;
      }

      // Latest verify per story dir, read once for the whole listing, plus the
      // current working-tree token to tell a fresh proof from a stale one.
      const verifyByDir = latestVerifyByStoryDir(cwd);
      const currentToken = currentTreeToken(cwd);
      const currentPolicy = policyFingerprint(cwd);

      for (const epicEntry of fs.readdirSync(epicsRoot, { withFileTypes: true })) {
        if (!epicEntry.isDirectory()) {
          continue;
        }

        const epicDir = path.join(epicsRoot, epicEntry.name);
        const stories = [];

        for (const storyEntry of fs.readdirSync(epicDir, { withFileTypes: true })) {
          if (storyEntry.isDirectory() && storyEntry.name.startsWith("story-")) {
            const storyDir = path.join(epicDir, storyEntry.name);
            const storyPath = toPortable(path.relative(cwd, storyDir));
            const verifyEntry = verifyByDir.get(storyPath);
            const verify = verifyEntry ? (verifyEntry.ok ? "pass" : "fail") : null;
            // Freshness is only decidable when both tokens exist; otherwise stay
            // lenient (a green proof reads as "verified", as before).
            // A different policy fingerprint is stale too (`isStale` knows both).
            const fresh = !verifyEntry || !isStale(verifyEntry, currentToken, currentPolicy);

            stories.push({
              name: storyEntry.name,
              title: storyTitle(storyDir),
              status: inferStoryStatus(storyDir, { verify, fresh }),
              path: storyPath,
            });
          }
        }

        epics.push({
          name: epicEntry.name,
          path: toPortable(path.relative(cwd, epicDir)),
          stories,
        });
      }

      return epics;
    },
  };
}

module.exports = { createLocalStorage, inferStoryStatus, readWrittenStatus, storyTitle, writtenStatus };
