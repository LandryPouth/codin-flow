#!/usr/bin/env node

"use strict";

// Thin entry point: parses the arguments and dispatches to the bin/lib modules.
// The logic of each command lives in its own module.

// A crash used to reach the user as a raw Node stack trace. Agents driving this
// CLI reported that as "the tool errored internally" with nothing actionable in
// it, and a stack trace is not a diagnosis for the human either. Registered
// before the requires so a module that fails to load is covered too.
process.on("uncaughtException", (error) => {
  if (error && error.code === "EPIPE") {
    process.exit(0);
  }

  process.stderr.write(`Error: ${(error && error.message) || error}\n`);
  process.stderr.write(
    "This is a Coding Flow bug, not a validation failure. " +
      "Re-run with CODING_FLOW_DEBUG=1 for the stack trace, and please report it.\n",
  );

  if (process.env.CODING_FLOW_DEBUG && error && error.stack) {
    process.stderr.write(`${error.stack}\n`);
  }

  process.exit(1);
});

// Argument parsing depends on nothing but `process.argv`, so it sits above the
// requires and lets `guard` dispatch before them.
const args = process.argv.slice(2);
const command = args[0] || "help";
const commandArgs = args.slice(1);
const flags = new Set(args.slice(1));

function getFlagValue(name, fallback = null) {
  const inline = args.find((arg) => arg.startsWith(`${name}=`));

  if (inline) {
    return inline.slice(name.length + 1);
  }

  const index = args.indexOf(name);

  if (index !== -1 && args[index + 1] && !args[index + 1].startsWith("--")) {
    return args[index + 1];
  }

  return fallback;
}

// `<command> --help` answers from the usage table and exits before anything
// else loads or runs: asking for help once ran the install it was asked about.
// What follows `--` belongs to another program (`serve -- next dev --help`).
const ownArgs = args.indexOf("--") === -1 ? args.slice(1) : args.slice(1, args.indexOf("--"));
if (command !== "help" && ownArgs.some((arg) => arg === "--help" || arg === "-h")) {
  const usage = require("./lib/usage").usageFor(command);

  if (usage) {
    process.stdout.write(`${usage}\n`);
    process.exit(0);
  }
}

// `guard` is the only command on a hot path: Claude Code runs it before every
// Write, Edit and Bash, so its cost is paid tens of times per session while
// every other command is typed by hand. Loading the other twenty modules to
// answer it measured ~40 ms of pure waste per tool call. It returns here rather
// than falling through to the dispatch chain below.
if (command === "guard") {
  require("./lib/guard").guardCommand({ getFlagValue, flags });
  return;
}

// `serve` runs another program in the foreground: its arguments are its own
// (they are never read as ai-flow flags), and it exits with that program's code.
if (command === "serve") {
  require("./lib/serve")
    .serveCli(commandArgs, { cwd: process.cwd(), projectRoot: require("./lib/context").cwd })
    .then((code) => {
      process.exitCode = code;
    });
  return;
}

const fs = require("fs");
const path = require("path");
const { cwd, invocationDir } = require("./lib/context");
const { log, fail, isCommandAvailable, binaryPathNote, normalizePortable } = require("./lib/util");
const {
  copyTemplates,
  copyCodexSkills,
  copyPlatformCommands,
  renderPlatformCommands,
  listTemplateSkillNames,
  ensureConvenienceFiles,
  ensureFrictionLog,
  printConvenienceSummary,
  printPrunedSkills,
  upgrade,
} = require("./lib/templates");
const { doctor } = require("./lib/doctor");
const { status } = require("./lib/status");
const { nextCommand } = require("./lib/next");
const { todoCommand, todoDoneCommand, todoDropCommand, printUncapturedTodos } = require("./lib/todo");
const { bootstrapScan, scanProject, printProjectScanSummary } = require("./lib/bootstrap");
const { recoverScan } = require("./lib/recover");
const { harnessCommand, ensureHarnessConfig, registerStoryLocator } = require("./lib/harness");
const { harnessFileWarning, harnessConfigPath } = require("./lib/harness-config");

// A harness.json `init` keeps but cannot use is said, with the fix (26-08).
function warnHarnessFile() {
  const warning = harnessFileWarning(normalizePortable(path.relative(cwd, harnessConfigPath())));
  if (warning) {
    log(`Warning: ${warning}`);
  }
}
registerStoryLocator(require("./lib/speckit"));
const { auditCommand } = require("./lib/audit");
const { reviewCommand } = require("./lib/review");
const { traceCommand } = require("./lib/trace");
const { archiveCommand } = require("./lib/archive");
const { ciCommand } = require("./lib/ci");
const { pluginCommand } = require("./lib/plugin");
const { worktreeCommand, storyWorkElsewhere, sayDeployTodos } = require("./lib/worktree");
const { vaultCommand } = require("./lib/vault-command");

// `verify --story` run from a checkout that is not where the story's work is
// would prove this checkout's copy — green on the wrong tree, recorded as
// proof. Refuse and point at the worktree instead.
function refuseVerifyAwayFromStoryWork(story) {
  const elsewhere = storyWorkElsewhere(cwd, story);
  if (!elsewhere) return;
  const what = [
    elsewhere.ahead ? `${elsewhere.ahead} commit(s) not in this checkout` : null,
    elsewhere.dirty ? `${elsewhere.dirty} uncommitted change(s)` : null,
  ].filter(Boolean).join(", ");
  fail(
    `the work for story "${story}" is in its worktree ${elsewhere.relative} (${what}). ` +
      "Verifying here would prove this checkout's copy, not the story's work. Run it there:\n" +
      `  cd ${elsewhere.relative} && ai-flow verify --story ${story}`,
  );
}
const { decidePlacement, autoLandIfChainFinished, chainStoryPaths } = require("./lib/worktree-plan");
const { shipCommand } = require("./lib/ship");
const { protectCommand, protectOnInit } = require("./lib/protect");
const { runCommand } = require("./lib/run");
const { hookCommand } = require("./lib/hook");
const { reportCommand } = require("./lib/report");
const { rulesCommand } = require("./lib/rules");
const { docsCheckCommand } = require("./lib/docs-check");
const {
  ensureConfig,
  configPath,
  readConfig,
  readConfigSkillsChoice,
  writeConfigSkills,
  writeConfigInstall,
  writeConfigTarget,
  writeConfigAlsoTarget,
  activeTargets,
  STORAGE_BACKENDS,
} = require("./lib/config");
const { EXPLICIT_TARGETS, resolveTarget, collectSignals } = require("./lib/detect");
const { COMMAND_PLATFORMS } = require("./lib/platforms/registry");
const { writePlatformEvidence } = require("./lib/platforms/evidence");
const { detectPlugin } = require("./lib/claude-plugin");
const { ensureHookSettings } = require("./lib/settings");
const {
  ensureOpenCodeInstructions,
  globalOpenCodeDir,
  installGlobalCommands,
  uninstallGlobalCommands,
} = require("./lib/opencode-config");
const { ensureCodexSandbox } = require("./lib/codex-settings");
const { probeCodexSandbox, describeProbe } = require("./lib/codex-probe");
const { tierFor } = require("./lib/platforms/evidence");
const { ensureOpenCodePlugin, removeOpenCodePlugin, inspectOpenCodePlugin, usesOpenCode } = require("./lib/opencode");
const { listSkills } = require("./lib/skills");
const { uninstall } = require("./lib/uninstall");
const { printCommands, printHelp } = require("./lib/commands");

