#!/usr/bin/env node
"use strict";

// Story 31-03, criterion 4: the `open_promise` heuristic measured on the
// 2026-11 run's own history. Each story is read as it was first committed
// (`git log --diff-filter=A`), before any re-scope, with this checkout's
// harness.json and the default patterns. Prints one line per story and the
// two counts. Read-only; not run by `npm test` (it needs this repository's
// history).
//
//   node scripts/calibrate-open-promise.js [--json]

const path = require("path");
const { execFileSync } = require("child_process");

const { storyOpenPromises, openPromiseSettings, indexEntryLine } = require("../bin/lib/open-promise");
const { readHarnessConfig } = require("../bin/lib/harness-config");

const ROOT = path.join(__dirname, "..");

// Review rounds from docs/plans/autonomous-run.md. `dir` is the story's
// directory when first written (29-03 was planned as 29-04, then renumbered).
const LONG = [
  { id: "19-05", rounds: "8 (4 + re-scope + 4)", dir: "epics/epic-19-the-judge-holds/story-19-05-fixers-run-before-the-checks" },
  { id: "19-08", rounds: "8 (4 + re-scope + 4)", dir: "epics/epic-19-the-judge-holds/story-19-08-a-reformatted-test-is-not-a-stronger-test" },
  { id: "29-03", rounds: "8 (2 series of 4)", dir: "epics/epic-29-what-the-agent-cannot-fake/story-29-04-destructive-commands-wait-for-the-human" },
  { id: "29-04", rounds: "5 series", dir: "epics/epic-29-what-the-agent-cannot-fake/story-29-04-commands-built-to-evade-the-guard" },
  { id: "26-06", rounds: "6 (4 + split + 2)", dir: "epics/epic-26-nothing-left-by-hand/story-26-06-the-rules-are-printed-with-their-source" },
];

const SHORT = [
  { id: "16-03", rounds: "1", dir: "epics/epic-16-ideas-from-the-skills-review/story-16-03-writing-for-agents-pass" },
  { id: "17-03", rounds: "2", dir: "epics/epic-17-finished-epics-leave-the-checkout/story-17-03-epic-numbers-never-collide" },
  { id: "17-04", rounds: "2", dir: "epics/epic-17-finished-epics-leave-the-checkout/story-17-04-archive-coding-flows-own-epics" },
  { id: "19-09", rounds: "1", dir: "epics/epic-19-the-judge-holds/story-19-09-a-failed-review-is-cleared-by-a-review" },
  { id: "19-10", rounds: "2", dir: "epics/epic-19-the-judge-holds/story-19-10-the-fixers-test-holds-under-load" },
  { id: "26-08", rounds: "2", dir: "epics/epic-26-nothing-left-by-hand/story-26-08-init-shows-the-rules-it-applies" },
];

function git(args) {
  try {
    return execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 });
  } catch {
    return null;
  }
}

function firstCommit(dir) {
  const out = git(["log", "--all", "--reverse", "--diff-filter=A", "--format=%H", "--", `${dir}/spec.md`, `${dir}/story.md`]);
  return out ? out.split("\n").find(Boolean) || null : null;
}

function measure(story, harness, settings) {
  const commit = firstCommit(story.dir);
  if (!commit) return { ...story, commit: null, fires: false, note: "not found in history" };
  const [spec, plan, single] = ["spec.md", "plan.md", "story.md"].map((name) => git(["show", `${commit}:${story.dir}/${name}`]));
  const files = [spec, plan, single].filter((text) => text !== null);
  const index = git(["show", `${commit}:${path.posix.dirname(story.dir)}/index.md`]) || "";
  const indexLine = indexEntryLine(index, path.posix.basename(story.dir));
  const result = storyOpenPromises({ files, plan: plan ?? single ?? "", indexLine, harness, settings });
  const first = result.promises[0];
  const note = !result.strict ? "not STRICT" : result.silenced ? `silenced: ${result.silenced}` : result.bound ? `bounded: "${result.bound}"` : first ? `"${first.quantifier}" … "${first.noun}": ${first.text.slice(0, 90)}` : "STRICT, no open promise";
  return { ...story, commit: commit.slice(0, 7), strict: result.strict, fires: result.promises.length > 0, note };
}

function main() {
  const harness = readHarnessConfig(ROOT).config;
  const settings = openPromiseSettings({});
  const long = LONG.map((story) => measure(story, harness, settings));
  const short = SHORT.map((story) => measure(story, harness, settings));
  const counts = { long: `${long.filter((s) => s.fires).length}/${long.length}`, short: `${short.filter((s) => s.fires).length}/${short.length}` };

  if (process.argv.includes("--json")) {
    process.stdout.write(`${JSON.stringify({ long, short, counts }, null, 2)}\n`);
    return;
  }
  for (const [label, rows] of [["Long stories (6+ rounds)", long], ["Stories passed in 1 or 2 rounds", short]]) {
    console.log(label);
    for (const row of rows) console.log(`  ${row.id} @${row.commit || "-"} rounds ${row.rounds}: ${row.fires ? "FIRES" : "quiet"} — ${row.note}`);
  }
  console.log(`Fires on ${counts.long} long stories (wanted >= 4) and ${counts.short} short ones (wanted <= 2).`);
}

main();
