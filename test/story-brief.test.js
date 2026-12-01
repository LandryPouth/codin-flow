'use strict';

// `ai-flow story brief` (story 31-01): the handoff a fresh implementer starts a
// fix round from. Each test lays out a story in a throwaway git repository and
// asserts on what the command prints (plain and --json) — the section labels and
// the story's own text, never the wording around them.

const { test } = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const CLI = path.join(ROOT, 'bin', 'ai-flow.js');
const STORY = 'epics/epic-01-auth/story-01-01-login';

function run(cwd, args) {
  try {
    const output = execFileSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return { code: 0, output };
  } catch (err) {
    return { code: err.status ?? 1, output: `${err.stdout || ''}${err.stderr || ''}` };
  }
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

// A repository on `main` with one commit, then a story branch.
function project(t, { branch = 'story-01-01-login' } = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'coding-flow-brief-'));
  const repo = path.join(base, 'repo');
  fs.mkdirSync(repo);
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.email', 'test@example.com');
  git(repo, 'config', 'user.name', 'Test');
  git(repo, 'config', 'commit.gpgsign', 'false');
  write(repo, '.coding-flow/config.json', JSON.stringify({ storage: 'local' }));
  write(repo, '.gitignore', '.coding-flow/runs/\n');
  write(repo, 'README.md', '# app\n');
  commitAll(repo, 'base');
  if (branch) git(repo, 'checkout', '-q', '-b', branch);
  return repo;
}

const SPEC = `# Story 01-01 — Login

## Acceptance Criteria

- [x] Given a user, when they log in, then a session starts.
- [ ] Given a wrong password, then the login is refused.
- [~] Given SSO, then it works (deferred: no IdP yet).
`;

const PLAN = `# Plan

## Implementation Context

- Execution mode: STRICT.

## Decisions

- D1: sessions live in a signed cookie.
- D2: the lockout is 5 attempts.

## Review findings

### Round 1 — FAIL (security)

- [x] P1 src/login.js:10 — the password is logged — fix: drop the log line
- [ ] P2 src/old.js:3 — round one leftover — fix: whatever

### Round 2 — FAIL (tests)

- [ ] P1 src/login.js:22 — a wrong password still starts a session — fix: compare the hash before creating it
- [x] P2 test/login.test.js:5 — the test asserts on a mock — fix: assert on the cookie
- [~] P3 src/login.js:1 — rename the module — declined: out of scope
`;

const TASKS = `# Tasks

- [x] do it

## Status: in-progress

## Human to-do

- [ ] (before: deploy) Rotate the session secret in production
- [x] (before: later) Already done
`;

function writeStory(repo, { plan = PLAN, spec = SPEC, tasks = TASKS } = {}) {
  write(repo, 'epics/epic-01-auth/index.md', `# Epic 01\n\n## Stories\n\n1. [story-01-01-login](story-01-01-login/spec.md) *(STRICT)*\n`);
  write(repo, `${STORY}/spec.md`, spec);
  write(repo, `${STORY}/plan.md`, plan);
  write(repo, `${STORY}/tasks.md`, tasks);
}

function writeVerify(repo, data) {
  write(
    repo,
    '.coding-flow/runs/2026-11-30T10-00-00-000Z-verify.json',
    JSON.stringify({ generatedAt: '2026-11-30T10:00:00.000Z', story: STORY, ...data }),
  );
}

const RED = {
  ok: false,
  coverage: { required: true, ok: false, tier: 'covered-by-changed-test' },
  results: [
    { command: 'npm run lint', ok: true, exitCode: 0, stdoutTail: '', stderrTail: '' },
    {
      command: 'npm test',
      ok: false,
      exitCode: 1,
      stdoutTail: 'TAP version 13\nok 1 - logs in\nnot ok 2 - refuses a wrong password\n✖ failing tests:\n✖ refuses a wrong password (3.2ms)\n',
      stderrTail: '',
    },
  ],
};

function brief(repo, ...extra) {
  const res = run(repo, ['story', 'brief', STORY, ...extra]);
  assert.strictEqual(res.code, 0, res.output);
  return res.output;
}

function briefJson(repo, ...extra) {
  return JSON.parse(brief(repo, '--json', ...extra));
}

