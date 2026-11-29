'use strict';

// Optional Herdr integration (bin/lib/herdr.js), against a fake `herdr` binary
// that records its calls: the suite never touches a real Herdr.

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { herdrActive, herdrOpenWorktree, herdrCloseWorktree, herdrCloseGone, labelFor } = require('../bin/lib/herdr');

// A fake herdr: appends its argv to calls.jsonl, answers from replies.json
// (keyed by the first two args), exits 1 when no reply is set.
function fakeHerdr(t, replies) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coding-flow-herdr-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, 'herdr');
  fs.writeFileSync(path.join(dir, 'replies.json'), JSON.stringify(replies));
  fs.writeFileSync(
    bin,
    `#!/usr/bin/env node
const fs = require('fs'), path = require('path');
const args = process.argv.slice(2);
fs.appendFileSync(path.join(__dirname, 'calls.jsonl'), JSON.stringify(args) + '\\n');
const reply = JSON.parse(fs.readFileSync(path.join(__dirname, 'replies.json'), 'utf8'))[args.slice(0, 2).join(' ')];
if (reply === undefined) process.exit(1);
process.stdout.write(typeof reply === 'string' ? reply : JSON.stringify(reply));
`,
  );
  fs.chmodSync(bin, 0o755);
  const calls = () => {
    const file = path.join(dir, 'calls.jsonl');
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
  };
  return { env: { PATH: process.env.PATH, HERDR_ENV: '1', HERDR_BIN_PATH: bin }, calls };
}

// The fake herdr is a script with a shebang: Windows cannot run it (herdr has no
// Windows build either).
const POSIX_FAKE = process.platform === 'win32' && 'the fake herdr is a POSIX script';

const root = '/repo';
const dest = '/repo-worktrees/story-02-01-sign-in';

test('outside Herdr, or with AI_FLOW_HERDR=0, herdr is never called', (t) => {
  const { env, calls } = fakeHerdr(t, {});
  assert.strictEqual(herdrActive({}), false);
  assert.strictEqual(herdrOpenWorktree({ root, dest, env: { ...env, HERDR_ENV: undefined } }), null);
  assert.strictEqual(herdrOpenWorktree({ root, dest, env: { ...env, AI_FLOW_HERDR: '0' } }), null);
  assert.strictEqual(herdrCloseWorktree({ root, dest, env: { ...env, AI_FLOW_HERDR: '0' } }), null);
  assert.deepStrictEqual(calls(), []);
});

test('a new worktree opens in the sidebar under its story number, without the focus', { skip: POSIX_FAKE }, (t) => {
  const { env, calls } = fakeHerdr(t, { 'worktree open': { result: { workspace: { workspace_id: 'wF' } } } });
  assert.strictEqual(herdrOpenWorktree({ root, dest, env }), 'wF');
  assert.deepStrictEqual(calls(), [
    ['worktree', 'open', '--cwd', root, '--path', dest, '--label', 'story-02-01', '--no-focus'],
  ]);
  assert.strictEqual(labelFor('/x/herdr-sidebar'), 'herdr-sidebar');
});

test('a missing, failing or garbled herdr is silent: null, never a throw', (t) => {
  assert.strictEqual(herdrOpenWorktree({ root, dest, env: { HERDR_ENV: '1', HERDR_BIN_PATH: '/nowhere/herdr' } }), null);
  const failing = fakeHerdr(t, {});
  assert.strictEqual(herdrOpenWorktree({ root, dest, env: failing.env }), null);
  assert.strictEqual(herdrCloseWorktree({ root, dest, env: failing.env }), null);
  const garbled = fakeHerdr(t, { 'worktree open': 'not json' });
  assert.strictEqual(herdrOpenWorktree({ root, dest, env: garbled.env }), null);
});

const listed = (id) => ({ result: { worktrees: [{ path: root, open_workspace_id: 'w1' }, { path: dest, open_workspace_id: id }] } });

