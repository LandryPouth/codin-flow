'use strict';

// Contract tests for `ai-flow worktree`.
// We set up a real throwaway git repo, run the CLI, and verify the observable
// behavior: directories created, symlinks laid down, branches kept, exit codes.
// Zero dependency: node:test + git.

const { test } = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { currentTreeToken } = require('../bin/lib/identity');
const { gitCommonDir } = require('../bin/lib/placement-store');
const { landLockTimeouts } = require('../bin/lib/worktree');

const CLI = path.join(__dirname, '..', 'bin', 'ai-flow.js');

function sh(cwd, cmd, args) {
  return execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

// Throwaway git repo, with a first commit on main. The repo lives in a `repo/`
// subdirectory so that the grouped layout (../repo-worktrees) has a writable
// parent.
function freshRepo(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'coding-flow-wt-'));
  const repo = path.join(base, 'repo');
  fs.mkdirSync(repo);
  sh(repo, 'git', ['-c', 'init.defaultBranch=main', 'init']);
  sh(repo, 'git', ['config', 'user.email', 'test@example.com']);
  sh(repo, 'git', ['config', 'user.name', 'Test']);
  fs.writeFileSync(path.join(repo, 'README.md'), '# repo\n');
  sh(repo, 'git', ['add', '.']);
  sh(repo, 'git', ['commit', '-m', 'init']);
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  return { base, repo };
}

function run(cwd, args) {
  try {
    const output = execFileSync(process.execPath, [CLI, 'worktree', ...args], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { code: 0, output };
  } catch (err) {
    return { code: err.status ?? 1, output: `${err.stdout || ''}${err.stderr || ''}` };
  }
}

function worktreePath(base, name) {
  return path.join(base, 'repo-worktrees', name);
}

test('worktree add creates the directory and a new branch', (t) => {
  const { base, repo } = freshRepo(t);
  const { code } = run(repo, ['add', 'feat-x']);
  assert.equal(code, 0, 'add must exit 0');

  const dest = worktreePath(base, 'feat-x');
  assert.ok(fs.existsSync(dest), 'the worktree directory must exist');

  const list = sh(repo, 'git', ['worktree', 'list', '--porcelain']);
  assert.ok(list.includes('refs/heads/feat-x'), 'the feat-x branch must be checked out in a worktree');
});

test('worktree add symlinks the .env files present at the root', (t) => {
  const { base, repo } = freshRepo(t);
  fs.writeFileSync(path.join(repo, '.env'), 'SECRET=1\n');

  run(repo, ['add', 'feat-env']);
  const link = path.join(worktreePath(base, 'feat-env'), '.env');
  assert.ok(fs.lstatSync(link).isSymbolicLink(), '.env must be a symlink in the worktree');
  assert.equal(fs.readFileSync(link, 'utf8'), 'SECRET=1\n', 'the symlink must point to the root .env');
});

test('worktree add --deps link symlinks node_modules', (t) => {
  const { base, repo } = freshRepo(t);
  fs.mkdirSync(path.join(repo, 'node_modules', 'left-pad'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'node_modules', 'left-pad', 'index.js'), '');

  run(repo, ['add', 'feat-deps', '--deps', 'link']);
  const link = path.join(worktreePath(base, 'feat-deps'), 'node_modules');
  assert.ok(fs.lstatSync(link).isSymbolicLink(), 'node_modules must be a symlink with --deps link');
  assert.ok(
    fs.existsSync(path.join(link, 'left-pad', 'index.js')),
    'the node_modules symlink must expose the root content',
  );
});

test('worktree add --dry-run writes nothing', (t) => {
  const { base, repo } = freshRepo(t);
  const { code } = run(repo, ['add', 'feat-dry', '--dry-run']);
  assert.equal(code, 0);
  assert.ok(!fs.existsSync(worktreePath(base, 'feat-dry')), '--dry-run must create no worktree');
});

test('worktree list shows the added worktree', (t) => {
  const { repo } = freshRepo(t);
  run(repo, ['add', 'feat-list']);
  const { code, output } = run(repo, ['list']);
  assert.equal(code, 0);
  assert.ok(output.includes('feat-list'), 'list must mention the added worktree');
});

test('worktree remove removes the worktree but keeps the branch', (t) => {
  const { base, repo } = freshRepo(t);
  run(repo, ['add', 'feat-rm']);
  const dest = worktreePath(base, 'feat-rm');
  assert.ok(fs.existsSync(dest));

  const { code } = run(repo, ['remove', 'feat-rm']);
  assert.equal(code, 0, 'remove must exit 0');
  assert.ok(!fs.existsSync(dest), 'the worktree directory must be deleted');

  const branches = sh(repo, 'git', ['branch', '--list', 'feat-rm']);
  assert.ok(branches.includes('feat-rm'), 'remove must NOT delete the branch');
});

test('worktree remove succeeds despite our own .env symlinks', (t) => {
  const { base, repo } = freshRepo(t);
  fs.writeFileSync(path.join(repo, '.env'), 'SECRET=1\n');
  run(repo, ['add', 'feat-envrm']);
  // The .env is NOT gitignored here: without handling, the symlink laid down by
  // add would appear as an untracked file and block remove.
  const { code } = run(repo, ['remove', 'feat-envrm']);
  assert.equal(code, 0, 'our own links must not block remove');
  assert.ok(!fs.existsSync(worktreePath(base, 'feat-envrm')), 'the worktree must be deleted');
});

test('worktree add on a non-JS project never recommends npm install', (t) => {
  const { base, repo } = freshRepo(t);
  fs.writeFileSync(path.join(repo, 'go.mod'), 'module demo\n\ngo 1.21\n');

  const { code, output } = run(repo, ['add', 'feat-go', '--dry-run']);
  assert.equal(code, 0, output);
  assert.doesNotMatch(output, /npm install/, 'no JS package manager was detected, so npm must not be guessed');
  assert.match(output, /no known JS package manager detected/);
  assert.ok(!fs.existsSync(worktreePath(base, 'feat-go')), '--dry-run must create no worktree');
});

test('worktree remove refuses a dirty worktree without --force', (t) => {
  const { base, repo } = freshRepo(t);
  run(repo, ['add', 'feat-dirty']);
  fs.writeFileSync(path.join(worktreePath(base, 'feat-dirty'), 'wip.txt'), 'uncommitted work');

  const { code } = run(repo, ['remove', 'feat-dirty']);
  assert.notEqual(code, 0, 'remove must refuse while the worktree is dirty');
  assert.ok(fs.existsSync(worktreePath(base, 'feat-dirty')), 'the dirty worktree must stay intact');
});

// --- lock / unlock ----------------------------------------------------------

function makeStory(repo, rel) {
  const dir = path.join(repo, rel);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'story.md'), '# Story\n');
  return dir;
}

function lockPath(repo) {
  return path.join(repo, '.coding-flow', 'active-story.json');
}

function readLock(repo) {
  return JSON.parse(fs.readFileSync(lockPath(repo), 'utf8'));
}

test('worktree lock creates the lock file for a fresh checkout', (t) => {
  const { repo } = freshRepo(t);
  makeStory(repo, 'epics/epic-01/story-01-01');

  const { code } = run(repo, ['lock', '--story', 'epics/epic-01/story-01-01']);
  assert.equal(code, 0, 'lock must exit 0');

  const lock = readLock(repo);
  assert.equal(lock.story, 'epics/epic-01/story-01-01');
  assert.ok(lock.startedAt, 'lock must record a timestamp');
});

test('worktree lock is a no-op when re-locking the same story', (t) => {
  const { repo } = freshRepo(t);
  makeStory(repo, 'epics/epic-01/story-01-01');
  run(repo, ['lock', '--story', 'epics/epic-01/story-01-01']);
  const before = fs.readFileSync(lockPath(repo), 'utf8');

  const { code } = run(repo, ['lock', '--story', 'epics/epic-01/story-01-01']);
  assert.equal(code, 0, 're-locking the same story must exit 0');
  assert.equal(fs.readFileSync(lockPath(repo), 'utf8'), before, 'the lock file must be unchanged');
});

