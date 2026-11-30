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
// another process (start time or cwd changed) is left alone. Nothing here
// scans for processes to stop.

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

async function firstFreePort(ports, taken) {
  for (const port of ports) {
    if (!taken.has(port) && (await portIsFree(port))) return port;
  }
  return null;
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

// Linux: /proc/<pid>/stat — the state and the start time (field 22, clock
// ticks since boot, fixed for the life of the process).
function procStat(pid) {
  try {
    const text = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    const fields = text.slice(text.lastIndexOf(")") + 2).split(" ");
    return { state: fields[0], start: fields[19] };
  } catch {
    return null;
  }
}

function processStartTime(pid) {
  if (process.platform === "linux") {
    const stat = procStat(pid);
    return stat ? stat.start : null;
  }
  try {
    return execFileSync("ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || null;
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

// Still the process serve started: same start time and, where it can be read
// (Linux), same working directory. An unreadable cwd on Linux is not a match.
function isRecordedProcess(record) {
  if (!isAlive(record.pid) || processStartTime(record.pid) !== record.startTime) return false;
  if (process.platform !== "linux") return true;
  try {
    return samePath(fs.readlinkSync(`/proc/${record.pid}/cwd`), record.cwd);
  } catch {
    return false;
  }
}

// The server runs in its own process group (spawned detached): signalling the
// group reaches what it started too (npm → next → workers).
function signalGroup(pid, signal) {
  try {
    process.kill(process.platform === "win32" ? pid : -pid, signal);
    return true;
  } catch {
    return false;
  }
}

function groupAlive(pid) {
  return signalGroup(pid, 0);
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

// SIGTERM to the group, SIGKILL after the grace period.
function stopProcess(record, graceMs) {
  signalGroup(record.pid, "SIGTERM");
  if (waitUntil(() => !groupAlive(record.pid), graceMs)) return "stopped";
  signalGroup(record.pid, "SIGKILL");
  waitUntil(() => !groupAlive(record.pid), 2000);
  return "killed";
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

// The record's lock lives in the git common dir, outside the working tree:
// a held lock never makes the worktree dirty or blocks `git worktree remove`.
// null when the checkout is no longer a git checkout (removed meanwhile).
function lockPath(checkout) {
  const name = `${hashOf(canonicalPath(checkout)).toString("hex").slice(0, 16)}.lock`;
  try {
    return path.join(gitCommonDir(checkout), "coding-flow", "serve", name);
  } catch {
    return null;
  }
}

function updateRecords(checkout, change) {
  const lock = fs.existsSync(checkout) ? lockPath(checkout) : null;
  if (!lock) return;
  withFileLock(lock, () => writeRecords(checkout, change(readRecords(checkout))));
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
    for (const record of readRecords(checkout)) {
      if (!isAlive(record.pid)) continue;
      if (!isRecordedProcess(record)) {
        outcomes.push({ ...record, outcome: "foreign" });
        continue;
      }
      outcomes.push({ ...record, outcome: stopProcess(record, graceMs), graceMs });
    }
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
  if (o.outcome === "foreign") return `serve: left ${what} alone: that pid is now another process`;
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

// Ports already held by a live recorded server of this repository, so two
// servers starting at once never pick the same one before either binds.
function recordedPorts(cwd) {
  return new Set(listServers(cwd).filter((s) => s.alive).map((s) => s.port));
}

async function pickPort({ cwd, checkout, config, explicit }) {
  if (explicit !== null) {
    return (await portIsFree(explicit)) ? { port: explicit } : { error: `port ${explicit} is taken (--port has no fallback)` };
  }
  const range = servePortRange(config);
  const port = await firstFreePort(candidatePorts(checkout, range), recordedPorts(cwd));
  return port === null ? { error: `no free port in serve.ports ${range.text}` } : { port };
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
  updateRecords(checkout, (list) => [...list.filter((r) => r.pid !== child.pid), record]);
}

function superviseChild(child, { checkout, cwd, argv, port, env }) {
  const state = { ready: false, exited: false };
  const forward = (signal) => signalGroup(child.pid, signal);
  for (const signal of FORWARDED_SIGNALS) process.on(signal, forward);

  return new Promise((resolve) => {
    child.once("error", (err) => {
      state.exited = true;
      failWith(`cannot run "${argv[0]}": ${err.message}`);
      resolve(127);
    });
    child.once("exit", (code, signal) => {
      state.exited = true;
      for (const name of FORWARDED_SIGNALS) process.removeListener(name, forward);
      try {
        updateRecords(checkout, (list) => list.filter((r) => r.pid !== child.pid));
      } catch (err) {
        say(`could not clear the record: ${err.message}`);
      }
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

  const picked = await pickPort({ cwd, checkout, config: readConfig(projectRoot || cwd), explicit });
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
