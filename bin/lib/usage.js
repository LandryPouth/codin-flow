"use strict";

// The usage table: one source for `help --all` and for `<command> --help`.
// No requires on purpose — `--help` is answered before anything else loads, so
// asking for help cannot touch a file, git or the network.

const USAGE = `  ai-flow init [--target claude|codex|gemini|opencode|antigravity] [--opencode] [--minimal|--full] [--global] [--storage local] [--no-branch-per-epic] [--no-guard] [--with-skills|--no-skills] [--no-protect] [--force] [--dry-run]
  ai-flow upgrade [--global] [--with-skills|--no-skills] [--no-guard] [--force] [--dry-run] [--json]
  ai-flow doctor [--fix] [--strict] [--json]
  ai-flow status [--json]
  ai-flow next [--all] [--json]
  ai-flow todo [--all] [--json]   (read-only: counts first, before-deploy items, the rest summarised)
  ai-flow todo done <id> [--dry-run]  (ticks that one checkbox, nothing else)
  ai-flow todo drop <id> --reason "why" [--dry-run]  (sets it aside: ticked, dated, the reason kept)
  ai-flow story brief <story-dir>|--story <path> [--budget N] [--json]   (read-only: the handoff a fresh implementer starts a fix round from)
  ai-flow notify <event> --summary "text" [--story path] [--next command] [--report path]   (sends one event to the notify.command of your user config)
  ai-flow ideas [--json]   (what the repo names as next, with each ledger line's status)
  ai-flow ideas scan [--dry-run]   (appends it to docs/ideas.md)
  ai-flow idea plan|park <id>; ai-flow idea kill <id> "why"  [--dry-run] [--force: replace a status you wrote]
  ai-flow run [--story path | --epic name] [--driver none] [--dry-run] [--json]
  ai-flow verify --story path [--json] [--dry-run] [--claim refactor] [--test-exemption "reason"]
               [--policy-change "reason"] [--allow-plan-commands] [--clean-env] [--red-at-base]
  ai-flow verify [--json] [--dry-run] [--clean-env] [--red-at-base]   (no --story: active feature or no story)
  ai-flow bootstrap --scan [--force] [--dry-run] [--json]
  ai-flow recover scan [--history-limit N] [--json]
  ai-flow harness init|preflight|check|verify|evidence [--story path] [--json]
  ai-flow guard [--input file] [--json]   (PreToolUse hook: reads a tool call on stdin)
  ai-flow audit [--export] [--check] [--since iso] [--decisions] [--json] [--dry-run]
  ai-flow review capture --story path --verdict pass|fail [--reviewer self|subagent]
                [--accept "reason"]
                [--architecture|--tests|--security|--quality|--e2e quick|deep|skipped]
                [--p0 n] [--p1 n] [--p2 n] [--p3 n] [--json]
  ai-flow review pack <story-dir>|--story <path> [--budget N] [--blind | --findings-only | --file <path>]   (read-only: the one read a reviewer starts from)
  ai-flow trace [--story path] [--json]
  ai-flow archive <epic-dir | NN> [--dry-run] [--json]   (a finished, merged epic leaves the checkout)
  ai-flow archive --stories [<epic-dir | NN>] [--dry-run] [--json]   (finished, merged stories leave the checkout; the epic stays)
  ai-flow archive show <epic>/<NN> | <NN-MM> | <story-dir> [--json]   (print an archived story from its commit, without restoring it)
  ai-flow archive restore <epic>/<NN> | <NN-MM> | <story-dir> [--dry-run] [--json]   (bring an archived story back: files, epic line, INDEX.md record)
  ai-flow archive --refresh [--dry-run] [--json]   (rewrite epics/INDEX.md's live section: every epic, every story's written status)
  ai-flow report [--raw] [--json] [--out file]
  ai-flow scan [--changed | --staged | --diff <range>] [--json] [--explain <rule>]   (read-only: defects on the lines a diff added)
  ai-flow rules [<key>] [--json]   (every rule's value in this project and where it comes from)
  ai-flow docs check [--json] [--changed <base>] [paths...]   (backticked paths, npm/pnpm scripts and links a doc names that no longer resolve)
  ai-flow ci init [--force] [--dry-run]
  ai-flow plugin sync|check [--json] [--dry-run]
  ai-flow serve [--port <n>] [--dry-run] -- <command…>   (its port on 127.0.0.1, {port}/{host} in the command; stopped on worktree remove/land)
  ai-flow serve --list [--json]   (every server ai-flow serve recorded in this repository's checkouts)
  ai-flow worktree add <name>|--story <path> [--from ref] [--deps install|link|skip] [--dry-run]
  ai-flow worktree list
  ai-flow worktree remove <name> [--force] [--dry-run]
  ai-flow worktree lock --story <path>
  ai-flow worktree unlock [--story <path>] [--force]
  ai-flow worktree land <name>|--story <path> [--reverify] [--dry-run]
  ai-flow worktree place --epic <path> --story <path> [--json]
  ai-flow worktree autoland --epic <path> --story <path> [--json]
  ai-flow vault init <absolute path> [--adopt] [--dry-run] [--json]   (opt-in: records the vault in the user's global config)
  ai-flow vault status [--json]   (on or off, and which source decided: config, AI_FLOW_VAULT, or off)
  ai-flow vault export [--dry-run] [--json]   (one row per done story not yet in the vault; never a duplicate)
  ai-flow ship [--base ref] [--title text] [--draft] [--web] [--no-evidence] [--no-commit] [--all]
               [--auto-merge|--no-auto-merge] [--merge-method merge|squash|rebase] [--dry-run]
               (--auto-merge on GitHub may first protect the base: its CI checks required, nothing weakened)
  ai-flow protect [--branch name]... [--dry-run] [--json]   (GitHub: require the CI checks on the default branch and the base)
  ai-flow hook install|uninstall|status [--dry-run] [--json]
  ai-flow proved [--hook pre-push|pre-commit] [--remote <name>] [--json]   (read-only: exit 0 when the tree a hook commits or pushes was proved green by verify)
  ai-flow commands [--json]
  ai-flow uninstall [--global] [--dry-run] [--force] [--json]
  ai-flow list-skills [--json]
  ai-flow version
  ai-flow help [--all]`;