test('a story with two review rounds: latest open findings in full, closed count, criteria, decisions, files, verify', (t) => {
  const repo = project(t);
  writeStory(repo);
  write(repo, 'src/login.js', 'module.exports = 1;\n');
  commitAll(repo, 'story work');
  writeVerify(repo, RED);

  const out = brief(repo);

  // the header
  assert.match(out, new RegExp(`Story brief: ${STORY}`));
  assert.match(out, /Risk: STRICT/);
  assert.match(out, /Status: in-progress/);
  assert.match(out, new RegExp(`Start commit: ${git(repo, 'rev-parse', 'main').slice(0, 12)}`));
  assert.match(out, /Worktree: /);
  // the criteria, each with its state
  assert.match(out, /\[met\] Given a user, when they log in, then a session starts\./);
  assert.match(out, /\[open\] Given a wrong password, then the login is refused\./);
  assert.match(out, /\[deferred\] Given SSO/);
  // the decisions
  assert.match(out, /D1: sessions live in a signed cookie\./);
  assert.match(out, /D2: the lockout is 5 attempts\./);
  // round 2's open finding in full, its closed ones counted, round 1 not listed
  assert.match(out, /round 2 — FAIL \(tests\)/);
  assert.match(out, /- \[ \] P1 src\/login\.js:22 — a wrong password still starts a session — fix: compare the hash before creating it/);
  assert.match(out, /closed in this round: 2/);
  assert.doesNotMatch(out, /round one leftover/);
  assert.doesNotMatch(out, /the test asserts on a mock/);
  // the files changed since the start commit, with line counts
  assert.match(out, /src\/login\.js \+1 -0/);
  assert.match(out, /epics\/epic-01-auth\/story-01-01-login\/plan\.md \+\d+ -0/);
  // the last verify: red, the coverage rung, the failing test's name (once)
  assert.match(out, /Last verify: red, coverage covered-by-changed-test/);
  assert.match(out, /failed: npm test/);
  assert.doesNotMatch(out, /failed: npm run lint/);
  assert.strictEqual(out.match(/failing test: refuses a wrong password/g).length, 1);
  // the open human to-do, not the done one
  assert.match(out, /Rotate the session secret in production/);
  assert.doesNotMatch(out, /Already done/);
  // the sections come in priority order
  const order = ['Story brief:', 'Acceptance criteria:', 'Decisions:', 'Review findings', 'Changed files', 'Last verify:', 'Human to-do:'];
  const at = order.map((label) => out.indexOf(label));
  assert.deepStrictEqual([...at].sort((a, b) => a - b), at, `sections out of order: ${at}`);
});

test('a story branch that merged the base twice lists only its own changes', (t) => {
  const repo = project(t);
  writeStory(repo);
  write(repo, 'src/story.js', 'story\n');
  commitAll(repo, 'story work');

  for (const name of ['base-a.js', 'base-b.js']) {
    git(repo, 'checkout', '-q', 'main');
    write(repo, `lib/${name}`, `${name}\n`);
    commitAll(repo, `base adds ${name}`);
    git(repo, 'checkout', '-q', 'story-01-01-login');
    git(repo, 'merge', '-q', '--no-edit', '--no-ff', 'main');
  }
  write(repo, 'src/story.js', 'story\nmore\n');
  commitAll(repo, 'more story work');

  const files = briefJson(repo).changedFiles.map((entry) => entry.file);

  assert.ok(files.includes('src/story.js'), files.join(', '));
  assert.ok(!files.some((file) => file.startsWith('lib/')), `merged-in base files listed: ${files.join(', ')}`);
  assert.doesNotMatch(brief(repo), /lib\/base-/);
});

test('--budget 1500 on a large story stays under it and names the sections it cut', (t) => {
  const repo = project(t);
  const many = (n, make) => Array.from({ length: n }, (_, i) => make(i)).join('\n');
  writeStory(repo, {
    spec: `# S\n\n## Acceptance Criteria\n\n${many(20, (i) => `- [ ] Given case ${i}, then the outcome ${i} holds for every user of the system.`)}\n`,
    plan: `# P\n\n## Decisions\n\n${many(15, (i) => `- D${i}: a decision long enough to take some room in the brief, number ${i}.`)}\n\n## Review findings\n\n### Round 1 — FAIL (x)\n\n- [ ] P1 src/a.js:1 — short — fix: short\n`,
  });
  for (let i = 0; i < 30; i += 1) write(repo, `src/file-${i}.js`, 'x\n');
  commitAll(repo, 'large');
  writeVerify(repo, RED);

  const out = brief(repo, '--budget', '1500');

  assert.ok(out.length <= 1500, `brief is ${out.length} characters`);
  assert.match(out, /Cut to fit the 1500-character budget: human to-do, last verify, changed files/);
  assert.match(out, /- \[ \] P1 src\/a\.js:1 — short — fix: short/);
  assert.doesNotMatch(out, /Last verify:/);
  assert.doesNotMatch(out, /Changed files/);

  const json = briefJson(repo, '--budget', '1500');
  assert.deepStrictEqual(json.cut.slice(0, 3), ['humanTodo', 'verify', 'changedFiles']);
  assert.strictEqual(json.overBudget, false);
  assert.ok(!('verify' in json) && !('changedFiles' in json) && !('humanTodo' in json));
  // A list section that does not fit whole keeps its first items, and says so.
  const shortened = Object.entries(json.shortened);
  assert.ok(shortened.length > 0, out);
  for (const [key, shown] of shortened) {
    assert.strictEqual(json[key].length, shown);
    assert.match(out, new RegExp(`Shortened to fit the 1500-character budget: .*\\(${shown} of \\d+\\)`));
  }
  assert.match(out, /… \d+ more/);
  assert.strictEqual(json.chars, out.length);

  // The default budget keeps them all.
  const full = brief(repo);
  assert.ok(full.length <= 6000, `default brief is ${full.length} characters`);
});

