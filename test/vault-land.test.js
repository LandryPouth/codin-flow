'use strict';

// The land is the vault's export point (story 21-02): every landed story
// appends one row, the vault's own repository gets that commit alone, a vault
// failure never fails the land, and with no vault the land is unchanged.
// Real throwaway repositories, a temp vault and a temp XDG_CONFIG_HOME each time.

const { test } = require('node:test');
const assert = require('node:assert');
const { execFileSync, spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { currentTreeToken } = require('../bin/lib/identity');
const { readmeText, exportLanded, recordLand, commitOwnFiles, vaultLockTimes } = require('../bin/lib/vault');
const { identityOf } = require('../bin/lib/vault-sanitize');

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

// A folder marked as a vault the way `vault init` marks it, recorded nowhere.
function markVault(vault) {
  fs.mkdirSync(path.join(vault, 'coding-flow'), { recursive: true });
  fs.writeFileSync(path.join(vault, 'coding-flow', 'README.md'), readmeText());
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

// Story 19-11's reuse path: the story's own verify proves the fast-forwarded
// tree, land runs nothing again — the vault still gets its row, proof "reused".
test('a land that reuses the story verify (no re-verify) still records the vault row, proof reused', (t) => {
  const { base, repo, wt } = landable(t);
  const vault = initVault(base);
  const verify = cli(wt, ['verify', '--story', STORY], envOf(base));
  assert.equal(verify.code, 0, verify.stdout + verify.stderr);
  commitAll(wt, 'chore: capture verify evidence');

  const res = cli(repo, ['worktree', 'land', 'story-01'], envOf(base));
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /re-verify skipped/);
  assert.match(res.stdout, /vault: story-01 recorded in coding-flow\/projects\/app\/landed\//);

  const rows = landedRows(vault);
  assert.equal(rows.length, 1);
  const cells = rows[0].split('|').map((c) => c.trim()).slice(1, -1);
  assert.equal(cells[1], 'story-01');
  assert.equal(cells[11], 'reused');
});

test('AI_FLOW_VAULT names a vault for one shell; a land after a merged PR records the PR, proof reused', (t) => {
  const { base, repo } = landable(t, { reviews: false });
  const vault = path.join(base, 'shell-vault');
  markVault(vault);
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

// --- review round 1: what a vault's git, or another writer, can do to a land ----

function vaultLines(stderr) {
  return stderr.split('\n').filter((line) => line.startsWith('vault: '));
}

function setGlobalVault(base, extra) {
  const file = path.join(base, 'xdg', 'coding-flow', 'config.json');
  const config = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify({ ...config, vault: { ...config.vault, ...extra } }));
}

function hook(vault, name, body) {
  const file = path.join(vault, '.git', 'hooks', name);
  fs.writeFileSync(file, `#!/bin/sh\n${body}\n`);
  fs.chmodSync(file, 0o755);
}

test('a vault hook that hangs never holds the land: every vault git call is bounded, the land exits 0', { skip: process.platform === 'win32' && 'a sh hook' }, (t) => {
  const { base, repo, wt } = landable(t);
  const vault = initVault(base);
  // 3 s, not 1: under load the bounded calls that succeed must still finish.
  setGlobalVault(base, { gitTimeoutSec: 3 });
  const before = Number(sh(vault, 'git', ['rev-list', '--count', 'HEAD']));
  // A push hook gone offline: well past the bound, and its child keeps the
  // hook's stdout and stderr open.
  hook(vault, 'post-commit', 'sleep 20 &\nsleep 20');

  const started = Date.now();
  const res = cli(repo, ['worktree', 'land', 'story-01'], envOf(base));
  const elapsed = Date.now() - started;
  assert.equal(res.code, 0, res.stderr);
  assert.ok(elapsed < 20000, `the land took ${elapsed} ms`);
  assert.equal(fs.existsSync(wt), false, 'the land went through');
  const lines = vaultLines(res.stderr);
  assert.equal(lines.length, 1, res.stderr);
  // The commit was made before post-commit ran: HEAD says so, not the timeout.
  assert.match(lines[0], /vault: committed, but the vault's hook did not finish within 3s/);
  assert.match(res.stdout, /vault: story-01 recorded in .* \(committed\)/);
  assert.equal(Number(sh(vault, 'git', ['rev-list', '--count', 'HEAD'])), before + 1);
  assert.equal(landedRows(vault).length, 1);
  assert.equal(fs.existsSync(path.join(vault, '.git', 'index.lock')), false, 'no index.lock is left behind');
});

test('a pre-commit hook that hangs: nothing is committed, nothing left staged, no index.lock', { skip: process.platform === 'win32' && 'a sh hook' }, (t) => {
  const { base, repo } = landable(t);
  const vault = initVault(base);
  setGlobalVault(base, { gitTimeoutSec: 3 });
  const head = sh(vault, 'git', ['rev-parse', 'HEAD']).trim();
  hook(vault, 'pre-commit', 'exec sleep 20');

  const res = cli(repo, ['worktree', 'land', 'story-01'], envOf(base));
  assert.equal(res.code, 0, res.stderr);
  const lines = vaultLines(res.stderr);
  assert.equal(lines.length, 1, res.stderr);
  assert.match(lines[0], /vault commit did not finish within 3s.*not committed/);
  assert.equal(sh(vault, 'git', ['rev-parse', 'HEAD']).trim(), head);
  assert.equal(sh(vault, 'git', ['diff', '--cached', '--name-only']).trim(), '');
  assert.equal(fs.existsSync(path.join(vault, '.git', 'index.lock')), false);
  assert.equal(landedRows(vault).length, 1);
});

test("the land lock is released before the vault's commit runs", { skip: process.platform === 'win32' && 'a sh hook' }, (t) => {
  const { base, repo } = landable(t);
  const vault = initVault(base);
  const lock = path.join(repo, '.git', 'coding-flow', 'land.lock');
  const seen = path.join(base, 'seen');
  hook(vault, 'pre-commit', `if [ -e "${lock}" ]; then echo held > "${seen}"; else echo free > "${seen}"; fi`);

  const res = cli(repo, ['worktree', 'land', 'story-01'], envOf(base));
  assert.equal(res.code, 0, res.stderr);
  assert.equal(fs.readFileSync(seen, 'utf8').trim(), 'free');
  assert.equal(landedRows(vault).length, 1);
});

test("AI_FLOW_VAULT naming the project's own repository writes nothing there and commits nothing onto its branch", (t) => {
  const { base, repo } = landable(t);
  const res = cli(repo, ['worktree', 'land', 'story-01'], envOf(base, { AI_FLOW_VAULT: repo }));
  assert.equal(res.code, 0, res.stderr);
  const lines = vaultLines(res.stderr);
  assert.equal(lines.length, 1, res.stderr);
  assert.match(lines[0], /holds \.coding-flow\/: a project's own repository is never a vault/);
  assert.equal(fs.existsSync(path.join(repo, 'coding-flow')), false);
  assert.doesNotMatch(sh(repo, 'git', ['log', '--format=%s']), /^vault:/m);
});

test('AI_FLOW_VAULT naming a folder that is not a vault yet (no marker README) writes and commits nothing', (t) => {
  const { base, repo } = landable(t);
  const other = path.join(base, 'some-repo');
  gitRepo(other);
  fs.writeFileSync(path.join(other, 'notes.md'), 'mine\n');
  commitAll(other, 'mine');

  const res = cli(repo, ['worktree', 'land', 'story-01'], envOf(base, { AI_FLOW_VAULT: other }));
  assert.equal(res.code, 0, res.stderr);
  const lines = vaultLines(res.stderr);
  assert.equal(lines.length, 1, res.stderr);
  assert.match(lines[0], /is not a vault yet \(no coding-flow\/README\.md of type coding-flow-index\)/);
  assert.equal(fs.existsSync(path.join(other, 'coding-flow')), false);
  assert.equal(sh(other, 'git', ['rev-list', '--count', 'HEAD']).trim(), '1');
});

// A project repository with one commit and a git vault, for the module calls.
function projectAndVault(t) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'coding-flow-vault-calls-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const repo = path.join(base, 'app');
  gitRepo(repo);
  fs.writeFileSync(path.join(repo, 'README.md'), '# app\n');
  commitAll(repo, 'init');
  return { base, repo, vault: initVault(base), env: envOf(base) };
}

const ROW = { kind: 'landed', date: '2026-11-29', month: '2026-11', title: 'A row' };

test("GIT_DIR, GIT_WORK_TREE and GIT_INDEX_FILE inherited from a project's hook never reach the vault's git", (t) => {
  const { repo, vault, env } = projectAndVault(t);
  const projectHead = sh(repo, 'git', ['rev-parse', 'HEAD']).trim();
  const hookEnv = { ...env, GIT_DIR: path.join(repo, '.git'), GIT_WORK_TREE: repo, GIT_INDEX_FILE: path.join(repo, '.git', 'index') };

  const result = exportLanded([{ ...ROW, story: 'story-01-01-a' }], { root: repo, env: hookEnv });
  assert.equal(result.rows, 1);
  assert.equal(result.committed, true);
  assert.equal(sh(vault, 'git', ['log', '-1', '--format=%s']).trim(), 'vault: ai-flow app story-01-01-a');
  assert.equal(sh(repo, 'git', ['rev-parse', 'HEAD']).trim(), projectHead, 'nothing is committed in the project');
  assert.equal(sh(repo, 'git', ['diff', '--cached', '--name-only']).trim(), '', "nothing is staged in the project's index");
});

test('the vault commit message is built from the sanitized entry, never from a raw story name', (t) => {
  const { repo, vault, env } = projectAndVault(t);
  const raw = 'story; $(touch pwned) by hand';
  const result = recordLand({ ...ROW, story: raw }, { root: repo, env });
  assert.equal(result.rows, 0, 'a story that is not a slug writes no row');
  const subjects = sh(vault, 'git', ['log', '--format=%s']);
  assert.doesNotMatch(subjects, /pwned|by hand/);
  assert.match(subjects, /^vault: ai-flow app export$/m);
});

test('a row written while its event failed gets that event on the next export, and no second row', (t) => {
  const { repo, vault, env } = projectAndVault(t);
  const project = path.join(vault, 'coding-flow', 'projects', 'app');
  const eventFile = path.join(project, 'events', '2026-11.jsonl');
  // The event write fails (a folder where its file goes): the row may be in.
  fs.mkdirSync(eventFile, { recursive: true });
  assert.throws(() => exportLanded([{ ...ROW, story: 'story-01-01-a' }], { root: repo, env }));
  fs.rmSync(eventFile, { recursive: true });
  // Or the row went in by an earlier export and the event never did.
  assert.equal(exportLanded([{ ...ROW, story: 'story-01-01-b' }], { root: repo, env }).rows, 1);
  fs.writeFileSync(eventFile, fs.readFileSync(eventFile, 'utf8').split('\n').filter((line) => !line.includes('story-01-01-b')).join('\n'));

  exportLanded([{ ...ROW, story: 'story-01-01-a' }, { ...ROW, story: 'story-01-01-b' }], { root: repo, env });
  exportLanded([{ ...ROW, story: 'story-01-01-a' }, { ...ROW, story: 'story-01-01-b' }], { root: repo, env });
  const stories = fs.readFileSync(eventFile, 'utf8').trim().split('\n').map((line) => JSON.parse(line).story);
  assert.deepEqual(stories.sort(), ['story-01-01-a', 'story-01-01-b']);
  const rows = fs.readFileSync(path.join(project, 'landed', '2026-11.md'), 'utf8').split('\n').filter((line) => /^\| \d{4}-/.test(line));
  assert.deepEqual(rows.map((row) => row.split('|')[2].trim()).sort(), ['story-01-01-a', 'story-01-01-b']);
  assert.equal(sh(vault, 'git', ['status', '--porcelain', '--', 'coding-flow']).trim(), '', 'what was written is committed');
});

test('writers running at once, from any project or clone, lose no row and never collide on the commit', async (t) => {
  const { repo, vault, env } = projectAndVault(t);
  const script = path.join(path.dirname(repo), 'export-one.js');
  fs.writeFileSync(
    script,
    `const { exportLanded } = require(${JSON.stringify(path.join(__dirname, '..', 'bin', 'lib', 'vault.js'))});\n` +
      'const [root, story] = process.argv.slice(2);\n' +
      `exportLanded([{ ...${JSON.stringify(ROW)}, story }], { root, env: process.env });\n`,
  );
  const stories = Array.from({ length: 8 }, (_, i) => `story-01-0${i + 1}-x`);
  const codes = await Promise.all(
    stories.map(
      (story) =>
        new Promise((resolve) => {
          const child = spawn(process.execPath, [script, repo, story], { env, stdio: ['ignore', 'ignore', 'pipe'] });
          let err = '';
          child.stderr.on('data', (chunk) => (err += chunk));
          child.on('close', (code) => resolve({ code, err }));
        }),
    ),
  );
  for (const { code, err } of codes) assert.equal(code, 0, err);

  const project = path.join(vault, 'coding-flow', 'projects', 'app');
  const rows = fs.readFileSync(path.join(project, 'landed', '2026-11.md'), 'utf8').split('\n').filter((line) => /^\| \d{4}-/.test(line));
  assert.deepEqual(rows.map((row) => row.split('|')[2].trim()).sort(), stories);
  const events = fs.readFileSync(path.join(project, 'events', '2026-11.jsonl'), 'utf8').trim().split('\n');
  assert.equal(events.length, stories.length);
  assert.equal(sh(vault, 'git', ['status', '--porcelain', '--', 'coding-flow']).trim(), '', 'every writer committed its files');
  assert.equal(fs.existsSync(path.join(vault, 'coding-flow', '.lock')), false);
});

// --- review round 2 ---------------------------------------------------------------

function capturingStderr(fn) {
  const write = process.stderr.write;
  let text = '';
  process.stderr.write = (chunk) => {
    text += chunk;
    return true;
  };
  try {
    return { result: fn(), stderr: text };
  } catch (error) {
    return { error, stderr: text };
  } finally {
    process.stderr.write = write;
  }
}

function vaultFile(vault, rel, text) {
  fs.mkdirSync(path.dirname(path.join(vault, rel)), { recursive: true });
  fs.writeFileSync(path.join(vault, rel), text);
}

// On Windows a timeout is TerminateProcess: git cannot remove the index.lock it
// holds. SIGKILL does the same here, so the cleanup is proven on Linux too.
test("a commit killed at its timeout the way Windows kills it leaves no index.lock: the lock it left is removed and named", { skip: process.platform === 'win32' && 'a sh hook' }, (t) => {
  const { base, vault, env } = projectAndVault(t);
  setGlobalVault(base, { gitTimeoutSec: 3 });
  hook(vault, 'pre-commit', 'exec sleep 20');
  vaultFile(vault, 'coding-flow/a.md', 'a\n');
  const lock = path.join(vault, '.git', 'index.lock');

  const killed = capturingStderr(() => commitOwnFiles(vault, ['coding-flow/a.md'], 'vault: a', env, { platform: 'win32' }));
  assert.match(String(killed.error && killed.error.message), /vault commit did not finish within 3s/);
  assert.equal(fs.existsSync(lock), false, 'the index.lock the killed commit left is removed');
  assert.ok(killed.stderr.includes(`vault: removed ${lock}`), killed.stderr);

  fs.rmSync(path.join(vault, '.git', 'hooks', 'pre-commit'));
  assert.equal(commitOwnFiles(vault, ['coding-flow/a.md'], 'vault: a', env), true, 'the next commit goes through');
});

test('an index.lock that was there before the call is never removed', { skip: process.platform === 'win32' && 'a sh hook' }, (t) => {
  const { vault, env } = projectAndVault(t);
  const lock = path.join(vault, '.git', 'index.lock');
  fs.writeFileSync(lock, '');
  vaultFile(vault, 'coding-flow/a.md', 'a\n');
  const run = capturingStderr(() => commitOwnFiles(vault, ['coding-flow/a.md'], 'vault: a', env, { platform: 'win32' }));
  assert.match(String(run.error && run.error.message), /git add failed/);
  assert.equal(fs.existsSync(lock), true);
  assert.doesNotMatch(run.stderr, /removed/);
});

test('a git rev-parse that times out is an error, never "the vault is not a repository"', { skip: process.platform === 'win32' && 'a sh shim' }, (t) => {
  const { base, repo, vault, env } = projectAndVault(t);
  setGlobalVault(base, { gitTimeoutSec: 3 });
  // A git that hangs on rev-parse --show-toplevel inside the vault only.
  const bin = path.join(base, 'bin');
  fs.mkdirSync(bin);
  const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  fs.writeFileSync(
    path.join(bin, 'git'),
    `#!/bin/sh\nif [ "$1" = rev-parse ] && [ "$2" = --show-toplevel ] && [ "$(pwd -P)" = "${vault}" ]; then exec sleep 20; fi\nexec "${real}" "$@"\n`,
  );
  fs.chmodSync(path.join(bin, 'git'), 0o755);
  const slow = { ...env, PATH: `${bin}${path.delimiter}${env.PATH}` };
  vaultFile(vault, 'coding-flow/a.md', 'a\n');

  assert.throws(() => commitOwnFiles(vault, ['coding-flow/a.md'], 'vault: a', slow), /git rev-parse did not finish within 3s/);
  assert.throws(() => exportLanded([{ ...ROW, story: 'story-01-01-a' }], { root: repo, env: slow }), /git rev-parse did not finish within 3s/);
});

test('a story dropped by the sanitizer writes no row, and one line says so', (t) => {
  const { repo, vault, env } = projectAndVault(t);
  const who = identityOf().find((word) => /^[a-z0-9][a-z0-9._-]*$/.test(word));
  if (!who) return t.skip('no user or host name a slug can hold');
  const run = capturingStderr(() => recordLand({ ...ROW, story: `story-01-01-${who}` }, { root: repo, env }));
  assert.equal(run.result.rows, 0);
  assert.match(run.stderr, /^vault: no row written \(the field "story" was dropped/m);
  assert.equal(fs.existsSync(path.join(vault, 'coding-flow', 'projects', 'app', 'landed')), false);
});

test("a vault lock left by a killed writer: the next one says it waits, then takes it over", (t) => {
  const { repo, vault, env } = projectAndVault(t);
  const lock = path.join(vault, 'coding-flow', '.lock');
  fs.writeFileSync(lock, 'a killed writer');
  const old = new Date(Date.now() - 24 * 3600 * 1000);
  fs.utimesSync(lock, old, old);

  const run = capturingStderr(() => exportLanded([{ ...ROW, story: 'story-01-01-a' }], { root: repo, env }));
  assert.equal(run.error, undefined, run.error && run.error.message);
  assert.equal(run.result.rows, 1);
  assert.match(run.stderr, /^vault: waiting for the vault lock/m);
  assert.equal(fs.existsSync(lock), false);
});

test("the vault lock's stale age outlasts every bounded call it holds over: at least 8 times the git timeout", (t) => {
  const { base, env } = projectAndVault(t);
  assert.ok(vaultLockTimes(env).staleMs >= 8 * 30000);
  setGlobalVault(base, { gitTimeoutSec: 3 });
  const { staleMs, waitTimeoutMs } = vaultLockTimes(env);
  assert.ok(staleMs >= 8 * 3000, `${staleMs}`);
  assert.ok(waitTimeoutMs > staleMs);
});

test("the vault's lock and temp files are ignored by its git: init writes coding-flow/.gitignore, an export adds a missing one", (t) => {
  const { repo, vault, env } = projectAndVault(t);
  assert.match(sh(vault, 'git', ['show', '--name-only', '--format=', 'HEAD']), /coding-flow\/\.gitignore/);
  for (const rel of ['coding-flow/.lock', 'coding-flow/projects/app/landed/2026-11.md.123.abc.tmp']) {
    assert.equal(spawnSync('git', ['check-ignore', '-q', rel], { cwd: vault }).status, 0, `${rel} is ignored`);
  }
  assert.equal(spawnSync('git', ['check-ignore', '-q', 'coding-flow/projects/app/landed/2026-11.md'], { cwd: vault }).status, 1);

  sh(vault, 'git', ['rm', '-q', 'coding-flow/.gitignore']);
  sh(vault, 'git', ['commit', '-q', '-m', 'drop it']);
  assert.equal(exportLanded([{ ...ROW, story: 'story-01-01-a' }], { root: repo, env }).committed, true);
  assert.match(sh(vault, 'git', ['show', '--name-only', '--format=', 'HEAD']), /coding-flow\/\.gitignore/);
});