// A command's usage is its entry lines plus the indented continuation lines
// that follow them.
function usageFor(command) {
  const out = [];
  let inside = false;

  for (const line of USAGE.split("\n")) {
    const head = line.match(/^ {2}ai-flow (\S+)/);

    if (head) {
      inside = head[1] === command;
    }

    if (inside) {
      out.push(line);
    }
  }

  return out.length > 0 ? `Usage:\n${out.join("\n")}` : null;
}

// Commands that write answer to a closed set of flags: an unknown one (a typo
// such as `--hlep`) must stop the command, not be ignored while it installs.
const FLAGS = {
  init: [
    "--target", "--opencode", "--minimal", "--full", "--global", "--storage", "--no-branch-per-epic",
    "--no-guard", "--guard", "--with-skills", "--no-skills", "--no-protect", "--force", "--dry-run", "--help", "-h",
  ],
  protect: ["--branch", "--dry-run", "--json", "--help", "-h"],
  upgrade: ["--global", "--with-skills", "--no-skills", "--no-guard", "--force", "--dry-run", "--json", "--opencode", "--help", "-h"],
  uninstall: ["--global", "--dry-run", "--force", "--json", "--target", "--help", "-h"],
  // Read-only, but its one flag is easy to mistype into an empty-looking answer.
  todo: ["--json", "--all", "--dry-run", "--reason", "--help", "-h"],
  story: ["--story", "--budget", "--json", "--help", "-h"],
  // A hook's guard: a mistyped flag must not read as "not proved" forever.
  proved: ["--hook", "--remote", "--json", "--help", "-h"],
  // Writes outside the repository: a mistyped flag must not run the write.
  vault: ["--adopt", "--dry-run", "--json", "--help", "-h"],
  ideas: ["--json", "--dry-run", "--help", "-h"],
  notify: ["--summary", "--story", "--next", "--report", "--help", "-h"],
  idea: ["--dry-run", "--force", "--help", "-h"],
};

function unknownFlags(command, argv) {
  const known = FLAGS[command];

  if (!known) {
    return [];
  }

  return argv.filter((arg) => arg.startsWith("-") && !known.includes(arg.split("=")[0]));
}

module.exports = { USAGE, usageFor, unknownFlags };
