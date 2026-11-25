"use strict";

// `epics/INDEX.md`: the one file that remembers every epic once its directory
// has left the checkout (epic 17). This module owns its archived section, which
// is append-only — nothing on disk could regenerate it. Each entry carries
// `<!-- coding-flow:archived NN slug -->` (on its own line above the heading
// since story 17-04; on the heading line before), the marker idempotence and
// numbering (story 17-03) read back. A hand-written INDEX.md is never rewritten:
// the section is appended after whatever is already there.

const fs = require("fs");
const path = require("path");

const INDEX_FILE = path.join("epics", "INDEX.md");
const SECTION_MARKER = "<!-- coding-flow:archived-section -->";
// The number is `-` for an epic directory that carries none (`epic-misc`).
const ENTRY_MARKER = /<!-- coding-flow:archived (\d+|-) ([^\s]+) -->/g;

const SECTION_HEADER = [
  "## Archived epics",
  "",
  SECTION_MARKER,
  "",
  "Written by `ai-flow archive`, append-only. Each entry names the commit where",
  "the epic's text still exists and the command that brings it back. That commit",
  "is on the default branch: fetch the default branch first if your clone lacks it.",
  "",
].join("\n");

function indexPath(root) {
  return path.join(root, INDEX_FILE);
}

// "absent", "file", "symlink" or "other", without following a link: a
// symlinked INDEX.md would make a write land outside the repository.
function indexKind(root) {
  let stat;
  try {
    stat = fs.lstatSync(indexPath(root));
  } catch {
    return "absent";
  }
  if (stat.isSymbolicLink()) return "symlink";
  return stat.isFile() ? "file" : "other";
}

function readIndex(root) {
  return indexKind(root) === "file" ? fs.readFileSync(indexPath(root), "utf8") : null;
}

// Every archived entry as { number, slug }, in file order.
// Read only after the archived-section marker: a marker-shaped string anywhere
// else (a title in the live section) is not an entry.
function archivedEpics(root) {
  const text = lf(readIndex(root) || "");
  const section = text.indexOf(SECTION_MARKER);
  if (section < 0) return [];
  return [...text.slice(section).matchAll(ENTRY_MARKER)].map((match) => ({ number: match[1], slug: match[2] }));
}

// A title printed into INDEX.md cannot open or close an HTML comment, so it can
// never end the live section early or pass for an archived entry's marker.
function inert(text) {
  return String(text).replace(/<!--/g, "&lt;!--").replace(/-->/g, "--&gt;");
}

// INDEX.md is compared and spliced in LF, then written back in the line endings
// the file already had.
function lf(text) {
  return text.replace(/\r\n/g, "\n");
}

function inLineEndingsOf(original, text) {
  return original !== null && original.includes("\r\n") ? lf(text).replace(/\n/g, "\r\n") : text;
}

// `epic-08-evidence-levels` → { number: "08", slug: "evidence-levels" }; a
// directory without a number keeps its whole name as the slug.
function parseEpicName(name) {
  const match = String(name).match(/^epic-(\d+)-(.+)$/);
  return match ? { number: match[1], slug: match[2] } : { number: null, slug: name };
}

// Same epic when the slugs match and the numbers are equal as numbers
// (`epic-8-x` and `epic-08-x`), or both absent.
function sameEpic(entry, epic) {
  const entryNumber = entry.number === "-" ? null : entry.number;
  if (entry.slug !== epic.slug) return false;
  if (entryNumber === null || epic.number === null) return entryNumber === epic.number;
  return Number(entryNumber) === Number(epic.number);
}

// Whether the index holds an archived entry for this epic directory name.
function isArchived(root, name) {
  const epic = parseEpicName(name);
  return archivedEpics(root).some((entry) => sameEpic(entry, epic));
}

// The file content once `entry` (Markdown) is appended to the archived section,
// creating the file or the section when missing. Pure: the caller writes.
function withArchivedEntry(original, entry) {
  if (original === null) {
    return `# Epics\n\n${SECTION_HEADER}\n${entry}`;
  }
  return inLineEndingsOf(original, appendEntry(lf(original), entry));
}

function appendEntry(existing, entry) {
  const base = existing.endsWith("\n") ? existing : `${existing}\n`;

  if (base.includes(SECTION_MARKER)) {
    return `${base}\n${entry}`;
  }

  return `${base}\n${SECTION_HEADER}\n${entry}`;
}

// Archived stories (story 31-04): a finished story leaves while its epic
// stays. Each record is a marker line naming the story's path, the default
// branch's commit that still holds it and its proof state as it stood, then one
// human line with the anchor the epic's `index.md` links to and the restore
// command. Records sit under a per-epic group heading, until the epic itself is
// archived: its entry then absorbs them (`withoutStoryGroup`).
const STORY_GROUP = (epicName) => `<!-- coding-flow:archived-stories ${epicName} -->`;
const STORY_RECORD = /<!-- coding-flow:archived-story (\S+) ([0-9a-f]{7,64}) (\S+) -->/g;
// Where a record or a group ends: the next group or entry marker.
const NEXT_BLOCK = /\n<!-- coding-flow:archived(?:-stories)? /g;

