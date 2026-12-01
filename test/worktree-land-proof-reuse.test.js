'use strict';

// Story 19-11: one tree is proved once. `worktree land` reuses the story's own
// verify when the merge is a fast-forward and the landed tree and policy are
// exactly what that verify proved; anything else re-verifies as before.
// Real throwaway repositories, a real `verify --story`, and a validation command
// that appends one line to a counter file outside the repository per run: the
// number of lines is the number of times the suite ran.

const { test } = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const CLI = path.join(__dirname, '..', 'bin', 'ai-flow.js');
const STORY = 'epics/epic-01/story-01';

function sh(cwd, cmd, args) {
  return execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function cli(cwd, args) {
  try {
    return { code: 0, output: execFileSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) };
  } catch (err) {
    return { code: err.status ?? 1, output: `${err.stdout || ''}${err.stderr || ''}` };
  }
}

function commitAll(cwd, message) {
  sh(cwd, 'git', ['add', '-A']);
  sh(cwd, 'git', ['commit', '-m', message]);
}

// The validation command: one line in `count.txt` (outside the repository, so
// the tree token never sees it) per run, and red when `break.txt` exists or
// when `red.flag` (outside the repository: red without changing the tree) does.
function setup(t, { fix, ignoreRuns } = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'coding-flow-land-reuse-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const repo = path.join(base, 'repo');
  const counter = path.join(base, 'count.txt');
  const redFlag = path.join(base, 'red.flag');
  fs.mkdirSync(path.join(repo, STORY), { recursive: true });
  sh(repo, 'git', ['-c', 'init.defaultBranch=main', 'init']);
  sh(repo, 'git', ['config', 'user.email', 'test@example.com']);
  sh(repo, 'git', ['config', 'user.name', 'Test']);
  fs.writeFileSync(path.join(repo, STORY, 'story.md'), '# Story\n');
  fs.mkdirSync(path.join(repo, '.coding-flow'), { recursive: true });
  if (ignoreRuns) {
    fs.writeFileSync(path.join(repo, '.gitignore'), '.coding-flow/runs/\n');
  }
  const command =
    `node -e "require('fs').appendFileSync('${counter.replace(/\\/g, '/')}', 'run' + String.fromCharCode(10)); ` +
    `process.exit(require('fs').existsSync('break.txt') || require('fs').existsSync('${redFlag.replace(/\\/g, '/')}') ? 1 : 0)"`;
  fs.writeFileSync(path.join(repo, '.coding-flow', 'config.json'), JSON.stringify({ validation: { commands: [command], ...(fix ? { fix } : {}) } }, null, 2));
  commitAll(repo, 'init');

  const added = cli(repo, ['worktree', 'add', 'story-01']);
  assert.equal(added.code, 0, added.output);
  const storyWt = path.join(base, 'repo-worktrees', 'story-01');
  fs.writeFileSync(path.join(storyWt, 'feature.txt'), 'story work\n');
  commitAll(storyWt, 'story: add feature');
  return { repo, storyWt, counter, redFlag };
}

// A real story verify, then its run file committed (tracked here, so the
// worktree stays clean for land; the run files are outside the tree token).
function verifyStory(storyWt, extra = []) {
  const result = cli(storyWt, ['verify', '--story', STORY, ...extra]);
  assert.equal(result.code, 0, result.output);
  commitAll(storyWt, 'chore: capture verify evidence');
}

const runs = (counter) => (fs.existsSync(counter) ? fs.readFileSync(counter, 'utf8').split('\n').filter(Boolean).length : 0);

function landRecords(repo) {
  const dir = path.join(repo, '.coding-flow', 'runs');
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith('-land.json'))
    .map((name) => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')));
}

