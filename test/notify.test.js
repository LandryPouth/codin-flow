'use strict';

// Story 26-10: notifications. The notify command is declared in the user's own
// config (an XDG_CONFIG_HOME per test, in a throwaway dir), receives one JSON
// event on stdin, is bounded at 10 s (shortened here) with its process group
// killed, and never changes the calling command's output or exit code. Nothing
// here sends a real notification: every command is a fixture writing a file.

const { test } = require('node:test');
const assert = require('node:assert');
const { execFileSync, spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { currentTreeToken } = require('../bin/lib/identity');
const { buildEvent, KNOWN_EVENTS, DEFAULT_EVENTS, notifySettings } = require('../bin/lib/notify');

const CLI = path.join(__dirname, '..', 'bin', 'ai-flow.js');

function sh(cwd, cmd, args) {
  return execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function commitAll(cwd, message) {
  sh(cwd, 'git', ['add', '-A']);
  sh(cwd, 'git', ['commit', '-m', message]);
}

// A machine of its own: HOME, user config and state dirs under one tmp base.
function machine(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'coding-flow-notify-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const home = path.join(base, 'home');
  fs.mkdirSync(home);
  const env = {
    ...process.env,
    HOME: home,
    XDG_CONFIG_HOME: path.join(base, 'config'),
    XDG_STATE_HOME: path.join(base, 'state'),
  };
  return {
    base,
    env,
    logFile: path.join(base, 'state', 'coding-flow', 'notify.log'),
    writeUserConfig(config) {
      const file = path.join(base, 'config', 'coding-flow', 'config.json');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(config, null, 2));
      return file;
    },
  };
}

// A fixture notifier: an argv command (no shell) that appends its stdin to `out`.
function recorder(m, name = 'received.jsonl') {
  const script = path.join(m.base, 'record.js');
  const out = path.join(m.base, name);
  fs.writeFileSync(
    script,
    "const fs = require('fs'); let s = ''; process.stdin.on('data', (c) => (s += c)); " +
      "process.stdin.on('end', () => { fs.appendFileSync(process.argv[2], s); " +
      "process.stdout.write('NOISE-OUT\\n'); process.stderr.write('NOISE-ERR\\n'); });",
  );
  return { command: [process.execPath, script, out], out };
}

function received(out) {
  if (!fs.existsSync(out)) return [];
  return fs.readFileSync(out, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

function cli(cwd, args, env, input) {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    cwd,
    env,
    encoding: 'utf8',
    input: input || '',
  });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr, output: `${result.stdout}${result.stderr}` };
}

// A repository with story-01 in its own worktree, its work committed and a green
// verify recorded: ready to land.
function readyToLand(t, m, projectConfig = {}) {
  const repo = path.join(m.base, 'repo');
  fs.mkdirSync(repo);
  sh(repo, 'git', ['-c', 'init.defaultBranch=main', 'init']);
  sh(repo, 'git', ['config', 'user.email', 'test@example.com']);
  sh(repo, 'git', ['config', 'user.name', 'Test']);
  // The CLI runs under this machine's HOME and XDG_CONFIG_HOME, which hide the
  // CI's global `core.autocrlf false`: Git for Windows then falls back to its
  // system `autocrlf=true`, the land's fast-forward checks the committed run
  // files out with CRLF, their content ids change, and the story's own proof
  // reads as another run of the tree (re-verify). Repo-local, so every platform
  // lands the bytes the story verified.
  sh(repo, 'git', ['config', 'core.autocrlf', 'false']);
  fs.mkdirSync(path.join(repo, 'epics', 'epic-01', 'story-01'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'epics', 'epic-01', 'story-01', 'story.md'), '# Story\n\nFILE-CONTENT-MARKER\n');
  fs.mkdirSync(path.join(repo, '.coding-flow'), { recursive: true });
  fs.writeFileSync(
    path.join(repo, '.coding-flow', 'config.json'),
    JSON.stringify({ validation: { commands: ['node -e "process.exit(0)"'] }, ...projectConfig }, null, 2),
  );
  commitAll(repo, 'init');
  const added = cli(repo, ['worktree', 'add', 'story-01'], m.env);
  assert.equal(added.code, 0, added.output);
  const storyWt = path.join(m.base, 'repo-worktrees', 'story-01');
  fs.writeFileSync(path.join(storyWt, 'feature.txt'), 'story work\n');
  commitAll(storyWt, 'story: add feature');
  const runsDir = path.join(storyWt, '.coding-flow', 'runs');
  fs.mkdirSync(runsDir, { recursive: true });
  fs.writeFileSync(
    path.join(runsDir, `${Date.now()}-fixture-verify.json`),
    JSON.stringify({
      generatedAt: new Date().toISOString(),
      ok: true,
      story: 'epics/epic-01/story-01',
      commandsFound: 1,
      commandSource: 'test-fixture',
      provenance: { git: { treeToken: currentTreeToken(storyWt) } },
    }),
  );
  commitAll(storyWt, 'chore: capture verify evidence');
  return { repo, storyWt };
}

