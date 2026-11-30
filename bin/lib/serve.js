"use strict";

// Story 35-02: `ai-flow serve` gives a story's dev server an address of its
// own. The port belongs to the checkout (a stable slot in `serve.ports`, the
// next free one when taken), the server is asked to listen on 127.0.0.1 only
// (env and `{port}`/`{host}` tokens), the URL is printed once the port
// answers, and the process is recorded in the checkout's
// `.coding-flow/worktree-processes.json` so `worktree remove` and `land` stop
// it — and only it — before the directory goes.
//
// Only what serve started is ever signalled: a record whose pid now belongs to
// another process (start time or cwd changed), or whose start time cannot be
// read on either side, is left alone. Nothing here scans for processes to
// stop.

const { spawn, execFileSync } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const net = require("net");
const os = require("os");
const path = require("path");

const { canonicalPath, samePath } = require("./util");
const { readConfig } = require("./config");
const { gitCommonDir, withFileLock } = require("./placement-store");
const { defaultOf } = require("./rules-registry");

const HOST = "127.0.0.1";
const RECORD_FILE = path.join(".coding-flow", "worktree-processes.json");
const EXCLUDE_LINE = "/.coding-flow/worktree-processes.json";
const READY_POLL_MS = 250;
const STOP_POLL_MS = 100;
const FORWARDED_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"];

function envMs(env, name, fallback) {
  const value = Number(env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

// How long a recorded server gets between SIGTERM and SIGKILL, and how long
// serve waits for the port to answer. The variables exist for tests.
const stopGraceMs = (env = process.env) => envMs(env, "CODING_FLOW_SERVE_STOP_MS", 10000);
const readyTimeoutMs = (env = process.env) => envMs(env, "CODING_FLOW_SERVE_READY_MS", 60000);

// --- ports -------------------------------------------------------------------

function parseRange(value) {
  if (typeof value !== "string") return null;
  const match = /^\s*(\d{1,5})\s*(?:-\s*(\d{1,5})\s*)?$/.exec(value);
  if (!match) return null;
  const low = Number(match[1]);
  const high = match[2] === undefined ? low : Number(match[2]);
  if (low < 1 || high > 65535 || low > high) return null;
  return { low, high, text: `${low}-${high}` };
}

// `serve.ports` as serve applies it: "low-high" (or one port); anything else
// reads as the default.
function servePortRange(config) {
  const raw = config && config.serve && typeof config.serve === "object" ? config.serve.ports : undefined;
  return parseRange(raw) || parseRange(defaultOf("serve.ports"));
}

function hashOf(text) {
  return crypto.createHash("sha1").update(text).digest();
}

// The checkout's own port: a stable hash of its real path, inside the range.
function slotPort(checkout, range) {
  const size = range.high - range.low + 1;
  return range.low + (hashOf(canonicalPath(checkout)).readUInt32BE(0) % size);
}

// Every port of the range, from the checkout's slot upwards, wrapping once.
function candidatePorts(checkout, range) {
  const slot = slotPort(checkout, range);
  const ports = [];
  for (let port = slot; port <= range.high; port += 1) ports.push(port);
  for (let port = range.low; port < slot; port += 1) ports.push(port);
  return ports;
}

function portIsFree(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();
    server.once("error", () => resolve(false));
    server.listen({ port, host: HOST, exclusive: true }, () => server.close(() => resolve(true)));
  });
}

function portAnswers(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: HOST });
    const done = (answered) => {
      socket.destroy();
      resolve(answered);
    };
    socket.setTimeout(1000, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

// A LISTEN row (state 0A) on the port bound to 0.0.0.0 or ::. Linux only:
// elsewhere there is no /proc/net and the check is skipped.
function listensOnAllInterfaces(port, procNet = "/proc/net") {
  for (const file of ["tcp", "tcp6"]) {
    let text = "";
    try {
      text = fs.readFileSync(path.join(procNet, file), "utf8");
    } catch {
      continue;
    }
    for (const line of text.split("\n").slice(1)) {
      const cols = line.trim().split(/\s+/);
      if (cols.length < 4 || cols[3] !== "0A") continue;
      const [address, portHex] = cols[1].split(":");
      if (parseInt(portHex, 16) === port && /^0+$/.test(address)) return true;
    }
  }
  return false;
}

// --- processes ---------------------------------------------------------------

// Linux: /proc/<pid>/stat — the state, the process group (field 5) and the
// start time (field 22, clock ticks since boot, fixed for the life of the
// process).
function procStat(pid) {
  try {
    const text = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    const fields = text.slice(text.lastIndexOf(")") + 2).split(" ");
    return { state: fields[0], pgrp: fields[2], start: fields[19] };
  } catch {
    return null;
  }
}

function processStartTime(pid) {
  if (process.platform === "linux") {
    const stat = procStat(pid);
    return stat ? stat.start : null;
  }
  // `lstart` is printed in the locale's format and the time zone's time: both
  // are fixed, so the read when serve records and the read when it stops agree.
  try {
    return (
      execFileSync("ps", ["-o", "lstart=", "-p", String(pid)], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        env: { ...process.env, LC_ALL: "C", TZ: "UTC" },
      }).trim() || null
    );
  } catch {
    return null;
  }
}

