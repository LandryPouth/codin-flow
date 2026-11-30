"use strict";

// Project configuration: .coding-flow/config.json. This file records the
// decisions made at install time (storage backend, branch policy) so that every
// command reads the same source. JSON and not YAML: the project stays
// zero-dependency (parsing YAML would require a lib).

const fs = require("fs");
const path = require("path");

const { readJson, writeJson } = require("./util");
const { defaultOf } = require("./rules-registry");

// Known storage backends. "local" = epics/stories as versioned files (default).
// "github" = GitHub issues/sub-issues (seam in place, see storage/github.js —
// implementation deferred until a real need exists).
const STORAGE_BACKENDS = ["local", "github"];

// Where this project's skills come from. "plugin" = the coding-flow plugin
// serves them globally (`coding-flow:flow-run`), so the project holds no copy.
// "project" = they are committed under .claude/skills (`/flow-run`), for repos
// whose users do not install the plugin. Never both: two identical skills under
// two names is the single most confusing thing this tool can do.
const SKILLS_MODES = ["plugin", "project"];

// How much of the tool this project installed. "full" lays down the workflow
// (RULES.md, docs/, epics/, skills, npm scripts); "minimal" lays down only the
// enforcement layer (.coding-flow/ + the guard hook) for a repo that wants the
// guardrails without adopting the story format. The distinction is recorded
// because every later command has to judge the project against what it CHOSE to
// install — a minimal project missing RULES.md is correct, not broken.
const INSTALL_MODES = ["full", "minimal"];

// Which agent platform this project was installed for. "unrecognized" is a
// recorded answer, not an error: nothing confirmed the host, so nothing
// platform-specific was written.
const TARGETS = ["claude", "codex", "gemini", "opencode", "antigravity", "unrecognized"];
const PLATFORM_TARGETS = TARGETS.filter((t) => t !== "unrecognized");

// Story 29-09: how a proven story reaches the base. "manual": `ship` is a step
// the user runs (and arms auto-merge only when asked). "story": closing a story
// ships its branch and arms auto-merge on that PR. "epic": `ship` auto-merges
// once every story of the epic is proven — what `autoMergeEpic: true` meant.
const SHIP_MODES = ["manual", "story", "epic"];

// The mode in force for a config read by `readConfig`. Never written back: the
// writers below spread `readConfig`, and a persisted "manual" would silently
// outrank an `autoMergeEpic: true` written later. `autoMergeEpic: true` with
// no valid `ship` key is read as "epic" (the alias).
function shipMode(config) {
  if (config && SHIP_MODES.includes(config.ship)) return config.ship;
  return config && config.autoMergeEpic === true ? "epic" : "manual";
}

function configPath(cwd) {
  return path.join(cwd, ".coding-flow", "config.json");
}

// Values come from the rules registry (story 26-06); the comments say why.
function defaultConfig() {
  return {
    version: 1,
    storage: defaultOf("storage"),
    branchPerEpic: defaultOf("branchPerEpic"),
    // Whether `ship` merges its PR on its own once every story of the epic is
    // done and the PR is conflict-free (via GitHub's own auto-merge, so it still
    // waits on required checks). Off by default: merging to the base branch is
    // an outward side effect, and existing projects should not get it for free
    // on an upgrade. `ship --auto-merge` / `--no-auto-merge` override this per run.
    autoMergeEpic: defaultOf("autoMergeEpic"),
    // Story 29-08: GitHub's auto-merge waits only on REQUIRED checks, so `init`
    // and `ship` protect the base with the CI check runs when they can (only
    // adding, never weakening). `false` leaves the repository's settings alone.
    protectBranches: defaultOf("protectBranches"),
    // "project" is the fallback on purpose: a config written before this field
    // existed described an install that DID copy the skills, and doctor must
    // keep requiring them for those projects.
    skills: defaultOf("skills"),
    // Same reasoning: a config written before this field existed came from a
    // full install, so that is what an absent value has to mean.
    install: defaultOf("install"),
    // A config written before this field existed came from the only platform
    // there was, so an absent value has to mean "claude" — an unrecognized
    // target would make every existing project look unwired.
    target: defaultOf("target"),
    // Platforms added alongside `target` by a later explicit `--target`. `target`
    // stays the first decision; these are checked and refreshed too.
    alsoTargets: defaultOf("alsoTargets"),
    // Validation commands run by `ai-flow verify`. Empty by default: the
    // command then falls back to the "## Commands" block of plan.md, then to the
    // package.json scripts. Declaring them here makes validation explicit and
    // language-independent.
    //
    // `commands` are the correctness checks (tests, typecheck). `quality` is the
    // deterministic code-quality bucket (lint, format:check, duplication like
    // jscpd). Both run through the same `verify` proof pipeline and are captured
    // verbatim — a red quality command blocks exactly like a red test. Splitting
    // them is documentation, not behavior: it says "these gate quality" without
    // inventing a second pipeline. The tool never judges quality; it executes what
    // the project declared and captures the proof. `security` (scanners such as
    // `npm audit` or `gitleaks`) is the one bucket with a third outcome: a
    // scanner that could not run is "not examined", never folded into a pass.
    validation: { commands: defaultOf("validation.commands"), quality: defaultOf("validation.quality") },
  };
}

