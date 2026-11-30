"use strict";

// Runs one shell command in its own process group, for `runValidationCommand` on
// POSIX: `node group-run.js <graceMs> <channelFd|-> <command>`.
//
// `spawnSync` gives no pid until it returns, and its timeout kills the shell
// alone: what the shell started is reparented and keeps running. This wrapper
// sits between them. `spawnSync` starts it in ai-flow's own process group, so a
// Ctrl-C at the terminal reaches it; it starts the command with `detached`, which
// gives the command a group of its own, and then:
//
// - forwards SIGINT, SIGHUP, SIGQUIT and SIGTERM to that group. A SIGTERM is
//   also how the `spawnSync` timeout (or its output overflow) arrives: the group then gets
//   `graceMs` to exit and is sent SIGKILL;
// - does the same, unasked, once its parent is gone (ai-flow killed outright);
// - exits as the command did: its exit code, or the same signal.
//
// It holds no stdio of its own: the command inherits the pipes `spawnSync` reads,
// so the output, and the wait for a background child still holding them, are
// unchanged. A process that leaves the group itself (`setsid`, its own
// `detached`) is out of reach. `detached` is `setsid()`: the command starts a
// session of its own, with no controlling terminal, so opening `/dev/tty` fails
// at once (ENXIO) instead of prompting — a change for a command that finished
// normally before (observed: git's username prompt, ssh-keygen's passphrase
// prompt; the way out is a credential helper, `GIT_ASKPASS`, `ssh-agent` or
// `SSH_ASKPASS`); and Ctrl-Z is not forwarded.
//
// `<channelFd>` is a pipe the command never sees (only fds 0-2 are passed on):
// ai-flow opens fd 3; `-` means none, since an fd 3 nobody opened may be one of
// Node's own. The wrapper writes `pgid <n>` there as soon as the command starts,
// so ai-flow can stop the group itself when the wrapper is already gone (a
// `server & echo started`: the shell exits, the wrapper with it, and the
// background child keeps the pipes until the timeout). When the command dies by
// a signal it writes `signal <name>` too, because the wrapper cannot die by every
// signal itself: Node ignores SIGPIPE, and SIGUSR1 starts its inspector.

const fs = require("fs");
const { spawn } = require("child_process");

const FORWARDED = ["SIGINT", "SIGHUP", "SIGTERM", "SIGQUIT"];
// Signals this process cannot die by: they are reported, and it exits 1.
const UNDYING = ["SIGPIPE", "SIGUSR1"];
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

let channel = null;

// Best effort: a channel ai-flow closed is not an error.
function report(line) {
  if (channel === null) {
    return;
  }
  try {
    fs.writeSync(channel, `${line}\n`);
  } catch {
    // No channel.
  }
}

function exitAs(code, signal) {
  for (const each of FORWARDED) {
    process.removeAllListeners(each);
  }
  if (signal) {
    report(`signal ${signal}`);
    if (!UNDYING.includes(signal)) {
      process.kill(process.pid, signal);
    }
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

function main([graceArg, channelArg, command]) {
  const graceMs = Number(graceArg) >= 0 ? Number(graceArg) : 2000;
  channel = Number.isInteger(Number(channelArg)) && Number(channelArg) > 2 ? Number(channelArg) : null;
  const env = { ...process.env };
  delete env[SAVED_NODE_OPTIONS];
  if (process.env[SAVED_NODE_OPTIONS] !== undefined) {
    env.NODE_OPTIONS = process.env[SAVED_NODE_OPTIONS];
  }
  // The handlers come first, so no SIGTERM finds this process without one once
  // the command may exist; until there is a group, a SIGTERM just ends it.
  let pgid = null;
  let stopping = false;
  const stop = (signal) => {
    if (stopping) {
      return;
    }
    stopping = true;
    if (!pgid) {
      exitAs(null, signal);
      return;
    }
    stopGroup(pgid, graceMs, () => exitAs(null, signal));
  };
  process.on("SIGTERM", () => stop("SIGTERM"));
  for (const each of ["SIGINT", "SIGHUP", "SIGQUIT"]) {
    process.on(each, () => pgid && signalGroup(pgid, each));
  }

  const child = spawn(command, [], { shell: true, detached: true, stdio: "inherit", env });
  pgid = child.pid || null;
  if (pgid) {
    report(`pgid ${pgid}`);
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

module.exports = { SAVED_NODE_OPTIONS, groupAlive, signalGroup };
