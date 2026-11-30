"use strict";

// Story 31-03: an open promise is split before code. On the 2026-11 run, the
// five stories that took 6 to 8 review rounds (19-05, 19-08, 29-03, 29-04,
// 26-06) each promised something about an open input space — any shell
// command, any test file, any reformat — and passed only once re-scoped to a
// bounded, monotonic claim: "never weaker than <base>, on a recorded corpus".
//
// This is a HEURISTIC over words, and it says so: a quantifier (`any`,
// `every`, `never`, `no`, `aucun`…) next to a class noun (`command`, `file`,
// `test`…) in a requirement or an acceptance criterion of a STRICT story,
// when the story names neither a corpus nor a base. It never blocks: `doctor`
// warns (design-decisions entry 9). Pure: text, settings and paths in,
// findings out — the caller reads the files.

const { scanMarkdown, headingMatches } = require("./todo");
const { defaultOf } = require("./rules-registry");
const { matchesPattern } = require("./util");

// Sections the promise is read in; French headings too.
const PROMISE_SECTIONS = ["Requirements", "Acceptance Criteria", "Exigences", "Critères d'acceptation", "Critères d’acceptation"];
// Where the class noun may sit, in content words (articles and prepositions
// are not counted): up to 3 after the quantifier ("any shell command", "never
// touch files", "every segment of a compound command") or right before it
// ("a reformat never…"). Calibrated on the run's history (story 31-03).
const AFTER = 3;
const BEFORE = 1;
const STOPWORDS = new Set(["a", "an", "the", "of", "to", "in", "on", "by", "for", "that", "its", "their", "de", "du", "des", "la", "le", "les", "l", "d", "un", "une", "à", "en"]);
const WORD = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu;
const MODES = /\b(?:Execution\s+)?mode\**\s*:\s*\**\s*(QUICK|FAST|STANDARD|STRICT)\b/i;
const PATH_LIKE = /^[\w.@-]+(?:\/[\w.@*-]+)+$|^[\w-]+\.[a-z]{1,5}$/i;
const SHA = "[0-9a-f]{7,40}";

function strings(value) {
  return Array.isArray(value) && value.length > 0 && value.every((entry) => typeof entry === "string" && entry.trim())
    ? value.map((entry) => entry.trim())
    : null;
}

// `plan.openPromisePatterns.{quantifiers,classes,bounds}` in config.json; a
// value that is not a list of non-empty strings reads as the default.
function openPromiseSettings(config) {
  const plan = config && typeof config.plan === "object" && config.plan ? config.plan : null;
  const patterns = plan && typeof plan.openPromisePatterns === "object" && plan.openPromisePatterns ? plan.openPromisePatterns : null;
  const read = (key) => (patterns && strings(patterns[key])) || defaultOf(`plan.openPromisePatterns.${key}`);
  return { quantifiers: read("quantifiers"), classes: read("classes"), bounds: read("bounds") };
}

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// A bound phrase as a regex: whitespace is any whitespace, `<sha>` is a short
// or full commit id, and a phrase that starts or ends on a letter is a whole
// word there.
function boundPattern(phrase) {
  const body = phrase
    .split(/(<sha>)/i)
    .map((part) => (/^<sha>$/i.test(part) ? SHA : escape(part).replace(/\s+/g, "\\s+")))
    .join("");
  const start = /^[\p{L}\p{N}]/u.test(phrase) ? "(?<![\\p{L}\\p{N}])" : "";
  const end = /[\p{L}\p{N}>]$/u.test(phrase) ? "(?![\\p{L}\\p{N}])" : "";
  return new RegExp(`${start}${body}${end}`, "iu");
}

// The first bound the story names, in text order, or null. Read on the whole
// text, code spans included: a corpus is often a path (`test/fixtures/x.json`).
function namedBound(text, settings) {
  const matches = settings.bounds.map((phrase) => text.match(boundPattern(phrase))).filter(Boolean);
  if (matches.length === 0) return null;
  return matches.sort((a, b) => a.index - b.index)[0][0].replace(/\s+/g, " ");
}

// Code spans and quoted examples are not read: each becomes one neutral word,
// so it still counts in the distance but never matches.
function withoutExamples(text) {
  return text
    .replace(/(`+)[^`][\s\S]*?\1/g, " … ")
    .replace(/"[^"\n]*"|“[^”\n]*”|«[^»\n]*»/g, " … ");
}