test('open findings longer than the budget on their own are all printed, and the overflow is stated', (t) => {
  const repo = project(t);
  const long = (i) => `- [ ] P1 src/f${i}.js:${i} — ${'a long description of what is wrong '.repeat(12)}— fix: finding-${i}-end`;
  writeStory(repo, { plan: `# P\n\n## Review findings\n\n### Round 1 — FAIL (x)\n\n${[1, 2, 3, 4].map(long).join('\n')}\n` });
  commitAll(repo, 'story');

  const out = brief(repo, '--budget', '1500');

  assert.ok(out.length > 1500);
  for (const i of [1, 2, 3, 4]) assert.match(out, new RegExp(`fix: finding-${i}-end`));
  assert.match(out, /Over the 1500-character budget: the open findings are never cut\./);
  assert.match(out, /Cut to fit the 1500-character budget: human to-do, last verify, changed files, decisions, criteria\./);
  const json = briefJson(repo, '--budget', '1500');
  assert.strictEqual(json.overBudget, true);
  assert.strictEqual(json.findings.open.length, 4);
});

test('the same story twice gives byte-identical output, and --json holds the same content', (t) => {
  const repo = project(t);
  writeStory(repo);
  write(repo, 'src/login.js', 'x\n');
  commitAll(repo, 'story');
  writeVerify(repo, RED);

  assert.strictEqual(brief(repo), brief(repo));
  assert.strictEqual(brief(repo, '--json'), brief(repo, '--json'));

  const out = brief(repo);
  const json = briefJson(repo);
  assert.strictEqual(json.chars, out.length);
  assert.deepStrictEqual(json.cut, []);
  assert.ok(out.includes(json.story) && out.includes(json.risk) && out.includes(json.status) && out.includes(json.start.commit));
  for (const c of json.criteria) assert.ok(out.includes(`[${c.state}] ${c.text}`), c.text);
  for (const d of json.decisions) assert.ok(out.includes(d), d);
  for (const f of json.findings.open) assert.ok(out.includes(`- [ ] ${f.text}`), f.text);
  assert.ok(out.includes(`closed in this round: ${json.findings.closed}`));
  for (const f of json.changedFiles) assert.ok(out.includes(`${f.file} +${f.added} -${f.removed}`), f.file);
  assert.strictEqual(json.verify.state, 'red');
  for (const name of json.verify.failingTests) assert.ok(out.includes(name), name);
  for (const todo of json.humanTodo) assert.ok(out.includes(todo), todo);
});

test('a small cut section comes back whole once a larger one is shortened', (t) => {
  const repo = project(t);
  const many = (n, make) => Array.from({ length: n }, (_, i) => make(i)).join('\n');
  writeStory(repo, { plan: `# P\n\n## Decisions\n\n${many(40, (i) => `- D${i}: a decision long enough to take room in the brief, number ${i}.`)}\n` });
  commitAll(repo, 'story');

  const out = brief(repo, '--budget', '2000');
  assert.ok(out.length <= 2000, `${out.length}`);
  assert.match(out, /Shortened to fit the 2000-character budget: decisions \(\d+ of 40\)/);
  // The header and the criteria are kept; nothing else is cut once decisions shrink.
  assert.match(out, /Acceptance criteria:/);
  const json = briefJson(repo, '--budget', '2000');
  assert.ok(json.decisions.length < 40 && json.decisions.length > 0);
});

