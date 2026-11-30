"use strict";

// Runs one notify command for notify.js, which waits on this process with
// `spawnSync`. Reads `{ shell, command, cwd, timeoutMs, payload }` on stdin,
// prints `{ ok, reason }` on stdout, always exits 0.
//
// On POSIX the command is spawned detached — its own process group — so the
// timeout kills the group (`process.kill(-pid)`): a shell's children die with
// it, even one that ignores its parent's death. On Windows a string runs through
// `cmd.exe` (Node's `shell: true`) and the timeout kills the process tree with
// `taskkill /pid <pid> /T /F` (only verified on Linux so far). Its stdout and
// stderr are discarded: they never reach the caller's output.

const fs = require("fs");
const { spawn, spawnSync } = require("child_process");

const job = JSON.parse(fs.readFileSync(0, "utf8"));
const posix = process.platform !== "win32";

let file;
let args;
let options = {};
if (job.shell) {
  if (posix) {
    file = "/bin/sh";
    args = ["-c", job.command];
  } else {
    file = job.command;
    args = [];
    options = { shell: true };
  }
} else {
  [file, ...args] = job.command;
}

let finished = false;
function finish(outcome) {
  if (finished) return;
  finished = true;
  clearTimeout(timer);
  process.stdout.write(`${JSON.stringify(outcome)}\n`, () => process.exit(0));
}

let child;

// The whole group (POSIX) or tree (Windows): `child.kill` alone would end only
// the shell and leave its children running.
function killAll() {
  if (!child) return;
  try {
    if (posix) process.kill(-child.pid, "SIGKILL");
    else spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
  } catch {
    // already gone, or taskkill missing: nothing more to do
  }
}

// The runner itself interrupted (Ctrl-C reaching the caller's process group,
// or the caller's SIGTERM backstop): the command's group goes with it, never
// orphaned. Installed before `spawn`, so no window leaves a started group
// behind. A SIGKILL cannot be caught; the backstop sends SIGTERM and only fires
// if this runner missed its own timeout, which it never should.
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(signal, () => {
    killAll();
    process.exit(0);
  });
}

try {
  child = spawn(file, args, {
    ...options,
    cwd: job.cwd,
    detached: posix,
    stdio: ["pipe", "ignore", "ignore"],
    windowsHide: true,
  });
} catch (error) {
  process.stdout.write(`${JSON.stringify({ ok: false, reason: `could not start: ${error.message}` })}\n`);
  process.exit(0);
}

const timer = setTimeout(() => {
  killAll();
  const what = posix ? "process group" : "process tree";
  finish({ ok: false, reason: `timed out after ${job.timeoutMs} ms; its ${what} was killed` });
}, job.timeoutMs);

child.on("error", (error) => finish({ ok: false, reason: `could not start: ${error.message}` }));
child.on("exit", (code, signal) => {
  if (code === 0) finish({ ok: true });
  else finish({ ok: false, reason: signal ? `killed by ${signal}` : `exited ${code}` });
});

child.stdin.on("error", () => {});
child.stdin.end(job.payload);