// Every archived story as { rel, epic, dir, sha, status }, in file order. Read
// only after the archived-section marker, like the epic entries.
function archivedStories(root) {
  const text = lf(readIndex(root) || "");
  const section = text.indexOf(SECTION_MARKER);
  if (section < 0) return [];
  return [...text.slice(section).matchAll(STORY_RECORD)].map((match) => {
    const parts = match[1].split("/");
    return { rel: match[1], epic: parts[parts.length - 2], dir: parts[parts.length - 1], sha: match[2], status: match[3] };
  });
}

// The record of one archived story, as Markdown. `story` is { rel, number,
// title, status, contradicted? }; the anchor is the story directory's name.
function storyRecord({ rel, number, title, status, contradicted }, { sha, date }) {
  const dir = rel.split("/").pop();
  return [
    `<!-- coding-flow:archived-story ${rel} ${sha} ${status} -->`,
    `- <a id="${dir}"></a>**${number}** · ${inert(title)} · ${status}${contradicted ? ` (${inert(contradicted)})` : ""} · ` +
      `archived ${date} at \`${sha.slice(0, 7)}\` · restore: \`ai-flow archive restore ${rel}\` (files only: \`git checkout ${sha} -- ${rel}\`)`,
  ].join("\n");
}

// [start, end) of an epic's story group in LF text, or null.
function storyGroupBounds(text, epicName) {
  const start = text.indexOf(STORY_GROUP(epicName));
  if (start < 0) return null;
  NEXT_BLOCK.lastIndex = start + 1;
  const next = NEXT_BLOCK.exec(text);
  return { start, end: next ? next.index + 1 : text.length };
}

// The file content once `records` (Markdown, one per story) are filed under
// the epic's group, created after the archived section when missing. Pure.
function withArchivedStories(original, epicName, heading, records) {
  const body = records.join("\n");
  if (original === null) {
    return `# Epics\n\n${SECTION_HEADER}\n${STORY_GROUP(epicName)}\n${heading}\n\n${body}\n`;
  }
  const text = lf(original);
  const bounds = storyGroupBounds(text, epicName);
  let next;
  if (bounds) {
    const group = text.slice(bounds.start, bounds.end).replace(/\n*$/, "\n");
    next = `${text.slice(0, bounds.start)}${group}${body}\n${bounds.end < text.length ? "\n" : ""}${text.slice(bounds.end)}`;
  } else {
    const base = text.endsWith("\n") ? text : `${text}\n`;
    const withSection = base.includes(SECTION_MARKER) ? base : `${base}\n${SECTION_HEADER}`;
    next = `${withSection}\n${STORY_GROUP(epicName)}\n${heading}\n\n${body}\n`;
  }
  return inLineEndingsOf(original, next);
}

// { text, records }: the file without the epic's story group, and the group's
// records verbatim (marker line plus human line each), for the epic's own
// entry to carry. Pure; `text` is null when `original` is.
function withoutStoryGroup(original, epicName) {
  if (original === null) return { text: null, records: [] };
  const text = lf(original);
  const bounds = storyGroupBounds(text, epicName);
  if (!bounds) return { text: original, records: [] };
  const group = text.slice(bounds.start, bounds.end);
  const records = [];
  const lines = group.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    if (/^<!-- coding-flow:archived-story /.test(lines[i])) {
      records.push([lines[i], lines[i + 1] || ""].join("\n").trimEnd());
    }
  }
  const before = text.slice(0, bounds.start).replace(/\n+$/, "\n");
  const after = text.slice(bounds.end);
  return { text: inLineEndingsOf(original, after ? `${before}\n${after}` : before), records };
}

// The file content without one story's record (`ai-flow archive restore`),
// or null when its epic's group does not hold it (never recorded, or absorbed
// by the epic's own archive entry). A group left empty goes, then an archived
// section left empty that this group had opened: the file reads as it did
// before the story was archived. Pure.
function withoutStoryRecord(original, rel) {
  if (original === null) return null;
  const epicName = rel.split("/").slice(-2)[0];
  const text = lf(original);
  const bounds = storyGroupBounds(text, epicName);
  const marker = `<!-- coding-flow:archived-story ${rel} `;
  const at = bounds ? text.lastIndexOf(marker, bounds.end - 1) : -1;
  if (!bounds || at < bounds.start) return null;
  const markerEnd = text.indexOf("\n", at);
  const humanEnd = markerEnd < 0 ? -1 : text.indexOf("\n", markerEnd + 1);
  let next = text.slice(0, at) + (humanEnd < 0 ? "" : text.slice(humanEnd + 1));
  const group = storyGroupBounds(next, epicName);
  if (!/<!-- coding-flow:archived-story /.test(next.slice(group.start, group.end))) {
    next = lf(withoutStoryGroup(next, epicName).text);
  }
  const section = next.indexOf(SECTION_MARKER);
  const emptySection = `\n${SECTION_HEADER}`;
  if (section >= 0 && !/<!-- coding-flow:archived(?:-stories)? /.test(next.slice(section)) && next.endsWith(emptySection)) {
    next = next.slice(0, -emptySection.length);
  }
  return inLineEndingsOf(original, next);
}