// Commands operate on the project, not on the directory the user stood in. When
// those differ, say so once: a silently relocated root is how a verify ends up
// proving a subpackage while reporting the project. stderr, so `--json` stays
// machine-readable on stdout.
if (cwd !== invocationDir) {
  process.stderr.write(`Coding Flow project root: ${cwd} (invoked from ${invocationDir})\n`);
}

// Which channel serves this project's skills. `--with-skills` / `--no-skills`
// are the explicit overrides; otherwise the plugin, when installed, wins — it
// already provides them globally, and a second copy under a second name is the
// confusion this resolves.
function resolveSkillsMode() {
  if (flags.has("--with-skills")) {
    return { mode: "project", reason: "--with-skills" };
  }

  if (flags.has("--no-skills")) {
    return { mode: "plugin", reason: "--no-skills" };
  }

  // The Claude Code plugin serves Claude Code only. OpenCode reads skills from
  // the project (.claude/skills, .agents/skills), so a project that uses it
  // needs its own copy even when the plugin is installed on this machine.
  if (flags.has("--opencode") || usesOpenCode()) {
    return { mode: "project", reason: "OpenCode reads skills from the project, not from the Claude Code plugin" };
  }

  const detection = detectPlugin();

  return detection.installed
    ? { mode: "plugin", reason: `plugin detected (${detection.source})` }
    : { mode: "project", reason: "no plugin detected" };
}

// One wording for the hook outcome, shared by the minimal and the full install
// so the same status never reads two different ways.
function describeHookStatus(status, dryRun) {
  if (status === "created") {
    return dryRun ? "would create .claude/settings.json" : "wired in .claude/settings.json";
  }
  if (status === "merged") {
    return dryRun ? "would merge into .claude/settings.json" : "merged into .claude/settings.json";
  }
  if (status === "upgraded") {
    return dryRun ? "would upgrade to the resolved binary" : "upgraded to the resolved binary";
  }
  if (status === "unchanged") {
    return "already wired";
  }
  return "skipped (.claude/settings.json is not valid JSON — wire `guard` manually)";
}

function describeCodexSandbox(status, dryRun) {
  if (status === "created") {
    return dryRun ? "would create .codex/config.toml" : "sandbox profile written to .codex/config.toml (Codex only loads it once you trust this project)";
  }
  if (status === "upgraded") {
    return dryRun ? "would regenerate .codex/config.toml" : "regenerated .codex/config.toml";
  }
  if (status === "unchanged") {
    return "already wired";
  }
  return "skipped (.codex/config.toml is not generated by coding-flow — left untouched, so writes are NOT sandbox-protected)";
}

// OpenCode has no settings.json: its guard is a plugin under .opencode/plugins/.
// Wired whenever OpenCode is one of this project's platforms (`--target opencode`,
// a target recorded earlier), when asked for (`--opencode`), or when the project
// already uses OpenCode — the same default as the Claude hook. `--no-guard` opts out.
function wireOpenCode({ dryRun, quiet = false, targets = [] }) {
  if (flags.has("--no-guard") || !(targets.includes("opencode") || flags.has("--opencode") || usesOpenCode())) {
    return;
  }

  const plugin = ensureOpenCodePlugin({ dryRun });
  const words = {
    created: dryRun ? "would create .opencode/plugins/coding-flow-guard.js" : "wired in .opencode/plugins/coding-flow-guard.js",
    upgraded: dryRun ? "would upgrade the OpenCode plugin" : "OpenCode plugin upgraded",
    unchanged: "OpenCode plugin already wired",
    skipped: "skipped (.opencode/plugins/coding-flow-guard.js exists and is not ours — wire `guard` manually)",
  };

  if (!quiet) {
    log(`Guard plugin (OpenCode): ${words[plugin.status]}`);
  }
}

// OpenCode does not expand CLAUDE.md's `@RULES.md`, so the rulebook is pointed at
// from opencode.json instead. Only when OpenCode is one of this project's targets.
function wireOpenCodeInstructions({ dryRun, quiet = false, targets }) {
  if (!targets.includes("opencode")) {
    return;
  }

  const result = ensureOpenCodeInstructions({ root: cwd, dryRun });
  const words = {
    created: dryRun ? "would create opencode.json" : "opencode.json created",
    merged: dryRun ? "would add RULES.md to opencode.json" : "RULES.md added to opencode.json",
    unchanged: "RULES.md already in opencode.json",
    skipped: `skipped (${result.path ? path.basename(result.path) : "opencode.json"} is not plain JSON — add "instructions": ["RULES.md"] by hand)`,
  };

  if (!quiet && words[result.status]) {
    log(`Rules (OpenCode): ${words[result.status]}`);
  }
}