test('a fast-forward land reuses the fresh story verify: the suite runs once, the skip is said, the proof is named', (t) => {
  const { repo, storyWt, counter } = setup(t);
  verifyStory(storyWt);
  assert.equal(runs(counter), 1);

  const { code, output } = cli(repo, ['worktree', 'land', 'story-01']);
  assert.equal(code, 0, output);
  assert.equal(runs(counter), 1, 'only the story verify ran the validation command');
  assert.match(output, /re-verify skipped: tree [0-9a-f]{12} was proved by \.coding-flow\/runs\/\S+-verify\.json/);
  assert.ok(!fs.existsSync(storyWt), 'the land still cleans up');

  const [record] = landRecords(repo);
  assert.equal(record.story, STORY);
  assert.equal(record.provedBy.reused, true);
  assert.ok(fs.existsSync(path.join(repo, record.provedBy.evidence)), 'the named proof exists in the target checkout');

  const status = JSON.parse(cli(repo, ['status', '--json']).output);
  const story = status.epics[0].stories[0];
  assert.deepStrictEqual({ evidence: story.landed.evidence, reused: story.landed.reused }, { evidence: record.provedBy.evidence, reused: true });
  assert.match(cli(repo, ['status']).output, /landed: proved by \S+-verify\.json \(story verify reused\)/);
});

test('a story verify made with --clean-env is a normal proof and is reused', (t) => {
  const { repo, storyWt, counter } = setup(t);
  verifyStory(storyWt, ['--clean-env']);

  const { code, output } = cli(repo, ['worktree', 'land', 'story-01']);
  assert.equal(code, 0, output);
  assert.equal(runs(counter), 1);
  assert.match(output, /re-verify skipped/);
});

test('a target that moved since the story verify is rebased and re-verified, and the record says so', (t) => {
  const { repo, storyWt, counter } = setup(t);
  verifyStory(storyWt);
  fs.writeFileSync(path.join(repo, 'target-only.txt'), 'target work\n');
  commitAll(repo, 'target: unrelated change');

  const { code, output } = cli(repo, ['worktree', 'land', 'story-01']);
  assert.equal(code, 0, output);
  assert.equal(runs(counter), 2, 'the merged tree is new: the re-verify ran');
  assert.doesNotMatch(output, /re-verify skipped/);

  const [record] = landRecords(repo);
  assert.equal(record.provedBy.reused, false);
  assert.match(record.provedBy.evidence, /-verify\.json$/);
  assert.match(cli(repo, ['status']).output, /landed: proved by \S+ \(re-verified\)/);
});

test('a red re-verify after a moved target still rolls the landing back', (t) => {
  const { repo, storyWt, counter } = setup(t);
  verifyStory(storyWt);
  fs.writeFileSync(path.join(repo, 'break.txt'), 'breaks the combination\n');
  commitAll(repo, 'target: breaks the validation');
  const before = sh(repo, 'git', ['rev-parse', 'HEAD']).trim();

  const { code, output } = cli(repo, ['worktree', 'land', 'story-01']);
  assert.notEqual(code, 0, output);
  assert.equal(runs(counter), 2);
  assert.equal(sh(repo, 'git', ['rev-parse', 'HEAD']).trim(), before, 'the target is reset to its pre-merge commit');
  assert.ok(fs.existsSync(storyWt), 'the story worktree is untouched');
  assert.equal(fs.existsSync(path.join(repo, '.coding-flow', 'runs')) ? landRecords(repo).length : 0, 0, 'no land is recorded');
});

test('--reverify runs the re-verify even on a fast-forward', (t) => {
  const { repo, storyWt, counter } = setup(t);
  verifyStory(storyWt);

  const { code, output } = cli(repo, ['worktree', 'land', 'story-01', '--reverify']);
  assert.equal(code, 0, output);
  assert.equal(runs(counter), 2);
  assert.doesNotMatch(output, /re-verify skipped/);
  assert.equal(landRecords(repo)[0].provedBy.reused, false);
});

test('a policy change (harness.json) after the story verify makes it stale: land refuses, nothing runs', (t) => {
  const { repo, storyWt, counter } = setup(t);
  verifyStory(storyWt);
  fs.writeFileSync(path.join(storyWt, '.coding-flow', 'harness.json'), JSON.stringify({ highRiskTerms: ['zzz-only'] }, null, 2));
  commitAll(storyWt, 'policy: change the harness');

  const { code, output } = cli(repo, ['worktree', 'land', 'story-01']);
  assert.notEqual(code, 0, output);
  assert.match(output, /stale/);
  assert.equal(runs(counter), 1);
  assert.ok(fs.existsSync(storyWt));
});

