"use strict";

// The user's global config: $XDG_CONFIG_HOME/coding-flow/config.json, else
// ~/.config/coding-flow/config.json. One file per machine, owned by the user and
// never by a repository: what it holds (`notify.command` today, `vault.path`,
// `run.maxAgents` later) is never read from a project's .coding-flow/config.json.
//
// The one reader of that file. A missing file is an empty config; a file that
// exists and does not parse is an empty config too (never a crash), reported by
// `doctor` through `readMachineConfigReport`. Nothing here writes it except
// `writeMachineSection`, which refuses to replace a file it could not read.

const fs = require("fs");
const os = require("os");
const path = require("path");

const { writeJson } = require("./util");
const { withFileLock } = require("./placement-store");

function homeDir(env) {
  return env.HOME || os.homedir();
}

// XDG: an unset, empty or relative value is ignored and the default is used.
function xdgDir(env, name, fallback) {
  const value = env[name];
  return value && path.isAbsolute(value) ? value : path.join(homeDir(env), fallback);
}

function machineConfigPath(env = process.env) {
  return path.join(xdgDir(env, "XDG_CONFIG_HOME", ".config"), "coding-flow", "config.json");
}

// Machine state that is not configuration (the notify log): XDG state.
function machineStateDir(env = process.env) {
  return path.join(xdgDir(env, "XDG_STATE_HOME", path.join(".local", "state")), "coding-flow");
}

// `{ file, exists, unreadable, error, config }`: what doctor reports. `config`
// is always a plain object.
function readMachineConfigReport(env = process.env) {
  const file = machineConfigPath(env);
  if (!fs.existsSync(file)) return { file, exists: false, unreadable: false, error: null, config: {} };
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  } catch (error) {
    return { file, exists: true, unreadable: true, error: error.message, config: {} };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { file, exists: true, unreadable: true, error: "not a JSON object", config: {} };
  }
  return { file, exists: true, unreadable: false, error: null, config: parsed };
}

// The config as an object. `strict`: a file that exists and cannot be read is an
// error instead of an empty config — for a caller about to write it back.
function readMachineConfig(env = process.env, { strict = false } = {}) {
  const report = readMachineConfigReport(env);
  if (report.unreadable && strict) {
    throw new Error(`${report.file} is not valid JSON; fix it by hand, nothing was changed`);
  }
  return report.config;
}

// One top-level section (`notify`, `vault`, ...) as an object, `{}` otherwise.
function machineSection(name, env = process.env) {
  const value = readMachineConfig(env)[name];
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

// Merges `section` into one top-level key and writes the file. Refuses (throws)
// when the existing file cannot be read: it is the user's, never overwritten.
// The read and the write run under `config.json.lock`, so two writers of
// different sections never drop each other's change. A symlinked config.json
// is written through its target (the link stays) and keeps its mode.
function writeMachineSection(name, values, env = process.env) {
  const file = machineConfigPath(env);
  withFileLock(`${file}.lock`, () => {
    const config = readMachineConfig(env, { strict: true });
    const current = config[name] && typeof config[name] === "object" && !Array.isArray(config[name]) ? config[name] : {};
    const target = fs.existsSync(file) ? fs.realpathSync(file) : file;
    const mode = fs.existsSync(target) ? fs.statSync(target).mode & 0o7777 : undefined;
    writeJson(target, { ...config, [name]: { ...current, ...values } }, { mode });
  });
}

module.exports = {
  machineConfigPath,
  machineStateDir,
  readMachineConfig,
  readMachineConfigReport,
  machineSection,
  writeMachineSection,
};
