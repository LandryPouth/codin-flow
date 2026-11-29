"use strict";

// What may leave a project for the vault (story 21-02). An allowlist, not a
// blocklist: a field nobody declared here is dropped, and a declared field whose
// value does not have its declared shape is dropped too. What is kept then
// passes the project's own secret detector (security-policy.js, the guard's):
// one hit refuses the whole export and names the field. Nothing here reads a
// file; the secret patterns and the user's identity are handed in.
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
// An absolute path anywhere in a text: `/x/y`, `C:\x`, `C:/x`, `~/x`, `\\host\x`.
const ABSOLUTE_IN_TEXT = /(^|[\s"'(=:])(\/[^\s/]+\/|[A-Za-z]:[\\/]|~\/|\\\\)/;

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

function cleanText(value, max, identity) {
  if (typeof value !== "string" || !value.trim() || value.length > max) return undefined;
  if (/[\u0000-\u001f\u007f]/.test(value) || ABSOLUTE_IN_TEXT.test(value)) return undefined;
  const lower = value.toLowerCase();
  return identity.some((word) => lower.includes(String(word).toLowerCase())) ? undefined : value.trim();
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
function cleanValue(shape, value, identity) {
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
      return cleanText(value, 160, identity);
    case "titles":
      return cleanList(value, (item) => cleanText(item, 120, identity));
    case "categories":
      return cleanList(value, (item) => cleanValue("category", item, identity));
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

// The first kept field the secret detector fires on, as { field, pattern }.
function secretIn(kept, patterns) {
  for (const [field, value] of Object.entries(kept)) {
    const texts = Array.isArray(value) ? value : typeof value === "object" ? Object.keys(value) : [value];
    for (const text of texts) {
      const hit = findSecretsInContent(String(text), patterns, { first: true })[0];
      if (hit) return { field, pattern: hit.name };
    }
  }
  return null;
}

// `{ value, dropped, refused }`: `value` holds only declared fields with their
// declared shape; `dropped` names every field left out; `refused` is set (and
// `value` null) when the secret detector fired on a kept field.
function sanitizePayload(payload, { patterns = getSecretPatterns(null), identity = identityOf() } = {}) {
  const kept = {};
  const dropped = [];

  for (const [field, value] of Object.entries(payload || {})) {
    const clean = FIELDS[field] ? cleanValue(FIELDS[field], value, identity) : undefined;
    if (clean === undefined) dropped.push(field);
    else kept[field] = clean;
  }

  const refused = secretIn(kept, patterns);
  return refused ? { value: null, dropped, refused } : { value: kept, dropped, refused: null };
}

module.exports = { sanitizePayload, FIELDS };
