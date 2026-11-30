'use strict';

// Story 35-02: `ai-flow serve` gives a checkout's dev server a stable port on
// 127.0.0.1, prints its URL, records it, and forgets it when it exits. Real
// throwaway repositories and a real fixture HTTP server; only ports of a
// random range below the ephemeral one are used.

const { test } = require('node:test');
const assert = require('node:assert');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const { CLI, writeServer, startServe, waitFor, pidAlive } = require('./fixtures/serve-fixture');
const { candidatePorts, listensOnAllInterfaces, parseServeArgs, recordPath, renameOver, servePortRange, superviseChild, writeRecords } = require('../bin/lib/serve');

const POSIX = process.platform === 'win32' ? 'process groups and signals are POSIX' : false;
const LINUX = process.platform === 'linux' ? false : '/proc/net is Linux only';

function sh(cwd, args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

// A random 20-port range per repository (20000-29999), far from the default
// and below Linux's ephemeral range (32768+), so parallel test files never
// meet and an outgoing connection never takes a test's port.
function randomRange() {
  const low = 20000 + Math.floor(Math.random() * 500) * 20;
  return { low, high: low + 19, text: `${low}-${low + 19}` };
}

function repo(t, { ports } = {}) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'coding-flow-serve-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, 'repo');
  fs.mkdirSync(path.join(root, '.coding-flow'), { recursive: true });
  const range = ports || randomRange();
  fs.writeFileSync(path.join(root, '.coding-flow', 'config.json'), JSON.stringify({ serve: { ports: range.text } }));
  sh(root, ['-c', 'init.defaultBranch=main', 'init', '-q']);
  sh(root, ['add', '.']);
  sh(root, ['-c', 'user.email=t@example.com', '-c', 'user.name=T', 'commit', '-q', '-m', 'init']);
  return { base, root, range, server: writeServer(base) };
}

function addWorktree(r, name) {
  const dir = path.join(r.base, 'repo-worktrees', name);
  sh(r.root, ['worktree', 'add', '-q', '-b', name, dir]);
  return dir;
}

function records(checkout) {
  const file = path.join(checkout, '.coding-flow', 'worktree-processes.json');
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).processes : [];
}

function listen(t, port) {
  return new Promise((resolve) => {
    const server = net.createServer().listen(port, '127.0.0.1', () => resolve(server));
    t.after(() => server.close());
  });
}

test('serve passes PORT and HOST, prints the URL and records the pid', { skip: POSIX, timeout: 30000 }, async (t) => {
  const r = repo(t);
  const out = path.join(r.base, 'out.json');
  const run = startServe(t, r.root, ['--', process.execPath, r.server], { FIXTURE_OUT: out });
  const { url, port } = await run.ready;

  assert.ok(port >= r.range.low && port <= r.range.high, `${port} is in ${r.range.text}`);
  assert.equal(url, `http://127.0.0.1:${port}`);
  const seen = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.deepEqual([seen.PORT, seen.HOST, seen.HOSTNAME], [String(port), '127.0.0.1', '127.0.0.1']);
  const [record] = records(r.root);
  assert.equal(record.pid, seen.pid);
  assert.equal(record.port, port);
  assert.equal(record.cwd, r.root);
  assert.ok(record.startTime, 'the start time is recorded');
  assert.equal(sh(r.root, ['status', '--porcelain']), '', 'the record never makes the checkout dirty');
});

test('the same worktree gets the same port', { skip: POSIX, timeout: 30000 }, async (t) => {
  const r = repo(t);
  const wt = addWorktree(r, 'story-01-01-same');
  const ports = [];
  for (let i = 0; i < 2; i += 1) {
    const run = startServe(t, wt, ['--', process.execPath, r.server]);
    ports.push((await run.ready).port);
    run.child.kill('SIGINT');
    await run.exited;
  }

  assert.equal(ports[0], ports[1]);
  assert.equal(ports[0], candidatePorts(wt, r.range)[0], "it is the worktree's own slot");
});

