'use strict';

// Story 31-05: `ai-flow proved [--json] [--hook pre-push|pre-commit]` exits 0
// when the tree a git hook is about to push or commit was already proved green
// by verify, 1 otherwise, and says why; `doctor` warns about a hook that reruns
// the suite without it. Throwaway repositories, a real CLI, observable output
// (exit codes, stdout, a counter file a hook's test command appends to).

const { test } = require('node:test');
const assert = require('node:assert');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const CLI = path.join(__dirname, '..', 'bin', 'ai-flow.js');
const ZERO = '0'.repeat(40);

function sh(cwd, cmd, args) {
  return execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function commitAll(cwd, message) {
  sh(cwd, 'git', ['add', '-A']);
  sh(cwd, 'git', ['commit', '-q', '-m', message]);
}

// A committed repository whose validation command is red while `red.flag`
// (outside the repository) exists; run files gitignored.
function repoFixture(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'coding-flow-proved-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const repo = path.join(base, 'repo');
  const redFlag = path.join(base, 'red.flag').replace(/\\/g, '/');
  fs.mkdirSync(repo);
  sh(repo, 'git', ['-c', 'init.defaultBranch=main', 'init', '-q']);
  sh(repo, 'git', ['config', 'user.email', 'test@example.com']);
  sh(repo, 'git', ['config', 'user.name', 'Test']);
  sh(repo, 'git', ['config', 'commit.gpgsign', 'false']);
  fs.mkdirSync(path.join(repo, '.coding-flow'));
  const command = `node -e "process.exit(require('fs').existsSync('${redFlag}') ? 1 : 0)"`;
  fs.writeFileSync(path.join(repo, '.coding-flow', 'config.json'), JSON.stringify({ validation: { commands: [command] } }, null, 2));
  fs.writeFileSync(path.join(repo, '.gitignore'), '.coding-flow/runs/\n');
  fs.writeFileSync(path.join(repo, 'feature.txt'), 'v1\n');
  commitAll(repo, 'init');
  return { base, repo, redFlag };
}

const verify = (repo, extra = []) => spawnSync(process.execPath, [CLI, 'verify', ...extra], { cwd: repo, encoding: 'utf8' });
const head = (repo) => sh(repo, 'git', ['rev-parse', 'HEAD']).trim();

function proved(repo, args = [], input = '') {
  const res = spawnSync(process.execPath, [CLI, 'proved', ...args], { cwd: repo, input, encoding: 'utf8' });
  return { code: res.status, out: `${res.stdout}${res.stderr}` };
}

const pushLine = (repo) => `refs/heads/main ${head(repo)} refs/heads/main ${ZERO}\n`;

test('proved --hook pre-push: a green verify of this clean tree pushed as HEAD exits 0 "already proved"; one more edit exits 1 with why', (t) => {
  const { repo } = repoFixture(t);
  assert.equal(verify(repo).status, 0);

  const ok = proved(repo, ['--hook', 'pre-push'], pushLine(repo));
  assert.equal(ok.code, 0, ok.out);
  assert.match(ok.out, /^pre-push: already proved — tree [0-9a-f]{12} by \.coding-flow\/runs\/\S+-verify\.json$/m);

  fs.writeFileSync(path.join(repo, 'feature.txt'), 'v2\n');
  const dirty = proved(repo, ['--hook', 'pre-push'], pushLine(repo));
  assert.equal(dirty.code, 1);
  assert.match(dirty.out, /^pre-push: not proved yet \(the working tree has changes HEAD does not\)$/m);

  commitAll(repo, 'v2');
  const moved = proved(repo, ['--hook', 'pre-push'], pushLine(repo));
  assert.equal(moved.code, 1);
  assert.match(moved.out, /not proved yet \(no verify of tree [0-9a-f]{12} under this policy\)/);
});

test('proved --hook pre-commit: everything staged after a green verify exits 0; an unstaged change, or another staged tree, exits 1', (t) => {
  const { repo } = repoFixture(t);
  fs.writeFileSync(path.join(repo, 'feature.txt'), 'v2\n');
  fs.writeFileSync(path.join(repo, 'new.txt'), 'new file\n');
  assert.equal(verify(repo).status, 0);

  sh(repo, 'git', ['add', '-A']);
  const ok = proved(repo, ['--hook', 'pre-commit']);
  assert.equal(ok.code, 0, ok.out);
  assert.match(ok.out, /^pre-commit: already proved — tree [0-9a-f]{12} by \S+-verify\.json$/m);

  fs.writeFileSync(path.join(repo, 'feature.txt'), 'v3\n');
  const unstaged = proved(repo, ['--hook', 'pre-commit']);
  assert.equal(unstaged.code, 1);
  assert.match(unstaged.out, /^pre-commit: not proved yet \(a tracked file has changes not staged for this commit\)$/m);

  sh(repo, 'git', ['add', '-A']);
  const other = proved(repo, ['--hook', 'pre-commit']);
  assert.equal(other.code, 1, 'the staged tree is not the one verify ran');
  assert.match(other.out, /no verify of tree [0-9a-f]{12} under this policy/);
});

test('proved --hook pre-commit: a file verify saw but the commit leaves out (untracked, unstaged) is not proved', (t) => {
  const { repo } = repoFixture(t);
  fs.writeFileSync(path.join(repo, 'helper.txt'), 'the tests may read me\n');
  assert.equal(verify(repo).status, 0);
  const res = proved(repo, ['--hook', 'pre-commit']);
  assert.equal(res.code, 1, res.out);
  sh(repo, 'git', ['add', 'helper.txt']);
  assert.equal(proved(repo, ['--hook', 'pre-commit']).code, 0);
});

test('proved --hook pre-commit: an unstaged edit to the story text or the evidence does not count', (t) => {
  const { repo } = repoFixture(t);
  fs.mkdirSync(path.join(repo, 'epics', 'epic-01', 'story-01'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'epics', 'epic-01', 'story-01', 'story.md'), '# S\n');
  commitAll(repo, 'story');
  assert.equal(verify(repo).status, 0);
  fs.appendFileSync(path.join(repo, 'epics', 'epic-01', 'story-01', 'story.md'), '\n## Status: done\n');
  const res = proved(repo, ['--hook', 'pre-commit']);
  assert.equal(res.code, 0, res.out);
});

test('a red last verify, or an unreadable run file naming the tree, exits 1 for both hooks', (t) => {
  const { repo, redFlag } = repoFixture(t);
  assert.equal(verify(repo).status, 0);
  fs.writeFileSync(redFlag, 'red\n');
  assert.notEqual(verify(repo, ['--no-cache']).status, 0);
  fs.unlinkSync(redFlag);
  for (const hook of ['pre-push', 'pre-commit']) {
    const res = proved(repo, ['--hook', hook], pushLine(repo));
    assert.equal(res.code, 1, `${hook}: ${res.out}`);
    assert.match(res.out, new RegExp(`^${hook}: not proved yet \\(the last verify of tree [0-9a-f]{12} is red: `, 'm'));
  }

  const { repo: second } = repoFixture(t);
  assert.equal(verify(second).status, 0);
  assert.equal(proved(second, ['--hook', 'pre-commit']).code, 0);
  fs.writeFileSync(path.join(second, '.coding-flow', 'runs', '2026-06-01T00-00-00-000Z-verify.json'), '{ "ok": true, "provenance": { "git": {');
  for (const hook of ['pre-push', 'pre-commit']) {
    const res = proved(second, ['--hook', hook], pushLine(second));
    assert.equal(res.code, 1, `${hook}: ${res.out}`);
    assert.match(res.out, /cannot be read/);
  }
});

test('proved --json says the verdict for machines; no --hook judges the working tree; an unknown hook is refused', (t) => {
  const { repo } = repoFixture(t);
  const none = proved(repo, ['--json']);
  assert.equal(none.code, 1);
  assert.deepStrictEqual(Object.keys(JSON.parse(none.out)), ['proved', 'hook', 'reason']);
  assert.equal(JSON.parse(none.out).proved, false);

  assert.equal(verify(repo).status, 0);
  const json = JSON.parse(proved(repo, ['--json', '--hook', 'pre-commit']).out);
  assert.equal(json.proved, true);
  assert.equal(json.hook, 'pre-commit');
  assert.match(json.reason, /^tree [0-9a-f]{12} by /);
  assert.match(proved(repo).out, /^proved: already proved — tree /m);

  const typo = proved(repo, ['--hook', 'pre-comit']);
  assert.equal(typo.code, 1);
  assert.match(typo.out, /--hook must be one of pre-push, pre-commit/);
});

// A `--hook` with no value is refused like a typo, never read as "no hook": the
// working-tree verdict skips the hook's rules (pushed commits, unstaged files).
test('proved --hook with no value (last, before another flag, or empty) is refused with exit 1', (t) => {
  const { repo } = repoFixture(t);
  assert.equal(verify(repo).status, 0);
  assert.equal(proved(repo).code, 0, 'the working tree itself is proved');
  const other = `refs/heads/other ${'1'.repeat(40)} refs/heads/other ${ZERO}\n`;
  for (const args of [['--hook'], ['--hook', '--json'], ['--json', '--hook'], ['--hook', ''], ['--hook=']]) {
    const res = proved(repo, args, other);
    assert.equal(res.code, 1, `${JSON.stringify(args)}: ${res.out}`);
    assert.match(res.out, /--hook needs a value, one of pre-push, pre-commit/, JSON.stringify(args));
    assert.doesNotMatch(res.out, /already proved/, JSON.stringify(args));
  }
});

// The check is read-only: git's optional index refresh is switched off, so a
// stale stat cache is not written back into the real index.
test('proved --hook pre-commit and pre-push never write the real index', (t) => {
  const { repo } = repoFixture(t);
  assert.equal(verify(repo).status, 0);
  const index = path.join(repo, '.git', 'index');
  const later = new Date(Date.now() + 60_000);
  fs.utimesSync(path.join(repo, 'feature.txt'), later, later);
  const before = { mtime: fs.statSync(index).mtimeMs, bytes: fs.readFileSync(index) };
  for (const hook of ['pre-commit', 'pre-push']) {
    proved(repo, ['--hook', hook], pushLine(repo));
    assert.equal(fs.statSync(index).mtimeMs, before.mtime, `${hook}: index mtime`);
    assert.ok(fs.readFileSync(index).equals(before.bytes), `${hook}: index content`);
  }
});

// The policy fingerprint is read from the working copy of `.coding-flow/`: a
// commit that stages another policy than the working copy is not proved.
test('proved --hook pre-commit: an unstaged change to the policy file is not proved', (t) => {
  const { repo } = repoFixture(t);
  assert.equal(verify(repo).status, 0);
  const config = path.join(repo, '.coding-flow', 'config.json');
  const proven = fs.readFileSync(config, 'utf8');
  fs.writeFileSync(config, JSON.stringify({ validation: { commands: ['node -e 0'] } }, null, 2));
  sh(repo, 'git', ['add', config]);
  fs.writeFileSync(config, proven);
  const res = proved(repo, ['--hook', 'pre-commit']);
  assert.equal(res.code, 1, res.out);
  assert.match(res.out, /^pre-commit: not proved yet \(the policy in \.coding-flow\/ has changes not staged for this commit\)$/m);
  sh(repo, 'git', ['add', config]);
  assert.equal(proved(repo, ['--hook', 'pre-commit']).code, 0, 'staged back to the proven policy');
});

// End to end: a project pre-commit hook of the documented form runs its test
// command only on a tree verify did not prove — `git commit -a` included, where
// git hands the hook a temporary index.
test('a pre-commit hook `ai-flow proved --hook pre-commit || <tests>` skips the tests on a proved tree, runs them otherwise', (t) => {
  const { base, repo } = repoFixture(t);
  const counter = path.join(base, 'count.txt').replace(/\\/g, '/');
  const tests = `node -e "require('fs').appendFileSync('${counter}', 'run\\n')"`;
  fs.mkdirSync(path.join(repo, '.githooks'));
  fs.writeFileSync(path.join(repo, '.githooks', 'pre-commit'), `#!/bin/sh\n"${process.execPath}" "${CLI}" proved --hook pre-commit || ${tests}\n`);
  fs.chmodSync(path.join(repo, '.githooks', 'pre-commit'), 0o755);
  commitAll(repo, 'hook');
  sh(repo, 'git', ['config', 'core.hooksPath', '.githooks']);
  const runs = () => (fs.existsSync(counter) ? fs.readFileSync(counter, 'utf8').split('\n').filter(Boolean).length : 0);

  fs.writeFileSync(path.join(repo, 'feature.txt'), 'v2\n');
  assert.equal(verify(repo).status, 0);
  sh(repo, 'git', ['commit', '-q', '-a', '-m', 'v2']);
  assert.equal(runs(), 0, 'a proved tree is not tested again');

  fs.writeFileSync(path.join(repo, 'feature.txt'), 'v3\n');
  sh(repo, 'git', ['commit', '-q', '-a', '-m', 'v3']);
  assert.equal(runs(), 1, 'an unproved tree runs the tests');
});

// doctor reads the hooks git runs (core.hooksPath here).
function doctorWarnings(repo) {
  const res = spawnSync(process.execPath, [CLI, 'doctor', '--json'], { cwd: repo, encoding: 'utf8' });
  return { code: res.status, warnings: (JSON.parse(res.stdout).warnings || []).filter((w) => w.code === 'hook_reruns_suite') };
}

function projectWithHook(t, body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coding-flow-proved-doctor-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  sh(dir, 'git', ['-c', 'init.defaultBranch=main', 'init', '-q']);
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'p', private: true, scripts: { test: 'node -e 0' } }));
  if (body !== null) {
    fs.mkdirSync(path.join(dir, '.githooks'));
    fs.writeFileSync(path.join(dir, '.githooks', 'pre-commit'), `#!/bin/sh\n${body}\n`);
    sh(dir, 'git', ['config', 'core.hooksPath', '.githooks']);
  }
  return dir;
}