test('worktree lock refuses a different story on an occupied checkout', (t) => {
  const { repo } = freshRepo(t);
  makeStory(repo, 'epics/epic-01/story-01-01');
  makeStory(repo, 'epics/epic-01/story-01-02');
  run(repo, ['lock', '--story', 'epics/epic-01/story-01-01']);
  const before = fs.readFileSync(lockPath(repo), 'utf8');

  const { code, output } = run(repo, ['lock', '--story', 'epics/epic-01/story-01-02']);
  assert.notEqual(code, 0, 'lock must refuse a conflicting story');
  assert.match(output, /epics\/epic-01\/story-01-01/, 'the message must name the locked story');
  assert.match(output, /worktree add --story epics\/epic-01\/story-01-02/, 'the message must suggest isolating the new story');
  assert.equal(fs.readFileSync(lockPath(repo), 'utf8'), before, 'the lock file must be untouched');
});

test('worktree unlock removes a matching lock', (t) => {
  const { repo } = freshRepo(t);
  makeStory(repo, 'epics/epic-01/story-01-01');
  run(repo, ['lock', '--story', 'epics/epic-01/story-01-01']);

  const { code } = run(repo, ['unlock', '--story', 'epics/epic-01/story-01-01']);
  assert.equal(code, 0, 'unlock must exit 0');
  assert.ok(!fs.existsSync(lockPath(repo)), 'the lock file must be removed');
});

test('worktree unlock refuses a mismatched story without --force', (t) => {
  const { repo } = freshRepo(t);
  makeStory(repo, 'epics/epic-01/story-01-01');
  makeStory(repo, 'epics/epic-01/story-01-02');
  run(repo, ['lock', '--story', 'epics/epic-01/story-01-01']);

  const { code } = run(repo, ['unlock', '--story', 'epics/epic-01/story-01-02']);
  assert.notEqual(code, 0, 'unlock must refuse a mismatched story');
  assert.ok(fs.existsSync(lockPath(repo)), 'the lock file must be untouched');
});

test('worktree unlock --force clears the lock regardless of which story it names', (t) => {
  const { repo } = freshRepo(t);
  makeStory(repo, 'epics/epic-01/story-01-01');
  makeStory(repo, 'epics/epic-01/story-01-02');
  run(repo, ['lock', '--story', 'epics/epic-01/story-01-01']);

  const { code } = run(repo, ['unlock', '--story', 'epics/epic-01/story-01-02', '--force']);
  assert.equal(code, 0, '--force must clear a mismatched lock');
  assert.ok(!fs.existsSync(lockPath(repo)), 'the lock file must be removed');
});

test('worktree lock adds the lock file to .gitignore when it is missing entirely', (t) => {
  const { repo } = freshRepo(t);
  makeStory(repo, 'epics/epic-01/story-01-01');
  assert.ok(!fs.existsSync(path.join(repo, '.gitignore')));

  run(repo, ['lock', '--story', 'epics/epic-01/story-01-01']);
  const gitignore = fs.readFileSync(path.join(repo, '.gitignore'), 'utf8');
  assert.match(gitignore, /^\.coding-flow\/active-story\.json$/m);
  // A .gitignore the tool brings into being must not be one its own check flags.
  assert.match(gitignore, /^\.env$/m);
  assert.match(gitignore, /^\.env\.\*$/m);

  const status = sh(repo, 'git', ['status', '--porcelain']);
  assert.doesNotMatch(status, /active-story\.json/, 'the lock file must never show as untracked');
});

test('worktree lock appends to an existing .gitignore that does not yet cover the lock file', (t) => {
  const { repo } = freshRepo(t);
  makeStory(repo, 'epics/epic-01/story-01-01');
  fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules\n');

  run(repo, ['lock', '--story', 'epics/epic-01/story-01-01']);
  const gitignore = fs.readFileSync(path.join(repo, '.gitignore'), 'utf8');
  assert.equal(gitignore, 'node_modules\n.coding-flow/active-story.json\n');
});

test('worktree lock leaves an already-covering .gitignore byte-for-byte unchanged', (t) => {
  const { repo } = freshRepo(t);
  makeStory(repo, 'epics/epic-01/story-01-01');
  const original = 'node_modules\n.coding-flow/active-story.json\n';
  fs.writeFileSync(path.join(repo, '.gitignore'), original);

  run(repo, ['lock', '--story', 'epics/epic-01/story-01-01']);
  assert.equal(fs.readFileSync(path.join(repo, '.gitignore'), 'utf8'), original);
});

test('worktree lock treats a broader .coding-flow pattern as already covering the lock file', (t) => {
  const { repo } = freshRepo(t);
  makeStory(repo, 'epics/epic-01/story-01-01');
  const original = '.coding-flow/\n';
  fs.writeFileSync(path.join(repo, '.gitignore'), original);

  run(repo, ['lock', '--story', 'epics/epic-01/story-01-01']);
  assert.equal(fs.readFileSync(path.join(repo, '.gitignore'), 'utf8'), original);
});

test('worktree lock refuses with no --story given', (t) => {
  const { repo } = freshRepo(t);

  const { code, output } = run(repo, ['lock']);
  assert.notEqual(code, 0, 'lock must refuse without --story');
  assert.match(output, /--story/, 'the message must mention the missing flag');
  assert.ok(!fs.existsSync(lockPath(repo)), 'no lock file must be created');
});

test('worktree unlock is a no-op when no lock is present', (t) => {
  const { repo } = freshRepo(t);
  makeStory(repo, 'epics/epic-01/story-01-01');

  const { code } = run(repo, ['unlock', '--story', 'epics/epic-01/story-01-01']);
  assert.equal(code, 0, 'unlock with nothing to unlock must still exit 0');
  assert.ok(!fs.existsSync(lockPath(repo)), 'there must still be no lock file');
});

// --- land ------------------------------------------------------------------

function commitAll(cwd, message) {
  sh(cwd, 'git', ['add', '-A']);
  sh(cwd, 'git', ['commit', '-m', message]);
}

// A repo with one story dir (`epics/epic-01/story-01`) and a `shared.txt`
// (so divergent/conflicting-edit tests have a file both sides can touch)
// already committed, so `land` can resolve a worktree named after the story
// back to it. Also declares a trivially-passing validation command, so `land`'s
// post-merge re-verify (story-02-03) has something real to run — override
// `command` to make that re-verify fail instead.
function repoWithStory(t, { command = 'node -e "process.exit(0)"' } = {}) {
  const { base, repo } = freshRepo(t);
  fs.mkdirSync(path.join(repo, 'epics', 'epic-01', 'story-01'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'epics', 'epic-01', 'story-01', 'story.md'), '# Story\n');
  fs.writeFileSync(path.join(repo, 'shared.txt'), 'base\n');
  fs.mkdirSync(path.join(repo, '.coding-flow'), { recursive: true });
  fs.writeFileSync(
    path.join(repo, '.coding-flow', 'config.json'),
    JSON.stringify({ validation: { commands: [command] } }, null, 2),
  );
  commitAll(repo, 'add story + shared file + validation command');
  return { base, repo };
}

// Only the repo-scoped ("story: null") entries `land`'s own re-verify writes —
// a merged-in story branch can carry its own story-scoped verify fixture into
// the same runs directory, and that is not what these assertions are about.
function verifyRunFiles(repo) {
  const runsDir = path.join(repo, '.coding-flow', 'runs');
  if (!fs.existsSync(runsDir)) return [];
  return fs
    .readdirSync(runsDir)
    .filter((name) => name.endsWith('-verify.json'))
    .map((name) => JSON.parse(fs.readFileSync(path.join(runsDir, name), 'utf8')))
    .filter((entry) => entry.story === null);
}

function addStoryWorktree(base, repo, name = 'story-01') {
  const { code, output } = run(repo, ['add', name]);
  assert.equal(code, 0, output);
  return worktreePath(base, name);
}