// The live section (story 17-02): every epic on disk and every story's written
// `## Status:`, regenerated whole between the two markers. Written status, not
// proof status: a proof goes stale on every commit, a written status only when
// someone edits the story, so the file stays quiet and `doctor` can call it
// current. `epics` is handed in by the layer: [{ name, title, stories: [{
// number, title, status }] }], in the order to print.
const LIVE_START = "<!-- coding-flow:index:start -->";
const LIVE_END = "<!-- coding-flow:index:end -->";

function renderLiveSection(epics) {
  const lines = [
    LIVE_START,
    "## Live epics",
    "",
    "Generated by `ai-flow archive --refresh`; edits between these markers are replaced.",
    "Each story shows the status written in its file (`## Status:`, `—` when none);",
    "the proof-derived state comes from `ai-flow status`.",
    "",
  ];
  if (epics.length === 0) lines.push("No epic directory on disk.", "");
  for (const epic of epics) {
    const { number } = parseEpicName(epic.name);
    lines.push(`### ${number ? `Epic ${number}` : epic.name} — ${inert(epic.title)} (\`epics/${epic.name}/\`)`, "");
    if (epic.stories.length === 0 && !epic.archived) lines.push("- no story yet");
    for (const story of epic.stories) lines.push(`- ${story.number} · ${inert(story.title)} · ${story.status || "—"}`);
    if (epic.archived) lines.push(`- ${epic.archived} archived (see "${inert(epic.name)}" under Archived epics)`);
    lines.push("");
  }
  lines.push(LIVE_END);
  return lines.join("\n");
}

// { start, end } offsets of the live section (end past LIVE_END), null when
// absent, { broken } when one marker is missing, repeated or out of order.
function liveSectionBounds(text) {
  const start = text.indexOf(LIVE_START);
  const end = text.indexOf(LIVE_END);
  if (start < 0 && end < 0) return null;
  const repeated = text.indexOf(LIVE_START, start + 1) >= 0 || text.indexOf(LIVE_END, end + 1) >= 0;
  if (start < 0 || end < 0 || end < start || repeated) return { broken: true };
  return { start, end: end + LIVE_END.length };
}

// Whether a marker is there but the pair is unusable.
function liveSectionBroken(text) {
  const bounds = text === null ? null : liveSectionBounds(lf(text));
  return Boolean(bounds && bounds.broken);
}

// The current live section as written, or null.
function liveSectionOf(text) {
  const normal = text === null ? null : lf(text);
  const bounds = normal === null ? null : liveSectionBounds(normal);
  return bounds && !bounds.broken ? normal.slice(bounds.start, bounds.end) : null;
}

// The file content with `section` as its live section. Text outside the
// markers is kept byte for byte; without markers the section goes above the
// archived section, or at the end. Pure; throws on broken markers.
function withLiveSection(original, section) {
  if (original === null) return `# Epics\n\n${section}\n`;
  return inLineEndingsOf(original, splice(lf(original), section));
}

function splice(existing, section) {
  const bounds = liveSectionBounds(existing);
  if (bounds && bounds.broken) {
    throw new Error(`${INDEX_FILE} has a broken live section: ${LIVE_START} and ${LIVE_END} must each appear once, in that order — fix the markers by hand`);
  }
  if (bounds) return existing.slice(0, bounds.start) + section + existing.slice(bounds.end);

  const archived = existing.indexOf(SECTION_HEADER.split("\n")[0] + "\n\n" + SECTION_MARKER);
  if (archived >= 0) return `${existing.slice(0, archived)}${section}\n\n${existing.slice(archived)}`;
  const base = existing.endsWith("\n") ? existing : `${existing}\n`;
  return `${base}\n${section}\n`;
}

module.exports = {
  INDEX_FILE,
  LIVE_START,
  LIVE_END,
  indexPath,
  indexKind,
  readIndex,
  archivedEpics,
  withArchivedEntry,
  parseEpicName,
  sameEpic,
  isArchived,
  archivedStories,
  storyRecord,
  withArchivedStories,
  withoutStoryGroup,
  withoutStoryRecord,
  renderLiveSection,
  liveSectionOf,
  liveSectionBroken,
  inert,
  withLiveSection,
};