test('doctor warns about a pre-commit hook that runs npm test without ai-flow proved, names the fix, and does not fail for it', (t) => {
  const bare = doctorWarnings(projectWithHook(t, null));
  assert.deepStrictEqual(bare.warnings, []);

  const plain = doctorWarnings(projectWithHook(t, 'npm test'));
  assert.equal(plain.warnings.length, 1);
  assert.equal(plain.warnings[0].file, '.githooks/pre-commit');
  assert.match(plain.warnings[0].message, /runs `npm test` without `ai-flow proved`.*`ai-flow proved --hook pre-commit \|\| npm test`/);
  assert.equal(plain.code, bare.code, 'the warning never changes doctor\'s exit code');

  assert.deepStrictEqual(doctorWarnings(projectWithHook(t, 'ai-flow proved --hook pre-commit || npm test')).warnings, []);
  assert.deepStrictEqual(doctorWarnings(projectWithHook(t, '# npm test\nnpm run lint')).warnings, [], 'a comment, or a command verify does not run');
});

test('doctor warns unless `ai-flow proved --hook <this hook> ||` gates the test command on its line', (t) => {
  for (const body of [
    'ai-flow proved --hook pre-commit; npm test',
    'ai-flow proved --hook pre-commit\nnpm test',
    'ai-flow proved || npm test',
    'ai-flow proved --hook pre-push || npm test',
    'ai-flow proved --hook pre-commit || npm run lint && npm test',
    'tree-proved || npm test',
  ]) {
    assert.equal(doctorWarnings(projectWithHook(t, body)).warnings.length, 1, body);
  }
  for (const body of [
    'npx ai-flow proved --hook pre-commit || npm test',
    'npx ai-flow proved --json --hook=pre-commit || npm run test',
    '"/usr/bin/node" "/opt/bin/ai-flow.js" proved --hook "pre-commit" || npm test',
    'coding-flow proved --hook pre-commit || { npm test; }',
    'ai-flow proved --hook pre-commit --remote "$1" || npm test',
  ]) {
    assert.deepStrictEqual(doctorWarnings(projectWithHook(t, body)).warnings, [], body);
  }
});