// Reads the config, merging with the defaults and validating the known values.
// A missing or corrupt config falls back cleanly to the defaults.
// The config file as read: `unreadable` when it exists and cannot be read or
// parsed — readConfig then applies the defaults, as for an absent file.
function readConfigFile(cwd) {
  const file = configPath(cwd);
  if (!fs.existsSync(file)) return { existing: null, unreadable: false };
  try {
    return { existing: JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")), unreadable: false };
  } catch {
    return { existing: null, unreadable: true };
  }
}

// readConfig, and whether the file it read was unreadable.
function readConfigReport(cwd) {
  const { unreadable } = readConfigFile(cwd);
  return { config: readConfig(cwd), unreadable };
}

function readConfig(cwd) {
  const defaults = defaultConfig();
  const { existing } = readConfigFile(cwd);

  if (!existing || typeof existing !== "object" || Array.isArray(existing)) {
    return { ...defaults };
  }

  const storage = STORAGE_BACKENDS.includes(existing.storage) ? existing.storage : defaults.storage;
  const skills = SKILLS_MODES.includes(existing.skills) ? existing.skills : defaults.skills;
  const install = INSTALL_MODES.includes(existing.install) ? existing.install : defaults.install;
  // Absent means a pre-target install (claude); present-but-invalid means nobody
  // can say what it was, which is exactly what "unrecognized" records.
  const target =
    existing.target === undefined
      ? defaults.target
      : TARGETS.includes(existing.target)
        ? existing.target
        : "unrecognized";

  const alsoTargets = Array.isArray(existing.alsoTargets)
    ? [...new Set(existing.alsoTargets.filter((t) => PLATFORM_TARGETS.includes(t) && t !== target))]
    : defaults.alsoTargets;

  // A command is a string, or `{ command, timeoutMs }` for a per-command limit.
  // A malformed timeout is dropped (the command keeps the global/default limit);
  // a malformed entry is dropped like an empty string always was.
  const validTimeout = (value) => Number.isFinite(value) && value > 0;
  const cleanCommandList = (value) =>
    Array.isArray(value)
      ? value.flatMap((c) => {
          if (typeof c === "string") {
            return c.trim() ? [c] : [];
          }

          if (c && typeof c === "object" && typeof c.command === "string" && c.command.trim()) {
            return [validTimeout(c.timeoutMs) ? { command: c.command, timeoutMs: c.timeoutMs } : c.command];
          }

          return [];
        })
      : [];

  const validation =
    existing.validation && typeof existing.validation === "object" && !Array.isArray(existing.validation)
      ? {
          commands: cleanCommandList(existing.validation.commands),
          quality: cleanCommandList(existing.validation.quality),
          freshCommands: cleanCommandList(existing.validation.freshCommands),
          // Only when declared: `validation` is hashed into every proof's policy
          // fingerprint, and an empty key would make every existing proof stale.
          ...(cleanCommandList(existing.validation.security).length > 0
            ? { security: cleanCommandList(existing.validation.security) }
            : {}),
          // Same reason: a project that declares no fixer keeps every proof it had.
          ...(cleanCommandList(existing.validation.fix).length > 0
            ? { fix: cleanCommandList(existing.validation.fix) }
            : {}),
          ...(validTimeout(existing.validation.timeoutMs) ? { timeoutMs: existing.validation.timeoutMs } : {}),
        }
      : defaults.validation;

  return {
    ...defaults,
    ...existing,
    storage,
    skills,
    install,
    target,
    alsoTargets,
    branchPerEpic:
      typeof existing.branchPerEpic === "boolean" ? existing.branchPerEpic : defaults.branchPerEpic,
    autoMergeEpic:
      typeof existing.autoMergeEpic === "boolean" ? existing.autoMergeEpic : defaults.autoMergeEpic,
    protectBranches:
      typeof existing.protectBranches === "boolean" ? existing.protectBranches : defaults.protectBranches,
    validation,
  };
}

// Creates the config if it does not exist yet. Never overwrites it: decisions
// already made stay stable across upgrades.
function ensureConfig(
  cwd,
  {
    dryRun = false,
    storage = defaultOf("storage"),
    branchPerEpic = defaultOf("branchPerEpic"),
    skills = defaultOf("skills"),
    install = defaultOf("install"),
    target = defaultOf("target"),
  } = {},
) {
  const file = configPath(cwd);

  if (fs.existsSync(file)) {
    return { created: false, path: file, config: readConfig(cwd) };
  }

  const config = { ...defaultConfig(), storage, branchPerEpic, skills, install, target };

  if (!dryRun) {
    writeJson(file, config);
  }

  return { created: true, path: file, config };
}

// The channel this project RECORDED, or null when it never recorded one — which
// is what a project installed before the field existed looks like. readConfig
// cannot answer this: it merges in the default, so "never chose" and "chose
// project" come back identical. `upgrade` needs the difference to know whether
// it may decide for the user.
function readConfigSkillsChoice(cwd) {
  const raw = readJson(configPath(cwd), null);

  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }

  return SKILLS_MODES.includes(raw.skills) ? raw.skills : null;
}

