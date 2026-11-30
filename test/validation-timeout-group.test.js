'use strict';

// Story 36-06: a timed-out verify command leaves nothing running. On POSIX the
// command runs in its own process group (bin/lib/group-run.js); these tests start
// real commands that spawn grandchildren and check, by pid, that none survive.

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const { runValidationCommand, commandLine, resultStatus, readGroupChannel, GROUP_GRACE_MS } = require('../bin/lib/validation-run');

const POSIX = process.platform !== 'win32';
const skip = POSIX ? false : 'POSIX process groups';
const LIB = path.join(__dirname, '..', 'bin', 'lib', 'validation-run.js');
const GROUP_RUN = path.join(__dirname, '..', 'bin', 'lib', 'group-run.js');
// No coverage files from commands killed mid-run.
const QUIET = Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== 'NODE_V8_COVERAGE'));

function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'cf-36-06-'));
}

// A zombie is dead: it only waits for its parent to collect it.
function alive(pid) {
  const res = spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' });
  const stat = (res.stdout || '').trim();
  return stat !== '' && !stat.startsWith('Z');
}

async function until(check, ms) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return check();
}

function pidsIn(dir) {
  return fs.readdirSync(dir).filter((name) => name.endsWith('.pid')).map((name) => Number(fs.readFileSync(path.join(dir, name), 'utf8')));
}

// Read again in each `finally`, so a test that failed before it took the pids
// still kills what it started. A pid file caught half-written reads as 0, and
// `kill(0)` would hit this process's own group: only real pids are signalled.
function cleanup(pids) {
  for (const pid of new Set(pids)) {
    if (!Number.isInteger(pid) || pid <= 1) continue;
    try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ }
  }
}

// A node script that records its pid in <dir>/<name>.pid and runs until killed;
// `ignoreTerm` makes it survive SIGTERM, so only the SIGKILL that follows ends it.
function sleeper(dir, name, { ignoreTerm = false, onInt = null, onQuit = null } = {}) {
  const file = path.join(dir, `${name}.pid`);
  const body = [
    ignoreTerm ? "process.on('SIGTERM',()=>{});" : '',
    onInt ? `process.on('SIGINT',()=>{require('fs').writeFileSync(${JSON.stringify(onInt)},'SIGINT');process.exit(130)});` : '',
    onQuit ? `process.on('SIGQUIT',()=>{require('fs').writeFileSync(${JSON.stringify(onQuit)},'SIGQUIT');process.exit(131)});` : '',
    `require('fs').writeFileSync(${JSON.stringify(file)},String(process.pid));`,
    'setInterval(()=>{},1000);',
  ].join('');
  const script = path.join(dir, `${name}.js`);
  fs.writeFileSync(script, body);
  return `node ${script}`;
}