test('doctor counts redirections on the proved call and an `if ! … proved --hook <this hook>; then … fi` block as a gate', (t) => {
  for (const body of [
    'ai-flow proved --hook pre-commit >/dev/null 2>&1 || npm test',
    'ai-flow proved --hook pre-commit &>/dev/null || npm test',
    'if ! ai-flow proved --hook pre-commit; then\n  npm test\nfi',
    'if ! npx ai-flow proved --hook pre-commit >/dev/null 2>&1; then\n  echo "testing"\n  if [ -n "$CI" ]; then\n    npm test\n  fi\n  npm run test\nfi',
  ]) {
    assert.deepStrictEqual(doctorWarnings(projectWithHook(t, body)).warnings, [], body);
  }
  for (const body of [
    'ai-flow proved --hook pre-commit >/dev/null 2>&1; npm test',
    'ai-flow proved --hook pre-commit 2>&1 | tee log || npm test',
    'if ! ai-flow proved --hook pre-push; then\n  npm test\nfi',
    'if ai-flow proved --hook pre-commit; then\n  npm test\nfi',
    'if ! ai-flow proved --hook pre-commit; then\n  echo ok\nelse\n  npm test\nfi',
    'if ! ai-flow proved --hook pre-commit; then\n  echo ok\nfi\nnpm test',
  ]) {
    assert.equal(doctorWarnings(projectWithHook(t, body)).warnings.length, 1, body);
  }
});

