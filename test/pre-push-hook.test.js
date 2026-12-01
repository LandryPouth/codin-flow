'use strict';

// Story 19-11: this repository's `.githooks/pre-push` does not rerun the suite on
// a tree a green verify already proved (same tree token, same policy
// fingerprint); on any other tree it runs `npm test` as before. A throwaway
// repository carries copies of the hook, its checker and the CLI; its `npm test`
// appends one line to a counter file outside the repository per run, and a real
// `git push` to a bare remote fires the hook.

const { test } = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

function sh(cwd, cmd, args) {
  return execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function push(repo) {
  try {
    return { code: 0, output: execFileSync('git', ['push', 'origin', 'HEAD:refs/heads/main'], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) };
  } catch (err) {
    return { code: err.status ?? 1, output: `${err.stdout || ''}${err.stderr || ''}` };
  }
}

function commitAll(cwd, message) {
  sh(cwd, 'git', ['add', '-A']);
  sh(cwd, 'git', ['commit', '-m', message]);
}

function setup(t, { testExit = 0 } = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'coding-flow-pre-push-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const repo = path.join(base, 'repo');
  const counter = path.join(base, 'count.txt').replace(/\\/g, '/');
  fs.mkdirSync(repo);
  sh(base, 'git', ['init', '--bare', '-q', 'remote.git']);
  sh(repo, 'git', ['-c', 'init.defaultBranch=main', 'init', '-q']);
  sh(repo, 'git', ['config', 'user.email', 'test@example.com']);
  sh(repo, 'git', ['config', 'user.name', 'Test']);
  sh(repo, 'git', ['config', 'core.hooksPath', '.githooks']);
  sh(repo, 'git', ['remote', 'add', 'origin', path.join(base, 'remote.git')]);

  fs.cpSync(path.join(ROOT, 'bin'), path.join(repo, 'bin'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'scripts'));
  fs.copyFileSync(path.join(ROOT, 'scripts', 'tree-proved.js'), path.join(repo, 'scripts', 'tree-proved.js'));
  fs.mkdirSync(path.join(repo, '.githooks'));
  fs.copyFileSync(path.join(ROOT, '.githooks', 'pre-push'), path.join(repo, '.githooks', 'pre-push'));
  fs.chmodSync(path.join(repo, '.githooks', 'pre-push'), 0o755);

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  // Red while `red.flag` exists next to the counter: outside the repository, so
  // the same tree can be verified green, then red.
  const redFlag = path.join(base, 'red.flag').replace(/\\/g, '/');
  const testScript = `node -e "require('fs').appendFileSync('${counter}', 'run' + String.fromCharCode(10)); process.exit(require('fs').existsSync('${redFlag}') ? 1 : ${testExit})"`;
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'fixture', version: pkg.version, private: true, scripts: { test: testScript } }, null, 2));
  fs.mkdirSync(path.join(repo, '.coding-flow'));
  fs.writeFileSync(path.join(repo, '.coding-flow', 'config.json'), JSON.stringify({ validation: { commands: ['npm test'] } }, null, 2));
  fs.writeFileSync(path.join(repo, '.gitignore'), '.coding-flow/runs/\n');
  fs.writeFileSync(path.join(repo, 'feature.txt'), 'v1\n');
  commitAll(repo, 'init');
  return { repo, counter, redFlag };
}

const runs = (counter) => (fs.existsSync(counter) ? fs.readFileSync(counter, 'utf8').split('\n').filter(Boolean).length : 0);

function verify(repo) {
  sh(repo, process.execPath, [path.join(repo, 'bin', 'ai-flow.js'), 'verify']);
}

test('pre-push skips npm test on a tree a green verify already proved, and says so', (t) => {
  const { repo, counter } = setup(t);
  verify(repo);
  assert.equal(runs(counter), 1);

  const { code, output } = push(repo);
  assert.equal(code, 0, output);
  assert.match(output, /already proved/);
  assert.equal(runs(counter), 1, 'npm test did not run again');
});

test('pre-push runs npm test on a commit made after the verify', (t) => {
  const { repo, counter } = setup(t);
  verify(repo);
  fs.writeFileSync(path.join(repo, 'feature.txt'), 'v2\n');
  commitAll(repo, 'change after the verify');

  const { code, output } = push(repo);
  assert.equal(code, 0, output);
  assert.doesNotMatch(output, /already proved/);
  assert.equal(runs(counter), 2);
});

