"use strict";

// What may leave a project for the vault (story 21-02). An allowlist, not a
// blocklist: a field nobody declared here is dropped, and a declared field whose
// value does not have its declared shape is dropped too, and so is one naming
// the user or the host anywhere in it. Every declared field, before it is
// shaped, passes the secret detector (security-policy.js, the guard's, plus a
// URL-credential pattern of its own): one hit refuses the whole export and
// names the field. Nothing here reads a file; the secret patterns and the
// user's identity are handed in.
//
// Never allowed through: source, command output, transcript text, env values,
// absolute paths, hostnames, usernames.

const os = require("os");

const { findSecretsInContent, getSecretPatterns } = require("./security-policy");

const CATEGORY = /^[A-Za-z][A-Za-z0-9_.-]{0,39}$/;
const SLUG = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/;
const DATE = /^\d{4}-\d{2}-\d{2}(T[0-9:.]+Z)?$/;
const MONTH = /^\d{4}-\d{2}$/;
const REPO_PATH = /^[\w@+-][\w.@+-]*(\/[\w.@+-]+)*$/;
// An absolute path anywhere in a text: `/x/y`, `/etc`, `C:\x`, `C:/x`, `~/x`,
// `~bob/x`, after the start or any character that is not a letter, a digit or
// `_` (a space, a quote, a backtick, a bracket, a `*`…). So `a/b` is kept, and
// so is no path: a title naming a slash command (`run /flow-run`) is dropped.
const ABSOLUTE_IN_TEXT = /(^|[^A-Za-z0-9_])(\/[^\s]|[A-Za-z]:[\\/]|~[\w.-]*\/)/;
// What else a title never carries: a backslash (`Users\bob\file`, `\\host`), a
// URL (`file:///x`, `postgres://…`), credentials (`user:pass@`), an Obsidian
// link or embed (`[[x]]`, `![[x]]`), and a line or paragraph separator or a
// bidirectional control (U+0085, U+2028, U+2029, U+200E/F, U+202A–E, U+2066–9).
const NEVER_IN_TEXT = /\\|[A-Za-z][A-Za-z0-9+.-]*:\/\/|[^\s:/@]+:[^\s/@]*@|\[\[|\]\]|[\u0085\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069]/;
// Credentials written into a URL (`scheme://user:secret@host`): not one of the
// guard's patterns, so the vault adds it to whatever the project declares.
const URL_CREDENTIALS = { name: "URL credentials", regex: /[A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/, precision: "exact" };

// Every field a vault payload may carry, and the shape its value must have.
const FIELDS = {
  kind: "category",
  source: "category",
  date: "date",
  month: "month",
  project: "slug",
  epic: "slug",
  story: "slug",
  title: "title",
  mode: "category",
  rounds: "count",
  verdicts: "categories",
  findings: "findings",
  pr: "count",
  proof: "category",
  durationMin: "count",
  files: "repoPaths",
  findingTitles: "titles",
  metrics: "metrics",
};

function identityOf() {
  const words = [];
  try {
    words.push(os.userInfo().username);
  } catch {
    // no user database entry: nothing to hide
  }
  words.push(os.hostname());
  return words.filter((word) => typeof word === "string" && word.length >= 3).map((word) => word.toLowerCase());
}

function cleanText(value, max) {
  if (typeof value !== "string" || !value.trim() || value.length > max) return undefined;
  if (/[\u0000-\u001f\u007f]/.test(value) || ABSOLUTE_IN_TEXT.test(value) || NEVER_IN_TEXT.test(value)) return undefined;
  return value.trim();
}

// Every string a cleaned value holds: itself, its items, a record's keys.
function stringsOf(value) {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(stringsOf);
  if (value && typeof value === "object") return Object.keys(value);
  return [];
}

// A whole word only: `root` names someone in `story-07-root-cause` and in
// `node_ms`, not in `uprooted`. Any character that is not a letter or a digit
// (`-`, `_`, `.`, `/`, a space) bounds a word.
function wordPattern(word) {
  const literal = String(word).toLowerCase().replace(/[.*+?^$()|[\]{}\\]/g, "\\$&");
  return new RegExp(`(^|[^a-z0-9])${literal}([^a-z0-9]|$)`);
}

function namesSomeone(value, identity) {
  const words = identity.map(wordPattern);
  return stringsOf(value).some((text) => words.some((word) => word.test(text.toLowerCase())));
}

function isCount(value) {
  return Number.isInteger(value) && value >= 0 && value < 1e9;
}

function cleanList(value, clean) {
  if (!Array.isArray(value)) return undefined;
  // An item without the shape is dropped alone; the list goes when none is left.
  const kept = value.map(clean).filter((item) => item !== undefined);
  return kept.length > 0 ? kept : undefined;
}

// The value with the declared shape, or undefined (the field is dropped).
function cleanValue(shape, value) {
  switch (shape) {
    case "category":
      return typeof value === "string" && CATEGORY.test(value) ? value : undefined;
    case "slug":
      return typeof value === "string" && SLUG.test(value) ? value : undefined;
    case "date":
      return typeof value === "string" && DATE.test(value) ? value : undefined;
    case "month":
      return typeof value === "string" && MONTH.test(value) ? value : undefined;
    case "count":
      return isCount(value) ? value : undefined;
    case "title":
      return cleanText(value, 160);
    case "titles":
      return cleanList(value, (item) => cleanText(item, 120));
    case "categories":
      return cleanList(value, (item) => cleanValue("category", item));
    case "repoPaths":
      return cleanList(value, (item) => (typeof item === "string" && REPO_PATH.test(item) && !item.split("/").includes("..") ? item : undefined));
    case "findings":
      return cleanRecord(value, (key, count) => /^p[0-3]$/.test(key) && isCount(count));
    case "metrics":
      return cleanRecord(value, (key, number) => CATEGORY.test(key) && Number.isFinite(number));
    default:
      return undefined;
  }
}

function cleanRecord(value, keep) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const kept = Object.fromEntries(Object.entries(value).filter(([key, item]) => keep(key, item)));
  return Object.keys(kept).length > 0 ? kept : undefined;
}

// The first declared field the secret detector fires on, as { field, pattern }.
// Read before the shapes drop anything: a declared field holding a secret means
// its source leaks, and the export is refused rather than quietly trimmed.
function secretIn(payload, patterns) {
  for (const [field, value] of Object.entries(payload)) {
    if (!FIELDS[field]) continue;
    const texts = value && typeof value === "object" && !Array.isArray(value) ? [...Object.keys(value), ...Object.values(value)] : [].concat(value);
    for (const text of texts) {
      const hit = findSecretsInContent(String(text), patterns, { first: true })[0];
      if (hit) return { field, pattern: hit.name };
    }
  }
  return null;
}

// `{ value, dropped, refused }`: `value` holds only declared fields with their
// declared shape, none naming the user or host; `dropped` names every field
// left out; `refused` is set (and `value` null) when the secret detector fired
// on a declared field.
function sanitizePayload(payload, { patterns = getSecretPatterns(null), identity = identityOf() } = {}) {
  const kept = {};
  const dropped = [];

  for (const [field, value] of Object.entries(payload || {})) {
    const clean = FIELDS[field] ? cleanValue(FIELDS[field], value) : undefined;
    if (clean === undefined || namesSomeone(clean, identity)) dropped.push(field);
    else kept[field] = clean;
  }

  const refused = secretIn(payload || {}, [...patterns, URL_CREDENTIALS]);
  return refused ? { value: null, dropped, refused } : { value: kept, dropped, refused: null };
}

module.exports = { sanitizePayload, identityOf, FIELDS };