test('doctor reads .git/hooks when core.hooksPath is unset', (t) => {
  const dir = projectWithHook(t, null);
  fs.writeFileSync(path.join(dir, '.git', 'hooks', 'pre-push'), '#!/bin/sh\nnpm run test\n');
  const { warnings } = doctorWarnings(dir);
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].file, '.git/hooks/pre-push');
  assert.match(warnings[0].message, /ai-flow proved --hook pre-push \|\| npm run test/);
});

// The documented pre-push gate passes the remote's name: still a gate.
test('doctor stays quiet about a pre-push hook gated by `ai-flow proved --hook pre-push --remote "$1"`', (t) => {
  for (const body of [
    'ai-flow proved --hook pre-push --remote "$1" || npm test',
    'npx ai-flow proved --remote="$1" --hook pre-push >/dev/null 2>&1 || npm run test',
    'if ! ai-flow proved --hook pre-push --remote "$1"; then\n  npm test\nfi',
  ]) {
    const dir = projectWithHook(t, null);
    fs.writeFileSync(path.join(dir, '.git', 'hooks', 'pre-push'), `#!/bin/sh\n${body}\n`);
    assert.deepStrictEqual(doctorWarnings(dir).warnings, [], body);
  }
  const dir = projectWithHook(t, null);
  fs.writeFileSync(path.join(dir, '.git', 'hooks', 'pre-push'), '#!/bin/sh\nai-flow proved --hook pre-commit --remote "$1" || npm test\n');
  assert.equal(doctorWarnings(dir).warnings.length, 1, "another hook's rules are not pre-push's");
});

