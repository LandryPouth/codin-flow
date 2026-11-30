"use strict";

// The source reading behind `ai-flow scan` (story 29-01): which parts of a
// JS/TS line are code, the imports a line makes, and whether an import resolves
// — relative to a file, or to a package the project declares or installed.
// Heuristic on purpose: a small lexer, no parser (zero runtime dependencies).

const fs = require("fs");
const path = require("path");
const { builtinModules } = require("module");

// --- which characters are code ----------------------------------------------

// Characters after which a `/` starts a regex literal rather than a division.
const REGEX_BEFORE = new Set(["", "(", ",", "=", ":", "[", "!", "&", "|", "?", "{", "}", ";", "+", "-", "*", "%", "<", ">", "~", "^"]);
const REGEX_AFTER_WORD = /\b(?:return|typeof|instanceof|in|of|new|delete|void|throw|case|do|else|yield|await)$/;

// Each line of `source` with the inside of every string, template literal,
// comment and regex literal blanked to spaces. Delimiters stay, and every
// character keeps its column, so a match on the masked line points into the
// original one. A line inside a multi-line template literal is all blanks: the
// `import x from "y"` a test writes into a fixture is text, not an import.
function maskSource(source) {
  // `last`: the last non-blank code character; `tail`: the last few code
  // characters, for the keyword before a `/`.
  const s = { mode: "code", quote: "", line: [], last: "", tail: "", stack: [], out: [] };
  const push = (ch, keep) => {
    s.line.push(keep ? ch : " ");
    if (keep && s.mode === "code") {
      if (!/\s/.test(ch)) s.last = ch;
      s.tail = s.tail.length >= 16 ? s.tail.slice(1) + ch : s.tail + ch;
    }
  };

  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    const next = source[i + 1];

    if (ch === "\n") {
      s.out.push(s.line.join("").replace(/\r$/, ""));
      s.line = [];
      if (s.mode === "line" || s.mode === "string" || s.mode === "regex") s.mode = "code";
    } else if (s.mode === "line") {
      push(ch, false);
    } else if (s.mode === "block") {
      if (ch === "*" && next === "/") { push(" ", false); push(" ", false); i += 1; s.mode = "code"; } else push(ch, false);
    } else if (s.mode === "code") {
      i = maskCode({ s, source, i, ch, next, push });
    } else {
      i = maskLiteral({ s, source, i, ch, next, push });
    }
  }

  s.out.push(s.line.join("").replace(/\r$/, ""));
  return s.out;
}

// One character of code; returns the index the caller continues from.
function maskCode({ s, i, ch, next, push }) {
  const open = (mode, quote) => { push(ch, true); s.mode = mode; s.quote = quote; };

  if (ch === "/" && next === "/") { s.mode = "line"; push(ch, false); }
  else if (ch === "/" && next === "*") { s.mode = "block"; push(ch, false); }
  else if (ch === "'" || ch === '"') open("string", ch);
  else if (ch === "`") open("template", "`");
  else if (ch === "/" && (REGEX_BEFORE.has(s.last) || REGEX_AFTER_WORD.test(s.tail.trimEnd()))) open("regex", "/");
  else if (ch === "}" && s.stack.length > 0 && s.stack[s.stack.length - 1] === 0) { s.stack.pop(); push(ch, true); s.mode = "template"; s.quote = "`"; }
  else {
    if (s.stack.length > 0 && ch === "{") s.stack[s.stack.length - 1] += 1;
    if (s.stack.length > 0 && ch === "}") s.stack[s.stack.length - 1] -= 1;
    push(ch, true);
  }
  return i;
}

// One character inside a string, template or regex literal; returns the index
// the caller continues from.
function maskLiteral({ s, source, i, ch, next, push }) {
  if (ch === "\\") {
    push(" ", false);
    if (next !== undefined && next !== "\n") { push(" ", false); return i + 1; }
    return i;
  }
  if (s.mode === "template" && ch === "$" && next === "{") { push(ch, true); push(next, true); s.stack.push(0); s.mode = "code"; return i + 1; }
  if (s.mode === "regex" && ch === "[") {
    let j = i;
    while (j < source.length && source[j] !== "]" && source[j] !== "\n") {
      const step = source[j] === "\\" ? 2 : 1;
      for (let k = 0; k < step && j + k < source.length; k += 1) push(" ", false);
      j += step;
    }
    return j - 1;
  }
  if (ch === s.quote) { push(ch, true); s.mode = "code"; return i; }
  push(ch, false);
  return i;
}

// --- the imports a line makes -------------------------------------------------

