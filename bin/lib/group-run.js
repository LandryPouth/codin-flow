"use strict";

// Runs one shell command in its own process group, for `runValidationCommand` on
// POSIX: `node group-run.js <graceMs> <command>`.
//
// `spawnSync` gives no pid until it returns, and its timeout kills the shell
// alone: what the shell started is reparented and keeps running. This wrapper
// sits between them. `spawnSync` starts it in ai-flow's own process group, so a
// Ctrl-C at the terminal reaches it; it starts the command with `detached`, which
// gives the command a group of its own, and then:
//
// - forwards SIGINT, SIGHUP and SIGTERM to that group. A SIGTERM is also how the
//   `spawnSync` timeout (or its output overflow) arrives: the group then gets
//   `graceMs` to exit and is sent SIGKILL;
// - does the same, unasked, once its parent is gone (ai-flow killed outright);
// - exits as the command did: its exit code, or the same signal.
//
// It holds no stdio of its own: the command inherits the pipes `spawnSync` reads,
// so the output, and the wait for a background child still holding them, are
// unchanged. A process that leaves the group itself (`setsid`, its own
// `detached`) is out of reach.

const { spawn } = require("child_process");

const FORWARDED = ["SIGINT", "SIGHUP", "SIGTERM"];
const POLL_MS = 50;
const PARENT_POLL_MS = 500;

// The variable ai-flow moved NODE_OPTIONS into, so it applies to the command and
// not to this wrapper (an `--inspect-brk` there would hang every verify).
const SAVED_NODE_OPTIONS = "CODING_FLOW_GROUP_NODE_OPTIONS";

function groupAlive(pgid) {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

function signalGroup(pgid, signal) {
  try {
    process.kill(-pgid, signal);
  } catch {
    // Already gone.
  }
}

function exitAs(code, signal) {
  for (const each of FORWARDED) {
    process.removeAllListeners(each);
  }
  if (signal) {
    process.kill(process.pid, signal);
  }
  process.exit(code == null ? 1 : code);
}

// SIGTERM, then SIGKILL once `graceMs` passed with the group still there.
function stopGroup(pgid, graceMs, done) {
  signalGroup(pgid, "SIGTERM");
  const deadline = Date.now() + graceMs;
  const poll = setInterval(() => {
    if (!groupAlive(pgid) || Date.now() >= deadline) {
      clearInterval(poll);
      if (groupAlive(pgid)) {
        signalGroup(pgid, "SIGKILL");
      }
      done();
    }
  }, POLL_MS);
}

function main([graceArg, command]) {
  const graceMs = Number(graceArg) >= 0 ? Number(graceArg) : 2000;
  const env = { ...process.env };
  delete env[SAVED_NODE_OPTIONS];
  if (process.env[SAVED_NODE_OPTIONS] !== undefined) {
    env.NODE_OPTIONS = process.env[SAVED_NODE_OPTIONS];
  }
  const child = spawn(command, [], { shell: true, detached: true, stdio: "inherit", env });
  const pgid = child.pid;
  let stopping = false;
  const stop = (signal) => {
    if (stopping) {
      return;
    }
    stopping = true;
    stopGroup(pgid, graceMs, () => exitAs(null, signal));
  };

  process.on("SIGTERM", () => stop("SIGTERM"));
  for (const each of ["SIGINT", "SIGHUP"]) {
    process.on(each, () => signalGroup(pgid, each));
  }
  const parent = process.ppid;
  setInterval(() => {
    if (process.ppid !== parent) {
      stop("SIGTERM");
    }
  }, PARENT_POLL_MS).unref();

  child.on("error", () => exitAs(127, null));
  child.on("exit", (code, signal) => {
    if (!stopping) {
      exitAs(code, signal);
    }
  });
}

if (require.main === module) {
  main(process.argv.slice(2));
}

module.exports = { SAVED_NODE_OPTIONS };