function isAlive(pid) {
  if (process.platform === "linux") {
    const stat = procStat(pid);
    return Boolean(stat && stat.state !== "Z" && stat.state !== "X");
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === "EPERM";
  }
}

const ANOTHER_PROCESS = "that pid is now another process";

// Why a live recorded pid is not the process serve started, or null when it
// is: same start time and, where it can be read (Linux), same working
// directory. A start time missing on either side (no `ps`, as on Windows, or
// an old record) is never a match, nor is an unreadable cwd on Linux.
function mismatch(record) {
  const started = processStartTime(record.pid);
  if (!started || !record.startTime) return "its start time cannot be checked here";
  if (started !== record.startTime) return ANOTHER_PROCESS;
  if (process.platform !== "linux") return null;
  try {
    return samePath(fs.readlinkSync(`/proc/${record.pid}/cwd`), record.cwd) ? null : ANOTHER_PROCESS;
  } catch {
    return "its working directory cannot be read";
  }
}

function isRecordedProcess(record) {
  return isAlive(record.pid) && mismatch(record) === null;
}

// The server runs in its own process group (spawned detached): signalling the
// group reaches what it started too (npm → next → workers). A reservation
// (serve's own pid, before its child exists) is signalled alone: serve is not
// the leader of a group of its own.
function signalRecord(record, signal) {
  try {
    process.kill(record.reserved || process.platform === "win32" ? record.pid : -record.pid, signal);
    return true;
  } catch {
    return false;
  }
}

// Linux: a group whose processes are all zombies (exited, not yet reaped) is
// gone, though kill(-pgid, 0) still succeeds on it.
function groupHasLiveMember(pgid) {
  let names;
  try {
    names = fs.readdirSync("/proc");
  } catch {
    return true;
  }
  return names.some((name) => {
    if (!/^\d+$/.test(name)) return false;
    const stat = procStat(name);
    return Boolean(stat && stat.pgrp === String(pgid) && stat.state !== "Z" && stat.state !== "X");
  });
}

function recordRunning(record) {
  if (record.reserved) return isAlive(record.pid);
  if (!signalRecord(record, 0)) return false;
  return process.platform !== "linux" || groupHasLiveMember(record.pid);
}

function waitUntil(predicate, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  const pause = new Int32Array(new SharedArrayBuffer(4));
  while (Date.now() < deadline) {
    if (predicate()) return true;
    Atomics.wait(pause, 0, 0, STOP_POLL_MS);
  }
  return predicate();
}

// SIGTERM to every group at once, one grace period for all of them, then
// SIGKILL to what still runs: a worktree with several stubborn servers waits
// once, not once per server, inside land's lock.
function stopProcesses(records, graceMs) {
  for (const record of records) signalRecord(record, "SIGTERM");
  waitUntil(() => !records.some(recordRunning), graceMs);
  const stubborn = new Set(records.filter(recordRunning));
  for (const record of stubborn) signalRecord(record, "SIGKILL");
  if (stubborn.size) waitUntil(() => ![...stubborn].some(recordRunning), 2000);
  return records.map((record) => (stubborn.has(record) ? "killed" : "stopped"));
}

// --- records -----------------------------------------------------------------

function recordPath(checkout) {
  return path.join(checkout, RECORD_FILE);
}

function validRecord(entry) {
  return Boolean(entry && Number.isInteger(entry.pid) && entry.pid > 0 && Number.isInteger(entry.port));
}

function readRecordFile(checkout) {
  try {
    const data = JSON.parse(fs.readFileSync(recordPath(checkout), "utf8"));
    return data && typeof data === "object" ? data : {};
  } catch {
    return {};
  }
}