// "N written (M kept)" read as M files the user had edited, when nearly always
// they were simply up to date. Only an edited file is "kept".
function renderedCounts(result) {
  const edited = result.edited || [];
  const upToDate = result.skipped.length - edited.length;
  const parts = [`${result.written.length} written`];

  if (upToDate > 0) {
    parts.push(`${upToDate} up to date`);
  }

  if (edited.length > 0) {
    parts.push(`${edited.length} kept because you edited ${edited.length === 1 ? "it" : "them"}: ${edited.join(", ")}`);
  }

  return parts.join(", ");
}

// One wording for what a rendered platform got, shared by init and upgrade.
function describePlatformFiles(platform, result) {
  const lines = [];
  const label = platform === "opencode" ? "Skills" : "Commands";

  if (result.servedBy === "claude") {
    lines.push(`${label} (${platform}): served from .claude/skills — OpenCode reads them there, no second copy`);
  } else {
    lines.push(`${label} (${platform}): ${renderedCounts(result)} — ${COMMAND_PLATFORMS[platform].dir}`);
  }

  if (result.commands) {
    lines.push(`Slash commands (${platform}): ${renderedCounts(result.commands)} — ${COMMAND_PLATFORMS[platform].commandDir} (type /flow- in OpenCode)`);
  }

  const retired = result.retired || { removed: [], modified: [] };

  if (retired.removed.length > 0) {
    lines.push(`Retired ${retired.removed.length} file(s) an earlier install wrote (now replaced): ${retired.removed.map((f) => path.dirname(f)).filter((d, i, a) => a.indexOf(d) === i).join(", ")}`);
  }

  for (const file of retired.modified) {
    lines.push(`Kept ${file}: you edited it — remove it by hand once you no longer need it`);
  }

  return lines;
}

function describeSkillsMode(mode, reason) {
  return mode === "plugin"
    ? `Skills: served by the plugin as coding-flow:flow-* — no project copy (${reason})`
    : `Skills: installed in .claude/skills as /flow-* (${reason})`;
}

// `--global` installs for the USER, not the project: OpenCode loads
// ~/.config/opencode/command in every project, so one install gives the same
// reach the Claude plugin gives. It writes nothing under the current directory.
function globalCommand(name) {
  const target = getFlagValue("--target", "opencode");

  if (target !== "opencode") {
    fail(`--global only exists for OpenCode (its commands load from ~/.config/opencode). Got --target ${target}.`);
  }

  const dryRun = flags.has("--dry-run");
  const pluginFile = path.join(globalOpenCodeDir(), "plugins", "coding-flow-guard.js");

  if (name === "uninstall") {
    const result = uninstallGlobalCommands({ dryRun });
    const plugin = removeOpenCodePlugin({ file: pluginFile, dryRun });

    if (plugin.status === "removed") {
      log(`${dryRun ? "Would remove" : "Removed"} the global guard plugin`);
    }

    log(`${dryRun ? "Would remove" : "Removed"} ${result.removed.length} global OpenCode file(s) from ${result.dir}`);
    for (const file of result.modified) {
      log(`Kept ${file}: you edited it`);
    }
    return;
  }

  const result = installGlobalCommands(renderPlatformCommands("opencode"), {
    force: flags.has("--force"),
    dryRun,
    version: require("../package.json").version,
  });

  log(dryRun ? "Dry run complete." : "Coding Flow installed for OpenCode, in every project.");
  const isCommand = (rel) => rel.startsWith("commands/");
  const part = (filter) => ({
    written: result.written.filter(filter),
    skipped: result.skipped.filter(filter),
    edited: result.edited.filter(filter),
  });
  log(`Skills: ${renderedCounts(part((rel) => !isCommand(rel)))} — ${result.dir}`);
  log(`Slash commands: ${renderedCounts(part(isCommand))} — ${path.join(path.dirname(result.dir), "commands")} (type /flow- in OpenCode)`);
  if (result.retired.length > 0) {
    log(`Retired ${result.retired.length} global command(s) an earlier version wrote (the skills replace them)`);
  }
  // On by default, like the project one; `--no-guard` opts out. (`--guard` is still
  // accepted, and is now the default.)
  if (!flags.has("--no-guard")) {
    const plugin = ensureOpenCodePlugin({ dryRun, file: pluginFile });

    log(`Guard plugin (OpenCode, all projects): ${plugin.status === "skipped" ? "skipped (a plugin that is not ours is already there)" : `${plugin.status} at ${pluginFile}`}`);
  } else {
    log("Guard: skipped (--no-guard) — writes are not mechanically protected in OpenCode. Re-run without --no-guard to wire it.");
  }

  log("Start in any project with `/flow-setup`; it scaffolds Coding Flow there. Update later with `ai-flow upgrade --global`.");
}

// Story 29-08: GitHub's auto-merge waits only on REQUIRED checks, so the base is
// protected at install when it can be. Never fails init: a blocker is one line.
function protectBranchesAtInit(dryRun) {
  const skip = flags.has("--no-protect")
    ? "--no-protect"
    : readConfig(cwd).protectBranches === false
      ? "protectBranches: false"
      : null;
  protectOnInit(cwd, { dryRun, skip }).forEach((line) => log(line));
}

const rejected = require("./lib/usage").unknownFlags(command, args.slice(1));

if (rejected.length > 0) {
  fail(`unknown flag ${rejected.map((flag) => `"${flag}"`).join(", ")} for "${command}". Run "ai-flow ${command} --help".`);
}

