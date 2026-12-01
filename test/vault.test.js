'use strict';

// `ai-flow vault init|status` (story 21-02): where a vault may live, what init
// adds and never changes, and the opt-in switch. Every test runs the CLI with an
// explicit env: a temp XDG_CONFIG_HOME and, when it names one, a temp vault.

const { test } = require('node:test');
const assert = require('node:assert');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const CLI = path.join(__dirname, '..', 'bin', 'ai-flow.js');

function scratch(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'coding-flow-vault-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'xdg'));
  return dir;
}

function envFor(dir, extra = {}) {
  const env = { ...process.env, XDG_CONFIG_HOME: path.join(dir, 'xdg'), ...extra };
  if (!('AI_FLOW_VAULT' in extra)) delete env.AI_FLOW_VAULT;
  return env;
}

function vault(dir, args, extra = {}, cwd = dir) {
  const res = spawnSync(process.execPath, [CLI, 'vault', ...args], { cwd, env: envFor(dir, extra), encoding: 'utf8' });
  return { code: res.status, stdout: res.stdout, stderr: res.stderr };
}

function configOf(dir) {
  const file = path.join(dir, 'xdg', 'coding-flow', 'config.json');
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
}

// Every file under `dir` with its content, and every folder.
function snapshot(dir) {
  const out = [];
  const walk = (d) => {
    for (const name of fs.readdirSync(d).sort()) {
      if (name === '.git') continue;
      const full = path.join(d, name);
      // Forward slashes on every platform: the expectations below are written that way.
      const rel = path.relative(dir, full).split(path.sep).join('/');
      if (fs.statSync(full).isDirectory()) {
        out.push(`${rel}/`);
        walk(full);
      } else out.push(`${rel}:${fs.readFileSync(full, 'utf8')}`);
    }
  };
  walk(dir);
  return out;
}

function gitInit(dir) {
  fs.mkdirSync(dir, { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: dir });
}

test('init: refuses a relative path, and writes nothing', (t) => {
  const dir = scratch(t);
  const res = vault(dir, ['init', 'my-vault']);
  assert.equal(res.code, 1);
  assert.match(res.stderr, /must be absolute/);
  assert.equal(fs.existsSync(path.join(dir, 'my-vault')), false);
  assert.equal(configOf(dir), null);
});

test('init: refuses a folder inside another repository, accepts the root of its own', (t) => {
  const dir = scratch(t);
  const project = path.join(dir, 'project');
  gitInit(project);

  const inside = vault(dir, ['init', path.join(project, 'notes')]);
  assert.equal(inside.code, 1);
  assert.match(inside.stderr, /inside the git working tree/);
  assert.equal(fs.existsSync(path.join(project, 'notes')), false);
  assert.equal(configOf(dir), null);

  const own = path.join(dir, 'vault-repo');
  gitInit(own);
  const accepted = vault(dir, ['init', own]);
  assert.equal(accepted.code, 0, accepted.stderr);
  assert.equal(configOf(dir).vault.path, own);
  assert.ok(fs.existsSync(path.join(own, 'coding-flow', 'README.md')));
});

test("init: a project's own repository is refused, even with --adopt: .coding-flow/, or project files and no vault marker", (t) => {
  const dir = scratch(t);
  const project = path.join(dir, 'project');
  gitInit(project);
  fs.mkdirSync(path.join(project, '.coding-flow'));
  fs.writeFileSync(path.join(project, '.coding-flow', 'config.json'), '{}\n');
  const before = snapshot(project);
  const coding = vault(dir, ['init', project, '--adopt']);
  assert.equal(coding.code, 1);
  assert.match(coding.stderr, /holds \.coding-flow\/: a project's own repository is never a vault/);
  assert.deepEqual(snapshot(project), before);
  assert.equal(configOf(dir), null);

  const node = path.join(dir, 'node-app');
  gitInit(node);
  fs.writeFileSync(path.join(node, 'package.json'), '{ "name": "node-app" }\n');
  const refused = vault(dir, ['init', node, '--adopt']);
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /holds package\.json: a project's own repository is never a vault/);
  assert.equal(fs.existsSync(path.join(node, 'coding-flow')), false);
  assert.equal(configOf(dir), null);
});

// Off Windows only: on win32 a C:\ path is a native path, and pathProblem lets it through.
test('init: a Windows path is refused with the /mnt equivalent', { skip: process.platform === 'win32' }, (t) => {
  const dir = scratch(t);
  const res = vault(dir, ['init', 'C:\\Users\\me\\vault']);
  assert.equal(res.code, 1);
  assert.match(res.stderr, /\/mnt\/c\/Users\/me\/vault/);
});

test('init: a fresh empty folder gets the layout and README, and the global config records it', (t) => {
  const dir = scratch(t);
  const target = path.join(dir, 'vault');
  fs.mkdirSync(target);

  const res = vault(dir, ['init', target]);
  assert.equal(res.code, 0, res.stderr);
  for (const sub of ['projects', 'patterns', 'proposals', 'experiments', 'playbooks']) {
    assert.ok(fs.statSync(path.join(target, 'coding-flow', sub)).isDirectory(), sub);
  }
  assert.match(fs.readFileSync(path.join(target, 'coding-flow', 'README.md'), 'utf8'), /^---\ntype: coding-flow-index/);
  assert.deepEqual(configOf(dir), { vault: { path: target } });
  // Only coding-flow/ was written in the vault.
  assert.deepEqual(fs.readdirSync(target), ['coding-flow']);
});

test('init --dry-run writes nothing, neither the vault nor the config', (t) => {
  const dir = scratch(t);
  const target = path.join(dir, 'vault');
  const res = vault(dir, ['init', target, '--dry-run']);
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /would add/);
  assert.equal(fs.existsSync(target), false);
  assert.equal(configOf(dir), null);
});

