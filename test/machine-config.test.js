'use strict';

// Story 26-10: the user's global config ($XDG_CONFIG_HOME/coding-flow/config.json,
// else ~/.config/coding-flow/config.json). Every test hands its own env: the
// developer's real config is never read.

const { test } = require('node:test');
const assert = require('node:assert');
const { execFileSync, spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  machineConfigPath,
  machineStateDir,
  readMachineConfig,
  readMachineConfigReport,
  machineSection,
  writeMachineSection,
} = require('../bin/lib/machine-config');
const { currentTreeToken } = require('../bin/lib/identity');

const CLI = path.join(__dirname, '..', 'bin', 'ai-flow.js');

function tmp(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'coding-flow-machine-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  return base;
}

function sh(cwd, cmd, args) {
  return execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

test('the path follows XDG_CONFIG_HOME and falls back to ~/.config when it is empty or relative', (t) => {
  const base = tmp(t);
  assert.equal(
    machineConfigPath({ XDG_CONFIG_HOME: path.join(base, 'xdg'), HOME: base }),
    path.join(base, 'xdg', 'coding-flow', 'config.json'),
  );
  for (const value of ['', 'relative/dir', undefined]) {
    assert.equal(
      machineConfigPath({ XDG_CONFIG_HOME: value, HOME: base }),
      path.join(base, '.config', 'coding-flow', 'config.json'),
      String(value),
    );
  }
  assert.equal(machineStateDir({ XDG_STATE_HOME: '', HOME: base }), path.join(base, '.local', 'state', 'coding-flow'));
  assert.equal(machineStateDir({ XDG_STATE_HOME: path.join(base, 's'), HOME: base }), path.join(base, 's', 'coding-flow'));
});

test('a missing file is an empty config; an invalid one is empty too and reported', (t) => {
  const base = tmp(t);
  const env = { XDG_CONFIG_HOME: base, HOME: base };
  assert.deepStrictEqual(readMachineConfig(env), {});
  assert.equal(readMachineConfigReport(env).exists, false);

  const file = machineConfigPath(env);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (const content of ['{ not json', '[1, 2]', '"text"']) {
    fs.writeFileSync(file, content);
    const report = readMachineConfigReport(env);
    assert.equal(report.unreadable, true, content);
    assert.deepStrictEqual(report.config, {});
    assert.deepStrictEqual(readMachineConfig(env), {});
    assert.throws(() => readMachineConfig(env, { strict: true }), /not valid JSON/);
    assert.throws(() => writeMachineSection('vault', { path: '/x' }, env), /nothing was changed/);
    assert.equal(fs.readFileSync(file, 'utf8'), content, 'an unreadable user file is never overwritten');
  }
});

test('a section is read and merged without touching the rest of the file', (t) => {
  const base = tmp(t);
  const env = { XDG_CONFIG_HOME: base, HOME: base };
  writeMachineSection('vault', { path: '/v' }, env);
  writeMachineSection('notify', { command: 'true' }, env);
  writeMachineSection('vault', { alias: 'a' }, env);
  assert.deepStrictEqual(readMachineConfig(env), { vault: { path: '/v', alias: 'a' }, notify: { command: 'true' } });
  assert.deepStrictEqual(machineSection('vault', env), { path: '/v', alias: 'a' });
  assert.deepStrictEqual(machineSection('run', env), {});
});

test('a file starting with a byte-order mark is read', (t) => {
  const base = tmp(t);
  const env = { XDG_CONFIG_HOME: base, HOME: base };
  const file = machineConfigPath(env);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '﻿{"notify":{"command":"true"}}');
  assert.deepStrictEqual(readMachineConfig(env, { strict: true }), { notify: { command: 'true' } });
});

test('a section write waits for another writer holding config.json.lock, and keeps its change', (t) => {
  const base = tmp(t);
  const env = { XDG_CONFIG_HOME: base, HOME: base };
  const file = machineConfigPath(env);
  const lock = `${file}.lock`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '{}');
  // Another writer: takes the lock, waits, writes its own section, releases.
  const other = spawn(
    process.execPath,
    [
      '-e',
      'const fs = require("fs"); const [file, lock] = process.argv.slice(1); fs.writeFileSync(lock, "other", { flag: "wx" }); ' +
        'Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 600); ' +
        'fs.writeFileSync(file, JSON.stringify({ vault: { path: "/v" } })); fs.unlinkSync(lock);',
      file,
      lock,
    ],
    { stdio: 'ignore' },
  );
  const exited = new Promise((resolve) => other.on('exit', resolve));
  const pause = new Int32Array(new SharedArrayBuffer(4));
  const deadline = Date.now() + 10000;
  while (!fs.existsSync(lock) && Date.now() < deadline) Atomics.wait(pause, 0, 0, 10);
  assert.ok(fs.existsSync(lock), 'the other writer holds the lock');

  writeMachineSection('notify', { command: 'true' }, env);
  assert.deepStrictEqual(readMachineConfig(env), { vault: { path: '/v' }, notify: { command: 'true' } });
  assert.ok(!fs.existsSync(lock), 'the lock is released');
  return exited;
});

