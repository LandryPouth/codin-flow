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

// `herdr workspace list`, in the shape the real Herdr answers (checked
// read-only on 2026-11-30): a workspace linked to a git checkout carries a
// `worktree` object; one that is not (a plain folder) has none.
function workspace(id, checkout, { repo = root, linked = true, agentStatus = 'unknown' } = {}) {
  return {
    workspace_id: id,
    label: path.basename(checkout),
    agent_status: agentStatus,
    pane_count: 1,
    worktree: {
      checkout_path: checkout,
      is_linked_worktree: linked,
      repo_key: path.join(repo, '.git'),
      repo_name: path.basename(repo),
      repo_root: repo,
    },
  };
}
const workspaces = (...list) => ({ result: { type: 'workspace_list', workspaces: list } });
const listed = (id) => workspaces(workspace('w1', root, { linked: false }), workspace(id, dest), { workspace_id: 'w7', label: 'bethl', agent_status: 'unknown' });

test('a removed worktree closes its workspace', { skip: POSIX_FAKE }, (t) => {
  const { env, calls } = fakeHerdr(t, {
    'workspace list': listed('wF'),
    'pane list': { result: { panes: [{ workspace_id: 'wF', pane_id: 'wF:p1' }] } },
    'workspace close': '',
  });
  assert.deepStrictEqual(herdrCloseWorktree({ root, dest, env }), { closed: 'wF' });
  assert.deepStrictEqual(calls().at(-1), ['workspace', 'close', 'wF']);
});

test('a workspace an agent runs in, or this command runs from, is left open', { skip: POSIX_FAKE }, (t) => {
  const busy = fakeHerdr(t, {
    'workspace list': listed('wF'),
    'pane list': { result: { panes: [{ workspace_id: 'wF', agent: 'claude' }] } },
    'workspace close': '',
  });
  assert.deepStrictEqual(herdrCloseWorktree({ root, dest, env: busy.env }), { kept: 'wF', reason: 'an agent runs in it' });
  assert.ok(!busy.calls().some((c) => c[1] === 'close'));

  const working = fakeHerdr(t, {
    'workspace list': workspaces(workspace('wF', dest, { agentStatus: 'working' })),
    'pane list': { result: { panes: [] } },
    'workspace close': '',
  });
  assert.deepStrictEqual(herdrCloseWorktree({ root, dest, env: working.env }), { kept: 'wF', reason: 'an agent runs in it' });
  assert.ok(!working.calls().some((c) => c[1] === 'close'));

  const self = fakeHerdr(t, { 'workspace list': listed('wF'), 'workspace close': '' });
  assert.deepStrictEqual(herdrCloseWorktree({ root, dest, env: { ...self.env, HERDR_WORKSPACE_ID: 'wF' } }), {
    kept: 'wF',
    reason: 'this command runs from it',
  });
  assert.ok(!self.calls().some((c) => c[1] === 'close'));
});

