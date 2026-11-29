'use strict';

// The land is the vault's export point (story 21-02): every landed story
// appends one row, the vault's own repository gets that commit alone, a vault
// failure never fails the land, and with no vault the land is unchanged.
// Real throwaway repositories, a temp vault and a temp XDG_CONFIG_HOME each time.

const { test } = require('node:test');
const assert = require('node:assert');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { currentTreeToken } = require('../bin/lib/identity');

const CLI = path.join(__dirname, '..', 'bin', 'ai-flow.js');
const STORY = 'epics/epic-01/story-01';

function sh(cwd, cmd, args) {
  return execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function commitAll(cwd, message) {
  sh(cwd, 'git', ['add', '-A']);
  sh(cwd, 'git', ['commit', '-q', '-m', message]);
}

function gitRepo(dir) {
  fs.mkdirSync(dir, { recursive: true });
  sh(dir, 'git', ['-c', 'init.defaultBranch=main', 'init', '-q']);
  sh(dir, 'git', ['config', 'user.email', 'test@example.com']);
  sh(dir, 'git', ['config', 'user.name', 'Test']);
}

// A project with one STRICT story and a passing validation command, the story
// worktree holding a commit and its captured verify and reviews.
function landable(t, { reviews = true } = {}) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'coding-flow-vault-land-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const repo = path.join(base, 'app');
  gitRepo(repo);
  fs.mkdirSync(path.join(repo, STORY), { recursive: true });
  fs.writeFileSync(path.join(repo, STORY, 'story.md'), '# Story one\n\n- **Execution mode**: STRICT\n');
  fs.mkdirSync(path.join(repo, '.coding-flow'));
  fs.writeFileSync(path.join(repo, '.coding-flow', 'config.json'), JSON.stringify({ validation: { commands: ['node -e "process.exit(0)"'] } }));
  commitAll(repo, 'init');

  const wt = path.join(base, 'app-worktrees', 'story-01');
  const add = cli(repo, ['worktree', 'add', 'story-01'], envOf(base));
  assert.equal(add.code, 0, add.stderr);
  fs.writeFileSync(path.join(wt, 'feature.txt'), 'work\n');
  commitAll(wt, 'story: add feature');
  const runs = path.join(wt, '.coding-flow', 'runs');
  fs.mkdirSync(runs, { recursive: true });
  if (reviews) {
    writeRun(runs, '2026-11-29T10-00-00-000Z-review.json', { generatedAt: '2026-11-29T10:00:00.000Z', story: STORY, ok: false, verdict: 'fail', round: 1, findingCounts: { p0: 0, p1: 1, p2: 2, p3: 0 } });
    writeRun(runs, '2026-11-29T11-00-00-000Z-review.json', { generatedAt: '2026-11-29T11:00:00.000Z', story: STORY, ok: true, verdict: 'pass', round: 2, findingCounts: { p0: 0, p1: 0, p2: 1, p3: 0 } });
  }
  writeRun(runs, `${Date.now()}-verify.json`, { generatedAt: new Date().toISOString(), ok: true, story: STORY, commandsFound: 1, provenance: { git: { treeToken: currentTreeToken(wt) } } });
  commitAll(wt, 'chore: evidence');
  return { base, repo, wt };
}

function writeRun(dir, name, data) {
  fs.writeFileSync(path.join(dir, name), JSON.stringify(data));
}

function envOf(base, extra = {}) {
  const env = { ...process.env, XDG_CONFIG_HOME: path.join(base, 'xdg'), ...extra };
  if (!('AI_FLOW_VAULT' in extra)) delete env.AI_FLOW_VAULT;
  return env;
}

function cli(cwd, args, env) {
  const res = spawnSync(process.execPath, [CLI, ...args], { cwd, env, encoding: 'utf8' });
  return { code: res.status, stdout: res.stdout, stderr: res.stderr };
}

function month() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function landedRows(vault, alias = 'app') {
  const file = path.join(vault, 'coding-flow', 'projects', alias, 'landed', `${month()}.md`);
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter((line) => /^\| \d{4}-/.test(line)) : [];
}

// A vault that is its own git repository, recorded with `vault init`.
function initVault(base, { repo = true } = {}) {
  const vault = path.join(base, 'vault');
  if (repo) gitRepo(vault);
  else fs.mkdirSync(vault);
  fs.writeFileSync(path.join(vault, 'Home.md'), '# Home\n');
  const res = cli(base, ['vault', 'init', vault, '--adopt'], envOf(base));
  assert.equal(res.code, 0, res.stderr);
  return vault;
}

function normalize(text, base) {
  return text.split(base).join('<base>').replace(/\d+/g, 'N');
}