test('a taken slot moves to the next free port', { skip: POSIX, timeout: 30000 }, async (t) => {
  const r = repo(t);
  const wt = addWorktree(r, 'story-01-02-taken');
  const [slot, next] = candidatePorts(wt, r.range);
  const other = startServe(t, r.root, ['--port', String(slot), '--', process.execPath, r.server]);
  assert.equal((await other.ready).port, slot, "another checkout's server holds the slot");

  const run = startServe(t, wt, ['--', process.execPath, r.server]);
  assert.equal((await run.ready).port, next);
});

test('two serves started at once in one checkout get different ports', { skip: POSIX, timeout: 30000 }, async (t) => {
  const r = repo(t);
  const runs = [0, 1].map(() => startServe(t, r.root, ['--', process.execPath, r.server]));
  const ready = await Promise.all(runs.map((run) => run.ready));

  for (const [i, result] of ready.entries()) assert.ok(result.port, `serve ${i} printed its URL: ${runs[i].stderr()}`);
  assert.notEqual(ready[0].port, ready[1].port, 'one port, one server');
  const [slot] = candidatePorts(r.root, r.range);
  assert.ok(ready.some((result) => result.port === slot), 'one of them has the slot');
  const recorded = records(r.root);
  assert.deepEqual(recorded.map((rec) => rec.port).sort(), ready.map((result) => result.port).sort());
  assert.ok(recorded.every((rec) => !rec.reserved), "each reservation became its child's record");
});

test('port and host tokens are replaced in argv', { skip: POSIX, timeout: 30000 }, async (t) => {
  const r = repo(t);
  const out = path.join(r.base, 'out.json');
  const run = startServe(t, r.root, ['--', process.execPath, r.server, '--port', '{port}', '--host', '{host}', 'p={port}'], {
    FIXTURE_OUT: out,
  });
  const { port } = await run.ready;

  assert.deepEqual(JSON.parse(fs.readFileSync(out, 'utf8')).argv, ['--port', String(port), '--host', '127.0.0.1', `p=${port}`]);
});

test('a server on all interfaces gets one warning', { skip: POSIX || LINUX, timeout: 30000 }, async (t) => {
  const r = repo(t);
  const run = startServe(t, r.root, ['--', process.execPath, r.server, '--all']);
  const { port } = await run.ready;
  await waitFor(() => /warning/.test(run.stderr()), 2000);

  assert.equal(run.stderr().match(/listens on all interfaces/g).length, 1, run.stderr());
  assert.match(run.stderr(), /reachable on the local network/);
  assert.match(run.stderr(), /-H \{host\}/);
  assert.equal(listensOnAllInterfaces(port), true);

  const local = startServe(t, r.root, ['--', process.execPath, r.server]);
  await local.ready;
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.doesNotMatch(local.stderr(), /warning/, 'a server on 127.0.0.1 gets none');
});