// String commands run through /bin/sh on POSIX and cmd.exe on Windows: the tests
// written in shell syntax (`&`, `;`, `cat >`, /proc, sleep) are POSIX only; the
// argv-based ones run everywhere.
const POSIX_SHELL = { skip: process.platform === 'win32' && 'string commands use /bin/sh syntax; on Windows they run through cmd.exe' };

// Gone, or a zombie waiting for init to reap it: either way not running.
// /proc where there is one (Linux), `ps` otherwise (macOS); a process that
// answers `kill(pid, 0)` and that neither can describe counts as running.
function running(pid) {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  try {
    return !/^\d+ \(.*\) Z/.test(fs.readFileSync(`/proc/${pid}/stat`, 'utf8'));
  } catch {
    // no /proc: ask ps
  }
  const ps = spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' });
  if (ps.status === 0 && ps.stdout.trim()) return !ps.stdout.trim().startsWith('Z');
  return true;
}

// Failure-path cleanup: kills the whole process group `pid` belongs to (the
// notify command's shell and its children), never this test's own group.
function killGroupOf(pid) {
  const pgidOf = (p) => Number(spawnSync('ps', ['-o', 'pgid=', '-p', String(p)], { encoding: 'utf8' }).stdout.trim()) || 0;
  const pgid = pgidOf(pid);
  try {
    if (pgid > 0 && pgid !== pgidOf(process.pid)) process.kill(-pgid, 'SIGKILL');
  } catch {
    // already gone
  }
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    // already gone
  }
}

test('a successful land sends story.landed once', (t) => {
  const m = machine(t);
  const rec = recorder(m);
  m.writeUserConfig({ notify: { command: rec.command } });
  m.env.NOTIFY_TEST_SECRET = 'env-secret-value-1234';
  const { repo } = readyToLand(t, m);

  const landed = cli(repo, ['worktree', 'land', 'story-01'], m.env);
  assert.equal(landed.code, 0, landed.output);
  assert.match(landed.stdout, /Landed: "story-01" merged/);
  assert.doesNotMatch(landed.output, /NOISE/, 'the notifier output is swallowed');

  const events = received(rec.out);
  assert.equal(events.length, 1, 'the command runs once');
  const [event] = events;
  assert.equal(event.event, 'story.landed');
  assert.equal(event.story, 'epics/epic-01/story-01');
  assert.equal(event.epic, 'epic-01');
  assert.equal(event.project, 'repo');
  assert.equal(event.next, 'ai-flow next');
  assert.ok(event.summary.length > 0 && event.summary.length <= 200);
  assert.ok(!Number.isNaN(Date.parse(event.time)));
  for (const key of Object.keys(event)) {
    assert.ok(['event', 'project', 'epic', 'story', 'summary', 'report', 'next', 'time'].includes(key), key);
  }

  const raw = fs.readFileSync(rec.out, 'utf8');
  assert.ok(!raw.includes('env-secret-value-1234'), 'no env value reaches the payload');
  assert.ok(!raw.includes('FILE-CONTENT-MARKER'), 'no file content reaches the payload');
  assert.ok(!fs.existsSync(m.logFile), 'a notifier that succeeded logs nothing');
});