// Writes a captured verify run file the same shape `harness verify` produces
// (see audit.js's `entryFromRunFile`), then commits it so the worktree stays
// clean — `.coding-flow/runs/*.json` is tracked content, not gitignored.
function writeVerify(storyWt, storyRel, { ok = true, token, policyFingerprint } = {}) {
  const runsDir = path.join(storyWt, '.coding-flow', 'runs');
  fs.mkdirSync(runsDir, { recursive: true });
  const treeToken = token !== undefined ? token : currentTreeToken(storyWt);
  const file = path.join(runsDir, `${Date.now()}-${Math.random().toString(16).slice(2, 8)}-verify.json`);
  fs.writeFileSync(
    file,
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        ok,
        story: storyRel,
        commandsFound: 1,
        commandSource: 'test-fixture',
        provenance: { git: { treeToken } },
        ...(policyFingerprint ? { policyFingerprint } : {}),
      },
      null,
      2,
    ),
  );
  commitAll(storyWt, 'chore: capture verify evidence');
}

test('worktree land fast-forwards a clean, verified story and cleans up', (t) => {
  const { base, repo } = repoWithStory(t);
  const storyWt = addStoryWorktree(base, repo);

  fs.writeFileSync(path.join(storyWt, 'feature.txt'), 'story work\n');
  commitAll(storyWt, 'story: add feature');
  writeVerify(storyWt, 'epics/epic-01/story-01');

  const before = sh(repo, 'git', ['rev-parse', 'HEAD']).trim();
  const { code, output } = run(repo, ['land', 'story-01']);
  assert.equal(code, 0, output);

  const log = sh(repo, 'git', ['log', '--oneline']);
  assert.match(log, /story: add feature/, "the story's commits must land on the target branch");
  assert.ok(!fs.existsSync(storyWt), 'the story worktree must be removed');

  const branches = sh(repo, 'git', ['branch', '--list', 'story-01']);
  assert.equal(branches.trim(), '', 'the story branch must be deleted after landing');

  const merges = sh(repo, 'git', ['rev-list', '--merges', `${before}..HEAD`]);
  assert.equal(merges.trim(), '', 'a fast-forward must not create a merge commit when one was avoidable');

  const runs = verifyRunFiles(repo);
  assert.equal(runs.length, 1, 'the post-merge re-verify must be recorded as evidence on the target');
  assert.equal(runs[0].ok, true, 'the recorded re-verify evidence must be green');
  assert.equal(runs[0].story, null, 'the re-verify evidence is repo-scoped, not story-scoped');
});

test('worktree land re-verifies the merged commit as it is: the fixers do not run on the target', (t) => {
  const { base, repo } = repoWithStory(t);
  fs.writeFileSync(
    path.join(repo, '.coding-flow', 'config.json'),
    JSON.stringify({
      validation: {
        fix: [`node -e "require('fs').writeFileSync('fixer-ran.txt','x')"`],
        commands: ['node -e "process.exit(0)"'],
      },
    }, null, 2),
  );
  commitAll(repo, 'declare a fixer');
  const storyWt = addStoryWorktree(base, repo);
  fs.writeFileSync(path.join(storyWt, 'feature.txt'), 'story work\n');
  commitAll(storyWt, 'story: add feature');
  writeVerify(storyWt, 'epics/epic-01/story-01');

  const { code, output } = run(repo, ['land', 'story-01']);
  assert.equal(code, 0, output);
  assert.equal(fs.existsSync(path.join(repo, 'fixer-ran.txt')), false, 'a fixer must not rewrite the target after a merge');
  const runs = verifyRunFiles(repo);
  assert.equal(runs.length, 1);
  assert.equal(runs[0].ok, true);
  assert.equal('fixedFiles' in runs[0], false);
});

test('worktree land rebases a diverged story onto the target and fast-forwards', (t) => {
  const { base, repo } = repoWithStory(t);
  const storyWt = addStoryWorktree(base, repo);

  fs.writeFileSync(path.join(storyWt, 'feature.txt'), 'story work\n');
  commitAll(storyWt, 'story: add feature');
  writeVerify(storyWt, 'epics/epic-01/story-01');

  // The target moves after the story branched, on an unrelated file.
  fs.writeFileSync(path.join(repo, 'target-only.txt'), 'target work\n');
  commitAll(repo, 'target: unrelated change');

  const { code, output } = run(repo, ['land', 'story-01']);
  assert.equal(code, 0, output);

  const log = sh(repo, 'git', ['log', '--oneline']);
  assert.match(log, /story: add feature/, 'the rebased story commit must land');
  assert.match(log, /target: unrelated change/, "the target's own commit must stay");
  assert.ok(!fs.existsSync(storyWt), 'the story worktree must be removed after rebase+land');

  const branches = sh(repo, 'git', ['branch', '--list', 'story-01']);
  assert.equal(branches.trim(), '', 'the story branch must be deleted after landing');
});

test('worktree land stops on a real rebase conflict, leaving the target untouched', (t) => {
  const { base, repo } = repoWithStory(t);
  const storyWt = addStoryWorktree(base, repo);

  fs.writeFileSync(path.join(storyWt, 'shared.txt'), 'story change\n');
  commitAll(storyWt, 'story: change shared');
  writeVerify(storyWt, 'epics/epic-01/story-01');

  fs.writeFileSync(path.join(repo, 'shared.txt'), 'target change\n');
  commitAll(repo, 'target: change shared');
  const targetHead = sh(repo, 'git', ['rev-parse', 'HEAD']).trim();

  const { code, output } = run(repo, ['land', 'story-01']);
  assert.notEqual(code, 0, 'land must stop on a real conflict');
  assert.match(output, /shared\.txt/, 'the message must name the conflicting file');
  assert.match(output, /mid-rebase/, 'the message must say the worktree is left mid-rebase');

  assert.equal(sh(repo, 'git', ['rev-parse', 'HEAD']).trim(), targetHead, 'the target branch must be untouched');
  assert.ok(fs.existsSync(storyWt), 'the story worktree must be left in place for manual resolution');

  const branches = sh(repo, 'git', ['branch', '--list', 'story-01']);
  assert.notEqual(branches.trim(), '', 'the story branch must not be deleted');

  try {
    sh(storyWt, 'git', ['rebase', '--abort']);
  } catch {
    // best-effort: only matters so the fixture teardown does not fight git.
  }
});

test('worktree land refuses a dirty story worktree', (t) => {
  const { base, repo } = repoWithStory(t);
  const storyWt = addStoryWorktree(base, repo);
  fs.writeFileSync(path.join(storyWt, 'wip.txt'), 'uncommitted work');

  const { code, output } = run(repo, ['land', 'story-01']);
  assert.notEqual(code, 0, 'land must refuse a dirty worktree');
  assert.match(output, /wip\.txt/, 'the message must name the uncommitted file');
  assert.ok(fs.existsSync(storyWt), 'the dirty worktree must stay intact');

  const branches = sh(repo, 'git', ['branch', '--list', 'story-01']);
  assert.notEqual(branches.trim(), '', 'the branch must not be deleted');
});

test('worktree land refuses when run from inside the story\'s own worktree', (t) => {
  const { base, repo } = repoWithStory(t);
  const storyWt = addStoryWorktree(base, repo);
  fs.writeFileSync(path.join(storyWt, 'feature.txt'), 'story work\n');
  commitAll(storyWt, 'story: add feature');
  writeVerify(storyWt, 'epics/epic-01/story-01');

  const { code, output } = run(storyWt, ['land', 'story-01']);
  assert.notEqual(code, 0, "land must refuse when run from the story's own worktree");
  assert.match(output, /target checkout/, 'the message must point at the checkout to run it from instead');
  assert.ok(fs.existsSync(storyWt), 'the worktree must be untouched');

  const branches = sh(repo, 'git', ['branch', '--list', 'story-01']);
  assert.notEqual(branches.trim(), '', 'the branch must not be deleted');
});