test('pre-push runs npm test when no verify was recorded, and a red suite still blocks the push', (t) => {
  const { repo, counter } = setup(t, { testExit: 1 });

  const { code, output } = push(repo);
  assert.notEqual(code, 0, output);
  assert.doesNotMatch(output, /already proved/);
  assert.equal(runs(counter), 1);
});

test('pre-push runs npm test when the working tree differs from the pushed commit', (t) => {
  const { repo, counter } = setup(t);
  fs.writeFileSync(path.join(repo, 'feature.txt'), 'uncommitted\n');
  verify(repo);

  const { code, output } = push(repo);
  assert.equal(code, 0, output);
  assert.doesNotMatch(output, /already proved/);
  assert.equal(runs(counter), 2);
});

test('pre-push runs npm test when the policy changed since the verify', (t) => {
  const { repo, counter } = setup(t);
  verify(repo);
  fs.writeFileSync(path.join(repo, '.coding-flow', 'harness.json'), JSON.stringify({ highRiskTerms: ['zzz-only'] }, null, 2));
  commitAll(repo, 'policy change');

  const { code, output } = push(repo);
  assert.equal(code, 0, output);
  assert.doesNotMatch(output, /already proved/);
  assert.equal(runs(counter), 2);
});

test('pre-push runs npm test when the last verify of the tree is red, even after a green one', (t) => {
  const { repo, counter, redFlag } = setup(t);
  verify(repo);
  fs.writeFileSync(redFlag, 'red\n');
  assert.throws(() => sh(repo, process.execPath, [path.join(repo, 'bin', 'ai-flow.js'), 'verify', '--no-cache']));
  assert.equal(runs(counter), 2, 'the second verify ran the suite, red');
  fs.unlinkSync(redFlag);

  const { code, output } = push(repo);
  assert.equal(code, 0, output);
  assert.doesNotMatch(output, /already proved/);
  assert.match(output, /last verify of tree [0-9a-f]{12} is red/);
  assert.equal(runs(counter), 3, 'the hook ran npm test');
});

// Story 36-01: a verify run file that cannot be parsed counts as a run that did
// not pass, when it names the pushed tree or its tree cannot be told.
function plantUnreadableRun(repo, named) {
  const dir = path.join(repo, '.coding-flow', 'runs');
  fs.writeFileSync(path.join(dir, '2026-06-01T00-00-00-000Z-verify.json'), `{ "ok": true, "provenance": { "git": { ${named}`);
}

function provedTree(repo) {
  const dir = path.join(repo, '.coding-flow', 'runs');
  const name = fs.readdirSync(dir).find((entry) => entry.endsWith('-verify.json'));
  return JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')).provenance.git.treeToken;
}

test('pre-push runs npm test when an unparseable run file names the pushed tree', (t) => {
  const { repo, counter } = setup(t);
  verify(repo);
  plantUnreadableRun(repo, `"treeToken": "${provedTree(repo)}"`);

  const { code, output } = push(repo);
  assert.equal(code, 0, output);
  assert.doesNotMatch(output, /already proved/);
  assert.match(output, /cannot be read and may be a verify of tree [0-9a-f]{12}/);
  assert.equal(runs(counter), 2, 'the hook ran npm test');
});

test('pre-push runs npm test when an unparseable run file cannot tell its tree', (t) => {
  const { repo, counter } = setup(t);
  verify(repo);
  plantUnreadableRun(repo, '');

  const { code, output } = push(repo);
  assert.equal(code, 0, output);
  assert.doesNotMatch(output, /already proved/);
  // Review round 2: it blocks every tree, and the hook says how to stop that.
  assert.match(output, /cannot be read and may be a verify of every tree; it counts as a run that did not pass until it is repaired or removed \(`trash "\S+-verify\.json"`\)/);
  assert.equal(runs(counter), 2, 'the hook ran npm test');
});

