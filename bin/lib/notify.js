"use strict";

// Notifications (story 26-10): the command the user declared in their own global
// config (`notify.command`, machine-config.js) is called with one JSON event on
// stdin — `ntfy`, `notify-send`, their own script.
//
// - The command comes from the user config only. A repository's
//   .coding-flow/config.json is never read for it: a cloned repository never
//   makes anyone run a command. `doctor` warns when a project declares one.
// - A string runs through `/bin/sh -c` (on Windows, through `cmd.exe`); an
//   array runs as argv, without a shell.
// - It runs from the home directory, so a relative path in it never resolves
//   into the repository.
// - Bounded: 10 s, then its whole process group is killed (on Windows, its
//   process tree, with `taskkill /T /F`). A failure, a timeout
//   or a non-zero exit is one `notify.failed` line in
//   $XDG_STATE_HOME/coding-flow/notify.log; it never throws, never prints, and
//   never changes the calling command's output or exit code.
//
// The wait is synchronous for the caller: `spawnSync` runs notify-runner.js,
// which spawns the command detached (its own process group) and kills that
// group at the timeout. `spawnSync` alone could only kill the shell, leaving a
// pipeline's children behind.

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const { machineConfigPath, machineStateDir, readMachineConfigReport } = require("./machine-config");

// Every event `ai-flow notify` accepts. Later stories add theirs here.
const KNOWN_EVENTS = ["needs-you", "blocked", "paused", "run.end", "epic.landed", "story.landed"];
const DEFAULT_EVENTS = [...KNOWN_EVENTS];

const TIMEOUT_MS = 10000;
const SUMMARY_MAX = 200;

// Tests shorten the bound; nothing can lengthen it past 10 s.
function timeoutMs(env) {
  const value = Number(env.CODING_FLOW_NOTIFY_TIMEOUT_MS);
  return Number.isFinite(value) && value > 0 ? Math.min(value, TIMEOUT_MS) : TIMEOUT_MS;
}

function notifyLogPath(env = process.env) {
  return path.join(machineStateDir(env), "notify.log");
}

// Characters a terminal or a notifier may act on rather than show: C0, DEL, C1,
// and the bidi embeddings, overrides and isolates (which can reorder a line).
// eslint-disable-next-line no-control-regex
const UNPRINTABLE = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]+/g;