test('worktree land, run from its own worktree with more than one other checkout, lists candidates instead of guessing', (t) => {
  const { base, repo } = repoWithStory(t);
  const storyWt = addStoryWorktree(base, repo, 'story-01');
  // A second, unrelated worktree exists alongside the repo root and story-01,
  // so there is no single "other" checkout to name with confidence — naming
  // one anyway risks pointing at the wrong branch (see story-02-02's
  // wrong-checkout finding).
  addStoryWorktree(base, repo, 'story-02');

  fs.writeFileSync(path.join(storyWt, 'feature.txt'), 'story work\n');
  commitAll(storyWt, 'story: add feature');
  writeVerify(storyWt, 'epics/epic-01/story-01');

  const { code, output } = run(storyWt, ['land', 'story-01']);
  assert.notEqual(code, 0, "land must refuse when run from the story's own worktree");
  assert.doesNotMatch(
    output,
    /Run it from the target checkout instead/,
    'with more than one candidate the message must not assert a single specific checkout is correct',
  );
  assert.match(output, /candidates/, 'the message must list the other checkouts instead of guessing one');
  assert.match(output, new RegExp(fs.realpathSync.native(repo).replace(/\\/g, '/').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), 'the repo root must be one of the listed candidates');
});

test('worktree land refuses when no verify is recorded for the story', (t) => {
  const { base, repo } = repoWithStory(t);
  const storyWt = addStoryWorktree(base, repo);
  fs.writeFileSync(path.join(storyWt, 'feature.txt'), 'story work\n');
  commitAll(storyWt, 'story: add feature');

  const { code, output } = run(repo, ['land', 'story-01']);
  assert.notEqual(code, 0, 'land must refuse without a recorded verify');
  assert.match(output, /epics\/epic-01\/story-01/, 'the message must name the story');
  assert.ok(fs.existsSync(storyWt), 'the story worktree must be untouched');
});

test('worktree land refuses a stale verify', (t) => {
  const { base, repo } = repoWithStory(t);
  const storyWt = addStoryWorktree(base, repo);

  fs.writeFileSync(path.join(storyWt, 'feature.txt'), 'story work\n');
  commitAll(storyWt, 'story: add feature');
  writeVerify(storyWt, 'epics/epic-01/story-01');

  // The tree changes again after the verify was captured: the proof no
  // longer describes the current code.
  fs.writeFileSync(path.join(storyWt, 'feature.txt'), 'story work v2\n');
  commitAll(storyWt, 'story: tweak feature');

  const { code, output } = run(repo, ['land', 'story-01']);
  assert.notEqual(code, 0, 'land must refuse a stale verify');
  assert.match(output, /stale/i, 'the message must say the proof is stale');
  assert.ok(fs.existsSync(storyWt), 'the story worktree must be untouched');
});

test('worktree land refuses a verify made under another policy', (t) => {
  const { base, repo } = repoWithStory(t);
  const storyWt = addStoryWorktree(base, repo);

  fs.writeFileSync(path.join(storyWt, 'feature.txt'), 'story work\n');
  commitAll(storyWt, 'story: add feature');
  writeVerify(storyWt, 'epics/epic-01/story-01', { policyFingerprint: 'f'.repeat(40) });

  const { code, output } = run(repo, ['land', 'story-01']);
  assert.notEqual(code, 0, 'land must refuse a proof from another policy');
  assert.match(output, /stale/i);
  assert.ok(fs.existsSync(storyWt), 'the story worktree must be untouched');
});

test('worktree land treats a story with nothing new as already landed', (t) => {
  const { base, repo } = repoWithStory(t);
  const storyWt = addStoryWorktree(base, repo);
  // No commits made in the story worktree: its branch is exactly the
  // target's current tip.

  const { code, output } = run(repo, ['land', 'story-01']);
  assert.equal(code, 0, 'land must not error on an already-landed story');
  assert.match(output, /already landed/i);
  assert.ok(!fs.existsSync(storyWt), 'the worktree must still be cleaned up');

  const branches = sh(repo, 'git', ['branch', '--list', 'story-01']);
  assert.equal(branches.trim(), '', 'the branch must still be deleted');
});

test('worktree land refuses a worktree that does not exist', (t) => {
  const { repo } = repoWithStory(t);

  const { code, output } = run(repo, ['land', 'nope']);
  assert.notEqual(code, 0, 'land must refuse an unknown worktree');
  assert.match(output, /worktree list/, 'the message must point at worktree list');
});

// --- post-land re-verify + rollback (story-02-03) ---------------------------

test('worktree land rolls back the merge when the post-land re-verify fails, leaving the story worktree untouched', (t) => {
  const { base, repo } = repoWithStory(t, { command: 'node -e "process.exit(1)"' });
  const storyWt = addStoryWorktree(base, repo);

  fs.writeFileSync(path.join(storyWt, 'feature.txt'), 'story work\n');
  commitAll(storyWt, 'story: add feature');
  writeVerify(storyWt, 'epics/epic-01/story-01');

  const before = sh(repo, 'git', ['rev-parse', 'HEAD']).trim();
  const { code, output } = run(repo, ['land', 'story-01']);
  assert.notEqual(code, 0, 'land must fail when the post-land re-verify is red');
  assert.match(output, /process\.exit\(1\)/, 'the failing command must be reported, the same way verify reports one');

  const after = sh(repo, 'git', ['rev-parse', 'HEAD']).trim();
  assert.equal(after, before, 'the target branch must be reset to its exact pre-merge commit');

  const log = sh(repo, 'git', ['log', '--oneline']);
  assert.doesNotMatch(log, /story: add feature/, "the story's commit must not remain on the target");

  assert.ok(fs.existsSync(storyWt), 'the story worktree must be untouched after rollback');
  const branches = sh(repo, 'git', ['branch', '--list', 'story-01']);
  assert.notEqual(branches.trim(), '', 'the story branch must still exist after rollback');
  assert.ok(fs.existsSync(path.join(storyWt, 'feature.txt')), "the story's own commit must survive in its worktree");

  const runs = verifyRunFiles(repo);
  assert.equal(runs.length, 1, 'the red re-verify must still be recorded as evidence on the target');
  assert.equal(runs[0].ok, false, 'the recorded re-verify evidence must be red');
});

test('worktree land, retried after a rollback, lands cleanly once the target validation is fixed', (t) => {
  const { base, repo } = repoWithStory(t, { command: 'node -e "process.exit(1)"' });
  const storyWt = addStoryWorktree(base, repo);

  fs.writeFileSync(path.join(storyWt, 'feature.txt'), 'story work\n');
  commitAll(storyWt, 'story: add feature');
  writeVerify(storyWt, 'epics/epic-01/story-01');

  const failed = run(repo, ['land', 'story-01']);
  assert.notEqual(failed.code, 0, 'the first land must fail and roll back');

  // Fix what made the re-verify fail, exactly as the failed attempt is meant to
  // leave a retry able to do: a plain commit, no leftover state to work around.
  fs.writeFileSync(
    path.join(repo, '.coding-flow', 'config.json'),
    JSON.stringify({ validation: { commands: ['node -e "process.exit(0)"'] } }, null, 2),
  );
  commitAll(repo, 'fix: repair the post-land validation command');

  const retry = run(repo, ['land', 'story-01']);
  assert.equal(retry.code, 0, retry.output);
  assert.ok(!fs.existsSync(storyWt), 'the story worktree must be removed once the retried land succeeds');

  const branches = sh(repo, 'git', ['branch', '--list', 'story-01']);
  assert.equal(branches.trim(), '', 'the story branch must be deleted once the retried land succeeds');

  const runs = verifyRunFiles(repo);
  assert.equal(runs.length, 2, 'both the failed and the retried re-verify must be recorded');
  assert.equal(runs[1].ok, true, 'the retried re-verify must be green');
});

