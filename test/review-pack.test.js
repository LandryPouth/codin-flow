'use strict';

// `ai-flow review pack` (story 31-02): one bounded read for a fresh reviewer.
// Each test lays out a story in a throwaway git repository and asserts on what
// the command prints: the story's own text, the diff lines, the file names and
// the section labels — never the wording around them.

const { test } = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const CLI = path.join(ROOT, 'bin', 'ai-flow.js');
const STORY = 'epics/epic-01-auth/story-01-01-login';
const BRANCH = 'story-01-01-login';

function run(cwd, args) {
  try {
    const output = execFileSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return { code: 0, output };
  } catch (err) {
    return { code: err.status ?? 1, output: `${err.stdout || ''}${err.stderr || ''}` };
  }
}

function pack(repo, ...extra) {
  const result = run(repo, ['review', 'pack', STORY, ...extra]);
  assert.equal(result.code, 0, result.output);
  return result.output;
}

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function write(repo, rel, body) {
  const file = path.join(repo, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body);
}

function commitAll(repo, message) {
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', message);
}

// A repository on `main` with one commit, then the story branch.
function project(t, { branch = BRANCH } = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'coding-flow-pack-'));
  const repo = path.join(base, 'repo');
  fs.mkdirSync(repo);
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.email', 'test@example.com');
  git(repo, 'config', 'user.name', 'Test');
  git(repo, 'config', 'commit.gpgsign', 'false');
  write(repo, '.coding-flow/config.json', JSON.stringify({ storage: 'local' }));
  write(repo, '.gitignore', '.coding-flow/runs/\n');
  write(repo, '.gitattributes', 'skills/** linguist-generated=true\n');
  write(repo, 'README.md', '# app\n');
  write(repo, 'src/old-name.js', 'function keep() {\n  return 1;\n}\n\nfunction rename() {\n  return 2;\n}\n');
  commitAll(repo, 'base');
  if (branch) git(repo, 'checkout', '-q', '-b', branch);
  return repo;
}

const SPEC = `# Story 01-01 — Login

## User Value

NARRATIVE-USER-VALUE: people want to log in.

## Requirements

- REQ-SESSION: a login starts a signed session.

## Acceptance Criteria

- [x] Given a user, when they log in, then a session starts.
- [ ] Given a wrong password, then the login is refused.

## Edge Cases

- NARRATIVE-EDGE: an empty password.
`;

const PLAN = `# Plan

## Implementation Context

- Execution mode: STRICT.

## Decisions

- D1: sessions live in a signed cookie.

## Review findings

### Round 1 — FAIL (security)

- [x] P1 src/login.js:10 — CLOSED-ONE the password is logged — fix: drop the log line
- [~] P3 src/login.js:1 — CLOSED-TWO rename the module — declined: out of scope

### Round 2 — FAIL (tests)

- [ ] P1 src/login.js:22 — OPEN-ONE a wrong password still starts a session — fix: compare the hash first
  - evidence: OPEN-DETAIL the test logs in with "nope"
`;

function writeStory(repo, { spec = SPEC, plan = PLAN } = {}) {
  write(repo, 'epics/epic-01-auth/index.md', `# Epic 01\n\n## Stories\n\n1. [${BRANCH}](${BRANCH}/spec.md) *(STRICT)*\n`);
  write(repo, `${STORY}/spec.md`, spec);
  write(repo, `${STORY}/plan.md`, plan);
  write(repo, `${STORY}/tasks.md`, '# Tasks\n\n- [ ] do it\n');
}