// The one decision a project is allowed to change after install: which channel
// serves its skills. Everything else in the config is set once at init.
function writeConfigSkills(cwd, skills) {
  if (!SKILLS_MODES.includes(skills)) {
    return readConfig(cwd);
  }

  const config = { ...readConfig(cwd), skills };
  writeJson(configPath(cwd), config);
  return config;
}

// Promoting a minimal install to a full one. The only other field, besides
// `skills`, a project is allowed to change after install — and it moves one way
// on purpose: growing into the workflow is a decision, shrinking out of it would
// leave files behind that nothing owns.
function writeConfigInstall(cwd, install) {
  if (!INSTALL_MODES.includes(install)) {
    return readConfig(cwd);
  }

  const config = { ...readConfig(cwd), install };
  writeJson(configPath(cwd), config);
  return config;
}

// `unrecognized` is the one target a project may leave: it records that nothing
// was confirmed, so a later explicit `--target` is the first real decision.
function writeConfigTarget(cwd, target, skills) {
  if (!TARGETS.includes(target)) {
    return readConfig(cwd);
  }

  const config = { ...readConfig(cwd), target, ...(SKILLS_MODES.includes(skills) ? { skills } : {}) };
  writeJson(configPath(cwd), config);
  return config;
}

// A project can run several platforms; every one of them is judged by doctor
// and refreshed by upgrade, not only the first one recorded.
function activeTargets(config) {
  return [config.target, ...(config.alsoTargets || [])].filter((t) => t !== "unrecognized");
}

function writeConfigAlsoTarget(cwd, target, skills) {
  const config = readConfig(cwd);

  if (!PLATFORM_TARGETS.includes(target) || target === config.target || config.alsoTargets.includes(target)) {
    return config;
  }

  const next = {
    ...config,
    alsoTargets: [...config.alsoTargets, target],
    // The skills mode describes the Claude install; only adding Claude may set it,
    // or Codex's placeholder would overwrite a recorded "project" and the next
    // upgrade would prune .claude/skills.
    ...(target === "claude" && SKILLS_MODES.includes(skills) ? { skills } : {}),
  };
  writeJson(configPath(cwd), next);
  return next;
}

module.exports = {
  activeTargets,
  SHIP_MODES,
  shipMode,
  writeConfigAlsoTarget,
  STORAGE_BACKENDS,
  TARGETS,
  writeConfigTarget,
  SKILLS_MODES,
  INSTALL_MODES,
  writeConfigInstall,
  readConfigSkillsChoice,
  writeConfigSkills,
  configPath,
  defaultConfig,
  readConfig,
  readConfigReport,
  ensureConfig,
};