// Story 19-11 meets 26-10: a fast-forward land on the story's own fresh verify
// skips the re-verify, and still sends story.landed once, its report the reused
// proof as recorded in the target.
test('a land that reuses the story proof (no re-verify) sends story.landed once, naming that proof', (t) => {
  const m = machine(t);
  const rec = recorder(m);
  m.writeUserConfig({ notify: { command: rec.command } });
  const { repo, storyWt } = readyToLand(t, m);
  const verified = cli(storyWt, ['verify', '--story', 'epics/epic-01/story-01'], m.env);
  assert.equal(verified.code, 0, verified.output);
  commitAll(storyWt, 'chore: capture the real story verify');

  const landed = cli(repo, ['worktree', 'land', 'story-01'], m.env);
  assert.equal(landed.code, 0, landed.output);
  assert.match(landed.stdout, /re-verify skipped/);

  const events = received(rec.out);
  assert.equal(events.length, 1, 'the command runs once');
  assert.equal(events[0].event, 'story.landed');
  assert.equal(events[0].story, 'epics/epic-01/story-01');
  const runsDir = path.join(repo, '.coding-flow', 'runs');
  const [record] = fs.readdirSync(runsDir).filter((name) => name.endsWith('-land.json'))
    .map((name) => JSON.parse(fs.readFileSync(path.join(runsDir, name), 'utf8')));
  assert.equal(record.provedBy.reused, true);
  assert.equal(events[0].report, record.provedBy.evidence, 'the report is the reused proof');
});

test('a hanging command is killed and logged, exit code unchanged', POSIX_SHELL, (t) => {
  const m = machine(t);
  const pidFile = path.join(m.base, 'child.pid');
  // The shell starts a child that ignores the signals a dying shell sends, then
  // hangs: only killing the whole process group stops both.
  const child = `${JSON.stringify(process.execPath)} -e "for (const s of ['SIGTERM','SIGHUP','SIGINT']) process.on(s, () => {}); setInterval(() => {}, 1000)"`;
  m.writeUserConfig({ notify: { command: `${child} & echo $! > ${JSON.stringify(pidFile)}; sleep 30` } });
  m.env.CODING_FLOW_NOTIFY_TIMEOUT_MS = '800';
  // An assertion failing before the liveness check still leaves nothing behind.
  t.after(() => {
    const p = fs.existsSync(pidFile) ? Number(fs.readFileSync(pidFile, 'utf8').trim()) : 0;
    if (p && running(p)) killGroupOf(p);
  });
  const { repo } = readyToLand(t, m);

  const started = Date.now();
  const landed = cli(repo, ['worktree', 'land', 'story-01'], m.env);
  const elapsed = Date.now() - started;
  assert.equal(landed.code, 0, landed.output);
  assert.match(landed.stdout, /Landed: "story-01" merged/);
  assert.doesNotMatch(landed.output, /notif/i, 'the failure is not mixed into the output');
  assert.ok(elapsed < 9500, `bounded by the timeout, took ${elapsed} ms`);

  const log = fs.readFileSync(m.logFile, 'utf8');
  assert.match(log, /notify\.failed event=story\.landed project=repo reason=timed out after 800 ms/);

  const pid = Number(fs.readFileSync(pidFile, 'utf8').trim());
  assert.ok(pid > 0);
  let alive = running(pid);
  for (let i = 0; alive && i < 40; i += 1) {
    spawnSync('sleep', ['0.05']);
    alive = running(pid);
  }
  if (alive) killGroupOf(pid);
  assert.equal(alive, false, `the child ${pid} that ignored the shell's death is gone`);
});

