'use strict';

// Story 19-11, in-process: the functions behind "one tree is proved once" called
// directly — land's proof reuse (`reusableStoryProof`, `recordLand`) and the
// pre-push checker (`judgeTree`, and its `main` through a real child process).
// The end-to-end tests (worktree-land-proof-reuse, pre-push-hook) stay the
// behavioural proof; these pin each refusal on throwaway repositories.

const { test } = require('node:test');
const assert = require('node:assert');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const CLI = path.join(ROOT, 'bin', 'ai-flow.js');
const CHECKER = path.join(ROOT, 'scripts', 'tree-proved.js');

const { reusableStoryProof, recordLand } = require('../bin/lib/worktree');
const { judgeTree } = require('../scripts/tree-proved');
const { syncLedger, collectAll, unreadableRunReason } = require('../bin/lib/audit');
const { resolveValidationCommands } = require('../bin/lib/harness');
const { currentTreeToken } = require('../bin/lib/identity');
const { policyFingerprint } = require('../bin/lib/policy-fingerprint');

const STORY = 'epics/epic-01/story-01';

function sh(cwd, cmd, args) {
  return execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function commitAll(cwd, message) {
  sh(cwd, 'git', ['add', '-A']);
  sh(cwd, 'git', ['commit', '-q', '-m', message]);
}

// A committed repository with one story; run files gitignored. Its validation
// command is red while `red.flag` (outside the repository) exists.
function repoFixture(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'coding-flow-proof-reuse-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const repo = path.join(base, 'repo');
  const redFlag = path.join(base, 'red.flag').replace(/\\/g, '/');
  fs.mkdirSync(path.join(repo, STORY), { recursive: true });
  sh(repo, 'git', ['-c', 'init.defaultBranch=main', 'init', '-q']);
  sh(repo, 'git', ['config', 'user.email', 'test@example.com']);
  sh(repo, 'git', ['config', 'user.name', 'Test']);
  fs.writeFileSync(path.join(repo, STORY, 'story.md'), '# Story\n');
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

// A verify entry that matches `repo` exactly, and its run file with `proof`.
function provedEntry(repo, proof) {
  const file = '.coding-flow/runs/2026-01-01T00-00-00-000Z-verify.json';
  fs.mkdirSync(path.join(repo, '.coding-flow', 'runs'), { recursive: true });
  fs.writeFileSync(path.join(repo, file), JSON.stringify(proof));
  return { file, ok: true, treeToken: currentTreeToken(repo), policyFingerprint: policyFingerprint(repo) };
}

// A proof that passes every check `reusableStoryProof` makes, before `overrides`.
function greenProof(repo, overrides = {}) {
  const commands = resolveValidationCommands({ storyDir: null }).commands;
  return {
    ok: true,
    results: commands.map((command) => ({ command, ok: true })),
    ...overrides,
  };
}

test('reusableStoryProof: an exact match is reused, naming the tree and the proof', (t) => {
  const { repo } = repoFixture(t);
  const entry = provedEntry(repo, greenProof(repo));
  const reused = reusableStoryProof(repo, repo, entry);
  assert.ok(reused);
  assert.equal(reused.tree, entry.treeToken);
  assert.equal(reused.file, entry.file);
  assert.equal(reused.source, path.join(repo, entry.file));
});

test('reusableStoryProof: evidence without a file, a tree token or a policy fingerprint is never reused', (t) => {
  const { repo } = repoFixture(t);
  const entry = provedEntry(repo, greenProof(repo));
  for (const field of ['file', 'treeToken', 'policyFingerprint']) {
    assert.equal(reusableStoryProof(repo, repo, { ...entry, [field]: undefined }), null, field);
  }
});

test('reusableStoryProof: another tree or another policy is not reused', (t) => {
  const { repo } = repoFixture(t);
  const entry = provedEntry(repo, greenProof(repo));
  assert.equal(reusableStoryProof(repo, repo, { ...entry, treeToken: 'other-tree' }), null);
  assert.equal(reusableStoryProof(repo, repo, { ...entry, policyFingerprint: 'other-policy' }), null);
});

test('reusableStoryProof: a red proof, or one that did not run every command green, is not reused', (t) => {
  const { repo } = repoFixture(t);
  assert.equal(reusableStoryProof(repo, repo, provedEntry(repo, greenProof(repo, { ok: false }))), null);
  assert.equal(reusableStoryProof(repo, repo, provedEntry(repo, greenProof(repo, { results: [] }))), null);
  const oneRed = greenProof(repo);
  oneRed.results[0] = { ...oneRed.results[0], ok: false };
  assert.equal(reusableStoryProof(repo, repo, provedEntry(repo, oneRed)), null);
});

test('reusableStoryProof: a story text or fixer roots changed after the proof are reused (the skipped re-verify reads neither)', (t) => {
  const { repo } = repoFixture(t);
  const entry = provedEntry(repo, greenProof(repo, { storyDigest: 'f'.repeat(40), fixerRootsDigest: 'not-this-tree' }));
  const reused = reusableStoryProof(repo, repo, entry);
  assert.ok(reused);
  assert.equal(reused.file, entry.file);
  assert.ok(reusableStoryProof(repo, repo, provedEntry(repo, greenProof(repo, { storyDigest: null }))), 'no story digest recorded');
});

test('reusableStoryProof: an unreadable or corrupt proof file is not reused', (t) => {
  const { repo } = repoFixture(t);
  const entry = provedEntry(repo, greenProof(repo));
  fs.writeFileSync(path.join(repo, entry.file), '{ not json');
  assert.equal(reusableStoryProof(repo, repo, entry), null);
  fs.rmSync(path.join(repo, entry.file));
  assert.equal(reusableStoryProof(repo, repo, entry), null);
});

function landRecords(repo) {
  const dir = path.join(repo, '.coding-flow', 'runs');
  return fs.existsSync(dir)
    ? fs.readdirSync(dir).filter((name) => name.endsWith('-land.json')).map((name) => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')))
    : [];
}

test('recordLand: a reused proof is copied into the target and named by the record', (t) => {
  const { base, repo } = repoFixture(t);
  const storyRoot = path.join(base, 'story-wt');
  const file = '.coding-flow/runs/2026-01-01T00-00-00-000Z-verify.json';
  fs.mkdirSync(path.join(storyRoot, '.coding-flow', 'runs'), { recursive: true });
  fs.writeFileSync(path.join(storyRoot, file), '{"ok":true}');

  recordLand(repo, { story: { path: STORY } }, 'story-01', {
    reused: { tree: 'tree', file, source: path.join(storyRoot, file) },
    storyEntry: { file },
  });

  assert.equal(fs.readFileSync(path.join(repo, file), 'utf8'), '{"ok":true}');
  const [record] = landRecords(repo);
  assert.deepStrictEqual(
    { story: record.story, branch: record.branch, provedBy: record.provedBy, storyEvidence: record.storyEvidence, commit: record.commit },
    { story: STORY, branch: 'story-01', provedBy: { evidence: file, reused: true }, storyEvidence: file, commit: head(repo) },
  );
});

test('recordLand: another run under the proof\'s name keeps its file; the proof goes to a fresh name, and the record names it', (t) => {
  const { base, repo } = repoFixture(t);
  const storyRoot = path.join(base, 'story-wt');
  const file = '.coding-flow/runs/2026-01-01T00-00-00-000Z-verify.json';
  fs.mkdirSync(path.join(storyRoot, '.coding-flow', 'runs'), { recursive: true });
  fs.writeFileSync(path.join(storyRoot, file), '{"ok":true}');
  fs.mkdirSync(path.join(repo, '.coding-flow', 'runs'), { recursive: true });
  fs.writeFileSync(path.join(repo, file), '{"ok":false,"other":"run"}');
  // A name the first fresh one would take is already used too.
  fs.writeFileSync(path.join(repo, '.coding-flow/runs/2026-01-01T00-00-00-000Z-1-verify.json'), '{"ok":false}');

  recordLand(repo, { story: { path: STORY } }, 'story-01', {
    reused: { tree: 'tree', file, source: path.join(storyRoot, file) },
    storyEntry: { file },
  });

  assert.equal(fs.readFileSync(path.join(repo, file), 'utf8'), '{"ok":false,"other":"run"}', 'the other run is untouched');
  const fresh = '.coding-flow/runs/2026-01-01T00-00-00-000Z-2-verify.json';
  assert.equal(fs.readFileSync(path.join(repo, fresh), 'utf8'), '{"ok":true}');
  assert.deepStrictEqual(landRecords(repo)[0].provedBy, { evidence: fresh, reused: true });
  assert.deepStrictEqual(fs.readdirSync(path.join(repo, '.coding-flow', 'runs')).filter((name) => name.endsWith('.tmp')), [], 'no staging file left');
});

test('recordLand: the same proof already in the target is not copied again', (t) => {
  const { base, repo } = repoFixture(t);
  const storyRoot = path.join(base, 'story-wt');
  const file = '.coding-flow/runs/2026-01-01T00-00-00-000Z-verify.json';
  fs.mkdirSync(path.join(storyRoot, '.coding-flow', 'runs'), { recursive: true });
  fs.writeFileSync(path.join(storyRoot, file), '{"ok":true}');
  fs.mkdirSync(path.join(repo, '.coding-flow', 'runs'), { recursive: true });
  fs.writeFileSync(path.join(repo, file), '{"ok":true}');

  recordLand(repo, { story: { path: STORY } }, 'story-01', {
    reused: { tree: 'tree', file, source: path.join(storyRoot, file) },
    storyEntry: { file },
  });

  assert.deepStrictEqual(landRecords(repo)[0].provedBy, { evidence: file, reused: true });
  assert.deepStrictEqual(fs.readdirSync(path.join(repo, '.coding-flow', 'runs')).filter((name) => name.endsWith('-verify.json')), [path.basename(file)]);
});

test('reusableStoryProof: another verify of the same tree and policy in the target (red or green) is never outweighed', (t) => {
  const { repo, redFlag } = repoFixture(t);
  const entry = provedEntry(repo, greenProof(repo));
  assert.ok(reusableStoryProof(repo, repo, entry), 'only the story proof: reused');
  fs.writeFileSync(redFlag, 'red');
  assert.notEqual(verify(repo).status, 0);
  assert.equal(reusableStoryProof(repo, repo, entry), null, 'a red run of the tree in the target');
  fs.rmSync(redFlag);
  assert.equal(verify(repo).status, 0);
  assert.equal(reusableStoryProof(repo, repo, entry), null, 'a green run that is not the story proof');
});

test('recordLand: a re-verify is named by its own evidence, relative to the target', (t) => {
  const { repo } = repoFixture(t);
  const evidencePath = path.join(repo, '.coding-flow', 'runs', 'x-verify.json');
  recordLand(repo, { story: { path: STORY } }, 'story-01', { evidencePath, storyEntry: {} });
  const [record] = landRecords(repo);
  assert.deepStrictEqual(record.provedBy, { evidence: '.coding-flow/runs/x-verify.json', reused: false });
  assert.equal(record.storyEvidence, null);
});

test('recordLand: a failure to record is said, never thrown (the merge has landed)', (t) => {
  const { repo } = repoFixture(t);
  const written = [];
  t.mock.method(process.stdout, 'write', (chunk) => {
    written.push(String(chunk));
    return true;
  });
  assert.doesNotThrow(() => recordLand(repo, { story: { path: STORY } }, 'story-01', { evidencePath: path.join(repo, 'e.json'), storyEntry: undefined }));
  t.mock.restoreAll();
  assert.match(written.join(''), /Landed, but recording which evidence proved it failed:/);
  assert.equal(landRecords(repo).length, 0);
});

test('judgeTree: a green verify of this clean tree proves a push of HEAD (a deleted ref is ignored)', (t) => {
  const { repo } = repoFixture(t);
  assert.equal(verify(repo).status, 0);
  const zero = '0'.repeat(40);
  const input = `refs/heads/main ${head(repo)} refs/heads/main ${zero}\n(delete) ${zero} refs/heads/old abc\n`;
  const verdict = judgeTree(repo, input);
  assert.equal(verdict.proved, true, verdict.reason);
  assert.match(verdict.reason, /^tree [0-9a-f]{12} by \.coding-flow\/runs\/\S+-verify\.json$/);
  assert.equal(judgeTree(repo, '').proved, true, 'no stdin: HEAD alone is judged');
});

test('judgeTree: a pushed commit other than HEAD is not proved', (t) => {
  const { repo } = repoFixture(t);
  assert.equal(verify(repo).status, 0);
  const previous = head(repo);
  fs.writeFileSync(path.join(repo, 'feature.txt'), 'v2\n');
  commitAll(repo, 'v2');
  assert.deepStrictEqual(judgeTree(repo, `refs/heads/main ${previous} refs/heads/main ${'0'.repeat(40)}\n`), {
    proved: false,
    reason: 'a pushed commit is not HEAD',
  });
});

test('judgeTree: a dirty working tree is not proved', (t) => {
  const { repo } = repoFixture(t);
  assert.equal(verify(repo).status, 0);
  fs.writeFileSync(path.join(repo, 'feature.txt'), 'dirty\n');
  assert.deepStrictEqual(judgeTree(repo, ''), { proved: false, reason: 'the working tree has changes HEAD does not' });
});

test('judgeTree: a tree with no verify is not proved', (t) => {
  const { repo } = repoFixture(t);
  const verdict = judgeTree(repo, '');
  assert.equal(verdict.proved, false);
  assert.match(verdict.reason, /^no verify of tree [0-9a-f]{12} under this policy$/);
});

test('judgeTree: the last verify of the tree decides — red after green is not proved', (t) => {
  const { repo, redFlag } = repoFixture(t);
  assert.equal(verify(repo).status, 0);
  fs.writeFileSync(redFlag, 'red\n');
  assert.notEqual(verify(repo, ['--no-cache']).status, 0);
  const verdict = judgeTree(repo, '');
  assert.equal(verdict.proved, false);
  assert.match(verdict.reason, /^the last verify of tree [0-9a-f]{12} is red: \.coding-flow\/runs\/\S+-verify\.json$/);
});

// The ledger keeps a run's line after its file is gone (synced, then committed).
function ledgerThenTrash(repo, file) {
  syncLedger(repo);
  commitAll(repo, 'chore: ledger');
  fs.rmSync(path.join(repo, file));
}

test('judgeTree: a red last verify whose run file is gone still decides — the older green does not', (t) => {
  const { repo, redFlag } = repoFixture(t);
  assert.equal(verify(repo).status, 0);
  fs.writeFileSync(redFlag, 'red\n');
  assert.notEqual(verify(repo, ['--no-cache']).status, 0);
  const red = judgeTree(repo, '').reason.match(/(\.coding-flow\/runs\/\S+-verify\.json)$/)[1];
  ledgerThenTrash(repo, red);
  assert.deepStrictEqual(judgeTree(repo, ''), { proved: false, reason: `the last verify of tree ${currentTreeToken(repo).slice(0, 12)} is red: ${red}` });
});

test('judgeTree: a green last verify whose run file is gone is not proved', (t) => {
  const { repo } = repoFixture(t);
  assert.equal(verify(repo).status, 0);
  const green = judgeTree(repo, '').reason.match(/(\.coding-flow\/runs\/\S+-verify\.json)$/)[1];
  ledgerThenTrash(repo, green);
  assert.deepStrictEqual(judgeTree(repo, ''), {
    proved: false,
    reason: `the last verify of tree ${currentTreeToken(repo).slice(0, 12)} has no run file: ${green}`,
  });
});

test('tree-proved main: exit 0 and "already proved" on a proved tree, exit 1 and the reason otherwise', (t) => {
  const { base, repo } = repoFixture(t);
  const run = (cwd, input) => spawnSync(process.execPath, [CHECKER], { cwd, input, encoding: 'utf8' });

  const unproved = run(repo, '');
  assert.equal(unproved.status, 1);
  assert.match(unproved.stdout, /^pre-push: not proved yet \(no verify of tree [0-9a-f]{12} under this policy\)$/m);

  assert.equal(verify(repo).status, 0);
  const proved = run(repo, `refs/heads/main ${head(repo)} refs/heads/main ${'0'.repeat(40)}\n`);
  assert.equal(proved.status, 0, proved.stdout);
  assert.match(proved.stdout, /^pre-push: already proved — tree [0-9a-f]{12} by \S+-verify\.json$/m);

  const outside = path.join(base, 'not-a-repo');
  fs.mkdirSync(outside);
  const notGit = spawnSync(process.execPath, [CHECKER], { cwd: outside, input: '', encoding: 'utf8', env: { ...process.env, GIT_CEILING_DIRECTORIES: base } });
  assert.equal(notGit.status, 1);
  assert.match(notGit.stdout, /pre-push: not proved yet \(not a git checkout\)/);
});

// Story 36-01: a proof check that cannot read fails closed.

// A verify run file in `repo` that does not parse; `named` is what its raw text
// still says (tree token and/or policy fingerprint), or nothing.
function unreadableRun(repo, named = {}) {
  const file = '.coding-flow/runs/2026-06-01T00-00-00-000Z-verify.json';
  fs.mkdirSync(path.join(repo, '.coding-flow', 'runs'), { recursive: true });
  const fields = Object.entries(named).map(([key, value]) => `"${key}": "${value}"`).join(', ');
  fs.writeFileSync(path.join(repo, file), `{ "ok": true, "provenance": { "git": { ${fields}`);
  return file;
}

test('judgeTree: an unparseable verify run file naming this tree, or naming no tree, is not proved', (t) => {
  const { repo } = repoFixture(t);
  assert.equal(verify(repo).status, 0);
  assert.equal(judgeTree(repo, '').proved, true);
  const tree = currentTreeToken(repo);

  const file = unreadableRun(repo, { treeToken: tree });
  assert.deepStrictEqual(judgeTree(repo, ''), { proved: false, reason: unreadableRunReason(repo, { file, treeToken: tree }, tree) });
  unreadableRun(repo);
  assert.equal(judgeTree(repo, '').proved, false, 'its tree cannot be told');
  unreadableRun(repo, { treeToken: tree, policyFingerprint: policyFingerprint(repo) });
  assert.equal(judgeTree(repo, '').proved, false);
});

test('judgeTree: an unparseable run file of another tree, or of another policy, does not block the proof', (t) => {
  const { repo } = repoFixture(t);
  assert.equal(verify(repo).status, 0);
  unreadableRun(repo, { treeToken: 'f'.repeat(40) });
  assert.equal(judgeTree(repo, '').proved, true);
  unreadableRun(repo, { treeToken: currentTreeToken(repo), policyFingerprint: 'another-policy' });
  assert.equal(judgeTree(repo, '').proved, true);
});

// Review round 1: raw text naming two different trees cannot tell which one it
// was a run of — the first naming another tree does not clear this one.
test('judgeTree: an unparseable run file naming two different trees cannot tell its tree: not proved', (t) => {
  const { repo } = repoFixture(t);
  assert.equal(verify(repo).status, 0);
  const file = '.coding-flow/runs/2026-06-01T00-00-00-000Z-verify.json';
  fs.writeFileSync(path.join(repo, file), `{ "provenance": { "git": { "treeToken": "${'f'.repeat(40)}" } }, "x": { "treeToken": "${currentTreeToken(repo)}"`);
  assert.match(judgeTree(repo, '').reason, /cannot be read/);
});

// Review round 1: a run file the ledger recorded, now corrupt: what its raw text
// still names is not trusted (the ledger saw another run there), its tree cannot be told.
test('judgeTree and reusableStoryProof: a corrupt run file with a ledger entry cannot tell its tree, even naming another', (t) => {
  const { repo } = repoFixture(t);
  assert.equal(verify(repo).status, 0);
  const file = unreadableRun(repo, { treeToken: 'f'.repeat(40) });
  assert.equal(judgeTree(repo, '').proved, true, 'no ledger entry: a run of another tree');
  const recorded = { id: 'bbbbbbbbbbbb', file, type: 'verify', generatedAt: '2026-06-01T00:00:00.000Z', ok: false, treeToken: 'f'.repeat(40) };
  ledgerLine(repo, recorded);
  commitAll(repo, 'chore: ledger');
  assert.match(judgeTree(repo, '').reason, /cannot be read and may be a verify of every tree;/);

  const { repo: target } = repoFixture(t);
  const entry = provedEntry(target, greenProof(target));
  unreadableRun(target, { treeToken: 'f'.repeat(40) });
  assert.ok(reusableStoryProof(target, target, entry), 'no ledger entry: a run of another tree');
  ledgerLine(target, recorded);
  commitAll(target, 'chore: ledger');
  assert.equal(reusableStoryProof(target, target, provedEntry(target, greenProof(target))), null);
});

test('judgeTree: a run file that is not even readable (a directory) is not proved', (t) => {
  const { repo } = repoFixture(t);
  assert.equal(verify(repo).status, 0);
  fs.mkdirSync(path.join(repo, '.coding-flow', 'runs', '2026-06-01T00-00-00-000Z-verify.json'));
  assert.match(judgeTree(repo, '').reason, /cannot be read/);
});

test('tree-proved main: a proof check that throws is not proved, and says why', (t) => {
  const { repo } = repoFixture(t);
  assert.equal(verify(repo).status, 0);
  // A ledger that cannot be read: the collection throws.
  fs.mkdirSync(path.join(repo, '.coding-flow', 'ledger.jsonl'));
  const result = spawnSync(process.execPath, [CHECKER], { cwd: repo, input: '', encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /^pre-push: not proved yet \(the proof check failed: .*EISDIR/m);
});

test('reusableStoryProof: an unparseable verify run file in the target naming the tree, or no tree, means a re-verify', (t) => {
  const { repo } = repoFixture(t);
  const entry = provedEntry(repo, greenProof(repo));
  assert.ok(reusableStoryProof(repo, repo, entry));

  unreadableRun(repo, { treeToken: entry.treeToken });
  assert.equal(reusableStoryProof(repo, repo, entry), null);
  unreadableRun(repo);
  assert.equal(reusableStoryProof(repo, repo, entry), null);
  unreadableRun(repo, { treeToken: 'f'.repeat(40) });
  assert.ok(reusableStoryProof(repo, repo, entry), 'a run of another tree is not about this one');
});

// A ledger line for `file`, written before the run file now at that path.
function ledgerLine(repo, entry) {
  fs.mkdirSync(path.join(repo, '.coding-flow'), { recursive: true });
  fs.appendFileSync(path.join(repo, '.coding-flow', 'ledger.jsonl'), `${JSON.stringify(entry)}\n`);
}

test('collectAll: a ledger entry naming file X does not hide a different run now at X; both are seen, and sync records it', (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'coding-flow-collect-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const file = '.coding-flow/runs/2026-06-01T00-00-00-000Z-verify.json';
  ledgerLine(base, { id: 'aaaaaaaaaaaa', file, type: 'verify', generatedAt: '2026-06-01T00:00:00.000Z', ok: true, story: null, commit: 'abc', treeToken: 't1', policyFingerprint: 'p1' });
  fs.mkdirSync(path.join(base, '.coding-flow', 'runs'));
  fs.writeFileSync(path.join(base, file), JSON.stringify({ ok: false, generatedAt: '2026-06-02T00:00:00.000Z', provenance: { git: { shortCommit: 'def', treeToken: 't1' } }, policyFingerprint: 'p1' }));

  const atX = collectAll(base).filter((entry) => entry.file === file);
  assert.equal(atX.length, 2, 'neither hides the other');
  assert.deepStrictEqual(atX.map((entry) => entry.ok).sort(), [false, true]);
  assert.equal(syncLedger(base).added.length, 1, 'the different run is recorded too');
  assert.equal(collectAll(base).filter((entry) => entry.file === file).length, 2);
});

test('collectAll: the same run at X re-indented by a formatter is still one entry (story 19-05)', (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'coding-flow-collect-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const file = '.coding-flow/runs/2026-06-01T00-00-00-000Z-verify.json';
  const run = { ok: true, generatedAt: '2026-06-01T00:00:00.000Z', provenance: { git: { shortCommit: 'abc', treeToken: 't1' } }, policyFingerprint: 'p1' };
  fs.mkdirSync(path.join(base, '.coding-flow', 'runs'), { recursive: true });
  fs.writeFileSync(path.join(base, file), JSON.stringify(run));
  assert.equal(syncLedger(base).added.length, 1);
  fs.writeFileSync(path.join(base, file), JSON.stringify(run, null, 4));

  assert.equal(collectAll(base).filter((entry) => entry.file === file).length, 1);
  assert.equal(syncLedger(base).added.length, 0);
});

// Review round 2: what a proof check says about an unreadable run file is the
// absolute path, the tree it may be a run of ("every tree" when it cannot tell),
// and the remedy.
test('judgeTree: an unreadable run file is named by its absolute path, with the remedy, and "every tree" when its tree cannot be told', (t) => {
  const { repo } = repoFixture(t);
  assert.equal(verify(repo).status, 0);
  const tree = currentTreeToken(repo);
  const absolute = path.join(repo, unreadableRun(repo, { treeToken: tree }));
  assert.equal(
    judgeTree(repo, '').reason,
    `run file ${absolute} cannot be read and may be a verify of tree ${tree.slice(0, 12)}; ` +
      `it counts as a run that did not pass until it is repaired or removed (\`trash "${absolute}"\`)`,
  );
  unreadableRun(repo);
  assert.match(judgeTree(repo, '').reason, /may be a verify of every tree; /);
});

// Review round 2: a story worktree whose run files cannot be listed blocks the
// reuse (land re-verifies) instead of throwing, which aborted the land.
test('reusableStoryProof: a story worktree whose run files cannot be listed is not reused, and says why', (t) => {
  const { repo: target } = repoFixture(t);
  const { repo: story } = repoFixture(t);
  const entry = provedEntry(target, greenProof(target));
  fs.writeFileSync(path.join(story, '.coding-flow', 'runs'), 'not a directory\n');

  const said = [];
  assert.equal(reusableStoryProof(target, story, entry, (reason) => said.push(reason)), null);
  assert.equal(said.length, 1);
  assert.match(said[0], /^the story worktree's run files or ledger cannot be read and may hold a verify of tree [0-9a-f]{12} \(.*ENOTDIR/);
});

// How many times `fn` lists `dir`.
function listingsOf(dir, fn) {
  const original = fs.readdirSync;
  let count = 0;
  fs.readdirSync = function (listed, ...rest) {
    if (path.resolve(String(listed)) === dir) count += 1;
    return original.call(this, listed, ...rest);
  };
  try {
    fn();
  } finally {
    fs.readdirSync = original;
  }
  return count;
}

// Review round 2: one proof check lists the run files once (it listed them twice).
test('judgeTree and reusableStoryProof list the target run files once per check', (t) => {
  const { repo } = repoFixture(t);
  assert.equal(verify(repo).status, 0);
  assert.equal(listingsOf(path.join(repo, '.coding-flow', 'runs'), () => assert.equal(judgeTree(repo, '').proved, true)), 1);

  const { repo: target } = repoFixture(t);
  const entry = provedEntry(target, greenProof(target));
  assert.equal(listingsOf(path.join(target, '.coding-flow', 'runs'), () => assert.ok(reusableStoryProof(target, target, entry))), 1);
});