test('serve --list shows both worktrees\' servers', { skip: POSIX, timeout: 30000 }, async (t) => {
  const r = repo(t);
  const a = addWorktree(r, 'story-02-01-a');
  const b = addWorktree(r, 'story-02-02-b');
  const portA = (await startServe(t, a, ['--', process.execPath, r.server]).ready).port;
  const portB = (await startServe(t, b, ['--', process.execPath, r.server]).ready).port;

  const res = spawnSync(process.execPath, [CLI, 'serve', '--list', '--json'], { cwd: r.root, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  const servers = JSON.parse(res.stdout).servers;
  const byName = Object.fromEntries(servers.map((s) => [s.name, s]));
  assert.deepEqual(
    [byName['story-02-01'].port, byName['story-02-01'].url, byName['story-02-01'].alive],
    [portA, `http://127.0.0.1:${portA}`, true],
  );
  assert.deepEqual(
    [byName['story-02-02'].port, byName['story-02-02'].url, byName['story-02-02'].alive],
    [portB, `http://127.0.0.1:${portB}`, true],
  );

  const plain = spawnSync(process.execPath, [CLI, 'serve', '--list'], { cwd: r.root, encoding: 'utf8' });
  assert.match(plain.stdout, new RegExp(`story-02-01  http://127\\.0\\.0\\.1:${portA}  alive`));
});

test('SIGINT removes the record', { skip: POSIX, timeout: 30000 }, async (t) => {
  const r = repo(t);
  const run = startServe(t, r.root, ['--', process.execPath, r.server]);
  await run.ready;
  const [record] = records(r.root);
  assert.ok(record, 'recorded while it runs');

  run.child.kill('SIGINT');
  assert.equal(await run.exited, 130, 'serve exits with the code of a child stopped by SIGINT');
  assert.deepEqual(records(r.root), []);
  assert.equal(fs.existsSync(path.join(r.root, '.coding-flow', 'worktree-processes.json')), false);
  assert.equal(await waitFor(() => !pidAlive(record.pid), 5000), true, 'the server is gone');
});

test('a command that exits at once: serve says so, exits with its code, records nothing', { skip: POSIX, timeout: 30000 }, async (t) => {
  const r = repo(t);
  const run = startServe(t, r.root, ['--', process.execPath, r.server, '--exit', '3']);

  assert.equal((await run.ready).code, 3);
  assert.match(run.stderr(), /exited before port \d+ answered \(exit 3\)/);
  assert.deepEqual(records(r.root), []);

  const missing = spawnSync(process.execPath, [CLI, 'serve', '--', 'no-such-command-35-02'], { cwd: r.root, encoding: 'utf8' });
  assert.equal(missing.status, 127);
  assert.match(missing.stderr, /cannot run "no-such-command-35-02"/);
  assert.deepEqual(records(r.root), []);
});

test('a taken --port exits non-zero naming the port; a full range names the range', { skip: POSIX, timeout: 30000 }, async (t) => {
  const r = repo(t);
  const [slot] = candidatePorts(r.root, r.range);
  await listen(t, slot);

  const taken = spawnSync(process.execPath, [CLI, 'serve', '--port', String(slot), '--', process.execPath, r.server], { cwd: r.root, encoding: 'utf8' });
  assert.equal(taken.status, 1);
  assert.match(taken.stderr, new RegExp(`port ${slot} is taken`));

  const one = repo(t, { ports: { text: String(slot) } });
  const full = spawnSync(process.execPath, [CLI, 'serve', '--', process.execPath, one.server], { cwd: one.root, encoding: 'utf8' });
  assert.equal(full.status, 1);
  assert.match(full.stderr, new RegExp(`no free port in serve.ports ${slot}-${slot}`));
  assert.deepEqual(records(one.root), []);
});

test('a port that never answers: one warning, and the server keeps running', { skip: POSIX, timeout: 30000 }, async (t) => {
  const r = repo(t);
  const run = startServe(t, r.root, ['--', process.execPath, r.server, '--no-listen'], { CODING_FLOW_SERVE_READY_MS: '400' });
  await waitFor(() => /did not answer/.test(run.stderr()), 5000);

  assert.match(run.stderr(), /port \d+ did not answer within 0\.4 s; the server keeps running/);
  assert.equal(run.child.exitCode, null, 'serve still runs');
  assert.equal(records(r.root).length, 1);
});

test('--dry-run starts and records nothing; the command\'s own flags are never ai-flow\'s', (t) => {
  const r = repo(t);
  const res = spawnSync(process.execPath, [CLI, 'serve', '--dry-run', '--', 'next', 'dev', '-p', '{port}', '--help'], { cwd: r.root, encoding: 'utf8' });

  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stderr, /dry run: would run "next dev -p \d+ --help" with PORT=\d+ HOST=127\.0\.0\.1/);
  assert.doesNotMatch(res.stdout, /Usage:/);
  assert.deepEqual(records(r.root), []);

  assert.deepEqual(parseServeArgs(['--port', '4000', 'npm', 'run', 'dev', '--port', 'x']).command, ['npm', 'run', 'dev', '--port', 'x']);
  assert.match(parseServeArgs(['--bogus', '--', 'x']).error, /unknown flag "--bogus"/);
  assert.match(parseServeArgs(['--port', 'abc']).error, /--port needs a port number/);
  const noCommand = spawnSync(process.execPath, [CLI, 'serve'], { cwd: r.root, encoding: 'utf8' });
  assert.equal(noCommand.status, 1);
  assert.match(noCommand.stderr, /serve needs a command/);
});

test('serve.ports: a range or one port; anything else reads as the default', (t) => {
  assert.equal(servePortRange({ serve: { ports: '5000-5009' } }).text, '5000-5009');
  assert.equal(servePortRange({ serve: { ports: '5000' } }).text, '5000-5000');
  for (const bad of ['9-1', '0-10', '70000', 3100, 'a-b', null]) {
    assert.equal(servePortRange({ serve: { ports: bad } }).text, '3100-3199', String(bad));
  }
  assert.equal(servePortRange({}).text, '3100-3199');

  const bogus = repo(t, { ports: { text: 'every port' } });
  const res = spawnSync(process.execPath, [CLI, 'rules', 'serve.ports', '--json'], { cwd: bogus.root, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  const [rule] = JSON.parse(res.stdout).rules;
  assert.deepEqual([rule.value, rule.source], ['3100-3199', 'default (project value ignored)']);
});

// A pid that is certainly dead: a child that already exited.
function deadPid() {
  return Number(spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' }).stdout);
}

test('dead records are dropped when serve writes; a reservation is listed as one', { skip: POSIX, timeout: 30000 }, async (t) => {
  const r = repo(t);
  const file = path.join(r.root, '.coding-flow', 'worktree-processes.json');
  const [dead, reserving] = [deadPid(), deadPid()];
  fs.writeFileSync(
    file,
    JSON.stringify({
      processes: [
        { pid: dead, startTime: 'x', cwd: r.root, port: 1, command: 'killed serve' },
        { pid: reserving, startTime: 'x', cwd: r.root, port: 2, command: 'starting', reserved: true },
      ],
    }),
  );

  const json = spawnSync(process.execPath, [CLI, 'serve', '--list', '--json'], { cwd: r.root, encoding: 'utf8' });
  const byPid = Object.fromEntries(JSON.parse(json.stdout).servers.map((s) => [s.pid, s]));
  assert.deepEqual([byPid[dead].reserved, byPid[reserving].reserved], [false, true]);
  const plain = spawnSync(process.execPath, [CLI, 'serve', '--list'], { cwd: r.root, encoding: 'utf8' });
  assert.match(plain.stdout, new RegExp(`reserved \\(serve pid ${reserving}, its server not started yet\\)  starting`));
  assert.doesNotMatch(plain.stdout.split('\n').find((line) => line.includes('killed serve')), /reserved/);

  const run = startServe(t, r.root, ['--', process.execPath, r.server]);
  const { port } = await run.ready;
  assert.deepEqual(records(r.root).map((rec) => rec.port), [port], 'only the live server is left in the record');
});

test('a port this user may not bind is named EACCES, not "taken"', { timeout: 30000 }, async (t) => {
  const r = repo(t);
  const refused = await new Promise((resolve) => {
    const probe = net.createServer().once('error', (err) => resolve(err.code === 'EACCES'));
    probe.listen(1, '127.0.0.1', () => probe.close(() => resolve(false)));
  });
  if (!refused) return t.skip('port 1 can be bound here (root or unprivileged ports)');

  const res = spawnSync(process.execPath, [CLI, 'serve', '--port', '1', '--', process.execPath, r.server], { cwd: r.root, encoding: 'utf8' });
  assert.equal(res.status, 1);
  assert.match(res.stderr, /port 1 cannot be bound: EACCES/);
  assert.doesNotMatch(res.stderr, /is taken/);

  const low = repo(t, { ports: { text: '1-2' } });
  const full = spawnSync(process.execPath, [CLI, 'serve', '--', process.execPath, low.server], { cwd: low.root, encoding: 'utf8' });
  assert.equal(full.status, 1);
  assert.match(full.stderr, /no free port in serve\.ports 1-2 \(2 of them refused with EACCES/);
});

test('a server whose record cannot be written is stopped, and serve fails', { skip: POSIX, timeout: 30000 }, async (t) => {
  const r = repo(t);
  fs.mkdirSync(path.join(r.root, '.coding-flow', 'worktree-processes.json')); // a directory: the write fails
  const child = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
    cwd: r.root,
    detached: true,
    stdio: 'ignore',
  });
  const gone = new Promise((resolve) => child.once('exit', (code, signal) => resolve(signal)));
  t.after(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  });

  const status = await superviseChild(child, { checkout: r.root, cwd: r.root, argv: ['fixture'], port: 1, env: process.env });
  assert.equal(status, 1);
  assert.equal(await gone, 'SIGTERM', 'the unrecorded server is not left running');
});

test('an unrecordable server that ignores SIGTERM is killed after the grace', { skip: POSIX, timeout: 30000 }, async (t) => {
  const r = repo(t);
  fs.mkdirSync(path.join(r.root, '.coding-flow', 'worktree-processes.json')); // a directory: the write fails
  const child = require('node:child_process').spawn(
    process.execPath,
    ['-e', "process.on('SIGTERM', () => {}); process.stdout.write('ready'); setInterval(() => {}, 1000)"],
    { cwd: r.root, detached: true, stdio: ['ignore', 'pipe', 'ignore'] },
  );
  const gone = new Promise((resolve) => child.once('exit', (code, signal) => resolve(signal)));
  t.after(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  });
  await new Promise((resolve) => child.stdout.once('data', resolve)); // its SIGTERM handler is in place

  const env = { ...process.env, CODING_FLOW_SERVE_STOP_MS: '300' };
  const status = await superviseChild(child, { checkout: r.root, cwd: r.root, argv: ['fixture'], port: 1, env });
  assert.equal(status, 1);
  assert.equal(await gone, 'SIGKILL', 'SIGTERM ignored: SIGKILL after the grace');
});

// Windows refuses a rename over a file held open for the whole write; a real
// reader holds it only for a read, which `renameOver` waits out (test below).
const RENAME_OVER_OPEN = process.platform === 'win32' ? 'Windows cannot rename over a file held open for the whole test' : false;

test('a record write replaces the file whole: a reader never sees it half written', { skip: RENAME_OVER_OPEN }, (t) => {
  const r = repo(t);
  const file = recordPath(r.root);
  const entry = (port) => ({ pid: process.pid, startTime: 'x', cwd: r.root, port, command: 'c' });
  writeRecords(r.root, [entry(1)]);
  const fd = fs.openSync(file, 'r');
  t.after(() => fs.closeSync(fd));

  writeRecords(r.root, [entry(2)]);
  assert.equal(JSON.parse(fs.readFileSync(fd, 'utf8')).processes[0].port, 1, 'a reader that opened the file before the write reads the whole previous record');
  assert.deepEqual(records(r.root).map((rec) => rec.port), [2]);
  assert.deepEqual(fs.readdirSync(path.dirname(file)).filter((name) => name.endsWith('.tmp')), [], 'no temp file is left');
});

test('on Windows a rename refused while a reader holds the record is retried, then fails with the error', () => {
  const busy = (code, failures) => {
    let calls = 0;
    return { rename: () => { calls++; if (calls <= failures) throw Object.assign(new Error(code), { code }); }, calls: () => calls };
  };
  for (const code of ['EPERM', 'EACCES', 'EBUSY']) {
    const r = busy(code, 2);
    renameOver('a', 'b', { platform: 'win32', rename: r.rename });
    assert.equal(r.calls(), 3, `${code}: retried until the reader let go`);
  }
  const held = busy('EPERM', Infinity);
  assert.throws(() => renameOver('a', 'b', { platform: 'win32', rename: held.rename }), { code: 'EPERM' });
  assert.equal(held.calls(), 7, 'a bounded number of tries');

  const posix = busy('EPERM', 1);
  assert.throws(() => renameOver('a', 'b', { platform: 'linux', rename: posix.rename }), { code: 'EPERM' });
  assert.equal(posix.calls(), 1, 'never retried elsewhere');
  const other = busy('ENOENT', 1);
  assert.throws(() => renameOver('a', 'b', { platform: 'win32', rename: other.rename }), { code: 'ENOENT' });
  assert.equal(other.calls(), 1, 'another error is not retried');
});