function readRecords(checkout) {
  const { processes } = readRecordFile(checkout);
  return Array.isArray(processes) ? processes.filter(validRecord) : [];
}

// An empty list removes the file, and the `.coding-flow/` directory too when
// serve created it and it is empty again. A checkout whose directory is gone
// (the worktree was removed while serve ran) is never recreated.
function writeRecords(checkout, list) {
  const file = recordPath(checkout);
  const dir = path.dirname(file);
  if (list.length === 0) {
    const { createdDir } = readRecordFile(checkout);
    fs.rmSync(file, { force: true });
    if (createdDir === true) {
      try {
        fs.rmdirSync(dir); // only when empty: anything else in it stays
      } catch {
        // not empty, or already gone
      }
    }
    return;
  }
  if (!fs.existsSync(checkout)) return;
  const createdDir = fs.existsSync(dir) ? readRecordFile(checkout).createdDir === true : true;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify({ version: 1, createdDir, processes: list }, null, 2)}\n`);
}

// One lock for every record of the repository, in the git common dir outside
// the working trees: a held lock never makes a worktree dirty or blocks
// `git worktree remove`, and choosing a port (which reads every checkout's
// record) is serialized with every write. null when the checkout is gone or
// is no longer a git checkout (removed meanwhile).
function lockPath(checkout) {
  if (!fs.existsSync(checkout)) return null;
  try {
    return path.join(gitCommonDir(checkout), "coding-flow", "serve", "records.lock");
  } catch {
    return null;
  }
}

function withRecordsLock(checkout, fn) {
  const lock = lockPath(checkout);
  return lock ? withFileLock(lock, fn) : undefined;
}

function updateRecords(checkout, change) {
  withRecordsLock(checkout, () => writeRecords(checkout, change(readRecords(checkout))));
}

// The record is runtime state, never work: git ignores it through the
// repository's own info/exclude (not a tracked file), so `ship` never commits
// it and `worktree remove` never sees it as uncommitted.
function ensureRecordExcluded(checkout) {
  try {
    const file = path.join(gitCommonDir(checkout), "info", "exclude");
    const content = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
    if (content.split(/\r?\n/).some((line) => line.trim() === EXCLUDE_LINE)) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const lead = content.length && !content.endsWith("\n") ? "\n" : "";
    fs.appendFileSync(file, `${lead}# ai-flow serve: runtime state\n${EXCLUDE_LINE}\n`);
  } catch {
    // Not fatal: worktree.js also skips the file in its dirty check.
  }
}

// --- stop on remove / land ---------------------------------------------------

// Stops every server recorded in this checkout, then drops the record. Never
// throws, never exits: it runs inside land's lock. A dead pid is dropped
// silently; a pid that is now another process is reported and not signalled.
function stopRecordedServers(checkout, { graceMs = stopGraceMs() } = {}) {
  const outcomes = [];
  try {
    const ours = [];
    for (const record of readRecords(checkout)) {
      if (!isAlive(record.pid)) continue;
      const reason = mismatch(record);
      if (reason) outcomes.push({ ...record, outcome: "foreign", reason });
      else ours.push(record);
    }
    const stopped = stopProcesses(ours, graceMs);
    ours.forEach((record, i) => outcomes.push({ ...record, outcome: stopped[i], graceMs }));
    updateRecords(checkout, () => []);
  } catch (err) {
    outcomes.push({ outcome: "error", message: err.message });
  }
  return outcomes;
}

function stopLine(o) {
  const what = `pid ${o.pid} (port ${o.port}, ${o.command})`;
  if (o.outcome === "stopped") return `serve: stopped ${what}`;
  if (o.outcome === "killed") return `serve: killed ${what}: still running ${o.graceMs / 1000} s after SIGTERM`;
  if (o.outcome === "foreign") return `serve: left ${what} alone: ${o.reason || ANOTHER_PROCESS}`;
  return `serve: could not read or clear the recorded servers: ${o.message}`;
}

// How many recorded servers still run, for the dry runs of remove and land.
function liveServerCount(checkout) {
  return readRecords(checkout).filter(isRecordedProcess).length;
}

// --- list --------------------------------------------------------------------

function nameOf(checkout) {
  const base = path.basename(checkout);
  const story = /^story-\d+-\d+/.exec(base);
  return story ? story[0] : base;
}