test('a worktree with no open workspace closes nothing', { skip: POSIX_FAKE }, (t) => {
  const { env, calls } = fakeHerdr(t, { 'workspace list': workspaces({ workspace_id: 'w7', label: 'bethl' }) });
  assert.strictEqual(herdrCloseWorktree({ root, dest, env }), null);
  assert.deepStrictEqual(calls().map((c) => c.slice(0, 2).join(' ')), ['workspace list']);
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
    'workspace list': workspaces(workspace('wZ', wt, { repo })),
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
  // add: one list (story 35-04, nothing gone), then open; remove: the read's list, then a fresh
  // one right before the close.
  assert.deepStrictEqual(made, [
    'workspace list',
    'worktree open',
    'workspace list',
    'workspace list',
    'pane list',
    'workspace close',
  ]);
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
  return { base, repo, live, gone, commonDir: path.join(repo, '.git') };
}

test('a workspace on a worktree gone from disk and git-prunable is closed, once per process', { skip: POSIX_FAKE }, (t) => {
  const { repo, live, gone, commonDir } = layout(t);
  const { env, calls } = fakeHerdr(t, {
    'workspace list': workspaces(
      workspace('wR', repo, { repo, linked: false }),
      workspace('wL', live, { repo }),
      workspace('wG', gone, { repo }),
    ),
    'pane list': { result: { panes: [{ workspace_id: 'wG', pane_id: 'wG:p1' }] } },
    'workspace close': '',
  });
  const entries = [{ path: repo }, { path: live }, { path: gone, prunable: true }];
  assert.deepStrictEqual(herdrCloseGone({ root: repo, commonDir, entries, env }), [{ closed: 'wG', path: gone }]);
  assert.deepStrictEqual(calls(), [['workspace', 'list'], ['pane', 'list'], ['workspace', 'close', 'wG']]);

  // This process already reconciled this repository: nothing more is asked.
  assert.deepStrictEqual(herdrCloseGone({ root: repo, commonDir, entries: [{ path: repo }], env }), []);
  assert.strictEqual(calls().length, 3);
});

test('a worktree removed by plain git worktree remove, already pruned, has its workspace closed', { skip: POSIX_FAKE }, (t) => {
  const { repo, gone, commonDir } = layout(t);
  const { env } = fakeHerdr(t, {
    'workspace list': workspaces(workspace('wG', gone, { repo })),
    'pane list': { result: { panes: [] } },
    'workspace close': '',
  });
  // git no longer lists it at all.
  assert.deepStrictEqual(herdrCloseGone({ root: repo, commonDir, entries: [{ path: repo }], env }), [{ closed: 'wG', path: gone }]);

  // Recognised by repo_root alone, too (no repo_key match).
  const byRoot = fakeHerdr(t, {
    'workspace list': workspaces({ ...workspace('wG', gone, { repo }), worktree: { ...workspace('wG', gone, { repo }).worktree, repo_key: '/elsewhere/.git' } }),
    'pane list': { result: { panes: [] } },
    'workspace close': '',
  });
  assert.deepStrictEqual(herdrCloseGone({ root: repo, commonDir, entries: [{ path: repo }], env: byRoot.env }), [
    { closed: 'wG', path: gone },
  ]);
});

test('a gone worktree whose workspace runs an agent, or runs this command, is left open', { skip: POSIX_FAKE }, (t) => {
  const { repo, gone, commonDir } = layout(t);
  const entries = [{ path: repo }];
  const busy = fakeHerdr(t, {
    'workspace list': workspaces(workspace('wG', gone, { repo })),
    'pane list': { result: { panes: [{ workspace_id: 'wG', agent: 'claude' }] } },
    'workspace close': '',
  });
  assert.deepStrictEqual(herdrCloseGone({ root: repo, commonDir, entries, env: busy.env }), [
    { kept: 'wG', reason: 'an agent runs in it', path: gone },
  ]);
  assert.ok(!busy.calls().some((c) => c[1] === 'close'));

  const working = fakeHerdr(t, {
    'workspace list': workspaces(workspace('wG', gone, { repo, agentStatus: 'busy' })),
    'pane list': { result: { panes: [] } },
    'workspace close': '',
  });
  assert.deepStrictEqual(herdrCloseGone({ root: repo, commonDir, entries, env: working.env }), [
    { kept: 'wG', reason: 'an agent runs in it', path: gone },
  ]);
  assert.ok(!working.calls().some((c) => c[1] === 'close'));

  const self = fakeHerdr(t, { 'workspace list': workspaces(workspace('wG', gone, { repo })), 'workspace close': '' });
  assert.deepStrictEqual(
    herdrCloseGone({ root: repo, commonDir, entries, env: { ...self.env, HERDR_WORKSPACE_ID: 'wG' } }),
    [{ kept: 'wG', reason: 'this command runs from it', path: gone }],
  );
  assert.ok(!self.calls().some((c) => c[1] === 'close'));
});

test('the primary checkout, a live or locked worktree, another repository and an unlinked folder are never closed', { skip: POSIX_FAKE }, (t) => {
  const { base, repo, live, commonDir } = layout(t);
  const goneRoot = path.join(base, 'gone-root');
  const locked = path.join(base, 'repo-worktrees', 'story-01-03-on-a-usb-disk'); // missing, git lists it live
  const other = path.join(base, 'other-repo');
  const { env, calls } = fakeHerdr(t, {
    'workspace list': workspaces(
      workspace('wP', repo, { repo, linked: false }),
      workspace('wPmissing', path.join(base, 'moved-primary'), { repo, linked: false }),
      workspace('wRoot', goneRoot, { repo }),
      workspace('wL', live, { repo }),
      workspace('wK', locked, { repo }),
      workspace('wO', path.join(base, 'other-repo-worktrees', 'story-09-09'), { repo: other }),
      { workspace_id: 'w7', label: 'bethl', agent_status: 'unknown' },
      { workspace_id: 'w8', label: 'odd', worktree: { checkout_path: path.join(base, 'nowhere') } },
    ),
    'pane list': { result: { panes: [] } },
    'workspace close': '',
  });
  const entries = [{ path: repo }, { path: live }, { path: locked }];
  assert.deepStrictEqual(herdrCloseGone({ root: goneRoot, commonDir, entries, env }), []);
  assert.deepStrictEqual(calls().map((c) => c.slice(0, 2).join(' ')), ['workspace list']);
});

test('when nothing is gone it costs one herdr list call per read, and none outside Herdr', { skip: POSIX_FAKE }, (t) => {
  const { repo, live, gone, commonDir } = layout(t);
  const entries = [{ path: repo }, { path: live }];

  const inside = fakeHerdr(t, { 'workspace list': workspaces(workspace('wL', live, { repo })), 'workspace close': '' });
  assert.deepStrictEqual(herdrCloseGone({ root: repo, commonDir, entries, env: inside.env }), []);
  assert.deepStrictEqual(inside.calls(), [['workspace', 'list']]);
  // The close of remove / land lists afresh: one more, right before a worktree goes.
  assert.deepStrictEqual(herdrCloseWorktree({ root: repo, dest: path.join(repo, 'x'), env: inside.env }), null);
  assert.deepStrictEqual(inside.calls(), [['workspace', 'list'], ['workspace', 'list']]);

  const withGone = { 'workspace list': workspaces(workspace('wG', gone, { repo })), 'workspace close': '' };
  for (const extra of [{ HERDR_ENV: undefined }, { AI_FLOW_HERDR: '0' }, { NODE_TEST_CONTEXT: 'child-v8' }]) {
    const outside = fakeHerdr(t, withGone);
    assert.deepStrictEqual(herdrCloseGone({ root: repo, commonDir, entries, env: { ...outside.env, ...extra } }), []);
    assert.deepStrictEqual(outside.calls(), [], JSON.stringify(extra));
  }
});

test('a missing, failing or garbled herdr reconciles nothing, silently', { skip: POSIX_FAKE }, (t) => {
  const { repo, commonDir } = layout(t);
  const args = (env) => ({ root: repo, commonDir, entries: [{ path: repo }], env });
  assert.deepStrictEqual(herdrCloseGone(args({ HERDR_ENV: '1', HERDR_BIN_PATH: '/nowhere/herdr' })), []);
  assert.deepStrictEqual(herdrCloseGone(args(fakeHerdr(t, {}).env)), []);
  assert.deepStrictEqual(herdrCloseGone(args(fakeHerdr(t, { 'workspace list': 'not json' }).env)), []);
  const odd = fakeHerdr(t, { 'workspace list': { result: { workspaces: [null, 'x', { worktree: { checkout_path: '/gone' } }, { workspace_id: 'wX', worktree: null }] } } });
  assert.deepStrictEqual(herdrCloseGone(args(odd.env)), []);
});

test('the close of remove / land lists afresh, not from the read made minutes before', { skip: POSIX_FAKE }, (t) => {
  const { repo, live, commonDir } = layout(t);
  const { env, calls } = fakeHerdr(t, {
    'workspace list': workspaces(workspace('wOld', live, { repo })),
    'pane list': { result: { panes: [] } },
    'workspace close': '',
  });
  assert.deepStrictEqual(herdrCloseGone({ root: repo, commonDir, entries: [{ path: repo }, { path: live }], env }), []);
  // Herdr restarted during the lock wait and the verify: the workspace has a new id.
  fs.writeFileSync(
    path.join(path.dirname(env.HERDR_BIN_PATH), 'replies.json'),
    JSON.stringify({ 'workspace list': workspaces(workspace('wNew', live, { repo })), 'pane list': { result: { panes: [] } }, 'workspace close': '' }),
  );
  assert.deepStrictEqual(herdrCloseWorktree({ root: repo, dest: live, env }), { closed: 'wNew' });
  assert.deepStrictEqual(calls().at(-1), ['workspace', 'close', 'wNew']);
});

test('a worktree folder that still exists is never closed, even when git lists nothing', { skip: POSIX_FAKE }, (t) => {
  // `entries: []` is what a failed `git worktree list` (allowFail) hands over.
  const { repo, live, commonDir } = layout(t);
  const { env, calls } = fakeHerdr(t, {
    'workspace list': workspaces(workspace('wL', live, { repo })),
    'pane list': { result: { panes: [] } },
    'workspace close': '',
  });
  assert.deepStrictEqual(herdrCloseGone({ root: repo, commonDir, entries: [], env }), []);
  assert.ok(!calls().some((c) => c[1] === 'close'));
});

test('when herdr pane list fails, the workspace is left open with the reason', { skip: POSIX_FAKE }, (t) => {
  const { repo, gone, commonDir } = layout(t);
  for (const pane of [undefined, 'not json', { result: { panes: 'x' } }]) {
    const replies = { 'workspace list': workspaces(workspace('wG', gone, { repo })), 'workspace close': '' };
    if (pane !== undefined) replies['pane list'] = pane;
    const gonePass = fakeHerdr(t, replies);
    assert.deepStrictEqual(herdrCloseGone({ root: repo, commonDir, entries: [{ path: repo }], env: gonePass.env }), [
      { kept: 'wG', reason: 'herdr pane list failed', path: gone },
    ]);
    assert.ok(!gonePass.calls().some((c) => c[1] === 'close'), JSON.stringify(pane));
  }
  const removing = fakeHerdr(t, { 'workspace list': listed('wF'), 'workspace close': '' });
  assert.deepStrictEqual(herdrCloseWorktree({ root, dest, env: removing.env }), { kept: 'wF', reason: 'herdr pane list failed' });
  assert.ok(!removing.calls().some((c) => c[1] === 'close'));
});

test('an empty or relative checkout_path is never taken for a gone worktree', { skip: POSIX_FAKE }, (t) => {
  const { repo, commonDir } = layout(t);
  const { env, calls } = fakeHerdr(t, {
    'workspace list': workspaces(workspace('wE', '', { repo }), workspace('wRel', 'repo-worktrees/story-01-09', { repo })),
    'pane list': { result: { panes: [] } },
    'workspace close': '',
  });
  assert.deepStrictEqual(herdrCloseGone({ root: repo, commonDir, entries: [{ path: repo }], env }), []);
  assert.ok(!calls().some((c) => c[1] === 'close'));
});

// The CLI, end to end: a worktree removed with plain `git worktree remove`
// (git prunes it), its workspace still open, then any ai-flow read.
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
    'workspace list': workspaces(workspace('wR', repo, { repo, linked: false }), workspace('wG', gone, { repo })),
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
    assert.ok(stderr.includes(`herdr: closed workspace wG (${gone} is gone)`), `${args.join(' ')}: ${stderr}`);
    assert.doesNotMatch(stdout, /herdr: closed/, args.join(' '));
    if (args.includes('--json')) assert.doesNotThrow(() => JSON.parse(stdout), args.join(' '));
    const made = calls().slice(before);
    assert.strictEqual(made.filter((c) => c[1] === 'list' && c[0] !== 'pane').length, 1, args.join(' '));
    assert.deepStrictEqual(made.filter((c) => c[1] === 'close'), [['workspace', 'close', 'wG']], args.join(' '));
  }

  // Run from that workspace: left open, and stderr says why.
  const before = calls().length;
  const kept = runCli(repo, { ...env, HERDR_WORKSPACE_ID: 'wG' }, ['status']);
  assert.strictEqual(kept.code, 0);
  assert.ok(kept.stderr.includes(`herdr: workspace wG left open though ${gone} is gone (this command runs from it)`), kept.stderr);
  assert.ok(!calls().slice(before).some((c) => c[1] === 'close'));
});