test('init --adopt on a scaffolded vault changes no file and adds only what is missing', (t) => {
  const dir = scratch(t);
  const target = path.join(dir, 'vault');
  fs.mkdirSync(path.join(target, 'inbox'), { recursive: true });
  fs.mkdirSync(path.join(target, 'preferences'));
  fs.writeFileSync(path.join(target, 'Home.md'), '# Home\n');
  fs.writeFileSync(path.join(target, 'AGENTS.md'), 'contract\n');
  fs.writeFileSync(path.join(target, 'inbox', 'idea.md'), 'an idea\n');

  const refused = vault(dir, ['init', target]);
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /--adopt/);
  assert.equal(fs.existsSync(path.join(target, 'coding-flow')), false);

  // Already scaffolded: coding-flow/ with its own README and one folder.
  fs.mkdirSync(path.join(target, 'coding-flow', 'projects'), { recursive: true });
  fs.writeFileSync(path.join(target, 'coding-flow', 'README.md'), 'my own index\n');
  const before = snapshot(target);

  const res = vault(dir, ['init', target, '--adopt']);
  assert.equal(res.code, 0, res.stderr);
  const after = snapshot(target);

  for (const entry of before) assert.ok(after.includes(entry), `kept unchanged: ${entry.split(':')[0]}`);
  const added = after.filter((entry) => !before.includes(entry));
  // The folders that were missing, and the .gitignore that keeps the vault
  // lock and temp files out of the owner's commits (review round 2).
  const ignore = added.find((entry) => entry.startsWith('coding-flow/.gitignore:'));
  assert.ok(ignore, 'coding-flow/.gitignore is added');
  assert.match(ignore, /^coding-flow\/\.gitignore:#[^\n]*\n\.lock\n\*\.tmp\n$/);
  assert.deepEqual(added.filter((entry) => entry !== ignore).sort(), ['coding-flow/experiments/', 'coding-flow/patterns/', 'coding-flow/playbooks/', 'coding-flow/proposals/']);
});

test('init never overwrites a global config it cannot parse', (t) => {
  const dir = scratch(t);
  const file = path.join(dir, 'xdg', 'coding-flow', 'config.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '{ not json');
  const res = vault(dir, ['init', path.join(dir, 'vault')]);
  assert.equal(res.code, 1);
  assert.match(res.stderr, /not valid JSON/);
  assert.equal(fs.readFileSync(file, 'utf8'), '{ not json');
  assert.equal(fs.existsSync(path.join(dir, 'vault')), false);
});

test('status: off with no vault, off with AI_FLOW_VAULT=0, and says which source decided', (t) => {
  const dir = scratch(t);
  const target = path.join(dir, 'vault');

  const none = vault(dir, ['status', '--json']);
  assert.deepEqual(JSON.parse(none.stdout), { on: false, source: 'off' });

  assert.equal(vault(dir, ['init', target]).code, 0);
  const fromConfig = JSON.parse(vault(dir, ['status', '--json']).stdout);
  assert.equal(fromConfig.on, true);
  assert.equal(fromConfig.source, 'config');
  assert.equal(fromConfig.path, target);
  assert.equal(fromConfig.landedRows, 0);

  const zero = JSON.parse(vault(dir, ['status', '--json'], { AI_FLOW_VAULT: '0' }).stdout);
  assert.deepEqual(zero, { on: false, source: 'env' });
  assert.match(vault(dir, ['status'], { AI_FLOW_VAULT: '0' }).stdout, /off \(AI_FLOW_VAULT=0\)/);

  const other = path.join(dir, 'other');
  fs.mkdirSync(other);
  const fromEnv = JSON.parse(vault(dir, ['status', '--json'], { AI_FLOW_VAULT: other }).stdout);
  assert.equal(fromEnv.source, 'env');
  assert.equal(fromEnv.path, other);
});

test('export with no vault says it is off and writes nothing', (t) => {
  const dir = scratch(t);
  const res = vault(dir, ['export']);
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /off/);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'xdg')), []);
});

test('a mistyped flag stops the command before it writes', (t) => {
  const dir = scratch(t);
  const res = vault(dir, ['init', path.join(dir, 'vault'), '--adpot']);
  assert.notEqual(res.code, 0);
  assert.equal(fs.existsSync(path.join(dir, 'vault')), false);
});