test('a removed worktree closes its workspace', { skip: POSIX_FAKE }, (t) => {
  const { env, calls } = fakeHerdr(t, {
    'worktree list': listed('wF'),
    'pane list': { result: { panes: [{ workspace_id: 'wF', pane_id: 'wF:p1' }] } },
    'workspace close': '',
  });
  assert.deepStrictEqual(herdrCloseWorktree({ root, dest, env }), { closed: 'wF' });
  assert.deepStrictEqual(calls().at(-1), ['workspace', 'close', 'wF']);
});

test('a workspace an agent runs in, or this command runs from, is left open', { skip: POSIX_FAKE }, (t) => {
  const busy = fakeHerdr(t, {
    'worktree list': listed('wF'),
    'pane list': { result: { panes: [{ workspace_id: 'wF', agent: 'claude' }] } },
    'workspace close': '',
  });
  assert.deepStrictEqual(herdrCloseWorktree({ root, dest, env: busy.env }), { kept: 'wF', reason: 'an agent runs in it' });
  assert.ok(!busy.calls().some((c) => c[1] === 'close'));

  const self = fakeHerdr(t, { 'worktree list': listed('wF'), 'workspace close': '' });
  assert.deepStrictEqual(herdrCloseWorktree({ root, dest, env: { ...self.env, HERDR_WORKSPACE_ID: 'wF' } }), {
    kept: 'wF',
    reason: 'this command runs from it',
  });
  assert.ok(!self.calls().some((c) => c[1] === 'close'));
});

test('a worktree with no open workspace closes nothing', { skip: POSIX_FAKE }, (t) => {
  const { env, calls } = fakeHerdr(t, { 'worktree list': { result: { worktrees: [{ path: dest }] } } });
  assert.strictEqual(herdrCloseWorktree({ root, dest, env }), null);
  assert.deepStrictEqual(calls().map((c) => c.slice(0, 2).join(' ')), ['worktree list']);
});

// A throwaway git repository with one commit; returns its realpath'd parent too.
function gitRepo(t) {
  const { execFileSync } = require('node:child_process');
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'coding-flow-herdr-repo-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const repo = path.join(base, 'repo');
  fs.mkdirSync(repo);
  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
  git('-c', 'init.defaultBranch=main', 'init');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'Test');
  fs.writeFileSync(path.join(repo, 'README.md'), '# repo\n');
  git('add', '.');
  git('commit', '-m', 'init');
  return { base, repo, git };
}

test('worktree add opens it in Herdr, worktree remove closes it', { skip: POSIX_FAKE }, (t) => {
  const { execFileSync } = require('node:child_process');
  const { base, repo } = gitRepo(t);

  const wt = fs.realpathSync(base) + '/repo-worktrees/side';
  const { env, calls } = fakeHerdr(t, {
    'worktree open': { result: { workspace: { workspace_id: 'wZ' } } },
    'worktree list': { result: { worktrees: [{ path: wt, open_workspace_id: 'wZ' }] } },
    'pane list': { result: { panes: [] } },
    'workspace close': '',
  });
  const cli = (...args) =>
    execFileSync(process.execPath, [path.join(__dirname, '..', 'bin', 'ai-flow.js'), 'worktree', ...args], {
      cwd: repo,
      env: { ...env, HOME: process.env.HOME },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });

  assert.match(cli('add', 'side', '--deps', 'skip'), /herdr: opened as workspace wZ/);
  cli('remove', 'side');
  const made = calls().map((c) => c.slice(0, 2).join(' '));
  // add: one list (story 35-04, nothing gone), then open; remove: one list, shared with the close.
  assert.deepStrictEqual(made, ['worktree list', 'worktree open', 'worktree list', 'pane list', 'workspace close']);
  assert.strictEqual(path.relative(fs.realpathSync(base), calls()[1][5]).split(path.sep).join('/'), 'repo-worktrees/side');
});

// Story 35-04: a worktree removed by another route leaves Herdr on the next read.