test('once a repository is reconciled, later reads make no extra git call for Herdr', { skip: POSIX_FAKE }, (t) => {
  const { base, repo, gone } = goneWorktreeRepo(t);
  // Two planned stories, each with its worktree: `status` reads the worktrees again for each.
  const git = (...args) => require('node:child_process').execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
  const stories = ['story-01-01-a', 'story-01-02-b'];
  for (const story of stories) {
    const dir = path.join(repo, 'epics', 'epic-01-e', story);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'story.md'), `# ${story}\n\n## Status: planned\n`);
  }
  git('add', '.');
  git('commit', '-m', 'stories');
  for (const story of stories) git('worktree', 'add', '-b', story, path.join(base, 'repo-worktrees', story));
  const { env } = fakeHerdr(t, {
    'workspace list': workspaces(workspace('wG', gone, { repo })),
    'pane list': { result: { panes: [] } },
    'workspace close': '',
  });
  // A git shim that logs each call, then runs the real git.
  const shim = fs.mkdtempSync(path.join(os.tmpdir(), 'coding-flow-git-shim-'));
  t.after(() => fs.rmSync(shim, { recursive: true, force: true }));
  const realGit = require('node:child_process').execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  fs.writeFileSync(
    path.join(shim, 'git'),
    `#!/bin/sh\nprintf '%s\\n' "$*" >> '${path.join(shim, 'calls.log')}'\nexec '${realGit}' "$@"\n`,
  );
  fs.chmodSync(path.join(shim, 'git'), 0o755);
  const shimmed = { ...env, PATH: `${shim}${path.delimiter}${env.PATH}` };
  for (const args of [['worktree', 'list'], ['status', '--json'], ['worktree', 'add', 'side', '--deps', 'skip'], ['worktree', 'land', 'not-there']]) {
    fs.writeFileSync(path.join(shim, 'calls.log'), '');
    runCli(repo, shimmed, args);
    const common = fs.readFileSync(path.join(shim, 'calls.log'), 'utf8').split('\n').filter((l) => l === 'rev-parse --git-common-dir');
    assert.ok(common.length <= 1, `${args.join(' ')}: ${common.length} git-common-dir calls`);
  }
});

test('a failing herdr, or none, leaves the output and the exit code as they were', { skip: POSIX_FAKE }, (t) => {
  const { repo } = goneWorktreeRepo(t);
  const plain = { PATH: process.env.PATH };
  const failing = fakeHerdr(t, {});
  const garbled = fakeHerdr(t, { 'workspace list': 'not json' });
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
  const { repo, gone } = goneWorktreeRepo(t);
  const { env, calls } = fakeHerdr(t, {
    'workspace list': workspaces(workspace('wG', gone, { repo })),
    'worktree open': { result: { workspace: { workspace_id: 'wN' } } },
    'workspace close': '',
  });
  const leaked = { ...env, HERDR_WORKSPACE_ID: 'wPane', NODE_TEST_CONTEXT: 'child-v8' };
  assert.strictEqual(runCli(repo, leaked, ['worktree', 'add', 'side', '--deps', 'skip']).code, 0);
  assert.strictEqual(runCli(repo, leaked, ['worktree', 'remove', 'side']).code, 0);
  assert.strictEqual(runCli(repo, leaked, ['status']).code, 0);
  assert.deepStrictEqual(calls(), []);
});