function listServers(cwd) {
  const { entries } = require("./worktree").collectWorktrees(cwd);
  return entries.flatMap((entry) =>
    readRecords(entry.path).map((record) => ({
      name: nameOf(entry.path),
      checkout: entry.path,
      branch: entry.branch || null,
      pid: record.pid,
      port: record.port,
      url: `http://${HOST}:${record.port}`,
      command: record.command,
      alive: isRecordedProcess(record),
    })),
  );
}

function printList(servers, json) {
  if (json) {
    process.stdout.write(`${JSON.stringify({ servers }, null, 2)}\n`);
    return;
  }
  if (servers.length === 0) {
    process.stdout.write("No server recorded by ai-flow serve in this repository.\n");
    return;
  }
  for (const s of servers) {
    process.stdout.write(`  ${s.name}  ${s.url}  ${s.alive ? "alive" : "not running"}  pid ${s.pid}  ${s.command}\n`);
  }
}

// --- run ---------------------------------------------------------------------

function say(line) {
  process.stderr.write(`serve: ${line}\n`);
}

function failWith(message) {
  process.stderr.write(`Error: ${message}\n`);
  return 1;
}

function checkoutOf(cwd) {
  try {
    return execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
}

function withTokens(argv, port) {
  return argv.map((arg) => arg.split("{port}").join(String(port)).split("{host}").join(HOST));
}

// Ports already held by a live recorded server (or reservation) of this
// repository.
function recordedPorts(cwd) {
  return new Set(listServers(cwd).filter((s) => s.alive).map((s) => s.port));
}

// Under the repository's records lock: the port is claimed only when no live
// record of the repository holds it, and serve's own pid then holds it in
// this checkout's record until the child's pid replaces it. Two serves that
// both found the port free to bind never both get it.
function reservePort({ cwd, checkout, command }, port) {
  const claimed = withRecordsLock(checkout, () => {
    if (recordedPorts(cwd).has(port)) return false;
    const reservation = {
      pid: process.pid,
      startTime: processStartTime(process.pid),
      cwd: canonicalPath(process.cwd()),
      port,
      command: command.join(" "),
      reserved: true,
      startedAt: new Date().toISOString(),
    };
    ensureRecordExcluded(checkout);
    writeRecords(checkout, [...readRecords(checkout).filter((r) => r.pid !== process.pid), reservation]);
    return true;
  });
  return claimed === true;
}

// Free = a bind on 127.0.0.1 succeeds and no live record holds it. With
// `reserve` (a real run) the port is also reserved; a dry run only reads.
async function pickPort({ cwd, checkout, config, explicit, command, reserve }) {
  let held = null;
  const claim = (port) => {
    if (reserve) return reservePort({ cwd, checkout, command }, port);
    held = held || recordedPorts(cwd);
    return !held.has(port);
  };
  if (explicit !== null) {
    const ok = (await portIsFree(explicit)) && claim(explicit);
    return ok ? { port: explicit } : { error: `port ${explicit} is taken (--port has no fallback)` };
  }
  const range = servePortRange(config);
  for (const port of candidatePorts(checkout, range)) {
    if ((await portIsFree(port)) && claim(port)) return { port };
  }
  return { error: `no free port in serve.ports ${range.text}` };
}

async function watchReady(port, state, env) {
  const deadline = Date.now() + readyTimeoutMs(env);
  while (!state.exited && Date.now() < deadline) {
    if (await portAnswers(port)) {
      state.ready = true;
      say(`http://${HOST}:${port}`);
      if (process.platform === "linux" && listensOnAllInterfaces(port)) {
        say(
          `warning: port ${port} listens on all interfaces: the app is reachable on the local network. ` +
            "Pass -H {host} (or the tool's own host flag) to keep it on 127.0.0.1.",
        );
      }
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, READY_POLL_MS));
  }
  if (!state.exited) say(`port ${port} did not answer within ${readyTimeoutMs(env) / 1000} s; the server keeps running`);
}

function startChild(argv, { cwd, port, env }) {
  return spawn(argv[0], argv.slice(1), {
    cwd,
    env: { ...env, PORT: String(port), HOST, HOSTNAME: HOST },
    stdio: "inherit",
    detached: process.platform !== "win32",
  });
}

function recordChild(checkout, cwd, child, argv, port) {
  const record = {
    pid: child.pid,
    startTime: processStartTime(child.pid),
    cwd: canonicalPath(cwd),
    port,
    command: argv.join(" "),
    startedAt: new Date().toISOString(),
  };
  ensureRecordExcluded(checkout);
  updateRecords(checkout, (list) => [...list.filter((r) => r.pid !== child.pid && r.pid !== process.pid), record]);
}