// Real paths on disk: the gone check looks at the filesystem.
function layout(t) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'coding-flow-herdr-gone-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const repo = path.join(base, 'repo');
  const live = path.join(base, 'repo-worktrees', 'story-01-01-live');
  const gone = path.join(base, 'repo-worktrees', 'story-01-02-gone');
  fs.mkdirSync(repo);
  fs.mkdirSync(live, { recursive: true });
  return { base, repo, live, gone };
}

const herdrList = (worktrees) => ({ result: { worktrees } });

test('a workspace on a worktree gone from disk and from git is closed, once per process', { skip: POSIX_FAKE }, (t) => {
  const { repo, live, gone } = layout(t);
  const { env, calls } = fakeHerdr(t, {
    'worktree list': herdrList([
      { path: repo, open_workspace_id: 'wR' },
      { path: live, open_workspace_id: 'wL' },
      { path: gone, open_workspace_id: 'wG' },
    ]),
    'pane list': { result: { panes: [{ workspace_id: 'wG', pane_id: 'wG:p1' }] } },
    'workspace close': '',
  });
  const entries = [{ path: repo }, { path: live }, { path: gone, prunable: true }];
  assert.deepStrictEqual(herdrCloseGone({ root: repo, entries, env }), [{ closed: 'wG', path: gone }]);
  assert.deepStrictEqual(calls(), [['worktree', 'list', '--cwd', repo], ['pane', 'list'], ['workspace', 'close', 'wG']]);

  // Not listed by git at all (pruned) counts as gone too; but this process already reconciled.
  assert.deepStrictEqual(herdrCloseGone({ root: repo, entries: [{ path: repo }], env }), []);
  assert.strictEqual(calls().length, 3);
});

test('a gone worktree is closed when git no longer lists it at all', { skip: POSIX_FAKE }, (t) => {
  const { repo, gone } = layout(t);
  const { env } = fakeHerdr(t, {
    'worktree list': herdrList([{ path: gone, open_workspace_id: 'wG' }]),
    'pane list': { result: { panes: [] } },
    'workspace close': '',
  });
  assert.deepStrictEqual(herdrCloseGone({ root: repo, entries: [{ path: repo }], env }), [{ closed: 'wG', path: gone }]);
});

test('a gone worktree whose workspace runs an agent, or runs this command, is left open', { skip: POSIX_FAKE }, (t) => {
  const { repo, gone } = layout(t);
  const replies = {
    'worktree list': herdrList([{ path: gone, open_workspace_id: 'wG' }]),
    'pane list': { result: { panes: [{ workspace_id: 'wG', agent: 'claude' }] } },
    'workspace close': '',
  };
  const busy = fakeHerdr(t, replies);
  assert.deepStrictEqual(herdrCloseGone({ root: repo, entries: [{ path: repo }], env: busy.env }), [
    { kept: 'wG', reason: 'an agent runs in it', path: gone },
  ]);
  assert.ok(!busy.calls().some((c) => c[1] === 'close'));

  const self = fakeHerdr(t, replies);
  assert.deepStrictEqual(
    herdrCloseGone({ root: repo, entries: [{ path: repo }], env: { ...self.env, HERDR_WORKSPACE_ID: 'wG' } }),
    [{ kept: 'wG', reason: 'this command runs from it', path: gone }],
  );
  assert.ok(!self.calls().some((c) => c[1] === 'close'));
});