const STATEMENT = /^\s*(?:import|export)\b[^;]*?\bfrom\s*(["'])/;
const SIDE_EFFECT = /^\s*import\s*(["'])/;
const CLOSING_FROM = /^\s*\}[^;]*?\bfrom\s*(["'])/;
const CALL = /(?<![\w.$])(?:require|import)\s*\(\s*(["'])/g;

// The specifier that starts at `open` (the opening quote) in the original line.
function specifierAt(original, open) {
  const quoteChar = original[open];
  const close = original.indexOf(quoteChar, open + 1);
  return close === -1 ? null : original.slice(open + 1, close);
}

// The imports on one line: `{ spec, typeOnly }`. Matched on the masked line, so
// a specifier inside a string, comment or template literal is not an import.
function importsOnLine(original, masked) {
  const found = [];
  const typeOnly = /^\s*(?:import|export)\s+type\b/.test(masked);

  for (const re of [STATEMENT, SIDE_EFFECT, CLOSING_FROM]) {
    const match = re.exec(masked);
    if (match) {
      const spec = specifierAt(original, match.index + match[0].length - 1);
      if (spec !== null) found.push(re === CLOSING_FROM ? { spec, typeOnly, closing: true } : { spec, typeOnly });
      break;
    }
  }

  CALL.lastIndex = 0;
  let match;
  while ((match = CALL.exec(masked))) {
    const spec = specifierAt(original, match.index + match[0].length - 1);
    if (spec !== null) found.push({ spec, typeOnly: false });
  }

  return found;
}

// The 1-based line where the multi-line `import {`/`export {` statement that
// closes on `lineNumber` (`} from "x"`) begins, read on the masked lines; null
// when no such opening is found before the previous statement ends.
const STATEMENT_OPEN = /^\s*(?:import|export)\b/;
function statementStart(maskedLines, lineNumber) {
  for (let index = lineNumber - 2; index >= 0 && index >= lineNumber - 1 - 500; index -= 1) {
    const text = maskedLines[index];
    if (text === undefined) return null;
    if (STATEMENT_OPEN.test(text)) return index + 1;
    if (text.includes(";")) return null;
  }
  return null;
}

// --- does an import resolve -----------------------------------------------------

const RESOLVE_EXT = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".json", ".vue", ".svelte"];
const JS_TO_TS = { ".js": [".ts", ".tsx"], ".jsx": [".tsx"], ".mjs": [".mts"], ".cjs": [".cts"] };
const BUILTINS = new Set(builtinModules);
// npm's own rule for a package name, case-insensitive for the legacy ones: an
// alias such as `@/lib`, `~/x` or `#internal` can never be a package.
const PACKAGE_NAME = /^(?:@[a-z0-9][\w.~-]*\/)?[a-z0-9][\w.~-]*$/i;

const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, "utf8").replace(/^﻿/, "")); } catch { return null; } };

function relativeResolves(fileAbs, spec) {
  const clean = spec.replace(/[?#].*$/, "");
  const target = path.resolve(path.dirname(fileAbs), clean);
  const ext = path.extname(target);
  const candidates = [target, ...RESOLVE_EXT.map((e) => target + e), ...RESOLVE_EXT.map((e) => path.join(target, `index${e}`))];

  for (const swap of JS_TO_TS[ext] || []) candidates.push(target.slice(0, -ext.length) + swap);
  return candidates.some(isFile) || (isDir(target) && isFile(path.join(target, "package.json")));
}

// tsconfig allows comments and trailing commas: strip them outside strings only
// (`"@/*"` in a paths key is not the start of a comment).
function readJsonc(file) {
  let src;
  try { src = fs.readFileSync(file, "utf8").replace(/^﻿/, ""); } catch { return null; }
  let out = "";
  for (let i = 0; i < src.length; i += 1) {
    const c = src[i];
    if (c === '"') {
      let j = i + 1;
      while (j < src.length && src[j] !== '"') j += src[j] === "\\" ? 2 : 1;
      out += src.slice(i, j + 1);
      i = j;
    } else if (c === "/" && src[i + 1] === "/") {
      while (i < src.length && src[i] !== "\n") i += 1;
      out += "\n";
    } else if (c === "/" && src[i + 1] === "*") {
      const end = src.indexOf("*/", i + 2);
      if (end === -1) break;
      i = end + 1;
    } else out += c;
  }
  try { return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1")); } catch { return null; }
}

// The nearest of `names` from the file's directory up to the root.
function nearest(root, fileAbs, names) {
  let dir = path.dirname(fileAbs);
  for (;;) {
    for (const name of names) if (isFile(path.join(dir, name))) return path.join(dir, name);
    if (dir === root || dir === path.dirname(dir) || !dir.startsWith(root)) return null;
    dir = path.dirname(dir);
  }
}

// The specifier prefixes a tsconfig makes importable: its `paths` keys and the
// top-level entries of its `baseUrl`, following relative `extends`.
function aliasesOf(tsconfig) {
  const aliases = [];
  const seen = new Set();
  const walk = (file) => {
    if (!file || seen.has(file)) return;
    seen.add(file);
    const cfg = readJsonc(file);
    if (!cfg || typeof cfg !== "object") return;
    const options = cfg.compilerOptions || {};
    for (const key of Object.keys(options.paths || {})) aliases.push(key.endsWith("*") ? { prefix: key.slice(0, -1) } : { exact: key });
    if (typeof options.baseUrl === "string") {
      let entries = [];
      try { entries = fs.readdirSync(path.resolve(path.dirname(file), options.baseUrl)); } catch { entries = []; }
      for (const entry of entries) aliases.push({ exact: entry.replace(/\.[cm]?[jt]sx?$/, ""), dir: true });
    }
    for (const parent of [].concat(cfg.extends || [])) {
      if (typeof parent === "string" && parent.startsWith(".")) {
        const resolved = path.resolve(path.dirname(file), parent);
        walk(resolved.endsWith(".json") ? resolved : `${resolved}.json`);
      }
    }
  };
  walk(tsconfig);
  return aliases;
}

function matchesAlias(spec, alias) {
  if (alias.prefix !== undefined) return alias.prefix !== "" && spec.startsWith(alias.prefix);
  return spec === alias.exact || (alias.dir && spec.startsWith(`${alias.exact}/`));
}

function packageNameOf(spec) {
  return spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0];
}

const DEP_KEYS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];

// The resolver of one scan: caches per tsconfig and package.json, and the
// workspace's package names (`listPackageJsons` gives the tracked ones).
function createResolver(root, listPackageJsons) {
  const aliasCache = new Map();
  const depsCache = new Map();
  let workspace = null;

  const declared = (fileAbs) => {
    const pkgPath = nearest(root, fileAbs, ["package.json"]);
    const key = pkgPath || "";
    if (!depsCache.has(key)) {
      const names = new Set();
      for (const p of [pkgPath, path.join(root, "package.json")]) {
        const pkg = p && readJson(p);
        if (!pkg) continue;
        if (typeof pkg.name === "string") names.add(pkg.name);
        for (const k of DEP_KEYS) for (const dep of Object.keys(pkg[k] || {})) names.add(dep);
      }
      depsCache.set(key, names);
    }
    return depsCache.get(key);
  };
  const workspaceNames = () => {
    if (!workspace) {
      workspace = new Set();
      for (const rel of listPackageJsons()) {
        const pkg = readJson(path.join(root, rel));
        if (pkg && typeof pkg.name === "string") workspace.add(pkg.name);
      }
    }
    return workspace;
  };
  const aliases = (fileAbs) => {
    const tsconfig = nearest(root, fileAbs, ["tsconfig.json", "jsconfig.json"]);
    if (!tsconfig) return [];
    if (!aliasCache.has(tsconfig)) aliasCache.set(tsconfig, aliasesOf(tsconfig));
    return aliasCache.get(tsconfig);
  };
  const installed = (fileAbs, name) => {
    let dir = path.dirname(fileAbs);
    for (;;) {
      if (fs.existsSync(path.join(dir, "node_modules", name))) return true;
      if (dir === root || dir === path.dirname(dir) || !dir.startsWith(root)) return false;
      dir = path.dirname(dir);
    }
  };

  // The import's verdict: null when it resolves (or cannot be judged), else
  // `{ rule, name }`.
  return function judge(fileAbs, { spec, typeOnly }) {
    if (spec.startsWith(".")) return relativeResolves(fileAbs, spec) ? null : { rule: "import.broken_relative_path" };
    if (spec.startsWith("/") || spec.includes(":")) return null;
    if (BUILTINS.has(spec) || BUILTINS.has(spec.split("/")[0])) return null;
    const name = packageNameOf(spec);
    if (!PACKAGE_NAME.test(name)) return null;
    if (aliases(fileAbs).some((alias) => matchesAlias(spec, alias))) return null;
    const typesName = `@types/${name.replace(/^@/, "").replace("/", "__")}`;
    const deps = declared(fileAbs);
    // `@types/<name>` clears `import type`, and any import in a TypeScript file:
    // `import { Request } from "express"` used as a type only is erased at
    // compile time (measured on bethl: 4 such imports, all false positives).
    const typed = typeOnly || /\.[cm]?tsx?$/.test(fileAbs);
    if (deps.has(name) || workspaceNames().has(name) || (typed && deps.has(typesName))) return null;
    if (installed(fileAbs, name) || installed(fileAbs, typesName)) return null;
    return { rule: "import.phantom_dependency", name };
  };
}

module.exports = { maskSource, importsOnLine, statementStart, createResolver, readJsonc };
