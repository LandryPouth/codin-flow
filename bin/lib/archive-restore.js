"use strict";

// `ai-flow archive restore <epic>/<NN> | <NN-MM> | <story-dir>` (story 31-04):
// the way back from `archive --stories`, whole. The story's files come back from
// the commit its record names, its `## Stories` entry in the epic's `index.md`
// links to the story again (its text kept, the archived mark dropped), and its
// record leaves `epics/INDEX.md` — so
// `status`, `doctor` and a later `archive --stories` see a live story again, not
// a half-restored one. Like the archive, it stages and never commits; nothing on
// disk is overwritten (a story directory already there is refused).

const fs = require("fs");
const path = require("path");

const { cwd } = require("./context");
const { log, toPortable } = require("./util");
const { INDEX_FILE, indexPath, indexKind, readIndex, withoutStoryRecord, liveSectionOf, withLiveSection, renderLiveSection } = require("./epic-index");
const { parseStoryEntries } = require("./backbone");
const { entryEnd, markArchived, ARCHIVED_MARK } = require("./story-links");
const { matchArchivedStory, liveEpics, git } = require("./archive");

// The lines of the entry naming `dir` in an index.md text, or null.
function entryLines(text, dir) {
  const lines = text.split(/\r?\n/);
  const entry = parseStoryEntries(text).find((item) => item.dir === dir);
  return entry ? { lines, entry, last: entryEnd(lines, entry) } : null;
}

// The entry as it was before the archive. When the current entry is exactly
// what the archive made of the line on the recorded commit, that line comes
// back byte for byte. Otherwise the current entry is the truth (a note added
// on develop, or after the archive, is the user's text): it is kept, with only
// its link pointed back at the story and the `*(archived)*` mark dropped.
function originalEntry(record, files, current) {
  const now = current.lines.slice(current.entry.line, current.last + 1);
  const atCommit = git(["show", `${record.sha}:epics/${record.epic}/index.md`], { allowFail: true });
  const found = atCommit === null ? null : entryLines(atCommit, record.dir);
  if (found) {
    const original = found.lines.slice(found.entry.line, found.last + 1);
    const archived = markArchived(found.lines.slice(), found.entry).slice(found.entry.line, found.last + 1);
    if (archived.join("\n") === now.join("\n")) return original;
  }
  const target = ["spec.md", "story.md"].map((name) => `${record.rel}/${name}`).find((file) => files.includes(file));
  const link = found && found.entry.link ? found.entry.link.target : target ? `${record.dir}/${path.basename(target)}` : `${record.dir}/`;
  let marked = false;
  return now.map((line) => {
    const back = line.replace(`(../INDEX.md#${record.dir})`, `(${link})`);
    if (marked || !back.includes(ARCHIVED_MARK)) return back;
    marked = true;
    return back.replace(ARCHIVED_MARK, "");
  });
}

// The epic's index.md with the story's entry restored, or null when it has no
// entry for the story (nothing to rewrite).
function restoredEpicIndex(record, files) {
  const file = path.join(cwd, "epics", record.epic, "index.md");
  if (!fs.existsSync(file)) return null;
  const text = fs.readFileSync(file, "utf8");
  const current = entryLines(text, record.dir);
  if (!current) return null;
  const lines = current.lines.slice();
  lines.splice(current.entry.line, current.last - current.entry.line + 1, ...originalEntry(record, files, current));
  return lines.join(text.includes("\r\n") ? "\r\n" : "\n");
}

// { reasons } or { record, files, index, epicIndex } — what the restore would
// do, computed without writing anything.
function planRestore(target) {
  if (!target) return { reasons: ["name the story: ai-flow archive restore <epic>/<NN> | <NN-MM> | <story-dir>"] };
  if (!git(["rev-parse", "--git-dir"], { allowFail: true })) return { reasons: ["not a git repository"] };
  const matches = matchArchivedStory(target);
  if (matches.length === 0) return { reasons: [`no archived story matches "${target}" in ${toPortable(INDEX_FILE)}`] };
  if (matches.length > 1) return { reasons: [`"${target}" matches ${matches.length} archived stories: ${matches.map((m) => m.rel).join(", ")} — pass the story directory`] };
  const [record] = matches;
  const reasons = [];
  if (!fs.existsSync(path.join(cwd, "epics", record.epic))) reasons.push(`epics/${record.epic} is not on disk: the epic itself is archived — bring it back first`);
  if (fs.existsSync(path.join(cwd, record.rel))) reasons.push(`${record.rel} is already on disk: nothing is overwritten — move it away first`);
  if (indexKind(cwd) !== "file") reasons.push(`${toPortable(INDEX_FILE)} is not a regular file`);
  if (git(["cat-file", "-e", `${record.sha}^{commit}`], { allowFail: true }) === null) reasons.push(`commit ${record.sha.slice(0, 7)} is not in this clone: fetch the default branch first`);
  if (reasons.length > 0) return { reasons, record };
  const index = withoutStoryRecord(readIndex(cwd), record.rel);
  if (index === null) return { reasons: [`${record.rel}'s record is not under its epic's archived stories in ${toPortable(INDEX_FILE)}`], record };
  const listing = git(["-c", "core.quotePath=false", "ls-tree", "-r", "-z", "--name-only", record.sha, "--", record.rel], { allowFail: true }) || "";
  const files = listing.split("\0").filter(Boolean);
  if (files.length === 0) return { reasons: [`${record.rel} is not in commit ${record.sha.slice(0, 7)}`], record };
  return { reasons: [], record, files, index, epicIndex: restoredEpicIndex(record, files) };
}