test('the primary checkout, a live worktree, a locked one and another repository are never closed', { skip: POSIX_FAKE }, (t) => {
  const { base, repo, live } = layout(t);
  const primary = path.join(base, 'moved-primary'); // missing on disk, but git's first entry
  const locked = path.join(base, 'repo-worktrees', 'story-01-03-on-a-usb-disk'); // missing, git lists it live
  const elsewhere = fs.mkdtempSync(path.join(base, 'other-repo-'));
  const { env, calls } = fakeHerdr(t, {
    'worktree list': herdrList([
      { path: primary, open_workspace_id: 'wP' },
      { path: path.join(base, 'gone-root'), open_workspace_id: 'wRoot' },
      { path: live, open_workspace_id: 'wL' },
      { path: locked, open_workspace_id: 'wK' },
      { path: elsewhere, open_workspace_id: 'wO' },
      { path: path.join(base, 'no-workspace') },
    ]),
    'pane list': { result: { panes: [] } },
    'workspace close': '',
  });
  const entries = [{ path: primary }, { path: live }, { path: locked }];
  assert.deepStrictEqual(herdrCloseGone({ root: path.join(base, 'gone-root'), entries, env }), []);
  assert.deepStrictEqual(calls().map((c) => c.slice(0, 2).join(' ')), ['worktree list']);
});

test('when nothing is gone it costs one herdr worktree list, and none outside Herdr', { skip: POSIX_FAKE }, (t) => {
  const { repo, live, gone } = layout(t);
  const replies = { 'worktree list': herdrList([{ path: live, open_workspace_id: 'wL' }]), 'workspace close': '' };
  const entries = [{ path: repo }, { path: live }];

  const inside = fakeHerdr(t, replies);
  assert.deepStrictEqual(herdrCloseGone({ root: repo, entries, env: inside.env }), []);
  assert.deepStrictEqual(herdrCloseWorktree({ root: repo, dest: path.join(repo, 'x'), env: inside.env }), null);
  assert.deepStrictEqual(inside.calls(), [['worktree', 'list', '--cwd', repo]]);

  const withGone = { 'worktree list': herdrList([{ path: gone, open_workspace_id: 'wG' }]), 'workspace close': '' };
  for (const extra of [{ HERDR_ENV: undefined }, { AI_FLOW_HERDR: '0' }, { NODE_TEST_CONTEXT: 'child-v8' }]) {
    const outside = fakeHerdr(t, withGone);
    assert.deepStrictEqual(herdrCloseGone({ root: repo, entries, env: { ...outside.env, ...extra } }), []);
    assert.deepStrictEqual(outside.calls(), [], JSON.stringify(extra));
  }
});

test('a missing, failing or garbled herdr reconciles nothing, silently', { skip: POSIX_FAKE }, (t) => {
  const { repo } = layout(t);
  const entries = [{ path: repo }];
  assert.deepStrictEqual(herdrCloseGone({ root: repo, entries, env: { HERDR_ENV: '1', HERDR_BIN_PATH: '/nowhere/herdr' } }), []);
  assert.deepStrictEqual(herdrCloseGone({ root: repo, entries, env: fakeHerdr(t, {}).env }), []);
  assert.deepStrictEqual(herdrCloseGone({ root: repo, entries, env: fakeHerdr(t, { 'worktree list': 'not json' }).env }), []);
  const odd = fakeHerdr(t, { 'worktree list': { result: { worktrees: [null, { open_workspace_id: 'wX' }, 'x'] } } });
  assert.deepStrictEqual(herdrCloseGone({ root: repo, entries, env: odd.env }), []);
});

// The CLI, end to end: a worktree removed with plain git, then any ai-flow read.
function goneWorktreeRepo(t) {
  const { base, repo, git } = gitRepo(t);
  const gone = path.join(base, 'repo-worktrees', 'story-01-02-gone');
  git('worktree', 'add', '-b', 'story-01-02-gone', gone);
  git('worktree', 'remove', gone);
  return { base, repo, gone };
}

function runCli(repo, env, args) {
  const { spawnSync } = require('node:child_process');
  const res = spawnSync(process.execPath, [path.join(__dirname, '..', 'bin', 'ai-flow.js'), ...args], {
    cwd: repo,
    env: { ...env, HOME: process.env.HOME, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME },
    encoding: 'utf8',
  });
  return { code: res.status, stdout: res.stdout, stderr: res.stderr };
}

