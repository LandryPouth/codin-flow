"use strict";

// `ai-flow vault init|status|export` (story 21-02). The writing is vault.js's;
// this file parses the arguments and says what happened.

const { log, fail } = require("./util");
const { vaultInit, vaultStatus, exportLanded, vaultState } = require("./vault");
const { backfillPayloads } = require("./vault-land");

function printInit(result) {
  const verb = result.dryRun ? "would add" : "added";
  log(`Vault: ${result.path}${result.dryRun ? " (dry run, nothing written)" : ""}`);
  log(result.created.length ? `  ${verb}: ${result.created.join(", ")}` : "  layout: already there, nothing added");
  if (result.readme) log(`  ${verb}: coding-flow/README.md`);
  if (result.ignore) log(`  ${verb}: coding-flow/.gitignore (the vault lock and temp files)`);
  log(result.recorded ? `  ${result.dryRun ? "would record" : "recorded"} vault.path in ${result.configFile}` : `  already recorded in ${result.configFile}`);
  if (result.committed) log("  committed what it added under coding-flow/ in the vault (nothing pushed)");
}

function printStatus(status) {
  if (!status.on) {
    log(status.source === "env" ? "Vault: off (AI_FLOW_VAULT=0)" : "Vault: off (no vault configured; `ai-flow vault init <path>` turns it on)");
    return;
  }
  log(`Vault: on (from ${status.source === "env" ? "AI_FLOW_VAULT" : "the global config"})`);
  log(`  path: ${status.path}${status.problem ? ` — ${status.problem}` : status.exists ? "" : " — missing"}`);
  log(`  project: ${status.alias}`);
  log(`  landed rows: ${status.landedRows}, events: ${status.events}`);
  log(`  last landed: ${status.lastExport || "none yet"}`);
}

function printExport(result) {
  if (!result) {
    log("Vault: off — nothing exported.");
    return;
  }
  const verb = result.dryRun ? "would write" : "wrote";
  log(`Vault: ${verb} ${result.rows} landed row(s) for ${result.alias}; ${result.skipped} already there.`);
  for (const file of result.files) log(`  ${file}`);
  if (result.committed) log("  committed in the vault (nothing pushed)");
}

function vaultCommand({ commandArgs, flags, cwd, env = process.env }) {
  const sub = commandArgs[0];
  const json = flags.has("--json");
  const dryRun = flags.has("--dry-run");
  const say = (result, print) => (json ? log(JSON.stringify(result, null, 2)) : print(result));

  try {
    if (sub === "init") {
      const target = commandArgs.slice(1).find((arg) => !arg.startsWith("-"));
      if (!target) fail("vault init requires an absolute path: ai-flow vault init <path> [--adopt] [--dry-run]");
      say(vaultInit(target, { adopt: flags.has("--adopt"), dryRun, env }), printInit);
    } else if (sub === "status") {
      say(vaultStatus({ root: cwd, env }), printStatus);
    } else if (sub === "export") {
      const result = vaultState(env).on ? exportLanded(backfillPayloads(cwd), { root: cwd, env, dryRun }) : null;
      say(result, printExport);
    } else {
      fail(`unknown vault subcommand: "${sub || ""}". Use init, status or export.`);
    }
  } catch (err) {
    fail(`vault ${sub}: ${err.message}`);
  }
}

module.exports = { vaultCommand };