test('the pack holds the contract, the risk, every round\'s findings, and no narrative section', (t) => {
  const repo = project(t);
  writeStory(repo);
  write(repo, 'src/login.js', 'function login() {\n  return true;\n}\n');
  commitAll(repo, 'story');

  const out = pack(repo);

  assert.match(out, /Risk: STRICT/);
  assert.match(out, /Given a wrong password, then the login is refused\./);
  assert.match(out, /REQ-SESSION/);
  assert.match(out, /D1: sessions live in a signed cookie\./);
  assert.doesNotMatch(out, /NARRATIVE-USER-VALUE|NARRATIVE-EDGE/);
  assert.match(out, /Round 1 — FAIL \(security\)/);
  assert.match(out, /Round 2 — FAIL \(tests\)/);
  assert.match(out, /- \[ \] P1 src\/login\.js:22 — OPEN-ONE a wrong password still starts a session — fix: compare the hash first/);
  assert.match(out, /OPEN-DETAIL the test logs in with "nope"/);
  assert.match(out, /- \[x\] P1 src\/login\.js:10 — CLOSED-ONE/);
  assert.match(out, /- \[~\] P3 src\/login\.js:1 — CLOSED-TWO/);
  assert.match(out, /\+function login\(\) \{/);
});

test('a closed finding is one line; an open one keeps its nested lines', (t) => {
  const repo = project(t);
  const long = 'word '.repeat(80).trim();
  writeStory(repo, {
    plan: `# Plan\n\n## Review findings\n\n### Round 1 — FAIL (x)\n\n- [x] P2 a.js:1 — CLOSED-LONG ${long}\n  - CLOSED-DETAIL hidden\n- [ ] P1 b.js:2 — OPEN-LONG ${long}\n  - OPEN-DETAIL shown\n`,
  });
  commitAll(repo, 'story');

  const out = pack(repo);
  const closed = out.split('\n').filter((line) => line.includes('CLOSED-LONG'));

  assert.equal(closed.length, 1);
  assert.ok(closed[0].length <= 170, closed[0]);
  assert.doesNotMatch(out, /CLOSED-DETAIL/);
  assert.ok(out.includes(`OPEN-LONG ${long}`));
  assert.match(out, /OPEN-DETAIL shown/);
});

test('merged-in base commits are not in the diff; generated files and lockfiles are left out and named', (t) => {
  const repo = project(t);
  writeStory(repo);
  write(repo, 'src/story.js', 'const STORY_LINE = 1;\n');
  write(repo, 'skills/flow-x/SKILL.md', 'GENERATED-BODY\n');
  write(repo, 'package-lock.json', '{"LOCK-BODY": true}\n');
  write(repo, 'app/yarn.lock', 'YARN-LOCK-BODY\n');
  commitAll(repo, 'story work');

  for (const name of ['base-a.js', 'base-b.js']) {
    git(repo, 'checkout', '-q', 'main');
    write(repo, `lib/${name}`, `BASE-ONLY-${name}\n`);
    commitAll(repo, `base adds ${name}`);
    git(repo, 'checkout', '-q', BRANCH);
    git(repo, 'merge', '-q', '--no-edit', '--no-ff', 'main');
  }
  write(repo, 'src/story.js', 'const STORY_LINE = 1;\nconst MORE = 2;\n');
  commitAll(repo, 'more story work');

  const out = pack(repo);

  assert.match(out, /\+const MORE = 2;/);
  assert.doesNotMatch(out, /lib\/base-|BASE-ONLY/);
  assert.doesNotMatch(out, /GENERATED-BODY|LOCK-BODY|YARN-LOCK-BODY/);
  assert.match(out, /Left out, generated: skills\/flow-x\/SKILL\.md/);
  assert.match(out, /Left out, lockfiles: .*package-lock\.json/);
  assert.match(out, /Left out, lockfiles: .*app\/yarn\.lock/);
  assert.match(out, new RegExp(`Left out, the story's own files .*${STORY}/plan\\.md`));
});

test('a diff over the budget stays within it: the largest files are cut to their hunk headers, and --file prints one whole', (t) => {
  const repo = project(t);
  writeStory(repo);
  const big = (tag, n) => Array.from({ length: n }, (_, i) => `const ${tag}_${i} = "${'x'.repeat(60)}";`).join('\n') + '\n';
  // Two hunks far apart in the large file, so it has two hunk headers.
  write(repo, 'src/big.js', `function first() {}\n${big('A', 400)}function second() {}\n`);
  write(repo, 'src/medium.js', big('B', 120));
  write(repo, 'src/small.js', 'const SMALL_WHOLE = 1;\n');
  commitAll(repo, 'story');
  fs.writeFileSync(path.join(repo, 'src/big.js'), fs.readFileSync(path.join(repo, 'src/big.js'), 'utf8').replace('function first() {}', 'function first() { return 1; }').replace('function second() {}', 'function second() { return 2; }'));
  commitAll(repo, 'touch both ends');

  const whole = pack(repo, '--budget', '1000000');
  const bigHunks = whole.split('\n').filter((line) => line.startsWith('@@'));
  assert.ok(whole.length > 12000, `uncut pack is ${whole.length}`);

  const out = pack(repo, '--budget', '12000');

  assert.ok(out.length <= 12000, `pack is ${out.length} characters`);
  assert.match(out, /Cut to fit the 12000-character budget/);
  assert.match(out, /\+const SMALL_WHOLE = 1;/, 'the small file stays whole');
  assert.doesNotMatch(out, /A_399/, 'the largest file is cut');
  assert.match(out, new RegExp(`ai-flow review pack ${STORY} --file src/big\\.js`));
  assert.match(out, /diff --git a\/src\/big\.js b\/src\/big\.js/);
  for (const header of bigHunks.filter((line) => /^@@ .*@@/.test(line))) {
    assert.ok(out.includes(header), `hunk header kept: ${header}`);
  }

  const file = run(repo, ['review', 'pack', STORY, '--file', 'src/big.js']);
  assert.equal(file.code, 0, file.output);
  assert.match(file.output, /\+const A_399 = /);
  assert.match(file.output, /\+function second\(\) \{ return 2; \}/);
  assert.doesNotMatch(file.output, /medium\.js|SMALL_WHOLE/);
});

test('the contract and the findings are never cut, even over the budget', (t) => {
  const repo = project(t);
  writeStory(repo);
  write(repo, 'src/login.js', 'function login() {}\n');
  commitAll(repo, 'story');

  const out = pack(repo, '--budget', '300');

  assert.match(out, /Over the 300-character budget/);
  assert.match(out, /OPEN-ONE a wrong password/);
  assert.match(out, /REQ-SESSION/);
  assert.match(out, /Given a wrong password/);
});

test('--blind prints no earlier finding; --findings-only prints only the findings', (t) => {
  const repo = project(t);
  writeStory(repo);
  write(repo, 'src/login.js', 'function login() {}\n');
  commitAll(repo, 'story');

  const blind = pack(repo, '--blind');
  assert.doesNotMatch(blind, /OPEN-ONE|CLOSED-ONE|CLOSED-TWO|Round \d/);
  assert.match(blind, /--findings-only/);
  assert.match(blind, /REQ-SESSION/);
  assert.match(blind, /\+function login/);

  const only = pack(repo, '--findings-only');
  assert.match(only, /OPEN-ONE/);
  assert.match(only, /CLOSED-ONE/);
  assert.doesNotMatch(only, /REQ-SESSION|Given a wrong password|D1:|diff --git|Changed functions/);

  const both = run(repo, ['review', 'pack', STORY, '--blind', '--findings-only']);
  assert.notEqual(both.code, 0);
});

test('a JavaScript file lists its changed functions; another language lists hunk headers only, and says so', (t) => {
  const repo = project(t, { branch: null });
  write(repo, 'src/auth.js', [
    'function untouched() {', '  return 0;', '}', '',
    'function login(user) {', '  return user;', '}', '',
    'class Session {', '  start() {', '    return 1;', '  }', '}', '',
  ].join('\n'));
  write(repo, 'tools/report.py', 'def untouched():\n    return 0\n\n\ndef render(rows):\n    return rows\n');
  commitAll(repo, 'the files exist on the base');
  git(repo, 'checkout', '-q', '-b', BRANCH);
  writeStory(repo);
  write(repo, 'src/auth.js', [
    'function untouched() {', '  return 0;', '}', '',
    'function login(user) {', '  return user && user.ok;', '}', '',
    'const logout = (session) => {', '  session.end();', '};', '',
    'class Session {', '  start() {', '    return 2;', '  }', '}', '',
  ].join('\n'));
  write(repo, 'tools/report.py', 'def untouched():\n    return 0\n\n\ndef render(rows):\n    return sorted(rows)\n');
  commitAll(repo, 'story');

  const out = pack(repo);
  const jsLine = out.split('\n').find((line) => line.startsWith('  src/auth.js:'));
  const pyLine = out.split('\n').find((line) => line.startsWith('  tools/report.py'));

  assert.ok(jsLine, out);
  for (const name of ['login', 'logout', 'Session']) assert.match(jsLine, new RegExp(`\\b${name}\\b`), jsLine);
  assert.doesNotMatch(jsLine, /untouched/);
  assert.ok(pyLine, out);
  assert.match(pyLine, /hunk headers only/);
  assert.match(pyLine, /def render\(rows\):/);
});

test('a function inserted after an untouched one, and an edit to module.exports, do not list the untouched function', (t) => {
  const repo = project(t, { branch: null });
  const first = ['function first() {', '  return 0;', '}', ''];
  const untouched = ['function untouched() {', '  return 1;', '}', ''];
  write(repo, 'src/api.js', [...first, ...untouched, 'module.exports = { first, untouched };', ''].join('\n'));
  commitAll(repo, 'the file exists on the base');
  git(repo, 'checkout', '-q', '-b', BRANCH);
  writeStory(repo);
  write(repo, 'src/api.js', [
    ...first, ...untouched,
    'function added() {', '  return functionLines(2);', '}', '',
    // The single-line exports become an object over several indented lines.
    'module.exports = {', '  first,', '  untouched,', '  added,', '};', '',
  ].join('\n'));
  commitAll(repo, 'story');

  const out = pack(repo);
  const jsLine = out.split('\n').find((line) => line.startsWith('  src/api.js:'));

  assert.ok(jsLine, out);
  assert.match(jsLine, /\badded\b/);
  assert.doesNotMatch(jsLine, /\buntouched\b|\bfirst\b|\bLines\b/);
});

test('a JSDoc edit and an edit inside an IIFE do not list the function before them', (t) => {
  const repo = project(t, { branch: null });
  const file = (doc, arg) => [
    'function a() {', '  return 1;', '}', '',
    '/**', ` * ${doc}`, ' */', 'function b() {', '  return 2;', '}', '',
    '(function () {', `  run(${arg});`, '})();', '',
  ].join('\n');
  write(repo, 'src/x.js', file('B does b.', 0));
  commitAll(repo, 'the file exists on the base');
  git(repo, 'checkout', '-q', '-b', BRANCH);
  writeStory(repo);
  write(repo, 'src/x.js', file('B does b, documented better.', 1));
  commitAll(repo, 'story');

  const out = pack(repo);
  const jsLine = out.split('\n').find((line) => line.startsWith('  src/x.js'));

  assert.ok(jsLine, out);
  assert.doesNotMatch(jsLine, /^ {2}src\/x\.js: /, jsLine);
  assert.match(jsLine, /no function named/);
});

test('a line deleted inside a function names that function, read on the base side', (t) => {
  const repo = project(t, { branch: null });
  write(repo, 'src/y.js', ['function keep() {', '  return 1;', '}', '', 'function trim() {', '  log();', '  return 2;', '}', ''].join('\n'));
  commitAll(repo, 'the file exists on the base');
  git(repo, 'checkout', '-q', '-b', BRANCH);
  writeStory(repo);
  write(repo, 'src/y.js', ['function keep() {', '  return 1;', '}', '', 'function trim() {', '  return 2;', '}', ''].join('\n'));
  commitAll(repo, 'story');

  const jsLine = pack(repo).split('\n').find((line) => line.startsWith('  src/y.js'));

  assert.equal(jsLine, '  src/y.js: trim');
});

test('a TypeScript return-typed arrow, typed const and generic function each name themselves when their body changes', (t) => {
  const repo = project(t, { branch: null });
  const file = (n) => [
    'export const shout = (user: User): string => {', `  return user.name + ${n};`, '};', '',
    'export const get = async (req: Request): Promise<Response> => {', `  return fetch(req, ${n});`, '};', '',
    'const handler: Handler = async (event) => {', `  return event.id + ${n};`, '};', '',
    'function id<T>(x: T): T {', `  return x || ${n};`, '}', '',
    'export async function load<T extends Array<U>>(key: string): Promise<T> {', `  return read(key, ${n});`, '}', '',
  ].join('\n');
  write(repo, 'src/types.ts', file(0));
  commitAll(repo, 'the file exists on the base');
  git(repo, 'checkout', '-q', '-b', BRANCH);
  writeStory(repo);
  write(repo, 'src/types.ts', file(1));
  commitAll(repo, 'story');

  const jsLine = pack(repo).split('\n').find((line) => line.startsWith('  src/types.ts'));

  assert.equal(jsLine, '  src/types.ts: shout, get, handler, id, load');
});

test('a long line that declares nothing is read quickly', () => {
  const { jsNamesIn } = require('../bin/lib/review-pack');
  const line = `${'const a: B<C> '.repeat(2000)}${'('.repeat(5000)}`;
  const started = Date.now();
  assert.deepEqual(jsNamesIn(line), []);
  assert.ok(Date.now() - started < 1000);
});

test('a binary file is named with its size and never printed; a rename is printed as a rename with its edits', (t) => {
  const repo = project(t);
  writeStory(repo);
  const bytes = Buffer.from([0, 1, 2, 3, 0, 255, 254, 0, 9, 9]);
  write(repo, 'assets/logo.bin', bytes);
  git(repo, 'mv', 'src/old-name.js', 'src/new-name.js');
  const renamed = fs.readFileSync(path.join(repo, 'src/new-name.js'), 'utf8').replace('return 2;', 'return 3;');
  write(repo, 'src/new-name.js', renamed);
  commitAll(repo, 'story');

  const out = pack(repo);

  assert.match(out, /Binary, not printed: assets\/logo\.bin \(10 bytes\)/);
  assert.doesNotMatch(out, /diff --git a\/assets\/logo\.bin/);
  assert.match(out, /rename from src\/old-name\.js/);
  assert.match(out, /rename to src\/new-name\.js/);
  assert.match(out, /\+  return 3;/);

  const byOld = run(repo, ['review', 'pack', STORY, '--file', 'src/old-name.js']);
  assert.equal(byOld.code, 0, byOld.output);
  assert.match(byOld.output, /rename to src\/new-name\.js/);
});

test('with no start commit recorded the merge base is used and the pack says so; a recorded fork point is named', (t) => {
  const repo = project(t);
  writeStory(repo);
  write(repo, 'src/login.js', 'function login() {}\n');
  commitAll(repo, 'story');

  assert.match(pack(repo), /Start commit: [0-9a-f]{12} — no start commit recorded for this branch: the merge base with main is used/);

  git(repo, 'config', `branch.${BRANCH}.codingFlowBase`, 'main');
  assert.match(pack(repo), /Start commit: [0-9a-f]{12} \(merge base with main, the fork point recorded for this branch\)/);
});

test('on another branch the pack prints no diff rather than that branch\'s changes', (t) => {
  const repo = project(t, { branch: 'feature-other' });
  writeStory(repo);
  write(repo, 'src/other.js', 'OTHER_BRANCH_LINE\n');
  commitAll(repo, 'other work');

  const out = pack(repo);

  assert.match(out, /not the story's branch/);
  assert.doesNotMatch(out, /OTHER_BRANCH_LINE/);
  assert.match(out, /REQ-SESSION/);
  const file = run(repo, ['review', 'pack', STORY, '--file', 'src/other.js']);
  assert.notEqual(file.code, 0);
});

test('--file on a path outside the story diff is refused', (t) => {
  const repo = project(t);
  writeStory(repo);
  write(repo, 'src/login.js', 'function login() {}\n');
  commitAll(repo, 'story');

  const result = run(repo, ['review', 'pack', STORY, '--file', 'README.md']);

  assert.notEqual(result.code, 0);
  assert.match(result.output, /README\.md/);
});

test('flow-review starts from the blind pack, and the epic-run reviewer brief says the same', () => {
  for (const dir of ['templates/.claude/skills', 'skills']) {
    const review = fs.readFileSync(path.join(ROOT, dir, 'flow-review', 'SKILL.md'), 'utf8');
    assert.match(review, /ai-flow review pack <story-dir> --blind/, dir);
    assert.match(review, /--findings-only/, dir);
  }
  const run = fs.readFileSync(path.join(ROOT, 'docs', 'plans', 'autonomous-run.md'), 'utf8');
  assert.match(run, /ai-flow review pack <story-dir> --blind/);
});