test('every ai-flow command that reads the worktrees closes the gone one, on stderr', { skip: POSIX_FAKE }, (t) => {
  const { repo, gone } = goneWorktreeRepo(t);
  const { env, calls } = fakeHerdr(t, {
    'worktree list': herdrList([
      { path: repo, open_workspace_id: 'wR' },
      { path: gone, open_workspace_id: 'wG' },
    ]),
    'pane list': { result: { panes: [] } },
    'worktree open': { result: { workspace: { workspace_id: 'wN' } } },
    'workspace close': '',
  });
  const commands = [
    ['worktree', 'list'],
    ['status', '--json'],
    ['next', '--json'],
    ['worktree', 'add', 'side', '--deps', 'skip'],
    ['worktree', 'remove', 'not-there'],
    ['worktree', 'land', 'not-there'],
  ];
  for (const args of commands) {
    const before = calls().length;
    const { stdout, stderr } = runCli(repo, env, args);
    assert.match(stderr, new RegExp(`herdr: closed workspace wG \\(${gone.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} is gone\\)`), args.join(' '));
    assert.doesNotMatch(stdout, /herdr: closed/, args.join(' '));
    if (args.includes('--json')) assert.doesNotThrow(() => JSON.parse(stdout), args.join(' '));
    const made = calls().slice(before);
    assert.strictEqual(made.filter((c) => c[0] === 'worktree' && c[1] === 'list').length, 1, args.join(' '));
    assert.deepStrictEqual(made.filter((c) => c[1] === 'close'), [['workspace', 'close', 'wG']], args.join(' '));
  }

  // Run from that workspace: left open, and stderr says why.
  const before = calls().length;
  const kept = runCli(repo, { ...env, HERDR_WORKSPACE_ID: 'wG' }, ['status']);
  assert.strictEqual(kept.code, 0);
  assert.ok(kept.stderr.includes(`herdr: workspace wG left open though ${gone} is gone (this command runs from it)`), kept.stderr);
  assert.ok(!calls().slice(before).some((c) => c[1] === 'close'));
});

test('a failing herdr, or none, leaves the output and the exit code as they were', { skip: POSIX_FAKE }, (t) => {
  const { repo } = goneWorktreeRepo(t);
  const plain = { PATH: process.env.PATH };
  const failing = fakeHerdr(t, {});
  const garbled = fakeHerdr(t, { 'worktree list': 'not json' });
  for (const args of [['worktree', 'list'], ['status', '--json'], ['worktree', 'remove', 'not-there']]) {
    const without = runCli(repo, plain, args);
    for (const env of [failing.env, garbled.env, { ...failing.env, AI_FLOW_HERDR: '0' }]) {
      const got = runCli(repo, env, args);
      assert.strictEqual(got.code, without.code, args.join(' '));
      assert.strictEqual(got.stdout, without.stdout, args.join(' '));
      assert.strictEqual(got.stderr, without.stderr, args.join(' '));
    }
  }
});

test('run under node --test, ai-flow never reaches Herdr even with HERDR_ENV=1 inherited', { skip: POSIX_FAKE }, (t) => {
  // What a test file run alone, without scripts/test-env-guard.js, from a Herdr
  // pane hands the CLI: the pane's HERDR_* and the runner's NODE_TEST_CONTEXT.
  const { repo } = goneWorktreeRepo(t);
  const { env, calls } = fakeHerdr(t, {
    'worktree list': herdrList([]),
    'worktree open': { result: { workspace: { workspace_id: 'wN' } } },
    'workspace close': '',
  });
  const leaked = { ...env, HERDR_WORKSPACE_ID: 'wPane', NODE_TEST_CONTEXT: 'child-v8' };
  assert.strictEqual(runCli(repo, leaked, ['worktree', 'add', 'side', '--deps', 'skip']).code, 0);
  assert.strictEqual(runCli(repo, leaked, ['worktree', 'remove', 'side']).code, 0);
  assert.strictEqual(runCli(repo, leaked, ['status']).code, 0);
  assert.deepStrictEqual(calls(), []);
});