test('a timed-out command leaves no process it started alive, by pid', { skip }, async () => {
  const dir = tmp();
  // The shell starts a child that ignores SIGTERM, and a child that starts one
  // more: none of them dies with the shell.
  const nested = `sh -c '${sleeper(dir, 'grandchild')} & wait'`;
  const command = `${sleeper(dir, 'stubborn', { ignoreTerm: true })} & ${nested} & ${sleeper(dir, 'child')} & wait`;
  let pids = [];
  try {
    const result = runValidationCommand(command, { timeoutMs: 1500, env: QUIET });
    pids = pidsIn(dir);
    assert.equal(result.timedOut, true);
    assert.equal(result.exitCode, 124);
    assert.equal(pids.length, 3, `every process recorded its pid before the timeout: ${pids}`);
    const gone = await until(() => pids.every((pid) => !alive(pid)), 5000);
    assert.ok(gone, `still alive after the timeout: ${pids.filter(alive).join(', ')}`);
  } finally {
    cleanup([...pids, ...pidsIn(dir)]);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// The shell exits at once, and the wrapper with it; the background child keeps
// the pipes open, so `spawnSync` waits for the timeout and then signals a wrapper
// that is already gone. ai-flow stops what is left of the group itself.
test('a background child that keeps the pipes after the shell exited is stopped on the timeout', { skip }, async () => {
  const dir = tmp();
  let pids = [];
  try {
    const result = runValidationCommand(`${sleeper(dir, 'server', { ignoreTerm: true })} & echo started`, { timeoutMs: 1500, env: QUIET });
    pids = pidsIn(dir);
    assert.equal(result.timedOut, true);
    assert.match(result.stdoutTail, /started/);
    assert.equal(pids.length, 1, 'the background child recorded its pid before the timeout');
    const gone = await until(() => pids.every((pid) => !alive(pid)), 3000);
    assert.ok(gone, `still alive after the timeout: ${pids.filter(alive).join(', ')}`);
  } finally {
    cleanup([...pids, ...pidsIn(dir)]);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// The shell exits 0 at once; the output stays open past the limit. A timeout
// fails closed, whatever the exit code.
test('a timed-out command is never ok, even when its shell exited 0', { skip }, () => {
  const dir = tmp();
  let pids = [];
  try {
    const result = runValidationCommand(`${sleeper(dir, 'server')} & exit 0`, { timeoutMs: 1000, env: QUIET });
    pids = pidsIn(dir);
    assert.equal(result.timedOut, true);
    assert.equal(result.ok, false);
    assert.equal(resultStatus(result), 'timeout');
  } finally {
    cleanup([...pids, ...pidsIn(dir)]);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// The command is never given the wrapper's channel (fd 3). Only the first `pgid`
// and `signal` lines count: the wrapper writes its `pgid` before the command
// runs, so a later line naming another group never makes ai-flow signal it.
test('a forged pgid line on the channel never wins over the wrapper\'s own', () => {
  assert.deepEqual(readGroupChannel('pgid 4242\npgid 99\nsignal SIGPIPE\nsignal SIGKILL\n'), { pgid: 4242, signal: 'SIGPIPE' });
});

// Reopening the channel through /proc fails: `spawnSync`'s pipes are sockets,
// which /proc/<pid>/fd cannot open (ENXIO). The group named in the attempt is
// left alone, and the command's own background child is still stopped.
test('a command that tries to forge a pgid through /proc does not get another group stopped', { skip: process.platform !== 'linux' && '/proc/<pid>/fd' }, async () => {
  const dir = tmp();
  const victimScript = path.join(dir, 'victim.js');
  fs.writeFileSync(victimScript, 'setInterval(()=>{},1000);');
  const victim = spawn(process.execPath, [victimScript], { detached: true, stdio: 'ignore', env: QUIET });
  let pids = [];
  try {
    const forge = `{ echo "pgid ${victim.pid}" > /proc/$PPID/fd/3; } 2>/dev/null || echo forge-refused`;
    const result = runValidationCommand(`${forge}; ${sleeper(dir, 'server')} & exit 0`, { timeoutMs: 1500, env: QUIET });
    pids = pidsIn(dir);
    assert.equal(result.timedOut, true);
    assert.match(result.stdoutTail, /forge-refused/);
    assert.equal(pids.length, 1, 'the background child recorded its pid before the timeout');
    assert.ok(await until(() => pids.every((pid) => !alive(pid)), 3000), `the command's own child survived: ${pids.filter(alive).join(', ')}`);
    assert.ok(alive(victim.pid), 'the group the forged line named was signalled');
  } finally {
    cleanup([...pids, ...pidsIn(dir), victim.pid]);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the group gets a grace period, then SIGKILL: the timeout returns within it', { skip }, () => {
  const dir = tmp();
  let pids = [];
  try {
    const started = Date.now();
    const result = runValidationCommand(sleeper(dir, 'stubborn', { ignoreTerm: true }), { timeoutMs: 800, env: QUIET });
    pids = pidsIn(dir);
    assert.equal(result.timedOut, true);
    assert.ok(Date.now() - started < 800 + GROUP_GRACE_MS + 3000, `took ${Date.now() - started} ms`);
  } finally {
    cleanup([...pids, ...pidsIn(dir)]);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// The verify runs in a process standing for `ai-flow verify`, started in a group
// of its own the way a terminal starts its foreground job; the test then plays the
// terminal: Ctrl-C (SIGINT to the whole group), or the process killed outright.
function verifyInBackground(command) {
  const script = `require(${JSON.stringify(LIB)}).runValidationCommand(${JSON.stringify(command)}, { timeoutMs: 60000 });`;
  return spawn(process.execPath, ['-e', script], { detached: true, stdio: 'ignore', env: QUIET });
}

test('a Ctrl-C to an interactive verify still reaches the command, and stops it', { skip }, async () => {
  const dir = tmp();
  const marker = path.join(dir, 'interrupted');
  const command = `${sleeper(dir, 'handler', { onInt: marker })} & ${sleeper(dir, 'plain')} & wait`;
  const verify = verifyInBackground(command);
  let pids = [];
  try {
    assert.ok(await until(() => pidsIn(dir).length === 2, 10000), 'the command did not start');
    pids = pidsIn(dir);
    process.kill(-verify.pid, 'SIGINT');
    assert.ok(await until(() => fs.existsSync(marker), 5000), 'the command never received the SIGINT');
    assert.equal(fs.readFileSync(marker, 'utf8'), 'SIGINT');
    assert.ok(await until(() => pids.every((pid) => !alive(pid)), 5000), `still alive after Ctrl-C: ${pids.filter(alive).join(', ')}`);
  } finally {
    cleanup([...pids, ...pidsIn(dir), verify.pid]);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a verify killed outright takes its command down with it', { skip }, async () => {
  const dir = tmp();
  const verify = verifyInBackground(`${sleeper(dir, 'stubborn', { ignoreTerm: true })} & wait`);
  let pids = [];
  try {
    assert.ok(await until(() => pidsIn(dir).length === 1, 10000), 'the command did not start');
    pids = pidsIn(dir);
    process.kill(verify.pid, 'SIGKILL');
    assert.ok(await until(() => pids.every((pid) => !alive(pid)), GROUP_GRACE_MS + 5000), `still alive: ${pids.filter(alive).join(', ')}`);
  } finally {
    cleanup([...pids, ...pidsIn(dir), verify.pid]);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a command that finishes keeps its output, exit code and signal', { skip }, () => {
  const cases = [
    'echo out; echo err >&2; exit 3',
    'printf "no newline"',
    'cat; echo "stdin is empty"',
    'kill -INT $$',
    'exit 0',
  ];
  for (const command of cases) {
    const direct = spawnSync(command, [], { shell: true, encoding: 'utf8', env: QUIET });
    const result = runValidationCommand(command, { env: QUIET });
    assert.equal(result.stdoutTail, direct.stdout, command);
    assert.equal(result.stderrTail, direct.stderr, command);
    assert.equal(result.signal, direct.signal || undefined, command);
    assert.equal(result.timedOut, false, command);
    if (direct.status != null) assert.equal(result.exitCode, direct.status, command);
  }
});

// Node ignores SIGPIPE and starts its inspector on SIGUSR1: the wrapper cannot die
// by them, so it passes the signal on to ai-flow instead.
test('a command killed by SIGPIPE or SIGUSR1 keeps its signal', { skip }, () => {
  for (const command of ['kill -PIPE $$', 'kill -USR1 $$']) {
    const direct = spawnSync(command, [], { shell: true, encoding: 'utf8', env: QUIET });
    const result = runValidationCommand(command, { env: QUIET });
    assert.ok(direct.signal, `the shell itself died by a signal: ${command}`);
    assert.equal(result.signal, direct.signal, command);
    assert.equal(result.exitCode, 1, command);
    assert.equal(result.ok, false, command);
    assert.equal(result.stderrTail, direct.stderr, command);
  }
});

// Ctrl-\ reaches the terminal's foreground group: the wrapper, not the command.
test('a SIGQUIT to the wrapper reaches the command', { skip }, async () => {
  const dir = tmp();
  const marker = path.join(dir, 'quit');
  const wrapper = spawn(process.execPath, [GROUP_RUN, '2000', '-', `${sleeper(dir, 'handler', { onQuit: marker })} & wait`], { stdio: 'ignore', env: QUIET });
  let pids = [];
  try {
    assert.ok(await until(() => pidsIn(dir).length === 1, 10000), 'the command did not start');
    pids = pidsIn(dir);
    process.kill(wrapper.pid, 'SIGQUIT');
    assert.ok(await until(() => fs.existsSync(marker), 5000), 'the command never received the SIGQUIT');
    assert.ok(await until(() => pids.every((pid) => !alive(pid)), 5000), `still alive after SIGQUIT: ${pids.filter(alive).join(', ')}`);
  } finally {
    cleanup([...pids, ...pidsIn(dir), wrapper.pid]);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// The command runs in a session of its own (`detached` is `setsid()`), with no
// controlling terminal: opening /dev/tty fails at once, it never waits on a
// prompt. Played under `script`, which gives the verify a real terminal; the
// probe first checks that it can open /dev/tty itself.
const SCRIPT = process.platform === 'linux' && spawnSync('script', ['--version'], { stdio: 'ignore' }).status === 0;

test('a command that opens /dev/tty fails at once instead of waiting on a prompt', { skip: !SCRIPT && 'util-linux script' }, () => {
  const dir = tmp();
  try {
    const open = "try{require('fs').openSync('/dev/tty','r');console.log('opened')}catch(e){console.log(e.code)}";
    const probe = path.join(dir, 'probe.js');
    fs.writeFileSync(probe, [
      "try { require('fs').openSync('/dev/tty', 'r'); process.stdout.write('self:opened\\n'); } catch (e) { process.stdout.write('self:' + e.code + '\\n'); }",
      `const r = require(${JSON.stringify(LIB)}).runValidationCommand(${JSON.stringify(`node -e "${open}"`)}, { timeoutMs: 10000 });`,
      'process.stdout.write("command:" + r.stdoutTail.trim() + " timedOut:" + r.timedOut + "\\n");',
    ].join('\n'));
    const res = spawnSync('script', ['-qc', `${JSON.stringify(process.execPath)} ${JSON.stringify(probe)}`, '/dev/null'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: QUIET, timeout: 30000 });
    assert.match(res.stdout, /self:opened/, `the probe had no terminal: ${res.stdout}${res.stderr}`);
    assert.match(res.stdout, /command:ENXIO timedOut:false/, res.stdout);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a command is timed as itself: not cut short, not held past its end', { skip }, () => {
  const result = runValidationCommand('node -e "setTimeout(()=>{},600)"', { timeoutMs: 20000, env: QUIET });
  assert.equal(result.ok, true);
  assert.ok(result.durationMs >= 600, `durationMs ${result.durationMs}`);
  assert.ok(result.durationMs < 5000, `durationMs ${result.durationMs}`);
});

test('NODE_OPTIONS reaches the command and not the wrapper around it', { skip }, () => {
  const dir = tmp();
  try {
    const preload = path.join(dir, 'preload.js');
    fs.writeFileSync(preload, "process.stdout.write('preloaded;');\n");
    const env = { ...QUIET, NODE_OPTIONS: `--require ${preload}` };
    const result = runValidationCommand('node -e "process.stdout.write(process.env.NODE_OPTIONS ? \'set\' : \'unset\')"', { env });
    assert.equal(result.stdoutTail, 'preloaded;set');
    assert.equal(result.ok, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('an inherited CODING_FLOW_GROUP_NODE_OPTIONS never becomes the command\'s NODE_OPTIONS', { skip }, () => {
  const dir = tmp();
  try {
    const preload = path.join(dir, 'preload.js');
    fs.writeFileSync(preload, "process.stdout.write('preloaded;');\n");
    const env = { ...QUIET, CODING_FLOW_GROUP_NODE_OPTIONS: `--require ${preload}` };
    delete env.NODE_OPTIONS;
    const result = runValidationCommand('node -e "process.stdout.write(process.env.NODE_OPTIONS ? \'set\' : \'unset\')"', { env });
    assert.equal(result.stdoutTail, 'unset');
    const [, , groupEnv] = commandLine('npm test', env, 'linux');
    assert.equal(groupEnv.CODING_FLOW_GROUP_NODE_OPTIONS, undefined);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Windows runs the command as before: the shell line itself, no wrapper', () => {
  const env = { PATH: 'x', NODE_OPTIONS: '--a' };
  assert.deepEqual(commandLine('npm test', env, 'win32'), ['npm test', [], env]);
  const [file, args, posixEnv] = commandLine('npm test', env, 'linux');
  assert.equal(file, process.execPath);
  assert.equal(args[args.length - 1], 'npm test');
  assert.equal(posixEnv.NODE_OPTIONS, undefined);
  assert.equal(env.NODE_OPTIONS, '--a', 'the caller\'s env is not changed');
});