test('worktree land rolls back a QUICK-tier story exactly like any other — the re-verify is not gated by story risk tier', (t) => {
  const { base, repo } = repoWithStory(t, { command: 'node -e "process.exit(1)"' });
  const storyWt = addStoryWorktree(base, repo);

  // A QUICK story: a copy tweak, nothing that reads as risky on its own. The
  // re-verify must still run and roll back — the risk it catches lives in the
  // combination with the target, which no story's own tier reflects.
  fs.writeFileSync(path.join(storyWt, 'feature.txt'), 'copy tweak\n');
  commitAll(storyWt, 'story: QUICK copy tweak');
  writeVerify(storyWt, 'epics/epic-01/story-01');

  const before = sh(repo, 'git', ['rev-parse', 'HEAD']).trim();
  const { code } = run(repo, ['land', 'story-01']);
  assert.notEqual(code, 0, 'a QUICK-tier story must roll back on a red post-land re-verify just the same');
  assert.equal(sh(repo, 'git', ['rev-parse', 'HEAD']).trim(), before, 'the target must be reset regardless of story tier');
});

test('worktree land judges the post-land re-verify on its declared commands only, not the coverage gate scoped to the whole target-vs-main diff', (t) => {
  const { base, repo } = repoWithStory(t);

  // Simulate risk that already lives on the target's own history, unrelated to
  // the story being landed now: an epic branch (not main) that already carries
  // a sensitive-path change with no test file — exactly the kind of thing the
  // coverage gate would flag if it re-ran here, and exactly what a repo-wide
  // check must not re-litigate on every later, unrelated land onto that branch.
  sh(repo, 'git', ['checkout', '-b', 'epic-01']);
  fs.mkdirSync(path.join(repo, 'migrations'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'migrations', '001_init.sql'), 'create table users();\n');
  commitAll(repo, 'feat: add migration (already on the target, no test file)');

  const storyWt = addStoryWorktree(base, repo);
  fs.writeFileSync(path.join(storyWt, 'feature.txt'), 'story work\n');
  commitAll(storyWt, 'story: add feature');
  writeVerify(storyWt, 'epics/epic-01/story-01');

  const { code, output } = run(repo, ['land', 'story-01']);
  assert.equal(code, 0, output);
  assert.ok(!fs.existsSync(storyWt), 'a green land must still clean up the story worktree');

  const runs = verifyRunFiles(repo);
  assert.equal(runs.length, 1, 'the re-verify must still be recorded as evidence');
  assert.equal(runs[0].ok, true, 'the re-verify must be green: the declared command decides, not a coverage gate scoped to unrelated, already-landed history');
});

// Pins down the fix for the gap a `/flow-review` pass on story-03-02 found:
// `worktreeLand`'s merge/rebase/reset/post-merge-validation sequence ran
// directly against the shared main checkout with no serialization at all, so
// two chains auto-landing near the same moment (story-03-02's whole reason to
// exist — parallel chains finishing independently) could race destructively
// on that one directory. Fixed by serializing `land`'s mutating section behind
// a real filesystem lock (`placement-store.js`'s own `withFileLock`,
// `<git-common-dir>/coding-flow/land.lock`). This test does not rely on
// process-scheduling luck to widen a race window (contrast the CPU-spin
// `writeRaceWorker` pattern in worktree-plan.test.js): it deterministically
// pre-acquires the exact lock file `land` itself now takes, in a real
// background OS process that holds it for a known duration, then asserts
// `land` waited at least that long before proceeding — before this fix, `land`
// had no lock to wait on at all and would have started mutating `root`
// immediately regardless of the held file.
test('worktree land waits for the shared land lock instead of racing a concurrent holder', (t) => {
  const { base, repo } = repoWithStory(t);
  const storyWt = addStoryWorktree(base, repo);

  fs.writeFileSync(path.join(storyWt, 'feature.txt'), 'story work\n');
  commitAll(storyWt, 'story: add feature');
  writeVerify(storyWt, 'epics/epic-01/story-01');

  const root = sh(repo, 'git', ['rev-parse', '--show-toplevel']).trim();
  const lockPath = path.join(gitCommonDir(root), 'coding-flow', 'land.lock');
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });

  const holdMs = 800;
  const holderPath = path.join(base, 'lock-holder.js');
  fs.writeFileSync(
    holderPath,
    [
      "const fs = require('fs');",
      `const lockPath = ${JSON.stringify(lockPath)};`,
      `const holdMs = ${holdMs};`,
      "const fd = fs.openSync(lockPath, 'wx');",
      'const buf = new Int32Array(new SharedArrayBuffer(4));',
      'Atomics.wait(buf, 0, 0, holdMs);',
      'fs.closeSync(fd);',
      'fs.rmSync(lockPath, { force: true });',
    ].join('\n'),
  );

  const holder = require('node:child_process').spawn(process.execPath, [holderPath], { stdio: 'ignore' });
  t.after(() => {
    try {
      holder.kill();
    } catch {
      // already exited on its own — nothing to clean up.
    }
  });

  // Block until the holder has actually acquired the lock, so this exercises
  // real contention rather than incidental scheduling luck.
  const acquireDeadline = Date.now() + 2000;
  const pollBuf = new Int32Array(new SharedArrayBuffer(4));
  while (!fs.existsSync(lockPath)) {
    if (Date.now() > acquireDeadline) {
      assert.fail('the lock holder never acquired the lock');
    }
    Atomics.wait(pollBuf, 0, 0, 10);
  }

  // Monotonic clock: the wall clock can step backwards (WSL2 resyncs it), which
  // once measured a negative wait here.
  const before = process.hrtime.bigint();
  const { code, output } = run(repo, ['land', 'story-01']);
  const elapsed = Number((process.hrtime.bigint() - before) / 1000000n);

  assert.equal(code, 0, `land must still succeed once the held lock is released: ${output}`);
  assert.ok(
    elapsed >= holdMs - 50,
    `land must have waited for the held lock instead of racing it (waited ${elapsed}ms, held ${holdMs}ms)`,
  );
  assert.ok(!fs.existsSync(storyWt), 'the worktree must be removed once land finally runs');
});

test('worktree land releases the shared lock instead of leaking it when landCleanup\'s worktree removal fails', (t) => {
  const { base, repo } = freshRepo(t);
  const storyWt = worktreePath(base, 'story-01');

  // The post-merge re-verify's validation command runs with cwd = repo (the
  // root, `context.js`'s real process.cwd()) — used here to drop a stray,
  // unmanaged file into the story worktree DURING land's lock-held critical
  // section (after the pre-lock dirty check already passed clean, and after
  // the merge itself already succeeded), reproducing the race that makes
  // `git worktree remove` fail inside `landCleanup`.
  const strayFile = path.join(storyWt, 'stray.txt');
  const strayScript = path.join(base, 'drop-stray.js');
  fs.writeFileSync(strayScript, `require('fs').writeFileSync(${JSON.stringify(strayFile)}, 'x');\n`);
  const command = `node ${JSON.stringify(strayScript)}`;
  fs.mkdirSync(path.join(repo, 'epics', 'epic-01', 'story-01'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'epics', 'epic-01', 'story-01', 'story.md'), '# Story\n');
  fs.mkdirSync(path.join(repo, '.coding-flow'), { recursive: true });
  fs.writeFileSync(
    path.join(repo, '.coding-flow', 'config.json'),
    JSON.stringify({ validation: { commands: [command] } }, null, 2),
  );
  commitAll(repo, 'add story + a validation command that drops a stray file mid-land');

  addStoryWorktree(base, repo, 'story-01');
  fs.writeFileSync(path.join(storyWt, 'feature.txt'), 'story work\n');
  commitAll(storyWt, 'story: add feature');
  writeVerify(storyWt, 'epics/epic-01/story-01');

  const { code, output } = run(repo, ['land', 'story-01']);

  assert.notEqual(code, 0, `land must report the cleanup failure rather than exiting 0: ${output}`);
  assert.match(output, /already landed/, 'the failure must make clear the merge itself already succeeded');
  assert.match(output, /worktree remove/, 'the failure must name what actually failed (not a generic message)');

  const root = sh(repo, 'git', ['rev-parse', '--show-toplevel']).trim();
  const lockPath = path.join(gitCommonDir(root), 'coding-flow', 'land.lock');
  assert.ok(
    !fs.existsSync(lockPath),
    'the land lock must be released (thrown Error unwinds normally) rather than leaked by an unguarded fail()/process.exit() inside landCleanup',
  );

  const log = sh(repo, 'git', ['log', '--oneline']);
  assert.match(log, /story: add feature/, 'the merge itself must have gone through despite the cleanup failure');
});