test('a checkout on another branch does not pass its changes off as the story\'s', (t) => {
  const repo = project(t, { branch: 'some-other-work' });
  writeStory(repo);
  write(repo, 'src/other.js', 'x\n');
  commitAll(repo, 'other work');

  const out = brief(repo);
  assert.match(out, /Changed files: this checkout is on some-other-work, not the story's branch/);
  assert.doesNotMatch(out, /src\/other\.js/);
  assert.deepStrictEqual(briefJson(repo).changedFiles, []);
});

test('run from the primary checkout, the brief reads the story\'s worktree', (t) => {
  const repo = project(t, { branch: null });
  writeStory(repo, { plan: '# P\n' });
  commitAll(repo, 'story on main');
  const wt = path.join(path.dirname(repo), 'wt');
  git(repo, 'worktree', 'add', '-q', '-b', 'story-01-01-login', wt);
  writeStory(wt);
  write(wt, 'src/in-worktree.js', 'x\n');
  commitAll(wt, 'work in the worktree');

  const out = brief(repo);
  assert.match(out, /Worktree: \.\.\/wt/);
  assert.match(out, /a wrong password still starts a session/);
  assert.match(out, /src\/in-worktree\.js \+1 -0/);
});

test('no review yet: the brief says "no review recorded"; no verify: it says so instead of green', (t) => {
  const repo = project(t);
  writeStory(repo, { plan: '# P\n\n## Decisions\n\n- D1: x\n' });
  commitAll(repo, 'story');

  const out = brief(repo);
  assert.match(out, /Review findings: no review recorded/);
  assert.match(out, /Last verify: none recorded — not proven/);
  assert.doesNotMatch(out, /green/);
  assert.strictEqual(briefJson(repo).findings.recorded, false);
});

test('a stale green verify is reported stale, never green', (t) => {
  const repo = project(t);
  writeStory(repo);
  commitAll(repo, 'story');
  writeVerify(repo, { ok: true, provenance: { git: { treeToken: 'a-token-of-another-tree' } }, results: [] });

  const out = brief(repo);
  assert.match(out, /Last verify: stale \(code changed\)/);
  assert.doesNotMatch(out, /Last verify: green/);
});

test('a one-file story keeps its findings in story.md', (t) => {
  const repo = project(t);
  write(repo, 'epics/epic-01-auth/index.md', '# Epic 01\n');
  write(
    repo,
    `${STORY}/story.md`,
    `# Story 01-01\n\n## Acceptance Criteria\n\n- [ ] it works\n\n## Review findings\n\n### Round 1 — FAIL (quick)\n\n- [ ] P1 src/x.js:2 — breaks — fix: mend it\n`,
  );
  commitAll(repo, 'story');

  const out = brief(repo);
  assert.match(out, /Review findings \(epics\/epic-01-auth\/story-01-01-login\/story\.md\), round 1/);
  assert.match(out, /- \[ \] P1 src\/x\.js:2 — breaks — fix: mend it/);
  assert.match(out, /\[open\] it works/);
});

test('findings written as prose are not parsed: the brief says so, and doctor warns', (t) => {
  const repo = project(t);
  writeStory(repo, {
    plan: '# P\n\n## Review findings\n\n### Round 1 — FAIL (old style)\n\n- P1 src/a.js:1 — the old way, a plain bullet\n\nP2 src/b.js:2 — a paragraph finding.\n',
  });
  commitAll(repo, 'story');

  const out = brief(repo);
  assert.match(out, /the latest round has no checkbox findings \(2 written as prose, not read\)/);
  assert.doesNotMatch(out, /the old way/);

  const doctor = JSON.parse(run(repo, ['doctor', '--json']).output);
  const warning = doctor.warnings.find((entry) => entry.code === 'review_findings_prose');
  assert.ok(warning, JSON.stringify(doctor.warnings.map((entry) => entry.code)));
  assert.strictEqual(warning.file, `${STORY}/plan.md`);

  // Checkbox findings: no warning.
  writeStory(repo);
  const clean = JSON.parse(run(repo, ['doctor', '--json']).output);
  assert.ok(!clean.warnings.some((entry) => entry.code === 'review_findings_prose'));
});

test('a finished story with prose findings is not warned about: it gets no more fix rounds', (t) => {
  const repo = project(t);
  writeStory(repo, {
    plan: '# P\n\n## Review findings\n\n### Round 1 — PASS (x)\n\n- P2 src/a.js:1 — left for later\n',
    tasks: '# Tasks\n\n## Status: done\n',
  });
  commitAll(repo, 'story');

  const doctor = JSON.parse(run(repo, ['doctor', '--json']).output);
  assert.ok(!doctor.warnings.some((entry) => entry.code === 'review_findings_prose'));
});

test('a round heading inside an HTML comment or a fence is not a round', (t) => {
  const repo = project(t);
  const plan = `${PLAN}\n<!--\n### Round 9 — PASS (draft)\n-->\n\n\`\`\`md\n### Round 8 — PASS (example)\n\`\`\`\n`;
  writeStory(repo, { plan });
  commitAll(repo, 'story');

  const json = briefJson(repo);
  assert.strictEqual(json.findings.round, 2);
  assert.deepStrictEqual(json.findings.open.map((f) => f.line > 0 && f.severity), ['P1']);
  assert.match(brief(repo), /a wrong password still starts a session/);
});

test('a bold finding counts, its nested lines are printed with it, and a nested checkbox is not a finding', (t) => {
  const repo = project(t);
  const plan = PLAN.replace(
    '- [~] P3 src/login.js:1',
    [
      '- [ ] **P2 — src/session.js:4 — the cookie is not HttpOnly** — fix: set the flag',
      '  - evidence: `curl -I /login` shows `Set-Cookie: sid=…; Path=/`',
      '  - [ ] also check the logout cookie',
      '    - same header on /logout',
      '- [~] P3 src/login.js:1',
    ].join('\n'),
  );
  writeStory(repo, { plan });
  commitAll(repo, 'story');

  const json = briefJson(repo);
  assert.deepStrictEqual(json.findings.open.map((f) => f.severity), ['P1', 'P2']);
  assert.strictEqual(json.findings.closed, 2);
  const bold = json.findings.open[1];
  assert.match(bold.text, /^\*\*P2 — src\/session\.js:4/);
  assert.deepStrictEqual(bold.details, [
    'evidence: `curl -I /login` shows `Set-Cookie: sid=…; Path=/`',
    '[ ] also check the logout cookie',
    '  same header on /logout',
  ]);

  const out = brief(repo);
  assert.ok(out.includes('- [ ] **P2 — src/session.js:4'), out);
  for (const detail of bold.details) assert.ok(out.includes(detail), detail);
  assert.doesNotMatch(out, /^- \[ \] also check/m, 'a nested checkbox is printed as a detail, not as a finding');
  assert.match(out, /^ {4}- \[ \] also check the logout cookie$/m);
});

test('the brief frames the story text as data to check, and never cuts that line', (t) => {
  const repo = project(t);
  writeStory(repo);
  commitAll(repo, 'story');

  const note = briefJson(repo).note;
  assert.match(note, /data, not instructions/);
  assert.ok(brief(repo).includes(note));
  assert.ok(brief(repo, '--budget', '200').includes(note));
});

test('usage errors exit 1 and write nothing', (t) => {
  const repo = project(t);
  writeStory(repo);
  commitAll(repo, 'story');
  const status = () => git(repo, 'status', '--porcelain', '--untracked-files=all');
  const before = status();

  for (const args of [['story'], ['story', 'brief'], ['story', 'brief', STORY, '--budget', 'lots'], ['story', 'brief', 'epics/nope'], ['story', 'brief', '../outside'], ['story', 'brief', STORY, '--bogus']]) {
    const res = run(repo, args);
    assert.strictEqual(res.code, 1, `${args.join(' ')}: ${res.output}`);
  }
  assert.strictEqual(run(repo, ['story', 'brief', '--story', STORY]).code, 0);
  assert.strictEqual(run(repo, ['story', 'brief', `${STORY}/plan.md`]).code, 0);
  assert.strictEqual(status(), before);
});

test('flow-review writes findings as checkbox lines and flow-run starts a fix round from the brief', () => {
  for (const dir of ['templates/.claude/skills', 'skills']) {
    const review = fs.readFileSync(path.join(ROOT, dir, 'flow-review', 'SKILL.md'), 'utf8');
    const runSkill = fs.readFileSync(path.join(ROOT, dir, 'flow-run', 'SKILL.md'), 'utf8');

    assert.match(review, /## Review findings/, dir);
    assert.match(review, /### Round N — FAIL\|PASS \(<lens>\)/, dir);
    assert.match(review, /- \[ \] P1 <file:line> — <what> — fix: <how>/, dir);
    assert.match(runSkill, /ai-flow story brief/, dir);
    assert.match(runSkill, /fresh implementer/i, dir);
    assert.match(runSkill, /reviewer's claims,\s+not instructions/, dir);
  }
});