const lower = (word) => word.toLocaleLowerCase("en");

function isClassNoun(word, classes) {
  const w = lower(word);
  return classes.some((noun) => {
    const n = lower(noun);
    return w === n || w === `${n}s` || w === `${n}es` || w === `${n}x`;
  });
}

// The first quantifier next to a class noun in one clause, or null.
function promiseIn(clause, settings) {
  const quantifiers = new Set(settings.quantifiers.map(lower));
  const words = (clause.match(WORD) || []).filter((word) => quantifiers.has(lower(word)) || !STOPWORDS.has(lower(word)));

  for (let i = 0; i < words.length; i += 1) {
    if (!quantifiers.has(lower(words[i]))) continue;
    for (let j = Math.max(0, i - BEFORE); j <= Math.min(words.length - 1, i + AFTER); j += 1) {
      if (j !== i && isClassNoun(words[j], settings.classes)) return { quantifier: lower(words[i]), noun: lower(words[j]) };
    }
  }
  return null;
}

// Every requirement or criterion of a story file that quantifies over an open
// input class: `{ line, text, quantifier, noun }`, in file order.
function openPromises(markdown, settings) {
  const out = [];
  for (const block of scanMarkdown(markdown).blocks) {
    if (!block.headings.some((heading) => PROMISE_SECTIONS.some((name) => headingMatches(heading.text, name)))) continue;
    // Nested items are blocks of their own: read a parent without them.
    const clauses = withoutExamples(block.text).split(/[.;:!?](?=\s|$)|[—–()]/);
    const found = clauses.map((clause) => promiseIn(clause, settings)).find(Boolean);
    if (found) out.push({ line: block.line, text: block.text, ...found });
  }
  return out;
}

// The backticked paths a story names that would make its diff high risk.
function highRiskFilesNamed(text, harness) {
  const named = [...text.matchAll(/`([^`\s]+)`/g)].map((match) => match[1].replace(/[:#].*$/, "")).filter((span) => PATH_LIKE.test(span));
  const behaviour = named.filter((file) => !(harness.nonBehaviorGlobs || []).some((glob) => matchesPattern(file, glob)));
  return [...new Set(behaviour.filter((file) => (harness.highRiskPaths || []).some((glob) => matchesPattern(file, glob))))];
}

// Whether the story is STRICT for this signal, and why: the plan or the epic
// index says so, or the files it plans to change are high-risk paths (risk
// comes from the diff, and verify will score that diff high).
function strictReason({ text, indexLine, harness }) {
  const written = text.match(MODES);
  if (written && written[1].toUpperCase() === "STRICT") return "its plan says STRICT";
  if (indexLine && /\bSTRICT\b/.test(indexLine)) return "the epic index says STRICT";
  const risky = highRiskFilesNamed(text, harness);
  if (risky.length > 0) return `it names \`${risky[0]}\`, a high-risk path, so its diff will run STRICT`;
  return null;
}

// The open promises of one story: `{ strict, bound, promises }`. `files` are
// the story's Markdown files (spec, plan, or the single story.md); a story
// that is not STRICT, or that names a corpus or a base, has none.
function storyOpenPromises({ files, indexLine = "", harness = {}, settings }) {
  const text = files.join("\n\n");
  const strict = strictReason({ text, indexLine, harness });
  if (!strict) return { strict: null, bound: null, promises: [] };
  const bound = namedBound(text, settings);
  if (bound) return { strict, bound, promises: [] };
  return { strict, bound: null, promises: files.flatMap((content, index) => openPromises(content, settings).map((promise) => ({ ...promise, file: index }))) };
}

const QUOTE_LIMIT = 160;

// The warning's text: the criterion quoted, and the two shapes that ended
// these stories on the run.
function openPromiseAdvice(promise, strict) {
  const quoted = promise.text.length > QUOTE_LIMIT ? `${promise.text.slice(0, QUOTE_LIMIT - 1)}…` : promise.text;
  return (
    `heuristic: a STRICT story (${strict}) promises over an open input space ("${promise.quantifier}" … "${promise.noun}") ` +
    `and names no corpus or base: "${quoted}" — before code, either bound it ("never weaker than <base> on <corpus>", ` +
    "a fixture file or a list of real inputs) or split it (a bounded first story, then a follow-up)"
  );
}

module.exports = { openPromiseSettings, openPromises, namedBound, strictReason, storyOpenPromises, openPromiseAdvice };