test('a command that exits non-zero is logged and changes nothing for the caller', POSIX_SHELL, (t) => {
  const m = machine(t);
  m.writeUserConfig({ notify: { command: 'echo NOISE; exit 3' } });
  const repo = path.join(m.base, 'proj');
  fs.mkdirSync(repo);

  const sent = cli(repo, ['notify', 'blocked', '--summary', 'stuck'], m.env);
  assert.equal(sent.code, 0, sent.output);
  assert.doesNotMatch(sent.output, /NOISE/);
  assert.match(fs.readFileSync(m.logFile, 'utf8'), /notify\.failed event=blocked project=proj reason=exited 3/);
});

test('an argv command that exits non-zero is logged, on every platform', (t) => {
  const m = machine(t);
  m.writeUserConfig({ notify: { command: [process.execPath, '-e', "process.stdout.write('NOISE'); process.exit(3)"] } });
  const repo = path.join(m.base, 'proj');
  fs.mkdirSync(repo);

  const sent = cli(repo, ['notify', 'blocked', '--summary', 'stuck'], m.env);
  assert.equal(sent.code, 0, sent.output);
  assert.doesNotMatch(sent.output, /NOISE/);
  assert.match(fs.readFileSync(m.logFile, 'utf8'), /notify\.failed event=blocked project=proj reason=exited 3/);
});

test('a story that lands twice sends one event: the already-landed land sends nothing', (t) => {
  const m = machine(t);
  const rec = recorder(m);
  m.writeUserConfig({ notify: { command: rec.command } });
  const { repo, storyWt } = readyToLand(t, m);

  const first = cli(repo, ['worktree', 'land', 'story-01'], m.env);
  assert.equal(first.code, 0, first.output);
  assert.equal(received(rec.out).length, 1);

  // The same story in a fresh worktree, at the target's tip: nothing new to land.
  const again = cli(repo, ['worktree', 'add', 'story-01'], m.env);
  assert.equal(again.code, 0, again.output);
  assert.ok(fs.existsSync(storyWt));
  const second = cli(repo, ['worktree', 'land', 'story-01'], m.env);
  assert.equal(second.code, 0, second.output);
  assert.match(second.stdout, /Already landed/);
  assert.equal(received(rec.out).length, 1, 'the already-landed land sends no second event');
});

test('a project notify command is ignored and doctor warns', (t) => {
  const m = machine(t);
  const marker = path.join(m.base, 'project-command-ran');
  const projectCommand = `touch ${JSON.stringify(marker)}`;
  const { repo } = readyToLand(t, m, { notify: { command: projectCommand, events: ['story.landed'] } });

  // No user config: the project's command is not a fallback.
  const landed = cli(repo, ['worktree', 'land', 'story-01'], m.env);
  assert.equal(landed.code, 0, landed.output);
  const sent = cli(repo, ['notify', 'needs-you', '--summary', 'x'], m.env);
  assert.equal(sent.code, 0, sent.output);
  assert.match(sent.stdout, /No notify\.command in .*coding-flow[\\/]config\.json: nothing sent/);

  // A user config: only the user's command runs, never the project's.
  const rec = recorder(m);
  m.writeUserConfig({ notify: { command: rec.command } });
  assert.equal(cli(repo, ['notify', 'needs-you', '--summary', 'x'], m.env).code, 0);
  assert.equal(received(rec.out).length, 1);
  assert.ok(!fs.existsSync(marker), "the project's notify.command never ran");

  const doctor = cli(repo, ['doctor'], m.env);
  assert.match(doctor.output, /\.coding-flow\/config\.json declares notify\.command, notify\.events, which is never read/);
});