// A tag-only push on a commit a remote-tracking branch of the pushed-to remote
// (`--remote "$1"`) already holds is proved (nothing new to test); a tag on a
// commit none holds, a tag pushed to a branch ref, and a tag pushed with a branch
// keep the branch rules.
test('proved --hook pre-push: tags alone on a commit a remote branch holds exit 0; otherwise the branch rules decide', (t) => {
  const { base, repo } = repoFixture(t);
  sh(base, 'git', ['init', '--bare', '-q', 'remote.git']);
  sh(repo, 'git', ['remote', 'add', 'origin', path.join(base, 'remote.git')]);
  sh(repo, 'git', ['push', '-q', '--no-verify', 'origin', 'HEAD:refs/heads/main']);
  const pushed = head(repo);
  sh(repo, 'git', ['tag', 'light']);
  sh(repo, 'git', ['tag', '-a', 'annotated', '-m', 'release']);
  const tagLine = (name) => `refs/tags/${name} ${sh(repo, 'git', ['rev-parse', name]).trim()} refs/tags/${name} ${ZERO}\n`;

  const ok = proved(repo, ['--hook', 'pre-push', '--remote', 'origin'], tagLine('light') + tagLine('annotated'));
  assert.equal(ok.code, 0, ok.out);
  assert.match(ok.out, new RegExp(`^pre-push: already proved — tag light points at ${pushed.slice(0, 7)}, already on origin/main; tag annotated points at ${pushed.slice(0, 7)}, already on origin/main: nothing new to test$`, 'm'));

  const toBranch = proved(repo, ['--hook', 'pre-push', '--remote', 'origin'], `refs/tags/light ${pushed} refs/heads/light ${ZERO}\n`);
  assert.equal(toBranch.code, 1, toBranch.out);

  fs.writeFileSync(path.join(repo, 'feature.txt'), 'v2\n');
  commitAll(repo, 'not pushed');
  sh(repo, 'git', ['tag', '-a', 'unpushed', '-m', 'release']);
  const fresh = proved(repo, ['--hook', 'pre-push', '--remote', 'origin'], tagLine('unpushed'));
  assert.equal(fresh.code, 1, fresh.out);
  assert.match(fresh.out, /not proved yet \(a pushed commit is not HEAD\)/);

  const mixed = proved(repo, ['--hook', 'pre-push', '--remote', 'origin'], tagLine('light') + pushLine(repo));
  assert.equal(mixed.code, 1, mixed.out);
  assert.match(mixed.out, /not proved yet \(a pushed commit is not HEAD\)/);

  const bogus = proved(repo, ['--hook', 'pre-push', '--remote', 'origin'], `refs/tags/x ${'f'.repeat(40)} refs/tags/x ${ZERO}\n`);
  assert.equal(bogus.code, 1, bogus.out);
});