test('landLockTimeouts scales both timeouts with the number of validation commands, never below the fixed floors', () => {
  const zero = landLockTimeouts(0);
  assert.equal(zero.waitTimeoutMs, 10 * 60 * 1000, 'no configured commands must fall back to the fixed wait floor');
  assert.equal(zero.staleMs, 15 * 60 * 1000, 'no configured commands must fall back to the fixed stale floor');

  const one = landLockTimeouts(1);
  assert.ok(one.waitTimeoutMs >= zero.waitTimeoutMs, 'one command must never lower the wait floor');
  assert.ok(one.staleMs >= zero.staleMs, 'one command must never lower the stale floor');

  // Two commands at harness.js's own 10-minute-per-command default already total 20
  // minutes — past both fixed floors above. This is the case the fixed constants
  // got wrong: a real, unremarkable project config, not a contrived extreme.
  const two = landLockTimeouts(2);
  assert.ok(
    two.staleMs > 20 * 60 * 1000,
    `two commands must push staleMs comfortably past their own 20-minute worst case, got ${two.staleMs}`,
  );
  assert.ok(
    two.waitTimeoutMs < two.staleMs,
    'wait must still time out before stale-reclaim would fire, so a genuinely stuck lock is never raced, only reported',
  );
});

test('worktree land does not steal a lock aged past the fixed stale floor when the project declares enough validation commands to legitimately need longer', (t) => {
  const { base, repo } = repoWithStory(t);
  const storyWt = addStoryWorktree(base, repo);

  fs.writeFileSync(path.join(storyWt, 'feature.txt'), 'story work\n');
  commitAll(storyWt, 'story: add feature');
  writeVerify(storyWt, 'epics/epic-01/story-01');

  // Three commands means landLockTimeouts sizes staleMs at 3 * 10min + 5min = 35
  // minutes — comfortably past the 16-minute backdate below, unlike the old fixed
  // 15-minute constant, which the backdate is deliberately chosen to just clear.
  fs.writeFileSync(
    path.join(repo, '.coding-flow', 'config.json'),
    JSON.stringify(
      { validation: { commands: ['node -e "process.exit(0)"', 'node -e "process.exit(0)"', 'node -e "process.exit(0)"'] } },
      null,
      2,
    ),
  );
  commitAll(repo, 'chore: declare three validation commands');

  const root = sh(repo, 'git', ['rev-parse', '--show-toplevel']).trim();
  const lockPath = path.join(gitCommonDir(root), 'coding-flow', 'land.lock');
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });

  const holdMs = 800;
  const backdateMs = 16 * 60 * 1000;
  const holderPath = path.join(base, 'lock-holder.js');
  // Written by the holder just before it lets go. Whether it exists when `land`
  // returns says whether land waited — measured on Date.now() deltas this was
  // flaky: the WSL wall clock steps backwards, and a busy machine can delay the
  // test between the holder taking the lock and the stopwatch starting.
  const releasedPath = path.join(base, 'lock-released');
  fs.writeFileSync(
    holderPath,
    [
      "const fs = require('fs');",
      `const lockPath = ${JSON.stringify(lockPath)};`,
      `const holdMs = ${holdMs};`,
      `const backdateMs = ${backdateMs};`,
      "const fd = fs.openSync(lockPath, 'wx');",
      // Backdated past the OLD fixed 15-minute staleMs on purpose — this is what a
      // pre-fix `land` would have treated as abandoned and stolen immediately.
      'const old = new Date(Date.now() - backdateMs);',
      'fs.utimesSync(lockPath, old, old);',
      'const buf = new Int32Array(new SharedArrayBuffer(4));',
      'Atomics.wait(buf, 0, 0, holdMs);',
      `fs.writeFileSync(${JSON.stringify(releasedPath)}, 'released');`,
      'fs.closeSync(fd);',
      'fs.rmSync(lockPath, { force: true });',
    ].join('\n'),
  );

  const holder = require('node:child_process').spawn(process.execPath, [holderPath], { stdio: 'ignore' });
  t.after(() => {
    try {
      holder.kill();
    } catch {
      // already exited on its own — nothing to clean up.
    }
  });

  const acquireDeadline = Date.now() + 2000;
  const pollBuf = new Int32Array(new SharedArrayBuffer(4));
  while (!fs.existsSync(lockPath)) {
    if (Date.now() > acquireDeadline) {
      assert.fail('the lock holder never acquired the lock');
    }
    Atomics.wait(pollBuf, 0, 0, 10);
  }

  const { code, output } = run(repo, ['land', 'story-01']);

  assert.equal(code, 0, `land must still succeed once the held lock is released: ${output}`);
  assert.ok(
    fs.existsSync(releasedPath),
    'land must have waited for the actual release rather than stealing the lock the instant it saw an mtime ' +
      'older than the fixed 15-minute floor (it returned while the holder still held it)',
  );
});

// --- served processes (story 35-02) -----------------------------------------

const { startServe, writeServer, pidAlive, waitFor, killGroup, startTimeOf } = require('./fixtures/serve-fixture');
const { stopRecordedServers, stopLine } = require('../bin/lib/serve');

const POSIX_SERVE = process.platform === 'win32' ? 'process groups and signals are POSIX' : false;

// repoWithStory, with a random `serve.ports` range (30000-32759, below
// Linux's ephemeral range) so no test meets a real server, another test file
// (serve.test.js uses 20000-29999) or an outgoing connection's port.
function repoServing(t) {
  const { base, repo } = repoWithStory(t);
  const configPath = path.join(repo, '.coding-flow', 'config.json');
  const low = 30000 + Math.floor(Math.random() * 276) * 10;
  fs.writeFileSync(configPath, JSON.stringify({ ...JSON.parse(fs.readFileSync(configPath, 'utf8')), serve: { ports: `${low}-${low + 9}` } }));
  commitAll(repo, 'serve range');
  return { base, repo, server: writeServer(base) };
}

function servedRecords(checkout) {
  const file = path.join(checkout, '.coding-flow', 'worktree-processes.json');
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).processes : [];
}