// One line, at most 200 characters: whitespace runs (newlines included) become
// one space, control and bidi characters go, the rest is cut with `…`.
function oneLine(text, max = SUMMARY_MAX) {
  const flat = String(text == null ? "" : text).replace(UNPRINTABLE, " ").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

function portable(p) {
  return p.split(path.sep).join("/");
}

// The story directory relative to the repository, and its epic (the nearest
// `epic-*` folder above it). Names only: nothing is read from the story.
// A story outside the repository (`../..`, another drive) sends neither.
function storyFields(root, story) {
  const relative = insideRoot(root, story);
  if (!relative) return {};
  const segments = relative.split("/");
  const epicIndex = segments.map((s) => s.startsWith("epic-")).lastIndexOf(true);
  const fields = { story: relative };
  if (epicIndex !== -1 && epicIndex < segments.length - 1) fields.epic = segments[epicIndex];
  return fields;
}

// A path (report, story) relative to the repository, or null when it is not
// inside it (`../..`, another drive): a path outside the repository is never sent.
// Symlinks are resolved on the root and on a target that exists, so a story
// given through a symlinked path still counts as inside.
function realOrResolved(p) {
  const resolved = path.resolve(p);
  try {
    return fs.realpathSync.native(resolved);
  } catch {
    return resolved;
  }
}

function insideRoot(root, target) {
  if (!target) return null;
  const realRoot = realOrResolved(root);
  const relative = path.relative(realRoot, realOrResolved(path.resolve(realRoot, String(target))));
  if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return null;
  return portable(relative);
}

// The event, from its type, the repository and a handful of known strings —
// never env values, file contents, diffs or finding bodies.
function buildEvent({ event, root, story, epic, summary, report, next, time = new Date() }) {
  const fields = storyFields(root, story);
  const out = { event: String(event), project: path.basename(path.resolve(root)) };
  const epicName = epic || fields.epic;
  if (epicName) out.epic = String(epicName);
  if (fields.story) out.story = fields.story;
  out.summary = oneLine(summary);
  const reportPath = insideRoot(root, report);
  if (reportPath) out.report = reportPath;
  if (next) out.next = oneLine(next);
  out.time = (time instanceof Date ? time : new Date(time)).toISOString();
  return out;
}

// `{ command, events, configFile }` from the user config; `command` is null when
// it is absent or not a usable string/array.
function notifySettings(env = process.env) {
  const report = readMachineConfigReport(env);
  const notify = report.config.notify && typeof report.config.notify === "object" ? report.config.notify : {};
  const raw = notify.command;
  let command = null;
  if (typeof raw === "string" && raw.trim()) command = raw;
  if (Array.isArray(raw) && raw.length > 0 && raw.every((part) => typeof part === "string") && raw[0]) command = raw;
  // Absent: every event. A string is a one-element list; any other non-list
  // value is an empty one — a malformed filter never widens what is sent.
  let events = DEFAULT_EVENTS;
  if (typeof notify.events === "string") events = [notify.events];
  else if (Array.isArray(notify.events)) events = notify.events.filter((e) => typeof e === "string");
  else if (notify.events !== undefined) events = [];
  return { command, events, configFile: report.file };
}

function logFailure(env, event, reason) {
  try {
    const file = notifyLogPath(env);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const line = `${new Date().toISOString()} notify.failed event=${event.event} project=${event.project} reason=${oneLine(reason)}\n`;
    fs.appendFileSync(file, line);
  } catch {
    // The log is best effort too: a notifier never fails its caller.
  }
}

// Sends one event. Never throws. `{ sent, ok, reason }`:
// - `{ sent: false, reason: "no-command" | "filtered" }`: nothing ran;
// - `{ sent: true, ok: true }`: the command exited 0 in time;
// - `{ sent: true, ok: false, reason, log }`: it failed, timed out or exited non-zero (logged).
function sendEvent(event, { env = process.env } = {}) {
  try {
    const settings = notifySettings(env);
    if (!settings.command) return { sent: false, reason: "no-command", configFile: settings.configFile };
    if (!settings.events.includes(event.event)) return { sent: false, reason: "filtered", configFile: settings.configFile };

    const bound = timeoutMs(env);
    const job = {
      shell: typeof settings.command === "string",
      command: settings.command,
      cwd: homeOrRoot(env),
      timeoutMs: bound,
      payload: `${JSON.stringify(event)}\n`,
    };
    const result = spawnSync(process.execPath, [path.join(__dirname, "notify-runner.js")], {
      input: JSON.stringify(job),
      encoding: "utf8",
      stdio: ["pipe", "pipe", "ignore"],
      // The runner kills the command at `bound`; this is only for a runner that
      // could not (it never should). SIGTERM, which the runner catches to kill
      // the command's group first; a SIGKILL would orphan that group.
      timeout: bound + 5000,
      killSignal: "SIGTERM",
      env,
      windowsHide: true,
    });

    let outcome = null;
    try {
      outcome = JSON.parse(String(result.stdout || "").trim().split("\n").pop());
    } catch {
      outcome = null;
    }
    if (!outcome) outcome = { ok: false, reason: result.error ? result.error.message : "the notify runner gave no answer" };
    if (outcome.ok) return { sent: true, ok: true };
    logFailure(env, event, outcome.reason);
    return { sent: true, ok: false, reason: outcome.reason, log: notifyLogPath(env) };
  } catch (error) {
    try {
      logFailure(env, event, error.message);
    } catch {
      // never throws
    }
    return { sent: true, ok: false, reason: error.message, log: notifyLogPath(env) };
  }
}

function homeOrRoot(env) {
  const home = env.HOME || os.homedir();
  return home && fs.existsSync(home) ? home : os.tmpdir();
}

// `worktree land`'s emit, after a successful merge. Silent; never throws.
function notifyStoryLanded({ root, branch, story, report }) {
  try {
    sendEvent(
      buildEvent({
        event: "story.landed",
        root,
        story,
        summary: `Landed ${branch}`,
        report,
        next: "ai-flow next",
      }),
    );
  } catch {
    // never fails the land
  }
}

// `ai-flow notify <event> --summary <text> [--story <dir>] [--next <command>] [--report <path>]`.
function notifyCommand({ root, cwd, positional, getFlagValue, log, fail }) {
  const type = positional[0];
  if (positional.length > 1) {
    fail(`unexpected argument "${positional[1]}" for "notify". Run "ai-flow notify --help".`);
  }
  if (!type || !KNOWN_EVENTS.includes(type)) {
    fail(
      `${type ? `unknown event "${type}"` : "no event given"}. Known events: ${KNOWN_EVENTS.join(", ")}.\n` +
        '  ai-flow notify <event> --summary "<text>" [--story <dir>] [--next <command>]',
    );
  }
  const summary = getFlagValue("--summary", null);
  if (!summary) fail('--summary "<text>" is required: one line saying what happened.');

  const storyArg = getFlagValue("--story", null);
  let story = null;
  if (storyArg) {
    const absolute = path.resolve(cwd, storyArg);
    if (!fs.existsSync(absolute) || !fs.statSync(absolute).isDirectory()) {
      fail(`story directory not found: ${storyArg}`);
    }
    story = absolute;
  }
  const reportArg = getFlagValue("--report", null);

  const event = buildEvent({
    event: type,
    root,
    story,
    summary,
    report: reportArg ? path.resolve(cwd, reportArg) : null,
    next: getFlagValue("--next", null),
  });
  const result = sendEvent(event);

  if (!result.sent && result.reason === "no-command") {
    log(`No notify.command in ${result.configFile}: nothing sent.`);
  } else if (!result.sent) {
    log(`"${type}" is not in notify.events (${result.configFile}): nothing sent.`);
  } else if (result.ok) {
    log(`Notified: ${type}.`);
  } else {
    log(`The notify command failed (${result.reason}); logged in ${result.log}.`);
  }
}

// doctor: notify.* in a project's config is never read — say so, naming the file.
function projectNotifyKeys(projectConfig) {
  const notify = projectConfig && typeof projectConfig === "object" ? projectConfig.notify : undefined;
  if (notify === undefined) return [];
  if (!notify || typeof notify !== "object" || Array.isArray(notify)) return ["notify"];
  const keys = Object.keys(notify).map((key) => `notify.${key}`);
  return keys.length ? keys : ["notify"];
}

module.exports = {
  KNOWN_EVENTS,
  DEFAULT_EVENTS,
  TIMEOUT_MS,
  buildEvent,
  oneLine,
  notifySettings,
  sendEvent,
  notifyLogPath,
  notifyStoryLanded,
  notifyCommand,
  projectNotifyKeys,
  machineConfigPath,
};