test('a target checkout under another policy than the proof re-verifies instead of reusing it', (t) => {
  const { repo, storyWt, counter } = setup(t);
  verifyStory(storyWt);
  // Untracked in the target only: the story never saw it, so its proof does not
  // describe this checkout's rules (and the tree token sees the file too).
  fs.writeFileSync(path.join(repo, '.coding-flow', 'harness.json'), JSON.stringify({ highRiskTerms: ['zzz-only'] }, null, 2));

  const { code, output } = cli(repo, ['worktree', 'land', 'story-01']);
  assert.equal(code, 0, output);
  assert.equal(runs(counter), 2);
  assert.doesNotMatch(output, /re-verify skipped/);
});

test('land --dry-run says when the re-verify can be skipped', (t) => {
  const { repo, storyWt } = setup(t);
  verifyStory(storyWt);
  const { code, output } = cli(repo, ['worktree', 'land', 'story-01', '--dry-run']);
  assert.equal(code, 0, output);
  assert.match(output, /skipped when the landed tree token and policy fingerprint equal the story verify's, it ran each of these commands green and the target never ran that tree under that policy \(--reverify runs it\)/);
});

test('a dirty target under the same policy re-verifies instead of reusing the proof', (t) => {
  const { repo, storyWt, counter } = setup(t);
  verifyStory(storyWt);
  // Not a policy file: the policy fingerprint is unchanged, the landed tree is not.
  fs.writeFileSync(path.join(repo, 'local-only.txt'), 'the story never saw this\n');

  const { code, output } = cli(repo, ['worktree', 'land', 'story-01']);
  assert.equal(code, 0, output);
  assert.equal(runs(counter), 2, 'the re-verify ran on the dirty target');
  assert.doesNotMatch(output, /re-verify skipped/);
  assert.equal(landRecords(repo)[0].provedBy.reused, false);
});

test('a story text edited after the proof (Status: done) is reused: the re-verify never reads it, the suite runs once', (t) => {
  const { repo, storyWt, counter } = setup(t);
  verifyStory(storyWt);
  // What flow-run does right after the green verify: the story is marked done.
  fs.writeFileSync(path.join(storyWt, STORY, 'story.md'), '# Story\n\n## Status: done\n\n## Result\n\nShipped.\n');
  commitAll(storyWt, 'docs: story done');

  const { code, output } = cli(repo, ['worktree', 'land', 'story-01']);
  assert.equal(code, 0, output);
  assert.equal(runs(counter), 1, 'only the story verify ran the validation command');
  assert.match(output, /re-verify skipped: tree [0-9a-f]{12} was proved by/);
  assert.equal(landRecords(repo)[0].provedBy.reused, true);
});

test('a target-only .coding-flow/ state file (fixers declared) does not block the reuse', (t) => {
  const { repo, storyWt, counter } = setup(t, { fix: ['node -e 0'] });
  verifyStory(storyWt);
  fs.writeFileSync(path.join(repo, '.coding-flow', 'active-story.json'), '{}\n');

  const { code, output } = cli(repo, ['worktree', 'land', 'story-01']);
  assert.equal(code, 0, output);
  assert.equal(runs(counter), 1, 'the suite ran once, in the story verify');
  assert.match(output, /re-verify skipped/);
});

test('gitignored run files, evidence never committed: land copies the reused proof into the target before the worktree goes', (t) => {
  const { repo, storyWt, counter } = setup(t, { ignoreRuns: true });
  // The real setup: the verify's run file stays ignored, nothing is committed.
  const verified = cli(storyWt, ['verify', '--story', STORY]);
  assert.equal(verified.code, 0, verified.output);
  assert.equal(sh(storyWt, 'git', ['status', '--porcelain']), '', 'the ignored run files leave the worktree clean');

  const { code, output } = cli(repo, ['worktree', 'land', 'story-01']);
  assert.equal(code, 0, output);
  assert.equal(runs(counter), 1, 'only the story verify ran the validation command');
  assert.match(output, /re-verify skipped/);
  assert.ok(!fs.existsSync(storyWt), 'the story worktree is removed');

  const [record] = landRecords(repo);
  assert.equal(record.provedBy.reused, true);
  assert.ok(fs.existsSync(path.join(repo, record.provedBy.evidence)), 'the named proof was copied into the target checkout');
});

test('a red --reverify of the landed tree is never outweighed by the older green story proof: the next land re-verifies', (t) => {
  const { repo, storyWt, counter, redFlag } = setup(t);
  verifyStory(storyWt);
  const before = sh(repo, 'git', ['rev-parse', 'HEAD']).trim();

  // Red without changing the tree: the same tree and policy, now with a red run in the target.
  fs.writeFileSync(redFlag, 'red\n');
  const red = cli(repo, ['worktree', 'land', 'story-01', '--reverify']);
  assert.notEqual(red.code, 0, red.output);
  assert.equal(runs(counter), 2);
  assert.equal(sh(repo, 'git', ['rev-parse', 'HEAD']).trim(), before, 'the red re-verify rolled the landing back');
  assert.ok(fs.existsSync(storyWt), 'the story worktree is untouched');

  fs.rmSync(redFlag);
  const { code, output } = cli(repo, ['worktree', 'land', 'story-01']);
  assert.equal(code, 0, output);
  assert.equal(runs(counter), 3, 'the target ran that tree before: the suite ran again');
  assert.doesNotMatch(output, /re-verify skipped/);
  assert.equal(landRecords(repo)[0].provedBy.reused, false);
});

test('a retry after a crash between the fast-forward and the land record records the reused proof before the worktree goes', (t) => {
  const { repo, storyWt, counter } = setup(t, { ignoreRuns: true });
  const verified = cli(storyWt, ['verify', '--story', STORY]);
  assert.equal(verified.code, 0, verified.output);
  // The crash: the fast-forward happened, nothing was recorded, the worktree is still there.
  sh(repo, 'git', ['merge', '--ff-only', 'story-01']);

  const { code, output } = cli(repo, ['worktree', 'land', 'story-01']);
  assert.equal(code, 0, output);
  assert.match(output, /Already landed/);
  assert.equal(runs(counter), 1, 'the retry runs nothing');
  assert.ok(!fs.existsSync(storyWt), 'the worktree is cleaned up');
  const [record] = landRecords(repo);
  assert.equal(record.provedBy.reused, true);
  assert.ok(fs.existsSync(path.join(repo, record.provedBy.evidence)), 'the proof was copied before the worktree went');
});

test('a retry through "already landed" on a tree the proof does not describe records nothing and cleans up as before', (t) => {
  const { repo, storyWt, counter } = setup(t, { ignoreRuns: true });
  assert.equal(cli(storyWt, ['verify', '--story', STORY]).code, 0);
  sh(repo, 'git', ['merge', '--ff-only', 'story-01']);
  fs.writeFileSync(path.join(repo, 'after.txt'), 'later work\n');
  commitAll(repo, 'target: later work');

  const { code, output } = cli(repo, ['worktree', 'land', 'story-01']);
  assert.equal(code, 0, output);
  assert.match(output, /Already landed/);
  assert.equal(runs(counter), 1);
  assert.ok(!fs.existsSync(storyWt));
  assert.equal(fs.existsSync(path.join(repo, '.coding-flow', 'runs')) ? landRecords(repo).length : 0, 0, 'no land is recorded');
});

// Story 36-01: a proof check that cannot read fails closed. A verify run file in
// the target that does not parse; `tree` is the tree token its raw text names.
function plantUnreadableRun(repo, tree) {
  const dir = path.join(repo, '.coding-flow', 'runs');
  fs.mkdirSync(dir, { recursive: true });
  const named = tree ? `"treeToken": "${tree}"` : '';
  fs.writeFileSync(path.join(dir, '2026-06-01T00-00-00-000Z-verify.json'), `{ "ok": true, "provenance": { "git": { ${named}`);
}

// The tree token the story verify proved (the landed tree on a fast-forward).
function provedTree(storyWt) {
  const dir = path.join(storyWt, '.coding-flow', 'runs');
  const name = fs.readdirSync(dir).find((entry) => entry.endsWith('-verify.json'));
  return JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')).provenance.git.treeToken;
}

// Review round 3: the message prints git's real path, absolute, with the
// platform's separator (`\\` on win32): the pattern takes either separator.
const TARGET_RUN_FILE_NAMED =
  /re-verify needed: run file \S+[\\/]\.coding-flow[\\/]runs[\\/]2026-06-01T00-00-00-000Z-verify\.json in the target cannot be read/;

test('the run-file pattern matches a POSIX and a win32 absolute path', () => {
  const name = '2026-06-01T00-00-00-000Z-verify.json';
  for (const file of [
    path.posix.join('/private/var/folders/x/repo', '.coding-flow', 'runs', name),
    path.win32.join('C:\\Users\\runneradmin\\AppData\\Local\\Temp\\repo', '.coding-flow', 'runs', name),
  ]) {
    assert.match(`re-verify needed: run file ${file} in the target cannot be read and may be a verify of tree 0123456789ab`, TARGET_RUN_FILE_NAMED, file);
  }
});

test('an unparseable run file in the target naming the landed tree means a re-verify', (t) => {
  const { repo, storyWt, counter } = setup(t);
  verifyStory(storyWt);
  plantUnreadableRun(repo, provedTree(storyWt));

  const { code, output } = cli(repo, ['worktree', 'land', 'story-01']);
  assert.equal(code, 0, output);
  assert.equal(runs(counter), 2, 'the re-verify ran');
  assert.doesNotMatch(output, /re-verify skipped/);
  assert.match(output, TARGET_RUN_FILE_NAMED);
});

// Review round 1: run files gitignored, so a later verify in the story worktree
// never reaches the target. One there that does not parse and names the proved
// tree may be a red run after the green proof: land re-verifies, and says why.
test('an unparseable run file in the story worktree naming the landed tree means a re-verify (runs gitignored)', (t) => {
  const { repo, storyWt, counter } = setup(t, { ignoreRuns: true });
  const verified = cli(storyWt, ['verify', '--story', STORY]);
  assert.equal(verified.code, 0, verified.output);
  plantUnreadableRun(storyWt, provedTree(storyWt));
  assert.equal(sh(storyWt, 'git', ['status', '--porcelain']), '', 'the ignored run files leave the worktree clean');
  // Review round 3: git's real path (macOS `/private/var`, win32 long names), not
  // os.tmpdir()'s — read now, the land removes the story worktree.
  const planted = path.join(fs.realpathSync.native(storyWt), '.coding-flow', 'runs', '2026-06-01T00-00-00-000Z-verify.json');

  const { code, output } = cli(repo, ['worktree', 'land', 'story-01']);
  assert.equal(code, 0, output);
  assert.equal(runs(counter), 2, 'the re-verify ran');
  assert.doesNotMatch(output, /re-verify skipped/);
  assert.match(output, /re-verify needed: run file \S+-verify\.json in the story worktree cannot be read and may be a verify of tree [0-9a-f]{12}/);
  // Review round 2: the path is absolute (the story worktree is about to go) and the remedy is said.
  assert.ok(output.includes(`run file ${planted} in the story worktree`), output);
  assert.ok(output.includes(`until it is repaired or removed (\`trash "${planted}"\`)`), output);
});

test('an unparseable run file in the target whose tree cannot be told means a re-verify', (t) => {
  const { repo, storyWt, counter } = setup(t);
  verifyStory(storyWt);
  plantUnreadableRun(repo, null);

  const { code, output } = cli(repo, ['worktree', 'land', 'story-01']);
  assert.equal(code, 0, output);
  assert.equal(runs(counter), 2, 'the re-verify ran');
  assert.doesNotMatch(output, /re-verify skipped/);
  // Review round 2: a file whose tree cannot be told blocks every tree, and says so.
  assert.match(output, /re-verify needed: run file \S+-verify\.json in the target cannot be read and may be a verify of every tree; it counts as a run that did not pass until it is repaired or removed \(`trash "\S+-verify\.json"`\)/);
});

// Review round 2: the "already landed" retry runs no re-verify, so an unreadable
// run file that blocks the reuse is said as what it does there: no land is recorded.
test('a retry through "already landed" with an unparseable run file of the tree says the land is not recorded, not "re-verify needed"', (t) => {
  const { repo, storyWt, counter } = setup(t, { ignoreRuns: true });
  assert.equal(cli(storyWt, ['verify', '--story', STORY]).code, 0);
  sh(repo, 'git', ['merge', '--ff-only', 'story-01']);
  plantUnreadableRun(storyWt, provedTree(storyWt));

  const { code, output } = cli(repo, ['worktree', 'land', 'story-01']);
  assert.equal(code, 0, output);
  assert.match(output, /Already landed/);
  assert.match(output, /land not recorded: run file \S+-verify\.json in the story worktree cannot be read and may be a verify of tree [0-9a-f]{12}/);
  assert.doesNotMatch(output, /re-verify needed/);
  assert.equal(runs(counter), 1, 'the retry runs nothing');
  assert.equal(fs.existsSync(path.join(repo, '.coding-flow', 'runs')) ? landRecords(repo).length : 0, 0, 'no land is recorded');
});

test('an unparseable run file of another tree does not block the reuse', (t) => {
  const { repo, storyWt, counter } = setup(t);
  verifyStory(storyWt);
  plantUnreadableRun(repo, 'f'.repeat(40));

  const { code, output } = cli(repo, ['worktree', 'land', 'story-01']);
  assert.equal(code, 0, output);
  assert.equal(runs(counter), 1);
  assert.match(output, /re-verify skipped/);
});

// The throw has to start with the fast-forward (anything before it reads the
// same ledger): the story commits a ledger that is a relative symlink. From the
// story worktree it points at nothing (no ledger); from the target, two levels
// up is the test's base directory, where it names a directory — reading it throws.
test('a reuse check that throws after the fast-forward rolls the landing back and says why', { skip: process.platform === 'win32' }, (t) => {
  const { repo, storyWt, counter } = setup(t);
  fs.mkdirSync(path.join(path.dirname(repo), 'unreadable-ledger'));
  fs.symlinkSync('../../unreadable-ledger', path.join(storyWt, '.coding-flow', 'ledger.jsonl'));
  commitAll(storyWt, 'story: a ledger the target cannot read');
  verifyStory(storyWt);
  const before = sh(repo, 'git', ['rev-parse', 'HEAD']).trim();

  const { code, output } = cli(repo, ['worktree', 'land', 'story-01']);
  assert.notEqual(code, 0, output);
  assert.match(output, /checking whether the story's proof covers the landed tree failed: .*EISDIR/);
  assert.match(output, /reset to its pre-merge commit/);
  assert.equal(sh(repo, 'git', ['rev-parse', 'HEAD']).trim(), before, 'the target is reset to its pre-merge commit');
  assert.equal(runs(counter), 1, 'nothing was reused, nothing ran');
  assert.ok(fs.existsSync(storyWt), 'the story worktree is untouched');
  assert.equal(fs.existsSync(path.join(repo, '.coding-flow', 'runs')) ? landRecords(repo).length : 0, 0, 'no land is recorded');
});

// Review round 3: the "already landed" retry's best-effort catch said nothing.
// Merged by hand first, runs gitignored, and the story worktree's ledger is a
// directory: reading the story's verify throws, no land is recorded, and land
// says why before cleaning up.
test('a retry through "already landed" whose reuse check throws says the land is not recorded, and why', (t) => {
  const { repo, storyWt, counter } = setup(t, { ignoreRuns: true });
  assert.equal(cli(storyWt, ['verify', '--story', STORY]).code, 0);
  sh(repo, 'git', ['merge', '--ff-only', 'story-01']);
  const ledger = path.join(storyWt, '.coding-flow', 'ledger.jsonl');
  fs.rmSync(ledger, { force: true });
  fs.mkdirSync(path.join(ledger, 'not-a-ledger'), { recursive: true });

  const { code, output } = cli(repo, ['worktree', 'land', 'story-01']);
  assert.equal(code, 0, output);
  assert.match(output, /Already landed/);
  assert.match(output, /land not recorded: .*EISDIR/);
  assert.equal(runs(counter), 1, 'the retry runs nothing');
  assert.equal(fs.existsSync(path.join(repo, '.coding-flow', 'runs')) ? landRecords(repo).length : 0, 0, 'no land is recorded');
});