function cli(cwd, args, env = {}) {
  const res = require('node:child_process').spawnSync(process.execPath, [CLI, 'worktree', ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
  return { code: res.status, output: `${res.stdout}${res.stderr}` };
}

test('remove and land stop the worktree\'s served processes', { skip: POSIX_SERVE, timeout: 30000 }, async (t) => {
  const { base, repo, server } = repoServing(t);

  const wtRemove = addStoryWorktree(base, repo, 'story-02');
  const removed = startServe(t, wtRemove, ['--', process.execPath, server]);
  await removed.ready;
  const [first] = servedRecords(wtRemove);
  killGroup(t, first.pid);
  const remove = cli(repo, ['remove', 'story-02']);
  assert.equal(remove.code, 0, remove.output);
  assert.match(remove.output, new RegExp(`serve: stopped pid ${first.pid} \\(port ${first.port}, `));
  assert.equal(await waitFor(() => !pidAlive(first.pid), 5000), true, 'the server is stopped');
  assert.equal(await removed.exited, 143, 'serve exits with its stopped server');
  assert.ok(!fs.existsSync(wtRemove), 'the worktree is removed without --force');

  const storyWt = addStoryWorktree(base, repo);
  fs.writeFileSync(path.join(storyWt, 'feature.txt'), 'story work\n');
  commitAll(storyWt, 'story: add feature');
  writeVerify(storyWt, 'epics/epic-01/story-01');
  const landed = startServe(t, storyWt, ['--', process.execPath, server]);
  await landed.ready;
  const [second] = servedRecords(storyWt);
  killGroup(t, second.pid);

  const preview = cli(repo, ['land', 'story-01', '--dry-run']);
  assert.match(preview.output, /stop the 1 server\(s\) ai-flow serve recorded in the worktree/);
  assert.equal(pidAlive(second.pid), true, 'the dry run stops nothing');

  const land = cli(repo, ['land', 'story-01']);
  assert.equal(land.code, 0, land.output);
  assert.match(land.output, new RegExp(`serve: stopped pid ${second.pid} \\(port ${second.port}, `));
  assert.equal(await waitFor(() => !pidAlive(second.pid), 5000), true);
  assert.ok(!fs.existsSync(storyWt));
});

test('a reused pid is never signalled', { skip: POSIX_SERVE, timeout: 30000 }, async (t) => {
  const { base, repo, server } = repoServing(t);
  const wt = addStoryWorktree(base, repo, 'story-03');
  const serve = startServe(t, wt, ['--', process.execPath, server]);
  await serve.ready;
  const file = path.join(wt, '.coding-flow', 'worktree-processes.json');
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const [record] = data.processes;
  killGroup(t, record.pid);

  // Same start time, another cwd (checked while the worktree still exists): not
  // ours. Linux only: the cwd is read from /proc, elsewhere only the start time
  // is compared (docs/rules-and-limits.md), so this record would match.
  if (process.platform === 'linux') {
    const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'coding-flow-serve-cwd-'));
    t.after(() => fs.rmSync(elsewhere, { recursive: true, force: true }));
    fs.mkdirSync(path.join(elsewhere, '.coding-flow'));
    fs.writeFileSync(path.join(elsewhere, '.coding-flow', 'worktree-processes.json'), JSON.stringify({ processes: [{ ...record, cwd: repo }] }));
    const [outcome] = stopRecordedServers(elsewhere);
    assert.equal(outcome.outcome, 'foreign');
    assert.equal(pidAlive(record.pid), true);
  }

  // Another start time: the pid now names another process.
  fs.writeFileSync(file, JSON.stringify({ ...data, processes: [{ ...record, startTime: '1' }] }));
  const remove = cli(repo, ['remove', 'story-03']);
  assert.equal(remove.code, 0, remove.output);
  assert.match(remove.output, new RegExp(`serve: left pid ${record.pid} .* alone: that pid is now another process`));
  assert.doesNotMatch(remove.output, /serve: stopped/);
  assert.equal(pidAlive(record.pid), true, 'the process was not signalled');
});

test('a record without a start time is never signalled', { timeout: 30000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coding-flow-serve-nostart-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  fs.mkdirSync(path.join(dir, '.coding-flow'));
  const live = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  const gone = new Promise((resolve) => live.once('exit', resolve));
  t.after(async () => {
    live.kill('SIGKILL');
    await gone;
  });
  const file = path.join(dir, '.coding-flow', 'worktree-processes.json');
  // null in the record (where `ps` failed when serve recorded it), and missing.
  for (const startTime of [null, undefined]) {
    fs.writeFileSync(file, JSON.stringify({ processes: [{ pid: live.pid, startTime, cwd: dir, port: 1, command: 'live' }] }));
    const [outcome] = stopRecordedServers(dir, { graceMs: 200 });
    assert.equal(outcome.outcome, 'foreign', String(startTime));
    assert.match(stopLine(outcome), new RegExp(`serve: left pid ${live.pid} .* alone: its start time cannot be checked here`));
  }
  assert.equal(live.exitCode, null, 'the process was never signalled');
  assert.equal(live.signalCode, null);
});

test('a server that ignores SIGTERM is killed after the grace period, and reported', { skip: POSIX_SERVE, timeout: 30000 }, async (t) => {
  const { base, repo, server } = repoServing(t);
  const wt = addStoryWorktree(base, repo, 'story-04');
  const serve = startServe(t, wt, ['--', process.execPath, server, '--ignore-term']);
  await serve.ready;
  const [record] = servedRecords(wt);
  killGroup(t, record.pid);

  const remove = cli(repo, ['remove', 'story-04'], { CODING_FLOW_SERVE_STOP_MS: '500' });
  assert.equal(remove.code, 0, remove.output);
  assert.match(remove.output, new RegExp(`serve: killed pid ${record.pid} .*: still running 0\\.5 s after SIGTERM`));
  assert.equal(await waitFor(() => !pidAlive(record.pid), 5000), true);
});

test('a record whose pid is dead is dropped silently', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coding-flow-serve-dead-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  fs.mkdirSync(path.join(dir, '.coding-flow'));
  const dead = require('node:child_process').spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' });
  fs.writeFileSync(
    path.join(dir, '.coding-flow', 'worktree-processes.json'),
    JSON.stringify({ processes: [{ pid: Number(dead.stdout), startTime: 'x', cwd: dir, port: 1, command: 'gone' }] }),
  );

  assert.deepEqual(stopRecordedServers(dir), []);
  assert.equal(fs.existsSync(path.join(dir, '.coding-flow', 'worktree-processes.json')), false);
});

test('a stop clears only the records it read: a serve recorded meanwhile keeps its record', { skip: POSIX_SERVE, timeout: 30000 }, async (t) => {
  const { base, repo, server } = repoServing(t);
  const wt = addStoryWorktree(base, repo, 'story-05');
  const serve = startServe(t, wt, ['--', process.execPath, server, '--ignore-term']);
  await serve.ready;
  const file = path.join(wt, '.coding-flow', 'worktree-processes.json');
  const [record] = servedRecords(wt);
  killGroup(t, record.pid);

  // While the stop waits out its grace, another serve's record lands in the
  // file: the writer says it runs, the stop reads, and 1 s later (well inside
  // the 5 s grace) the record is appended.
  const late = { pid: process.pid, startTime: 'late', cwd: wt, port: 2, command: 'started meanwhile' };
  const started = path.join(base, 'writer-started');
  const writer = require('node:child_process').spawn(
    process.execPath,
    ['-e', `const fs = require('fs'); fs.writeFileSync(${JSON.stringify(started)}, ''); setTimeout(() => { const f = ${JSON.stringify(file)}; const d = JSON.parse(fs.readFileSync(f, 'utf8')); d.processes.push(${JSON.stringify(late)}); fs.writeFileSync(f, JSON.stringify(d)); }, 1000)`],
    { stdio: 'ignore' },
  );
  const written = new Promise((resolve) => writer.once('exit', resolve));
  assert.equal(await waitFor(() => fs.existsSync(started), 10000), true, 'the writer runs');
  const outcomes = stopRecordedServers(wt, { graceMs: 5000 });
  await written;

  assert.deepEqual(outcomes.map((o) => [o.pid, o.outcome]), [[record.pid, 'killed']]);
  assert.equal(await serve.exited, 137);
  assert.deepEqual(servedRecords(wt).map((r) => r.command), ['started meanwhile']);
});

test('remove of a worktree that never served touches nothing of serve\'s', (t) => {
  const { base, repo } = repoWithStory(t);
  addStoryWorktree(base, repo, 'story-06');
  const common = execFileSync('git', ['rev-parse', '--git-common-dir'], { cwd: repo, encoding: 'utf8' }).trim();

  const preview = cli(repo, ['remove', 'story-06', '--dry-run']);
  assert.equal(preview.code, 0, preview.output);
  assert.doesNotMatch(preview.output, /recorded servers/);
  const remove = cli(repo, ['remove', 'story-06']);
  assert.equal(remove.code, 0, remove.output);
  assert.doesNotMatch(remove.output, /serve:/);
  assert.equal(fs.existsSync(path.join(path.resolve(repo, common), 'coding-flow', 'serve')), false, 'no serve lock directory');
});