test('ai-flow notify sends the event with story and summary', (t) => {
  const m = machine(t);
  const rec = recorder(m);
  m.writeUserConfig({ notify: { command: rec.command } });
  const repo = path.join(m.base, 'proj');
  const storyDir = path.join(repo, 'epics', 'epic-02-x', 'story-02-03-y');
  fs.mkdirSync(storyDir, { recursive: true });
  fs.writeFileSync(path.join(storyDir, 'spec.md'), 'FILE-CONTENT-MARKER\n');
  fs.mkdirSync(path.join(repo, '.coding-flow'));

  const sent = cli(
    repo,
    ['notify', 'needs-you', '--summary', 'Pick a cache', '--story', 'epics/epic-02-x/story-02-03-y', '--next', 'ai-flow todo'],
    m.env,
  );
  assert.equal(sent.code, 0, sent.output);
  assert.match(sent.stdout, /Notified: needs-you\./);
  assert.doesNotMatch(sent.output, /NOISE/);

  const [event] = received(rec.out);
  assert.equal(event.event, 'needs-you');
  assert.equal(event.summary, 'Pick a cache');
  assert.equal(event.story, 'epics/epic-02-x/story-02-03-y');
  assert.equal(event.epic, 'epic-02-x');
  assert.equal(event.project, 'proj');
  assert.equal(event.next, 'ai-flow todo');
  assert.ok(!fs.readFileSync(rec.out, 'utf8').includes('FILE-CONTENT-MARKER'));
});

test('a string command runs through sh -c with the event on stdin', POSIX_SHELL, (t) => {
  const m = machine(t);
  const out = path.join(m.base, 'via-shell.json');
  m.writeUserConfig({ notify: { command: `cat > ${JSON.stringify(out)}` } });
  const repo = path.join(m.base, 'proj');
  fs.mkdirSync(repo);

  assert.equal(cli(repo, ['notify', 'run.end', '--summary', 'done'], m.env).code, 0);
  assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).event, 'run.end');
});

test('an unknown event exits non-zero and lists the known ones', (t) => {
  const m = machine(t);
  const rec = recorder(m);
  m.writeUserConfig({ notify: { command: rec.command } });
  const repo = path.join(m.base, 'proj');
  fs.mkdirSync(repo);

  const sent = cli(repo, ['notify', 'not-an-event', '--summary', 'x'], m.env);
  assert.notEqual(sent.code, 0);
  assert.match(sent.stderr, /unknown event "not-an-event"/);
  for (const name of KNOWN_EVENTS) assert.ok(sent.stderr.includes(name), name);
  assert.equal(received(rec.out).length, 0);
});

test('an event outside notify.events is not sent', (t) => {
  const m = machine(t);
  const rec = recorder(m);
  m.writeUserConfig({ notify: { command: rec.command, events: ['needs-you', 'run.end'] } });
  const { repo } = readyToLand(t, m);

  const landed = cli(repo, ['worktree', 'land', 'story-01'], m.env);
  assert.equal(landed.code, 0, landed.output);
  assert.equal(received(rec.out).length, 0, 'story.landed is not in notify.events');

  const sent = cli(repo, ['notify', 'blocked', '--summary', 'x'], m.env);
  assert.equal(sent.code, 0);
  assert.match(sent.stdout, /"blocked" is not in notify\.events/);
  assert.equal(received(rec.out).length, 0);
});

test('land --dry-run sends no event', (t) => {
  const m = machine(t);
  const rec = recorder(m);
  m.writeUserConfig({ notify: { command: rec.command } });
  const { repo } = readyToLand(t, m);

  const preview = cli(repo, ['worktree', 'land', 'story-01', '--dry-run'], m.env);
  assert.equal(preview.code, 0, preview.output);
  assert.equal(received(rec.out).length, 0);
});

test('the summary is one line of at most 200 characters', () => {
  const event = buildEvent({
    event: 'needs-you',
    root: '/somewhere/proj',
    summary: `line one\nline two\r\n\t${'x'.repeat(300)}`,
    time: new Date('2026-11-30T10:00:00Z'),
  });
  assert.ok(!/[\n\r\t]/.test(event.summary));
  assert.ok(event.summary.startsWith('line one line two x'));
  assert.equal(event.summary.length, 200);
  assert.ok(event.summary.endsWith('…'));
  assert.equal(event.time, '2026-11-30T10:00:00.000Z');
  assert.equal(event.project, 'proj');
});