test('with no vault, or AI_FLOW_VAULT=0 over a recorded one, the land writes nothing and says the same', (t) => {
  const none = landable(t);
  const plain = cli(none.repo, ['worktree', 'land', 'story-01'], envOf(none.base));
  assert.equal(plain.code, 0, plain.stderr);
  assert.equal(fs.existsSync(path.join(none.base, 'xdg')), false, 'nothing about a vault is written');

  const off = landable(t);
  const vault = initVault(off.base);
  const before = fs.readdirSync(vault, { recursive: true }).map(String).sort();
  const zero = cli(off.repo, ['worktree', 'land', 'story-01'], envOf(off.base, { AI_FLOW_VAULT: '0' }));
  assert.equal(zero.code, 0, zero.stderr);
  assert.deepEqual(fs.readdirSync(vault, { recursive: true }).map(String).sort(), before);

  assert.equal(normalize(zero.stdout, off.base), normalize(plain.stdout, none.base));
  assert.equal(normalize(zero.stderr, off.base), normalize(plain.stderr, none.base));
  assert.doesNotMatch(plain.stdout + plain.stderr, /vault/i);
});

test('a configured vault gets one row per landed story, and that commit holds only its own files', (t) => {
  const { base, repo } = landable(t);
  const vault = initVault(base);
  const before = sh(vault, 'git', ['rev-list', '--count', 'HEAD']).trim();

  const res = cli(repo, ['worktree', 'land', 'story-01'], envOf(base));
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /vault: story-01 recorded in coding-flow\/projects\/app\/landed\//);

  const rows = landedRows(vault);
  assert.equal(rows.length, 1);
  const cells = rows[0].split('|').map((c) => c.trim()).slice(1, -1);
  assert.deepEqual(cells.slice(1, 10), ['story-01', 'Story one', 'STRICT', '2', 'fail, pass', '0', '1', '3', '0']);
  assert.equal(cells[10], '—', 'a local land has no PR');
  assert.equal(cells[11], 'fresh');
  assert.match(cells[12], /^\d+m$|^\d+h \d+m$/);

  const event = JSON.parse(fs.readFileSync(path.join(vault, 'coding-flow', 'projects', 'app', 'events', `${month()}.jsonl`), 'utf8'));
  assert.equal(event.story, 'story-01');
  assert.deepEqual(event.findings, { p0: 0, p1: 1, p2: 3, p3: 0 });

  assert.equal(Number(sh(vault, 'git', ['rev-list', '--count', 'HEAD'])), Number(before) + 1);
  const committed = sh(vault, 'git', ['show', '--name-only', '--format=%s', 'HEAD']).trim().split('\n');
  assert.equal(committed[0], 'vault: ai-flow app story-01');
  assert.deepEqual(committed.slice(1).filter(Boolean).sort(), [
    `coding-flow/projects/app/app.md`,
    `coding-flow/projects/app/events/${month()}.jsonl`,
    `coding-flow/projects/app/landed/${month()}.md`,
  ]);
  assert.match(sh(vault, 'git', ['status', '--porcelain']), /\?\? Home\.md/, "the vault's own files are never staged");
});

test('AI_FLOW_VAULT names a vault for one shell; a land after a merged PR records the PR, proof reused', (t) => {
  const { base, repo } = landable(t, { reviews: false });
  const vault = path.join(base, 'shell-vault');
  fs.mkdirSync(vault);
  sh(repo, 'git', ['merge', '--no-ff', '-q', '-m', 'Merge pull request #42 from someone/story-01', 'story-01']);

  const res = cli(repo, ['worktree', 'land', 'story-01'], envOf(base, { AI_FLOW_VAULT: vault }));
  assert.equal(res.code, 0, res.stderr);
  const cells = landedRows(vault)[0].split('|').map((c) => c.trim()).slice(1, -1);
  assert.equal(cells[1], 'story-01');
  assert.equal(cells[5], '—', 'no review captured: no verdicts');
  assert.equal(cells[10], '#42');
  assert.equal(cells[11], 'reused');
  assert.equal(fs.existsSync(path.join(base, 'xdg', 'coding-flow')), false, 'the env names it; nothing is recorded');
});