// The child's entry and serve's own reservation, whichever is there.
function dropRecord(checkout, child) {
  try {
    updateRecords(checkout, (list) => list.filter((r) => r.pid !== child.pid && r.pid !== process.pid));
  } catch (err) {
    say(`could not clear the record: ${err.message}`);
  }
}

function superviseChild(child, { checkout, cwd, argv, port, env }) {
  const state = { ready: false, exited: false };
  const forward = (signal) => child.pid && signalRecord({ pid: child.pid }, signal);
  for (const signal of FORWARDED_SIGNALS) process.on(signal, forward);

  return new Promise((resolve) => {
    child.once("error", (err) => {
      state.exited = true;
      dropRecord(checkout, child);
      failWith(`cannot run "${argv[0]}": ${err.message}`);
      resolve(127);
    });
    child.once("exit", (code, signal) => {
      state.exited = true;
      for (const name of FORWARDED_SIGNALS) process.removeListener(name, forward);
      dropRecord(checkout, child);
      const status = code !== null ? code : 128 + (os.constants.signals[signal] || 0);
      if (!state.ready) say(`${argv.join(" ")} exited before port ${port} answered (exit ${code !== null ? code : signal})`);
      resolve(status);
    });
    if (child.pid) {
      recordChild(checkout, cwd, child, argv, port);
      watchReady(port, state, env);
    }
  });
}

async function serveRun({ cwd, projectRoot, command, port: explicit = null, dryRun = false, env = process.env }) {
  const checkout = checkoutOf(cwd);
  if (!checkout) return failWith("serve runs inside a git checkout (primary or worktree).");
  if (command.length === 0) return failWith("serve needs a command: ai-flow serve [--port <n>] -- <command…>");

  let picked;
  try {
    picked = await pickPort({ cwd, checkout, config: readConfig(projectRoot || cwd), explicit, command, reserve: !dryRun });
  } catch (err) {
    return failWith(`could not choose a port: ${err.message}`);
  }
  if (picked.error) return failWith(picked.error);
  const argv = withTokens(command, picked.port);

  if (dryRun) {
    say(`dry run: would run "${argv.join(" ")}" with PORT=${picked.port} HOST=${HOST} HOSTNAME=${HOST}`);
    say(`dry run: http://${HOST}:${picked.port} — nothing started, nothing recorded`);
    return 0;
  }
  const child = startChild(argv, { cwd, port: picked.port, env });
  return superviseChild(child, { checkout, cwd, argv, port: picked.port, env });
}

// --- CLI ---------------------------------------------------------------------

const OPTIONS = new Set(["--port", "--list", "--json", "--dry-run"]);

// Serve's own options come first; the command is everything after `--` (or
// from the first argument that is not one of them). The command's own flags
// are never read as serve's.
function parseServeArgs(args) {
  const out = { port: null, list: false, json: false, dryRun: false, command: [], error: null };
  let i = 0;
  for (; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--") {
      i += 1;
      break;
    }
    if (arg === "--port" || arg.startsWith("--port=")) {
      const value = arg === "--port" ? args[(i += 1)] : arg.slice("--port=".length);
      const port = Number(value);
      if (!Number.isInteger(port) || port < 1 || port > 65535) out.error = `--port needs a port number (1-65535), got "${value}"`;
      out.port = port;
    } else if (OPTIONS.has(arg)) {
      out[{ "--list": "list", "--json": "json", "--dry-run": "dryRun" }[arg]] = true;
    } else if (arg.startsWith("-")) {
      out.error = `unknown flag "${arg}" for serve (put the command after --)`;
    } else {
      break;
    }
  }
  out.command = args.slice(i);
  return out;
}

async function serveCli(args, { cwd = process.cwd(), projectRoot } = {}) {
  const opts = parseServeArgs(args);
  if (opts.error) return failWith(opts.error);
  if (opts.list) {
    if (opts.command.length) return failWith("serve --list takes no command.");
    printList(listServers(cwd), opts.json);
    return 0;
  }
  if (opts.json) return failWith("--json only applies to serve --list.");
  return serveRun({ cwd, projectRoot, command: opts.command, port: opts.port, dryRun: opts.dryRun });
}

module.exports = {
  serveCli,
  serveRun,
  parseServeArgs,
  servePortRange,
  slotPort,
  candidatePorts,
  listensOnAllInterfaces,
  listServers,
  readRecords,
  recordPath,
  stopRecordedServers,
  stopLine,
  liveServerCount,
  RECORD_FILE,
};