test('a section write through a symlinked config.json keeps the link and the mode', { skip: process.platform === 'win32' && 'symlinks and POSIX modes' }, (t) => {
  const base = tmp(t);
  const env = { XDG_CONFIG_HOME: base, HOME: base };
  const file = machineConfigPath(env);
  const real = path.join(base, 'dotfiles', 'coding-flow.json');
  fs.mkdirSync(path.dirname(real), { recursive: true });
  fs.writeFileSync(real, JSON.stringify({ vault: { path: '/v' } }));
  fs.chmodSync(real, 0o600);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.symlinkSync(real, file);

  writeMachineSection('notify', { command: 'true' }, env);
  assert.ok(fs.lstatSync(file).isSymbolicLink(), 'the link is still a link');
  assert.equal(fs.readlinkSync(file), real);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(real, 'utf8')), { vault: { path: '/v' }, notify: { command: 'true' } });
  assert.equal(fs.statSync(real).mode & 0o777, 0o600, 'the mode is kept');
});

test('doctor reports a user config it cannot read, and does not crash', (t) => {
  const base = tmp(t);
  const env = { ...process.env, XDG_CONFIG_HOME: path.join(base, 'config'), XDG_STATE_HOME: path.join(base, 'state'), HOME: base };
  const file = machineConfigPath(env);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '{ broken');
  const project = path.join(base, 'proj');
  fs.mkdirSync(path.join(project, '.coding-flow'), { recursive: true });

  const doctor = spawnSync(process.execPath, [CLI, 'doctor'], { cwd: project, env, encoding: 'utf8' });
  const output = `${doctor.stdout}${doctor.stderr}`;
  assert.ok(file && output.includes(`${file} cannot be read`), output);
  assert.doesNotMatch(output, /Coding Flow bug/);
});

test('no user config sends nothing and prints nothing', (t) => {
  const base = tmp(t);
  const env = { ...process.env, XDG_CONFIG_HOME: path.join(base, 'config'), XDG_STATE_HOME: path.join(base, 'state'), HOME: path.join(base, 'home') };
  fs.mkdirSync(env.HOME);
  const repo = path.join(base, 'repo');
  fs.mkdirSync(path.join(repo, 'epics', 'epic-01', 'story-01'), { recursive: true });
  sh(repo, 'git', ['-c', 'init.defaultBranch=main', 'init']);
  sh(repo, 'git', ['config', 'user.email', 'test@example.com']);
  sh(repo, 'git', ['config', 'user.name', 'Test']);
  fs.writeFileSync(path.join(repo, 'epics', 'epic-01', 'story-01', 'story.md'), '# Story\n');
  fs.mkdirSync(path.join(repo, '.coding-flow'));
  fs.writeFileSync(path.join(repo, '.coding-flow', 'config.json'), JSON.stringify({ validation: { commands: ['node -e "process.exit(0)"'] } }));
  sh(repo, 'git', ['add', '-A']);
  sh(repo, 'git', ['commit', '-m', 'init']);
  const cli = (args) => spawnSync(process.execPath, [CLI, ...args], { cwd: repo, env, encoding: 'utf8' });
  assert.equal(cli(['worktree', 'add', 'story-01']).status, 0);
  const storyWt = path.join(base, 'repo-worktrees', 'story-01');
  fs.writeFileSync(path.join(storyWt, 'feature.txt'), 'work\n');
  sh(storyWt, 'git', ['add', '-A']);
  sh(storyWt, 'git', ['commit', '-m', 'story: work']);
  fs.mkdirSync(path.join(storyWt, '.coding-flow', 'runs'), { recursive: true });
  fs.writeFileSync(
    path.join(storyWt, '.coding-flow', 'runs', `${Date.now()}-fixture-verify.json`),
    JSON.stringify({
      generatedAt: new Date().toISOString(),
      ok: true,
      story: 'epics/epic-01/story-01',
      commandsFound: 1,
      commandSource: 'test-fixture',
      provenance: { git: { treeToken: currentTreeToken(storyWt) } },
    }),
  );
  sh(storyWt, 'git', ['add', '-A']);
  sh(storyWt, 'git', ['commit', '-m', 'chore: verify']);

  const landed = cli(['worktree', 'land', 'story-01']);
  assert.equal(landed.status, 0, `${landed.stdout}${landed.stderr}`);
  assert.match(landed.stdout, /Landed: "story-01" merged/);
  assert.doesNotMatch(`${landed.stdout}${landed.stderr}`, /notif/i);
  assert.ok(!fs.existsSync(path.join(base, 'state', 'coding-flow')), 'no notify log, no coding-flow state directory');
  assert.ok(!fs.existsSync(path.join(base, 'config')), 'the user config is never created');
});