test('the summary drops C1 controls and bidi overrides', () => {
  const event = buildEvent({
    event: 'blocked',
    root: '/somewhere/proj',
    summary: 'safe\u0085\u009btext \u202eevil\u202c \u2066iso\u2069 end',
  });
  assert.ok(!/[\u0080-\u009f\u202a-\u202e\u2066-\u2069]/.test(event.summary), JSON.stringify(event.summary));
  assert.equal(event.summary, 'safe text evil iso end');
});

test('a report outside the repository is not sent; one inside is relative', () => {
  const root = path.resolve(os.tmpdir(), 'coding-flow-notify-root', 'proj');
  const inside = buildEvent({ event: 'run.end', root, summary: 'x', report: path.join(root, '.coding-flow', 'runs', 'r.json') });
  assert.equal(inside.report, '.coding-flow/runs/r.json');
  const relative = buildEvent({ event: 'run.end', root, summary: 'x', report: 'docs/report.md' });
  assert.equal(relative.report, 'docs/report.md');
  for (const report of [path.resolve(root, '..', '..', 'elsewhere.json'), '../outside.json', root]) {
    const event = buildEvent({ event: 'run.end', root, summary: 'x', report });
    assert.ok(!('report' in event), `${report} -> ${event.report}`);
  }
});

test('a story outside the repository is not sent, nor its epic', () => {
  const root = path.resolve(os.tmpdir(), 'coding-flow-notify-root', 'proj');
  const outside = path.resolve(root, '..', 'epics', 'epic-09-x', 'story-09-01-y');
  for (const story of [outside, '../epic-09-x/story-09-01-y', root]) {
    const event = buildEvent({ event: 'blocked', root, summary: 'x', story });
    assert.ok(!('story' in event) && !('epic' in event), `${story} -> ${JSON.stringify(event)}`);
  }
  const inside = buildEvent({ event: 'blocked', root, summary: 'x', story: 'epics/epic-01-a/story-01-01-b' });
  assert.equal(inside.story, 'epics/epic-01-a/story-01-01-b');
  assert.equal(inside.epic, 'epic-01-a');
});

test('a story given through a symlinked path is inside the repository', { skip: process.platform === 'win32' && 'symlinks' }, (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'coding-flow-notify-link-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const real = path.join(base, 'proj');
  const link = path.join(base, 'link');
  const story = path.join('epics', 'epic-01-a', 'story-01-01-b');
  fs.mkdirSync(path.join(real, story), { recursive: true });
  fs.symlinkSync(real, link);
  for (const [root, given] of [[real, path.join(link, story)], [link, path.join(real, story)]]) {
    const event = buildEvent({ event: 'blocked', root, summary: 'x', story: given });
    assert.equal(event.story, 'epics/epic-01-a/story-01-01-b', `${root} + ${given}`);
    assert.equal(event.epic, 'epic-01-a');
  }
});

test('ai-flow notify --story outside the repository sends the event without story or epic', (t) => {
  const m = machine(t);
  const rec = recorder(m);
  m.writeUserConfig({ notify: { command: rec.command } });
  const repo = path.join(m.base, 'proj');
  fs.mkdirSync(path.join(repo, '.coding-flow'), { recursive: true });
  const elsewhere = path.join(m.base, 'other', 'epics', 'epic-09-x', 'story-09-01-y');
  fs.mkdirSync(elsewhere, { recursive: true });

  const sent = cli(repo, ['notify', 'blocked', '--summary', 'x', '--story', elsewhere], m.env);
  assert.equal(sent.code, 0, sent.output);
  const [event] = received(rec.out);
  assert.equal(event.event, 'blocked');
  assert.ok(!('story' in event) && !('epic' in event), JSON.stringify(event));
});