test('vault export backfills the done stories once: run twice, no row is duplicated', (t) => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'coding-flow-vault-export-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const repo = path.join(base, 'app');
  gitRepo(repo);
  for (const [name, status] of [['story-01-01-a', 'done'], ['story-01-02-b', 'done'], ['story-01-03-c', 'planned']]) {
    fs.mkdirSync(path.join(repo, 'epics', 'epic-01', name), { recursive: true });
    fs.writeFileSync(path.join(repo, 'epics', 'epic-01', name, 'story.md'), `# Story ${name}\n\n## Status: ${status}\n`);
  }
  commitAll(repo, 'stories');
  const vault = initVault(base);

  const dry = cli(repo, ['vault', 'export', '--dry-run'], envOf(base));
  assert.equal(dry.code, 0, dry.stderr);
  assert.match(dry.stdout, /would write 2 landed row/);
  assert.equal(fs.existsSync(path.join(vault, 'coding-flow', 'projects', 'app')), false);

  const first = cli(repo, ['vault', 'export', '--json'], envOf(base));
  assert.equal(first.code, 0, first.stderr);
  assert.equal(JSON.parse(first.stdout).rows, 2);
  const second = cli(repo, ['vault', 'export', '--json'], envOf(base));
  assert.equal(JSON.parse(second.stdout).rows, 0);
  assert.equal(JSON.parse(second.stdout).skipped, 2);

  const rows = landedRows(vault);
  assert.deepEqual(rows.map((row) => row.split('|')[2].trim()).sort(), ['story-01-01-a', 'story-01-02-b']);
  const status = JSON.parse(cli(repo, ['vault', 'status', '--json'], envOf(base)).stdout);
  assert.equal(status.landedRows, 2);
  assert.equal(status.events, 2);
});

test('two projects with the same directory name: the second refuses until vault.alias differs', (t) => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'coding-flow-vault-alias-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const vault = initVault(base, { repo: false });
  const projects = ['one', 'two'].map((who) => {
    const repo = path.join(base, who, 'app');
    gitRepo(repo);
    fs.mkdirSync(path.join(repo, 'epics', 'epic-01', 'story-01-01-a'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'epics', 'epic-01', 'story-01-01-a', 'story.md'), `# ${who}\n\n## Status: done\n`);
    commitAll(repo, `stories of ${who}`);
    return repo;
  });

  assert.equal(cli(projects[0], ['vault', 'export'], envOf(base)).code, 0);
  const clash = cli(projects[1], ['vault', 'export'], envOf(base));
  assert.equal(clash.code, 1);
  assert.match(clash.stderr, /alias "app" belongs to another project/);

  fs.mkdirSync(path.join(projects[1], '.coding-flow'));
  fs.writeFileSync(path.join(projects[1], '.coding-flow', 'config.json'), JSON.stringify({ vault: { alias: 'app-two' } }));
  assert.equal(cli(projects[1], ['vault', 'export'], envOf(base)).code, 0);
  assert.equal(landedRows(vault, 'app-two').length, 1);
});

test('an unwritable vault never fails the land: it lands, and one stderr line names the cause', (t) => {
  const { base, repo, wt } = landable(t);
  const vault = initVault(base);
  fs.writeFileSync(path.join(vault, 'coding-flow', 'projects', 'app'), 'a file where a folder goes\n');

  const res = cli(repo, ['worktree', 'land', 'story-01'], envOf(base));
  assert.equal(res.code, 0, res.stderr);
  assert.equal(fs.existsSync(wt), false, 'the land went through');
  const lines = res.stderr.split('\n').filter((line) => line.startsWith('vault: '));
  assert.equal(lines.length, 1, res.stderr);
  assert.match(lines[0], /ENOTDIR|EEXIST|not a directory/);
});

test('a failing vault commit never fails the land: the row is written, one stderr line says the commit failed', (t) => {
  const { base, repo } = landable(t);
  const vault = initVault(base);
  const hook = path.join(vault, '.git', 'hooks', 'pre-commit');
  fs.writeFileSync(hook, '#!/bin/sh\necho "refused by the hook" >&2\nexit 1\n');
  fs.chmodSync(hook, 0o755);
  const before = sh(vault, 'git', ['rev-parse', 'HEAD']).trim();

  const res = cli(repo, ['worktree', 'land', 'story-01'], envOf(base));
  assert.equal(res.code, 0, res.stderr);
  const lines = res.stderr.split('\n').filter((line) => line.startsWith('vault: '));
  assert.equal(lines.length, 1, res.stderr);
  assert.match(lines[0], /vault commit failed: refused by the hook/);
  assert.equal(landedRows(vault).length, 1);
  assert.equal(sh(vault, 'git', ['rev-parse', 'HEAD']).trim(), before);
  assert.equal(sh(vault, 'git', ['diff', '--cached', '--name-only']).trim(), '', 'nothing is left staged');
});

test('changes already staged in the vault are never committed with its files', (t) => {
  const { base, repo } = landable(t);
  const vault = initVault(base);
  sh(vault, 'git', ['add', 'Home.md']);
  const before = sh(vault, 'git', ['rev-parse', 'HEAD']).trim();

  const res = cli(repo, ['worktree', 'land', 'story-01'], envOf(base));
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stderr, /vault: the vault's index already holds staged changes/);
  assert.equal(sh(vault, 'git', ['rev-parse', 'HEAD']).trim(), before);
  assert.equal(sh(vault, 'git', ['diff', '--cached', '--name-only']).trim(), 'Home.md');
  assert.equal(landedRows(vault).length, 1);
});