if (flags.has("--global") && ["init", "upgrade", "uninstall"].includes(command)) {
  globalCommand(command);
} else if (command === "init") {
  const storage = getFlagValue("--storage", "local");

  if (!STORAGE_BACKENDS.includes(storage)) {
    fail(`unknown --storage "${storage}". Use one of: ${STORAGE_BACKENDS.join(", ")}.`);
  }

  // --minimal: the enforcement layer alone. The smallest thing worth adopting is
  // "stop me from committing a secret and refuse to call an untested change
  // proven" — and that should not require taking on a story format, a docs tree,
  // and a set of skills first. Everything the full install adds can be laid down
  // later with a plain `init`.
  // A project already recorded as minimal stays minimal on a re-run: `init` is
  // how someone refreshes it, not how it widens. `--full` is the one way up, and
  // an explicit --target keeps its older meaning (add that platform's commands).
  const recordedInstall = readConfig(cwd);
  const keepMinimal =
    fs.existsSync(configPath(cwd)) &&
    recordedInstall.install === "minimal" &&
    !flags.has("--full") &&
    !getFlagValue("--target", null);

  if (flags.has("--minimal") && flags.has("--full")) {
    fail("--minimal and --full are contradictory.");
  }

  if (flags.has("--minimal") || keepMinimal) {
    if (flags.has("--with-skills")) {
      fail("--minimal and --with-skills are contradictory: a minimal install lays down no skills.");
    }

    const dryRun = flags.has("--dry-run");
    // The minimal install is the Claude-native default; an explicit --target
    // codex records Codex instead and must not get Claude's settings.json.
    const minimalTarget = getFlagValue(
      "--target",
      keepMinimal && recordedInstall.target !== "unrecognized" ? recordedInstall.target : "claude",
    );

    if (!EXPLICIT_TARGETS.includes(minimalTarget)) {
      fail(`unknown --target "${minimalTarget}". Use one of: ${EXPLICIT_TARGETS.join(", ")}.`);
    }

    const configResult = ensureConfig(cwd, {
      dryRun,
      storage,
      branchPerEpic: !flags.has("--no-branch-per-epic"),
      skills: "plugin",
      install: "minimal",
      target: minimalTarget,
    });
    const harnessCreated = ensureHarnessConfig({ dryRun });
    const frictionLog = ensureFrictionLog({ dryRun });

    log(dryRun ? "Dry run complete." : "Coding Flow installed (minimal).");
    log(`Config: ${configResult.created ? (dryRun ? "would create" : "created") : "unchanged"}`);
    log(`Harness config: ${harnessCreated ? (dryRun ? "would create" : "created") : "unchanged"}`);
    warnHarnessFile();
    log(`Friction log: docs/DOGFOODING.md ${frictionLog}`);

    if (!flags.has("--no-guard") && minimalTarget === "claude") {
      const hook = ensureHookSettings({ dryRun });
      log(`Guard hook: ${describeHookStatus(hook.status, dryRun)}`);
    } else if (!flags.has("--no-guard") && minimalTarget === "codex") {
      const sandbox = ensureCodexSandbox({ dryRun });
      log(`Guard sandbox: ${describeCodexSandbox(sandbox.status, dryRun)}`);
    } else if (
      minimalTarget !== "claude" &&
      minimalTarget !== "codex" &&
      !(COMMAND_PLATFORMS[minimalTarget] && COMMAND_PLATFORMS[minimalTarget].guard)
    ) {
      log(`Guard hook: none for "${minimalTarget}" yet (commands-only platform)`);
    }

    wireOpenCode({ dryRun, targets: [minimalTarget] });
    protectBranchesAtInit(dryRun);

    log("");
    log("Installed: the guard hook, the proof layer, and the friction log. No RULES.md, no epics/, no skills.");
    log("Next: `ai-flow verify` on a branch — it needs no story and no scaffolding.");
    log("When something goes wrong: `ai-flow report` collects it into one file you can send.");
    if (keepMinimal) {
      log("Install: minimal (kept). Add the workflow layer with `ai-flow init --full`.");
    } else {
      log("Later: `ai-flow init --full` lays down the full workflow when you want it.");
    }
    log("");
    log(binaryPathNote(isCommandAvailable("ai-flow")));

    process.exit(0);
  }

  if (storage !== "local") {
    fail(
      `storage backend "${storage}" is not available yet. ` +
        "Only \"local\" is supported for now (see docs/plans/storage-backends.md).",
    );
  }

  const requestedTarget = getFlagValue("--target", null);

  if (requestedTarget && !EXPLICIT_TARGETS.includes(requestedTarget)) {
    fail(`unknown --target "${requestedTarget}". Use one of: ${EXPLICIT_TARGETS.join(", ")}.`);
  }

  // Which platform is this install for? A recorded decision wins on a re-init,
  // then an explicit --target, then what the environment confirms — and when
  // nothing is confirmed the answer is "unrecognized", never a guess.
  const dryRun = flags.has("--dry-run");
  const recorded = readConfig(cwd);
  const hadConfig = fs.existsSync(configPath(cwd));
  const detected = resolveTarget({ flags: { target: requestedTarget }, env: process.env, cwd });
  const target =
    requestedTarget || !hadConfig || recorded.target === "unrecognized" ? detected.target : recorded.target;
  const detectionSource =
    requestedTarget || !hadConfig || recorded.target === "unrecognized" ? detected.source : "config";

  // Only a Claude install can draw on the Claude plugin; Codex and an
  // unrecognized host get no `.claude/skills` copy to keep or prune.
  const skills =
    target === "claude" ? resolveSkillsMode() : { mode: "plugin", reason: `no Claude skills for target "${target}"` };
  // Config first: on a re-init, the choice recorded at the original install wins
  // over whatever this machine detects, so the copy below matches the config.
  const configResult = ensureConfig(cwd, {
    dryRun,
    storage,
    branchPerEpic: !flags.has("--no-branch-per-epic"),
    skills: skills.mode,
    target,
  });

  // "unrecognized" is the one recorded target that is not a decision: the first
  // explicit or confirmed platform after it is allowed to replace it.
  if (!dryRun && !configResult.created && recorded.target === "unrecognized" && target !== "unrecognized") {
    configResult.config = writeConfigTarget(cwd, target, skills.mode);
  } else if (!dryRun && !configResult.created && requestedTarget && requestedTarget !== recorded.target) {
    // The recorded platform stays the project's first decision. An explicit
    // --target for another one is added alongside, so doctor and upgrade keep
    // judging the files of both instead of dropping the first one's checks.
    const alreadyAlongside = recorded.alsoTargets.includes(requestedTarget);

    configResult.config = writeConfigAlsoTarget(cwd, requestedTarget, skills.mode);

    if (!alreadyAlongside) {
      log(`Target: "${requestedTarget}" added alongside "${recorded.target}"; both are kept up to date`);
    }
  }

  const effectiveSkills = configResult.config.skills;
  // Adding a platform to a minimal install is not a request for the full workflow:
  // it gets that platform's commands and nothing else. A plain `init` (no
  // --target) is still how a minimal install grows.
  const platformOnly = hadConfig && recorded.install === "minimal" && Boolean(requestedTarget);
  const result = platformOnly
    ? { copied: [], updated: [], skipped: [], prunedSkills: null, harnessCreated: false }
    : copyTemplates({
        force: flags.has("--force"),
        dryRun,
        includeSkills: target === "claude" && effectiveSkills === "project",
        target,
      });
  const codexSkills = target === "codex" ? copyCodexSkills({ force: flags.has("--force"), dryRun }) : null;
  const platformCommands = COMMAND_PLATFORMS[target]
    ? copyPlatformCommands(target, { force: flags.has("--force"), dryRun })
    : null;
  const convenience = platformOnly
    ? null
    : ensureConvenienceFiles({
        force: flags.has("--force"),
        dryRun: flags.has("--dry-run"),
      });

  if (flags.has("--dry-run")) {
    log("Dry run complete.");
  } else {
    log("Coding Flow installed.");
  }

  if (flags.has("--full") && hadConfig && recorded.install === "minimal" && !platformOnly) {
    log(`${dryRun ? "Would add" : "Adding"} the workflow layer (${result.copied.length} file${result.copied.length === 1 ? "" : "s"}):`);
    for (const file of result.copied) {
      log(`- ${file}`);
    }
  }

  log(`Copied: ${result.copied.length}`);
  log(`Updated: ${result.updated.length}`);
  // An existing project already had a config, so its recorded choice wins over
  // what we just detected — say which one is actually in effect.
  if (target === "claude") {
    log(describeSkillsMode(effectiveSkills, configResult.created ? skills.reason : "recorded at init"));
  } else if (target === "codex") {
    log(`Skills: ${renderedCounts(codexSkills)} — .codex/skills, as $flow-*`);
  } else if (platformCommands) {
    describePlatformFiles(target, platformCommands).forEach((line) => log(line));
    // A platform with its own guard says what was wired on its own line below.
    if (!COMMAND_PLATFORMS[target].guard) {
      log(`Guard hook: none for "${target}" — commands-only platform, writes are not mechanically protected`);
    } else if (flags.has("--no-guard")) {
      log(`Guard: skipped (--no-guard) — writes are not mechanically protected in ${target}`);
    }
  } else {
    log(
      "Platform not recognized: no commands were installed. " +
        `Re-run with \`ai-flow init --target <platform>\` (${EXPLICIT_TARGETS.join(", ")}). ` +
        "Until then NO guard is installed.",
    );
  }
  printPrunedSkills(result.prunedSkills, { dryRun: flags.has("--dry-run") });

  if (result.harnessCreated) {
    log(flags.has("--dry-run") ? "Harness config: would create" : "Harness config: created");
  }
  warnHarnessFile();

  if (configResult.created) {
    const suffix = `storage=${configResult.config.storage}, branchPerEpic=${configResult.config.branchPerEpic}`;
    log(`${flags.has("--dry-run") ? "Config: would create" : "Config: created"} (${suffix})`);
  } else {
    log("Config: unchanged");
  }

  // Wires the `guard` PreToolUse hook: deterministic guardrail (secrets/blocked
  // paths refused BEFORE the write). Non-destructive merge into settings.json.
  // `.claude/settings.json` is Claude's file: a Codex or unrecognized install
  // must not create it (Codex's guard is a sandbox profile, a later story).
  let hookWired = false;

  if (!flags.has("--no-guard") && target === "claude") {
    const hook = ensureHookSettings({ dryRun: flags.has("--dry-run") });
    hookWired = hook.status !== "unparseable";
    log(`Guard hook: ${describeHookStatus(hook.status, flags.has("--dry-run"))}`);
  }

  let sandboxWired = false;
  let codexProbe = null;

  if (!flags.has("--no-guard") && target === "codex") {
    const sandbox = ensureCodexSandbox({ dryRun: flags.has("--dry-run") });
    sandboxWired = sandbox.status !== "skipped";
    log(`Guard sandbox: ${describeCodexSandbox(sandbox.status, flags.has("--dry-run"))}`);

    // Execute it once: a written profile is a claim, a denied write is proof.
    if (!flags.has("--dry-run") && sandbox.status !== "skipped") {
      codexProbe = probeCodexSandbox({ root: cwd });
      log(`Codex sandbox: ${describeProbe(codexProbe)}`);

      if (codexProbe.ran && codexProbe.ok !== true) {
        log("Run `ai-flow doctor` for the full check; a broken sandbox is an error there.");
      }
    }
  }

  const installTargets = [
    ...new Set([target, requestedTarget, readConfig(cwd).target, ...readConfig(cwd).alsoTargets].filter((p) => p && p !== "unrecognized")),
  ];

  // The platforms already recorded beside this one are kept in step too, as
  // upgrade does: adding Claude's skills to an OpenCode project must retire the
  // .opencode/skills copy now, not on the next upgrade.
  for (const platform of installTargets.filter((p) => p !== target && COMMAND_PLATFORMS[p])) {
    const other = copyPlatformCommands(platform, { force: flags.has("--force"), dryRun: flags.has("--dry-run") });

    if (other.servedBy || other.retired.removed.length > 0 || other.written.length > 0) {
      describePlatformFiles(platform, other).forEach((line) => log(line));
    }
  }
  wireOpenCode({ dryRun: flags.has("--dry-run"), targets: installTargets });
  wireOpenCodeInstructions({ dryRun: flags.has("--dry-run"), targets: installTargets });

  const countInstalledCommands = () => {
    const rendered = target === "codex" ? codexSkills : platformCommands;

    if (rendered && rendered.servedBy === "claude") {
      return listTemplateSkillNames().length;
    }

    if (rendered) {
      return rendered.written.length + rendered.skipped.length;
    }

    return target === "claude" && effectiveSkills === "project" ? listTemplateSkillNames().length : 0;
  };

  // What this install did for its platform, as evidence: a missing guard has to
  // show up in `ai-flow report` as a fact, not stay an absence nobody can see.
  if (!dryRun) {
    writePlatformEvidence(cwd, {
      target,
      detectionSource,
      // For Codex this counts files present, including locally edited ones kept as-is.
      commandsInstalled: countInstalledCommands(),
      enforcementTier:
        target === "claude"
          ? hookWired
            ? "hook"
            : "none"
          : target === "codex"
            ? tierFor(sandboxWired ? "sandbox-profile" : "commands-only", codexProbe)
            : platformCommands
              ? // A platform with its own guard is only "plugin" once that guard is
                // actually on disk (--no-guard leaves it commands-only, and says so).
                COMMAND_PLATFORMS[target].guard === "plugin" && inspectOpenCodePlugin().state !== "absent"
                ? "plugin"
                : "commands-only"
              : target === "unrecognized"
                ? "unrecognized"
                : "none",
      probe: codexProbe,
      signals: target === "unrecognized" ? collectSignals({ env: process.env, cwd }) : undefined,
    });
  }

  // A plain `init` over a project that started minimal is how it grows into the
  // full workflow. The files were just laid down; the record has to follow, or
  // doctor keeps judging it as a minimal install forever.
  if (!platformOnly && !flags.has("--dry-run") && readConfig(cwd).install === "minimal") {
    writeConfigInstall(cwd, "full");
    log("Install: promoted from minimal to full");
  }

  if (convenience) {
    printConvenienceSummary(convenience, { dryRun: flags.has("--dry-run") });
  }
  protectBranchesAtInit(flags.has("--dry-run"));

  // Name them. On a brownfield repo the collision is typically the project's own
  // docs/architecture.md, and "use --force to overwrite them" then reads as advice
  // to replace a real architecture document with a template stub.
  if (result.skipped.length > 0) {
    log("");
    log(`Kept ${result.skipped.length} existing file${result.skipped.length === 1 ? "" : "s"} (yours, not overwritten):`);
    for (const file of result.skipped) {
      log(`- ${file}`);
    }
    log("Use --force only if you want the Coding Flow templates to replace them.");
  }

  // Brownfield detection, last so it reads as the next step. The scan is a
  // function call, not an artifact: nothing is written, and the deliverable is
  // the pointer to /flow-plan — the expensive half of onboarding it cannot do.
  // Adding a platform to a minimal install lays down no docs, so pointing at
  // empty project docs would be noise there.
  if (!platformOnly) {
    printProjectScanSummary(scanProject(), { dryRun: flags.has("--dry-run") });
  }

  // Right after install is exactly when "will the commands I'm about to be
  // told to type actually work" matters most — answer it here instead of
  // waiting for a `command not found` in a later terminal.
  log("");
  log(binaryPathNote(isCommandAvailable("ai-flow")));
} else if (command === "upgrade") {
  // Migration: projects installed before the storage seam have no config.json.
  // We create it with the defaults without ever overwriting an existing choice.
  // Read the recorded choice BEFORE ensureConfig, which would otherwise write a
  // default and make "never chose" indistinguishable from "chose project".
  const recorded = readConfigSkillsChoice(cwd);
  let skills;
  let reason;

  if (flags.has("--with-skills") || flags.has("--no-skills")) {
    // The explicit way to MOVE channel: --no-skills hands the skills to the
    // plugin and drops this project's copies, --with-skills brings them back.
    ({ mode: skills, reason } = resolveSkillsMode());
  } else if (recorded) {
    // An install that already chose is never second-guessed — not even when
    // this machine would detect something different.
    skills = recorded;
    reason = "recorded in .coding-flow/config.json";
  } else {
    // A project installed before this was a choice. Upgrading is exactly when
    // it gets made, so nobody has to re-run `init` to stop having two names for
    // one skill.
    const detection = resolveSkillsMode();
    skills = detection.mode;
    reason = `${detection.reason}, recorded now`;
  }

  ensureConfig(cwd, { dryRun: flags.has("--dry-run"), skills });

  if (!flags.has("--dry-run") && recorded !== skills) {
    writeConfigSkills(cwd, skills);
  }

  const upgradeConfig = readConfig(cwd);
  const platforms = activeTargets(upgradeConfig);
  const hasClaude = platforms.includes("claude");
  const hasCodex = platforms.includes("codex");

  // The skills mode describes the Claude install; saying it for a Codex-only
  // project would claim a plugin channel that project does not use.
  if (!flags.has("--json") && hasClaude) {
    log(describeSkillsMode(skills, reason));
  }
  const upgradeTarget = hasClaude ? "claude" : upgradeConfig.target;

  // A minimal install never had the templates: copying them here would turn it
  // into a full one (RULES.md, docs/, examples/, npm scripts) behind the user's
  // back. Upgrading it means refreshing its guards and platform files only; a
  // plain `init` is still how it grows.
  if (upgradeConfig.install === "minimal") {
    if (flags.has("--json")) {
      log(JSON.stringify({ install: "minimal", copied: [], updated: [] }, null, 2));
    } else {
      log(flags.has("--dry-run") ? "Upgrade dry run complete." : "Coding Flow upgraded.");
      log("Templates: none (minimal install) — `ai-flow init --full` lays down the full workflow when you want it.");
    }
  } else {
    upgrade({
      force: flags.has("--force"),
      dryRun: flags.has("--dry-run"),
      json: flags.has("--json"),
      includeSkills: upgradeTarget === "claude" && skills === "project",
      skillsMode: skills,
      platform: upgradeTarget,
    });
  }

  for (const platform of platforms.filter((p) => COMMAND_PLATFORMS[p])) {
    const commands = copyPlatformCommands(platform, {
      force: flags.has("--force"),
      dryRun: flags.has("--dry-run"),
    });

    if (!flags.has("--json")) {
      describePlatformFiles(platform, commands).forEach((line) => log(line));
    }
  }

  if (hasCodex) {
    const codexSkills = copyCodexSkills({ force: flags.has("--force"), dryRun: flags.has("--dry-run") });

    if (!flags.has("--json")) {
      log(`Skills: ${renderedCounts(codexSkills)} — .codex/skills`);
    }
  }

  // The hook command hard-codes the absolute path of the binary that wrote it
  // (see settings.js). Upgrading the package leaves that path pointing at the
  // OLD copy — an npx cache directory keyed to the old version keeps existing
  // and keeps working — so without this the project silently keeps enforcing
  // with the version it was installed with, forever. Every guard fix would ship
  // to npm and reach nobody. Re-wiring here also promotes a matcher we shipped
  // as a default before it covered `Bash`.
  if (!flags.has("--no-guard") && hasClaude) {
    const hook = ensureHookSettings({ dryRun: flags.has("--dry-run") });

    if (!flags.has("--json")) {
      log(`Guard hook: ${describeHookStatus(hook.status, flags.has("--dry-run"))}`);
    }
  }

  // The sandbox profile drifts like the hook path does: the denied list lives in
  // harness.json and is baked into config.toml, so upgrade regenerates what is ours.
  if (!flags.has("--no-guard") && hasCodex) {
    const sandbox = ensureCodexSandbox({ dryRun: flags.has("--dry-run") });

    if (!flags.has("--json")) {
      log(`Guard sandbox: ${describeCodexSandbox(sandbox.status, flags.has("--dry-run"))}`);
    }
  }

  wireOpenCode({ dryRun: flags.has("--dry-run"), quiet: flags.has("--json"), targets: platforms });
  wireOpenCodeInstructions({ dryRun: flags.has("--dry-run"), quiet: flags.has("--json"), targets: platforms });

  if (!flags.has("--json")) {
    log("");
    log(binaryPathNote(isCommandAvailable("ai-flow")));
  }
} else if (command === "doctor") {
  doctor({
    fix: flags.has("--fix"),
    json: flags.has("--json"),
    strict: flags.has("--strict"),
  });
} else if (command === "status") {
  status({
    json: flags.has("--json"),
  });
} else if (command === "next") {
  nextCommand({ flags });
} else if (command === "todo") {
  // `--reason` takes a value: it is not a positional argument.
  const reasonAt = commandArgs.indexOf("--reason");
  const extra = commandArgs.filter((arg, index) => !arg.startsWith("-") && !(reasonAt !== -1 && index === reasonAt + 1));
  const hasReason = commandArgs.some((arg) => arg === "--reason" || arg.startsWith("--reason="));

  if (extra[0] === "done" || extra[0] === "drop") {
    if (extra.length !== 2) {
      fail(`"todo ${extra[0]}" takes one id: ai-flow todo ${extra[0]} <id>${extra[0] === "drop" ? ' --reason "…"' : ""} (ids are printed by "ai-flow todo").`);
    }
    if (extra[0] === "done" && hasReason) {
      fail('--reason only applies to "todo drop".');
    }

    try {
      const dryRun = flags.has("--dry-run");
      if (extra[0] === "done") {
        todoDoneCommand(extra[1], { dryRun });
      } else {
        todoDropCommand(extra[1], { reason: getFlagValue("--reason", null), dryRun });
      }
    } catch (error) {
      fail(error.message);
    }
  } else if (extra.length > 0) {
    fail(`unexpected argument "${extra[0]}" for "todo". Run "ai-flow todo --help".`);
  } else if (flags.has("--dry-run")) {
    fail('--dry-run only applies to "todo done" and "todo drop": "ai-flow todo" writes nothing.');
  } else if (hasReason) {
    fail('--reason only applies to "todo drop".');
  } else {
    todoCommand({ json: flags.has("--json"), all: flags.has("--all") });
  }
} else if (command === "story") {
  try {
    require("./lib/story-brief").storyCommand({ root: cwd, commandArgs, getFlagValue, flags });
  } catch (error) {
    fail(error.message);
  }
} else if (command === "notify") {
  // `--summary`, `--story`, `--next` and `--report` take a value: not positional.
  const valueFlags = new Set(["--summary", "--story", "--next", "--report"]);
  const positional = [];
  for (let i = 0; i < commandArgs.length; i += 1) {
    const arg = commandArgs[i];
    if (arg.startsWith("-")) {
      if (valueFlags.has(arg)) i += 1;
      continue;
    }
    positional.push(arg);
  }
  require("./lib/notify").notifyCommand({ root: cwd, cwd: invocationDir, positional, getFlagValue, log, fail });
} else if (command === "ideas" || command === "idea") {
  try {
    require("./lib/ideas").ideasCli(cwd, command, commandArgs);
  } catch (error) {
    fail(error.message);
  }
} else if (command === "bootstrap") {
  if (!flags.has("--scan")) {
    fail("bootstrap currently requires --scan");
  }

  bootstrapScan({
    json: flags.has("--json"),
    dryRun: flags.has("--dry-run"),
    force: flags.has("--force"),
  });
} else if (command === "recover") {
  if (commandArgs[0] !== "scan") {
    fail("recover requires a subcommand: recover scan [--history-limit N] [--json]");
  }

  recoverScan({
    json: flags.has("--json"),
    historyLimit: getFlagValue("--history-limit", null),
  });
} else if (command === "harness") {
  if (commandArgs[0] === "verify") refuseVerifyAwayFromStoryWork(getFlagValue("--story", null));
  harnessCommand({ commandArgs, getFlagValue, flags });

  if (commandArgs[0] === "verify" && !flags.has("--json") && !flags.has("--dry-run")) {
    printUncapturedTodos(cwd, getFlagValue("--story", null));
  }
} else if (command === "verify") {
  // Top-level alias of `harness verify`. The harness namespace earns itself for
  // preflight/check/evidence, which nobody types by hand; verify is the one a
  // user reaches for — re-proving a story that went `stale` after a small edit.
  refuseVerifyAwayFromStoryWork(getFlagValue("--story", null));
  harnessCommand({ commandArgs: ["verify"], getFlagValue, flags });

  if (!flags.has("--json") && !flags.has("--dry-run")) {
    printUncapturedTodos(cwd, getFlagValue("--story", null));
  }
} else if (command === "report") {
  reportCommand({ getFlagValue, flags });
} else if (command === "scan") {
  process.exitCode = require("./lib/scan").scanCommand({ root: cwd, commandArgs });
} else if (command === "rules") {
  rulesCommand({ commandArgs, flags });
} else if (command === "docs") {
  docsCheckCommand({ commandArgs, flags, getFlagValue });
} else if (command === "audit") {
  auditCommand({ getFlagValue, flags });
} else if (command === "review") {
  reviewCommand({ commandArgs, getFlagValue, flags });
} else if (command === "trace") {
  traceCommand({ getFlagValue, flags });
} else if (command === "archive") {
  archiveCommand({ commandArgs, flags });
} else if (command === "ci") {
  ciCommand({ commandArgs, flags });
} else if (command === "plugin") {
  pluginCommand({ commandArgs, flags });
} else if (command === "worktree" && commandArgs[0] === "place") {
  // Not routed through worktreeCommand/worktree.js: decidePlacement
  // (worktree-plan.js) itself calls back into worktree.js's worktreeAdd, so
  // wiring this here — the one module neither of them requires — avoids a
  // circular require between the two.
  const epic = getFlagValue("--epic", null);
  const story = getFlagValue("--story", null);

  if (flags.has("--dry-run")) {
    // place can create a worktree and has no preview: refuse rather than act.
    fail("worktree place does not support --dry-run; nothing was done.");
  }

  if (!epic || !story) {
    fail("worktree place requires --epic <dir> and --story <dir>.");
  }

  let result;
  try {
    result = decidePlacement({ cwd, epicPath: epic, storyPath: story });
  } catch (err) {
    fail(err.message);
  }

  if (flags.has("--json")) {
    log(JSON.stringify(result, null, 2));
  } else {
    log(`Chain: ${result.chainId} (story label ${result.label})`);
    log(`Location: ${result.location}${result.created ? " (new worktree)" : " (current checkout)"}`);
    if (result.created) {
      log("");
      log(
        `Reason: chain ${result.parallelTo.chainId} already occupies this checkout (${result.parallelTo.location}), ` +
          `so chain ${result.chainId} runs parallel to it in its own worktree.`,
      );
      log("");
      log("Next step:");
      log(`  cd ${path.relative(cwd, result.location) || result.location}`);
    }
  }
} else if (command === "worktree" && commandArgs[0] === "autoland") {
  // Not routed through worktreeCommand/worktree.js either, same reason as
  // `place`: autoLandIfChainFinished (worktree-plan.js) calls back into
  // worktree.js's worktreeLand.
  const epic = getFlagValue("--epic", null);
  const story = getFlagValue("--story", null);

  if (flags.has("--dry-run")) {
    // autoland merges and has no preview: `worktree land <name> --dry-run` is the preview.
    fail("worktree autoland does not support --dry-run; nothing was done. Preview a land with `ai-flow worktree land <name> --dry-run`.");
  }

  if (!epic || !story) {
    fail("worktree autoland requires --epic <dir> and --story <dir>.");
  }

  let result;
  try {
    result = autoLandIfChainFinished({ cwd, epicPath: epic, storyPath: story });
  } catch (err) {
    fail(err.message);
  }

  const reviewGateMessages = {
    "review-missing": `has no captured review for its STRICT-tier story "${result.story}"`,
    "review-stale": `has a stale review (the tree moved since capture) for its STRICT-tier story "${result.story}"`,
    "review-failed": `has a failing review for its STRICT-tier story "${result.story}"`,
    "review-unconfirmed": `needs one more clean review round after a failed one (STRICT: two in a row) for "${result.story}"`,
  };

  if (flags.has("--json")) {
    log(JSON.stringify(result, null, 2));
  } else if (result.landed) {
    if (result.output) log(result.output);
    if (result.note) log(result.note);
    log(`Landed: chain ${result.chainId} ("${result.worktreeName}") merged and its worktree removed.`);
    let stories = [story];
    try {
      stories = chainStoryPaths(cwd, epic, story);
    } catch {
      // best effort: the landed story alone is still said.
    }
    sayDeployTodos(cwd, { stories });
  } else if (result.shipped) {
    log(result.output);
    log(`Shipped (ship: story): chain ${result.chainId} goes out through its own pull request — nothing was merged locally.`);
    log(
      result.held
        ? `The PR is held — nothing will merge it yet: once the story it depends on is merged, run \`ai-flow ship\` again from ${result.held} to arm it.`
        : `Once GitHub merged it, run \`ai-flow worktree land ${result.worktreeName}\` from the primary checkout (or autoland again).`,
    );
    if (result.rerun) log(`The PR is still open: ${result.rerun}.`);
    if (result.note) log(result.note);
  } else if (result.reason === "chain-not-finished") {
    log(`Chain ${result.chainId} is not finished yet — nothing to land.`);
  } else if (reviewGateMessages[result.reason]) {
    log(`Chain ${result.chainId} ${reviewGateMessages[result.reason]} — run /flow-review before landing.`);
  } else {
    log(`Chain ${result.chainId} never left the primary checkout — nothing to land.`);
  }
} else if (command === "worktree") {
  worktreeCommand({
    commandArgs,
    from: getFlagValue("--from", null),
    deps: getFlagValue("--deps", null),
    story: getFlagValue("--story", null),
    dryRun: flags.has("--dry-run"),
    force: flags.has("--force"),
    reverify: flags.has("--reverify"),
    cwd,
  });
} else if (command === "vault") {
  vaultCommand({ commandArgs, flags, cwd });
} else if (command === "ship") {
  shipCommand({ getFlagValue, flags, cwd });
} else if (command === "protect") {
  protectCommand({ args: args.slice(1), flags, cwd });
} else if (command === "run") {
  runCommand({ getFlagValue, flags });
} else if (command === "hook") {
  hookCommand({ commandArgs, flags, cwd });
} else if (command === "proved") {
  require("./lib/proved").provedCommand({ cwd, getFlagValue, flags, log, fail });
} else if (command === "commands") {
  printCommands({
    json: flags.has("--json"),
  });
} else if (command === "uninstall") {
  uninstall({
    dryRun: flags.has("--dry-run"),
    force: flags.has("--force"),
    json: flags.has("--json"),
  });
} else if (command === "list-skills") {
  listSkills({
    json: flags.has("--json"),
  });
} else if (command === "version" || command === "--version" || command === "-v") {
  log(require("../package.json").version);
} else if (command === "help" || command === "--help" || command === "-h") {
  printHelp({ all: flags.has("--all") });
} else {
  fail(`unknown command "${command}". Run "ai-flow help".`);
}