test('notify.events as a string is a one-element list; any other non-list sends nothing', (t) => {
  const m = machine(t);
  m.writeUserConfig({ notify: { command: 'true', events: 'story.landed' } });
  assert.deepStrictEqual(notifySettings(m.env).events, ['story.landed']);
  for (const events of [42, { 'story.landed': true }, null, true]) {
    m.writeUserConfig({ notify: { command: 'true', events } });
    assert.deepStrictEqual(notifySettings(m.env).events, [], JSON.stringify(events));
  }
  m.writeUserConfig({ notify: { command: 'true' } });
  assert.deepStrictEqual(notifySettings(m.env).events, DEFAULT_EVENTS);

  const rec = recorder(m);
  m.writeUserConfig({ notify: { command: rec.command, events: 'needs-you' } });
  const repo = path.join(m.base, 'proj');
  fs.mkdirSync(repo);
  assert.equal(cli(repo, ['notify', 'blocked', '--summary', 'x'], m.env).code, 0);
  assert.equal(received(rec.out).length, 0, 'blocked is not in the one-element list');
  assert.equal(cli(repo, ['notify', 'needs-you', '--summary', 'x'], m.env).code, 0);
  assert.equal(received(rec.out).length, 1);
});

test('a land that fails midway sends nothing', (t) => {
  const m = machine(t);
  const rec = recorder(m);
  m.writeUserConfig({ notify: { command: rec.command } });
  // The post-merge re-verify fails: land resets the target and exits non-zero.
  const { repo } = readyToLand(t, m, { validation: { commands: ['node -e "process.exit(1)"'] } });
  const before = sh(repo, 'git', ['rev-parse', 'HEAD']).trim();

  const landed = cli(repo, ['worktree', 'land', 'story-01'], m.env);
  assert.notEqual(landed.code, 0, landed.output);
  assert.match(landed.output, /post-land validation failed/);
  assert.equal(sh(repo, 'git', ['rev-parse', 'HEAD']).trim(), before, 'the target was reset');
  assert.equal(received(rec.out).length, 0, 'a land that did not land sends no story.landed');
});

test('the runner killed by a signal takes the command group with it', POSIX_SHELL, async (t) => {
  const m = machine(t);
  const pidFile = path.join(m.base, 'child.pid');
  const child = `${JSON.stringify(process.execPath)} -e "for (const s of ['SIGTERM','SIGHUP','SIGINT']) process.on(s, () => {}); setInterval(() => {}, 1000)"`;
  const job = {
    shell: true,
    command: `${child} & echo $! > ${JSON.stringify(pidFile)}; sleep 30`,
    cwd: m.base,
    timeoutMs: 20000,
    payload: '{}\n',
  };
  // Asynchronous on purpose: the runner reads its job from a pipe this process
  // must keep serving.
  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const runner = spawn(process.execPath, [path.join(__dirname, '..', 'bin', 'lib', 'notify-runner.js')], { stdio: ['pipe', 'ignore', 'ignore'] });
  const exited = new Promise((resolve) => runner.on('exit', resolve));
  const pidOf = () => (fs.existsSync(pidFile) ? Number(fs.readFileSync(pidFile, 'utf8').trim()) : 0);
  // Whatever fails below, nothing outlives the test: the runner (SIGTERM, which
  // takes its group) and, if it is still there, the command's group.
  t.after(async () => {
    if (runner.exitCode === null && runner.signalCode === null) runner.kill('SIGTERM');
    await exited;
    const p = pidOf();
    if (p && running(p)) killGroupOf(p);
  });
  runner.stdin.end(JSON.stringify(job));

  for (let i = 0; !pidOf() && i < 200; i += 1) await delay(25);
  const pid = pidOf();
  assert.ok(pid > 0, 'the command started its child');
  runner.kill('SIGTERM');
  await exited;

  let alive = running(pid);
  for (let i = 0; alive && i < 40; i += 1) {
    await delay(50);
    alive = running(pid);
  }
  if (alive) killGroupOf(pid);
  assert.equal(alive, false, `the command's child ${pid} died with the runner`);
});