test('an untracked .coding-flow/ that holds only the record is not uncommitted work', (t) => {
  const { base, repo } = freshRepo(t);
  const wt = addStoryWorktree(base, repo, 'story-07');
  const dir = path.join(wt, '.coding-flow');
  const record = (extra) => {
    fs.mkdirSync(dir, { recursive: true });
    const dead = require('node:child_process').spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' });
    fs.writeFileSync(
      path.join(dir, 'worktree-processes.json'),
      JSON.stringify({ createdDir: true, processes: [{ pid: Number(dead.stdout), startTime: 'x', cwd: wt, port: 1, command: 'gone' }] }),
    );
    if (extra) fs.writeFileSync(path.join(dir, extra), 'work\n');
  };
  // info/exclude never got its line (serve could not write it).
  assert.match(execFileSync('git', ['status', '--porcelain'], { cwd: wt, encoding: 'utf8' }), /^$/);

  record('notes.txt');
  assert.match(execFileSync('git', ['status', '--porcelain'], { cwd: wt, encoding: 'utf8' }), /\?\? \.coding-flow\//);
  const refused = cli(repo, ['remove', 'story-07']);
  assert.notEqual(refused.code, 0, 'another file in .coding-flow/ is work');
  assert.match(refused.output, /uncommitted changes/);

  fs.rmSync(path.join(dir, 'notes.txt'));
  const remove = cli(repo, ['remove', 'story-07']);
  assert.equal(remove.code, 0, remove.output);
  assert.ok(!fs.existsSync(wt));
});

// Confirmation of round 3: a write that died between the temp file and the
// rename leaves `worktree-processes.json.<pid>.tmp`; that is serve's, not work.
test('a temp copy of the record left by a crashed write is not uncommitted work', (t) => {
  const { base, repo } = freshRepo(t);
  const wt = addStoryWorktree(base, repo, 'story-08');
  const dir = path.join(wt, '.coding-flow');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'worktree-processes.json'), JSON.stringify({ createdDir: true, processes: [] }));
  fs.writeFileSync(path.join(dir, 'worktree-processes.json.4242.tmp'), '{"version":1,');
  assert.match(execFileSync('git', ['status', '--porcelain'], { cwd: wt, encoding: 'utf8' }), /\?\? \.coding-flow\//);
  const remove = cli(repo, ['remove', 'story-08']);
  assert.equal(remove.code, 0, remove.output);
  assert.ok(!fs.existsSync(wt));
});

// A git checkout of its own with a `.coding-flow/` and the paths the serve
// tests below read and write.
function servedDir(t, prefix) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  fs.mkdirSync(path.join(dir, '.coding-flow'));
  return {
    dir,
    file: path.join(dir, '.coding-flow', 'worktree-processes.json'),
    lock: path.join(gitCommonDir(dir), 'coding-flow', 'serve', 'records.lock'),
  };
}

// A node process in its own group that prints "ready" once it runs `script`.
function readyProcess(t, cwd, script, env = {}) {
  const child = require('node:child_process').spawn(process.execPath, ['-e', `${script}; process.stdout.write('ready'); setInterval(() => {}, 1000)`], {
    cwd,
    detached: true,
    stdio: ['ignore', 'pipe', 'ignore'],
    env: { ...process.env, ...env },
  });
  const exited = new Promise((resolve) => child.once('exit', (code, signal) => resolve(signal || code)));
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      process.kill(-child.pid, 'SIGKILL');
      await exited;
    }
  });
  const ready = new Promise((resolve) => child.stdout.once('data', resolve));
  return { child, exited, ready };
}

test('a stop reads the record under the records lock, never a half-written one', { skip: POSIX_SERVE, timeout: 30000 }, async (t) => {
  const { dir, file, lock } = servedDir(t, 'coding-flow-serve-lock-');
  const server = readyProcess(t, dir, '');
  await server.ready;
  const record = { pid: server.child.pid, startTime: startTimeOf(server.child.pid), cwd: dir, port: 1, command: 'locked' };

  // A writer holds the lock and has written half the record; 300 ms later it
  // writes the whole of it and lets the lock go.
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  fs.writeFileSync(lock, 'writer');
  fs.writeFileSync(file, '{"processes": [');
  const writer = require('node:child_process').spawn(
    process.execPath,
    ['-e', `setTimeout(() => { const fs = require('fs'); fs.writeFileSync(${JSON.stringify(file)}, ${JSON.stringify(JSON.stringify({ processes: [record] }))}); fs.rmSync(${JSON.stringify(lock)}); }, 300)`],
    { stdio: 'ignore' },
  );
  const written = new Promise((resolve) => writer.once('exit', resolve));
  const outcomes = stopRecordedServers(dir, { graceMs: 5000 });
  await written;

  assert.deepEqual(outcomes.map((o) => [o.pid, o.outcome]), [[record.pid, 'stopped']]);
  assert.equal(await server.exited, 'SIGTERM');
  assert.equal(fs.existsSync(file), false);
});

test('a stubborn reservation whose server was recorded meanwhile: the server is killed too, never orphaned', { skip: POSIX_SERVE, timeout: 30000 }, async (t) => {
  const { dir, file } = servedDir(t, 'coding-flow-serve-successor-');
  const server = readyProcess(t, dir, "process.on('SIGTERM', () => {})");
  await server.ready;
  const successor = { pid: server.child.pid, startTime: startTimeOf(server.child.pid), cwd: dir, port: 5, command: 'its server' };
  // "serve": holds the port's reservation, ignores SIGTERM, and records its
  // server when it gets one (as serve forwards the signal to a server it has
  // just started and recorded).
  const serve = readyProcess(
    t,
    dir,
    `const fs = require('fs'); process.on('SIGTERM', () => { const f = ${JSON.stringify(file)}; const d = JSON.parse(fs.readFileSync(f, 'utf8')); d.processes.push(JSON.parse(process.env.SUCCESSOR)); fs.writeFileSync(f, JSON.stringify(d)); })`,
    { SUCCESSOR: JSON.stringify(successor) },
  );
  await serve.ready;
  const reservation = { pid: serve.child.pid, startTime: startTimeOf(serve.child.pid), cwd: dir, port: 5, command: 'serve', reserved: true };
  fs.writeFileSync(file, JSON.stringify({ processes: [reservation] }));

  const outcomes = stopRecordedServers(dir, { graceMs: 1000 });

  assert.deepEqual(outcomes.map((o) => [o.pid, o.outcome]).sort(), [[serve.child.pid, 'killed'], [server.child.pid, 'killed']].sort());
  assert.equal(await server.exited, 'SIGKILL', 'the server is not left running');
  assert.equal(await serve.exited, 'SIGKILL');
  assert.equal(fs.existsSync(file), false, 'both records are cleared');
});

// Linux: the main thread of `pid` is blocked in a futex — for serve before its
// child exists, that is the records lock wait (Atomics.wait).
function inFutex(pid) {
  try {
    return /futex/.test(fs.readFileSync(`/proc/${pid}/wchan`, 'utf8'));
  } catch {
    return false;
  }
}

test('stopping a serve that is still reserving its port leaves nothing running', { skip: POSIX_SERVE || (process.platform === 'linux' ? false : '/proc/<pid>/wchan is Linux only'), timeout: 30000 }, async (t) => {
  const { base, repo, server } = repoServing(t);
  const wt = addStoryWorktree(base, repo, 'story-08');
  const file = path.join(wt, '.coding-flow', 'worktree-processes.json');
  const lock = path.join(gitCommonDir(wt), 'coding-flow', 'serve', 'records.lock');
  const out = path.join(base, 'served.json');
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  fs.writeFileSync(lock, 'test');

  // serve waits for the records lock, before its server exists; the stop then
  // reads serve's reservation (its own pid) and signals serve.
  const serve = startServe(t, wt, ['--', process.execPath, server], { FIXTURE_OUT: out });
  const pid = serve.child.pid;
  const blocked = () => inFutex(pid) && Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100) && inFutex(pid);
  assert.equal(await waitFor(blocked, 10000), true, 'serve waits for the lock');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ processes: [{ pid, startTime: startTimeOf(pid), cwd: wt, port: 1, command: 'serve', reserved: true }] }));
  fs.rmSync(lock);
  const outcomes = stopRecordedServers(wt, { graceMs: 5000 });

  assert.equal(await serve.exited, 143, serve.stderr());
  assert.equal(outcomes.length, 1, JSON.stringify(outcomes));
  assert.equal(outcomes[0].outcome, 'stopped', JSON.stringify(outcomes));
  if (fs.existsSync(out)) {
    const started = JSON.parse(fs.readFileSync(out, 'utf8')).pid;
    assert.equal(await waitFor(() => !pidAlive(started), 5000), true, 'a server it started is stopped with it');
  }
  assert.equal(fs.existsSync(file), false, 'no record is left');
});