// Whether a tracked file's working copy matches the index, so that staging
// the restore's rewrite stages nothing of the user's own edits.
function stageable(rel) {
  return git(["ls-files", "--error-unmatch", "--", rel], { allowFail: true }) !== null && git(["diff", "--quiet", "--", rel], { allowFail: true }) !== null;
}

// Files back (staged by `git checkout`), the epic line, then the record and
// the live section. Any failure puts every path back as it was.
function writeRestore(plan) {
  const { record } = plan;
  const epicIndexRel = `epics/${record.epic}/index.md`;
  const before = { index: readIndex(cwd), epicIndex: plan.epicIndex === null ? null : fs.readFileSync(path.join(cwd, epicIndexRel), "utf8") };
  const stage = { index: stageable(toPortable(INDEX_FILE)), epicIndex: stageable(epicIndexRel) };
  try {
    git(["checkout", record.sha, "--", record.rel]);
    if (plan.epicIndex !== null) {
      fs.writeFileSync(path.join(cwd, epicIndexRel), plan.epicIndex);
      if (stage.epicIndex) git(["add", "--", epicIndexRel]);
    }
    fs.writeFileSync(indexPath(cwd), plan.index);
    const live = liveSectionOf(plan.index) === null ? null : liveEpics();
    if (live) fs.writeFileSync(indexPath(cwd), withLiveSection(plan.index, renderLiveSection(live)));
    if (stage.index) git(["add", "--", INDEX_FILE]);
  } catch (error) {
    git(["rm", "-r", "-q", "-f", "--ignore-unmatch", "--", record.rel], { allowFail: true });
    if (before.epicIndex !== null) fs.writeFileSync(path.join(cwd, epicIndexRel), before.epicIndex);
    fs.writeFileSync(indexPath(cwd), before.index);
    throw error;
  }
}

function report(state, { json, dryRun }) {
  if (json) {
    log(JSON.stringify(state, null, 2));
    return;
  }
  if (state.reasons.length > 0) {
    log(`Restore refused for ${state.argument || "the story"}:`);
    for (const reason of state.reasons) log(`  - ${reason}`);
    return;
  }
  const what = `${state.story} (${state.files.length} file(s)) from ${state.commit.slice(0, 7)}`;
  log(dryRun ? `Dry run — nothing was written or staged. restore would bring back ${what}:` : `Restored ${what}:`);
  for (const file of state.files) log(`  - ${file}`);
  if (state.epicIndex) log(`  ${state.epicIndex}: its entry ${dryRun ? "would link" : "links"} to the story again, the archived mark dropped (its text is kept).`);
  log(`  ${toPortable(INDEX_FILE)}: its record ${dryRun ? "would be" : "is"} removed.`);
  if (!dryRun) log("  Nothing is committed: review `git status`, then commit.");
}

function archiveRestore({ target, dryRun = false, json = false } = {}) {
  const plan = planRestore(target);
  const state = { argument: target, dryRun, reasons: plan.reasons };
  if (plan.reasons.length === 0) {
    Object.assign(state, { story: plan.record.rel, commit: plan.record.sha, files: plan.files, epicIndex: plan.epicIndex === null ? null : `epics/${plan.record.epic}/index.md` });
    if (!dryRun) {
      try {
        writeRestore(plan);
      } catch (error) {
        state.reasons = [`restore failed and was rolled back: ${String(error.stderr || error.message || error).trim().split("\n")[0]}`];
      }
    }
  }
  if (state.reasons.length > 0) process.exitCode = 1;
  report(state, { json, dryRun });
  return state;
}

module.exports = { archiveRestore };