// autoland lands a finished chain by running `worktree land` as a child: that
// child sends the one story.landed, naming the chain's root story (the
// worktree's own story), not its last one.
test('autoland of a finished chain sends exactly one story.landed', { skip: process.platform === 'win32' && 'open bug (docs/DOGFOODING.md 2026-10-16): on Windows the landed worktree directory stays locked (EBUSY)' }, (t) => {
  const m = machine(t);
  const rec = recorder(m);
  m.writeUserConfig({ notify: { command: rec.command } });

  const repo = path.join(m.base, 'repo');
  const epicPath = 'epics/epic-x';
  fs.mkdirSync(repo);
  sh(repo, 'git', ['-c', 'init.defaultBranch=main', 'init']);
  sh(repo, 'git', ['config', 'user.email', 'test@example.com']);
  sh(repo, 'git', ['config', 'user.name', 'Test']);
  // Chain A runs in the primary checkout; chain B (two stories) gets a worktree.
  fs.mkdirSync(path.join(repo, epicPath), { recursive: true });
  fs.writeFileSync(
    path.join(repo, epicPath, 'index.md'),
    '# Epic X\n\n## Backbone\n\n```text\ns1\n\ns2 ── s3\n```\n\n## Stories\n\n' +
      '1. **story-x-01-a** — chain A.\n2. **story-x-02-b** — root of chain B.\n3. **story-x-03-c** — end of chain B.\n',
  );
  for (const dir of ['story-x-01-a', 'story-x-02-b', 'story-x-03-c']) {
    fs.mkdirSync(path.join(repo, epicPath, dir));
    fs.writeFileSync(path.join(repo, epicPath, dir, 'story.md'), `# ${dir}\n`);
  }
  fs.mkdirSync(path.join(repo, '.coding-flow'));
  fs.writeFileSync(path.join(repo, '.coding-flow', 'config.json'), JSON.stringify({ validation: { commands: ['node -e "process.exit(0)"'] } }));
  commitAll(repo, 'init');

  const place = (story) => {
    const placed = cli(repo, ['worktree', 'place', '--epic', epicPath, '--story', `${epicPath}/${story}`, '--json'], m.env);
    assert.equal(placed.code, 0, placed.output);
    return JSON.parse(placed.stdout);
  };
  place('story-x-01-a');
  const worktreeB = place('story-x-02-b').location;

  let clock = Date.UTC(2020, 0, 1);
  const verifyAndFinish = (dir) => {
    const runsDir = path.join(worktreeB, '.coding-flow', 'runs');
    fs.mkdirSync(runsDir, { recursive: true });
    clock += 1000;
    fs.writeFileSync(
      path.join(runsDir, `${clock}-verify.json`),
      JSON.stringify({
        generatedAt: new Date(clock).toISOString(),
        ok: true,
        story: `${epicPath}/${dir}`,
        commandsFound: 1,
        commandSource: 'test-fixture',
        provenance: { git: { treeToken: currentTreeToken(worktreeB) } },
      }),
    );
    commitAll(worktreeB, `chore: verify ${dir}`);
    fs.appendFileSync(path.join(worktreeB, epicPath, dir, 'story.md'), '\n## Status: done\n');
    commitAll(worktreeB, `chore: ${dir} done`);
  };
  verifyAndFinish('story-x-02-b');
  fs.writeFileSync(path.join(worktreeB, 'src.txt'), 'story c work\n');
  commitAll(worktreeB, 'feat: story c work');
  verifyAndFinish('story-x-03-c');

  const auto = cli(worktreeB, ['worktree', 'autoland', '--epic', epicPath, '--story', `${epicPath}/story-x-03-c`, '--json'], m.env);
  assert.equal(auto.code, 0, auto.output);
  assert.equal(JSON.parse(auto.stdout).landed, true);
  assert.doesNotMatch(auto.output, /NOISE/);

  const events = received(rec.out);
  assert.equal(events.length, 1, 'one event for the whole chain');
  assert.equal(events[0].event, 'story.landed');
  assert.equal(events[0].story, `${epicPath}/story-x-02-b`, "the chain's root story, the worktree's own");
  assert.equal(events[0].epic, 'epic-x');
});