// A release pushes its tag alone (`git push origin v1.0.0`): the tagged commit
// is already on a branch of that remote, so the push adds no code and the suite
// does not run again. No verify was recorded in these tests: the tag decides.
function pushRefs(repo, ...refs) {
  try {
    return { code: 0, output: execFileSync('git', ['push', ...refs], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) };
  } catch (err) {
    return { code: err.status ?? 1, output: `${err.stdout || ''}${err.stderr || ''}` };
  }
}

const shortHead = (repo) => sh(repo, 'git', ['rev-parse', '--short=7', 'HEAD']).trim();

test('pre-push skips npm test for a lightweight tag alone on a commit already on a branch of the remote, even with a dirty working tree', (t) => {
  const { repo, counter } = setup(t);
  assert.equal(push(repo).code, 0);
  assert.equal(runs(counter), 1, 'the branch push ran the suite');
  sh(repo, 'git', ['tag', 'v1.0.0']);
  fs.writeFileSync(path.join(repo, 'feature.txt'), 'uncommitted\n');

  const { code, output } = pushRefs(repo, 'origin', 'v1.0.0');
  assert.equal(code, 0, output);
  assert.match(output, new RegExp(`already proved — tag v1\\.0\\.0 points at ${shortHead(repo)}, already on origin/main: nothing new to test`));
  assert.equal(runs(counter), 1, 'npm test did not run again');
});

test('pre-push skips npm test for an annotated tag alone on a commit already on a branch of the remote', (t) => {
  const { repo, counter } = setup(t);
  assert.equal(push(repo).code, 0);
  sh(repo, 'git', ['tag', '-a', 'v1.0.0', '-m', 'release']);
  // The tag object is not the commit: the pushed sha is not HEAD.
  assert.notEqual(sh(repo, 'git', ['rev-parse', 'v1.0.0']).trim(), sh(repo, 'git', ['rev-parse', 'HEAD']).trim());

  const { code, output } = pushRefs(repo, 'origin', 'v1.0.0');
  assert.equal(code, 0, output);
  assert.match(output, new RegExp(`tag v1\\.0\\.0 points at ${shortHead(repo)}, already on origin/main: nothing new to test`));
  assert.equal(runs(counter), 1, 'npm test did not run again');
});

test('pre-push runs npm test for a tag on a commit no branch of the remote holds', (t) => {
  const { repo, counter } = setup(t);
  assert.equal(push(repo).code, 0);
  fs.writeFileSync(path.join(repo, 'feature.txt'), 'v2\n');
  commitAll(repo, 'not pushed');
  sh(repo, 'git', ['tag', '-a', 'v1.0.0', '-m', 'release']);

  const { code, output } = pushRefs(repo, 'origin', 'v1.0.0');
  assert.equal(code, 0, output);
  assert.doesNotMatch(output, /already proved/);
  assert.equal(runs(counter), 2, 'the hook ran npm test');
});

test('pre-push runs npm test for a tag whose commit is only on a branch of another remote', (t) => {
  const { repo, counter } = setup(t);
  const other = path.join(path.dirname(repo), 'other.git');
  sh(path.dirname(repo), 'git', ['init', '--bare', '-q', 'other.git']);
  sh(repo, 'git', ['remote', 'add', 'other', other]);
  assert.equal(pushRefs(repo, 'other', 'HEAD:refs/heads/main').code, 0);
  assert.equal(runs(counter), 1);
  sh(repo, 'git', ['tag', 'v1.0.0']);

  const { code, output } = pushRefs(repo, 'origin', 'v1.0.0');
  assert.equal(code, 0, output);
  assert.doesNotMatch(output, /already proved/);
  assert.equal(runs(counter), 2, 'the hook ran npm test');
});

test('pre-push keeps the branch rules when a tag is pushed with a branch', (t) => {
  const { repo, counter } = setup(t);
  assert.equal(push(repo).code, 0);
  sh(repo, 'git', ['tag', 'v1.0.0']);
  fs.writeFileSync(path.join(repo, 'feature.txt'), 'v2\n');
  commitAll(repo, 'new work');

  const { code, output } = pushRefs(repo, 'origin', 'v1.0.0', 'HEAD:refs/heads/main');
  assert.equal(code, 0, output);
  assert.doesNotMatch(output, /already proved/);
  assert.equal(runs(counter), 2, 'the hook ran npm test');
});