// Without the remote's name the tag path is not taken: a branch fetched from a
// colleague's remote shows someone pushed the commit, not that this suite tested
// it. With `--remote origin`, only origin's branches count, matched exactly.
test('proved --hook pre-push: a tag on a commit only a fetched remote holds is not proved; --remote names whose branches count', (t) => {
  const { base, repo } = repoFixture(t);
  sh(base, 'git', ['init', '--bare', '-q', 'origin.git']);
  sh(repo, 'git', ['remote', 'add', 'origin', path.join(base, 'origin.git')]);
  sh(repo, 'git', ['push', '-q', '--no-verify', 'origin', 'HEAD:refs/heads/main']);
  const onOrigin = head(repo);

  // A colleague's clone pushes a commit to their own remote; this repo fetches it.
  const colleague = path.join(base, 'colleague');
  sh(base, 'git', ['clone', '-q', '-b', 'main', path.join(base, 'origin.git'), colleague]);
  sh(colleague, 'git', ['config', 'user.email', 'c@example.com']);
  sh(colleague, 'git', ['config', 'user.name', 'C']);
  fs.writeFileSync(path.join(colleague, 'feature.txt'), 'theirs\n');
  sh(colleague, 'git', ['commit', '-q', '-a', '-m', 'wip']);
  sh(base, 'git', ['init', '--bare', '-q', 'colleague.git']);
  sh(colleague, 'git', ['push', '-q', '--no-verify', path.join(base, 'colleague.git'), 'HEAD:refs/heads/wip']);
  sh(repo, 'git', ['remote', 'add', 'colleague', path.join(base, 'colleague.git')]);
  sh(repo, 'git', ['fetch', '-q', 'colleague']);
  sh(repo, 'git', ['tag', 'v9', 'colleague/wip']);
  sh(repo, 'git', ['tag', 'v1', onOrigin]);
  const tagLine = (name) => `refs/tags/${name} ${sh(repo, 'git', ['rev-parse', name]).trim()} refs/tags/${name} ${ZERO}\n`;

  for (const args of [['--hook', 'pre-push'], ['--hook', 'pre-push', '--remote', 'origin'], ['--hook', 'pre-push', '--remote=origin']]) {
    const res = proved(repo, args, tagLine('v9'));
    assert.equal(res.code, 1, `${JSON.stringify(args)}: ${res.out}`);
    assert.doesNotMatch(res.out, /already proved/, JSON.stringify(args));
  }
  const noRemote = proved(repo, ['--hook', 'pre-push'], tagLine('v1'));
  assert.equal(noRemote.code, 1, `no --remote, no tag path: ${noRemote.out}`);
  const url = proved(repo, ['--hook', 'pre-push', '--remote', path.join(base, 'origin.git')], tagLine('v1'));
  assert.equal(url.code, 1, `a URL names no remote-tracking branch: ${url.out}`);

  // origin/HEAD is ignored and the real branch is named.
  sh(repo, 'git', ['remote', 'set-head', 'origin', 'main']);
  const ok = proved(repo, ['--hook', 'pre-push', '--remote', 'origin'], tagLine('v1'));
  assert.equal(ok.code, 0, ok.out);
  assert.match(ok.out, new RegExp(`tag v1 points at ${onOrigin.slice(0, 7)}, already on origin/main: nothing new to test$`, 'm'));

  // Remote `o` does not count the branches of remote `o/x` (refs/remotes/o/x/…).
  sh(base, 'git', ['init', '--bare', '-q', 'ox.git']);
  sh(base, 'git', ['init', '--bare', '-q', 'o.git']);
  sh(repo, 'git', ['remote', 'add', 'o/x', path.join(base, 'ox.git')]);
  // Recent git refuses `git remote add o` next to `o/x`; an older git, or a
  // hand-edited config, still holds both, so write `o` into the config.
  sh(repo, 'git', ['config', 'remote.o.url', path.join(base, 'o.git')]);
  sh(repo, 'git', ['config', 'remote.o.fetch', '+refs/heads/*:refs/remotes/o/*']);
  sh(repo, 'git', ['push', '-q', '--no-verify', 'o/x', `${onOrigin}:refs/heads/main`]);
  assert.equal(proved(repo, ['--hook', 'pre-push', '--remote', 'o/x'], tagLine('v1')).code, 0);
  const prefix = proved(repo, ['--hook', 'pre-push', '--remote', 'o'], tagLine('v1'));
  assert.equal(prefix.code, 1, `o/x's branches are not o's: ${prefix.out}`);
});

test('proved --remote with no value (last, before another flag, or empty) is refused with exit 1', (t) => {
  const { repo } = repoFixture(t);
  for (const args of [['--hook', 'pre-push', '--remote'], ['--remote', '--hook', 'pre-push'], ['--hook', 'pre-push', '--remote', ''], ['--hook', 'pre-push', '--remote=']]) {
    const res = proved(repo, args, '');
    assert.equal(res.code, 1, `${JSON.stringify(args)}: ${res.out}`);
    assert.match(res.out, /--remote needs a value/, JSON.stringify(args));
  }
});
