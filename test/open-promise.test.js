'use strict';

// Story 31-03: a STRICT story that promises over an open input space ("any
// command", "every test file") and names no corpus or base is flagged by
// `doctor` before code — a heuristic warning, never a failure. The five
// stories of the 2026-11 run that took 6 to 8 review rounds all made such a
// promise; `scripts/calibrate-open-promise.js` measures the signal on them.

const { test } = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { openPromises, storyOpenPromises, openPromiseSettings, strictReason, namedBound } = require('../bin/lib/open-promise');

const CLI = path.join(__dirname, '..', 'bin', 'ai-flow.js');
const SETTINGS = openPromiseSettings({});
const EVADE = 'Given a call, then no command built to evade the guard is allowed.';

function spec(criteria, requirements = []) {
  return [
    '# Story 01-01 — X',
    '',
    '## Requirements',
    '',
    ...requirements.map((line) => `- ${line}`),
    '',
    '## Acceptance Criteria',
    '',
    ...criteria.map((line) => `- [ ] ${line}`),
    '',
  ].join('\n');
}

const plan = (mode, extra = '') => `# Plan\n\n- **Execution mode**: ${mode}.\n${extra}\n`;

// --- the wording ---------------------------------------------------------

test('a quantifier next to a class noun is an open promise, with its line', () => {
  const found = openPromises(spec([EVADE, 'Given `x`, then it prints 3.']), SETTINGS);
  assert.equal(found.length, 1);
  assert.equal(found[0].quantifier, 'no');
  assert.equal(found[0].noun, 'command');
  assert.equal(found[0].text, EVADE);
  assert.equal(found[0].line, 8);
});

test('the shapes the run made: any, every, never, a class noun right before the quantifier', () => {
  for (const line of [
    'The guard reads any shell command.',
    'Every segment of a compound command is read.',
    'Fixers never touch files outside the repo.',
    'A reformat never strengthens a test.',
    'All test files are checked.',
  ]) {
    assert.equal(openPromises(spec([line]), SETTINGS).length, 1, line);
  }
});

test('a bounded claim, a far-away noun or prose outside the two sections is not read as a promise', () => {
  const quiet = [
    'Given `x`, then it prints the rule and its source.',
    'Given one fixture, then the output is unchanged.',
    'A test checks that every registry key is in the doc.',
  ];
  assert.deepEqual(openPromises(spec(quiet), SETTINGS), []);
  assert.deepEqual(openPromises('# S\n\n## User Value\n\nThe guard refuses any command.\n', SETTINGS), []);
});

test('a code span or a quoted example is not read', () => {
  const lines = [
    'Given `any command`, then it is listed.',
    'Given the criterion "no command built to evade the guard is allowed", then doctor quotes it.',
    'Given « toute commande », then it is listed.',
  ];
  assert.deepEqual(openPromises(spec(lines), SETTINGS), []);
});

test('a French spec is read with the French defaults', () => {
  const french = '# Story\n\n## Critères d’acceptation\n\n- [ ] Aucune commande destructive ne passe.\n- [ ] Le garde lit tout fichier écrit.\n- [ ] Jamais de chemin hors du dépôt.\n';
  const found = openPromises(french, SETTINGS);
  assert.deepEqual(found.map((p) => `${p.quantifier} ${p.noun}`), ['aucune commande', 'tout fichier', 'jamais chemin']);
});

// --- the bound -----------------------------------------------------------

test('a base or a corpus named anywhere in the story bounds it', () => {
  assert.equal(namedBound('never weaker than 3c90919 on `test/fixtures/x.json`', SETTINGS), 'never weaker than');
  assert.equal(namedBound('the verdict as at efede92 holds', SETTINGS), 'as at efede92');
  assert.equal(namedBound('lu sur le corpus enregistré', SETTINGS), 'corpus');
  assert.equal(namedBound('pas plus faible que la base', SETTINGS), 'pas plus faible que');
  assert.equal(namedBound('as at the start of the run', SETTINGS), null);
  assert.equal(namedBound('a fixture repo is created', SETTINGS), null);
});

// --- the risk level ------------------------------------------------------

test('STRICT comes from the plan, the epic index, or a planned high-risk path', () => {
  const harness = { highRiskPaths: ['**/auth/**'], nonBehaviorGlobs: ['**/*.md'] };
  assert.match(strictReason({ text: plan('STRICT'), harness }), /plan says STRICT/);
  assert.match(strictReason({ text: plan('STANDARD'), indexLine: '2. [story-01-02-x](story-01-02-x/spec.md) *(STRICT)*', harness }), /epic index/);
  assert.match(strictReason({ text: plan('STANDARD', '- Likely files: `src/auth/login.js`'), harness }), /`src\/auth\/login\.js`, a high-risk path/);
  assert.equal(strictReason({ text: plan('STANDARD', '- Likely files: `docs/auth/notes.md`, `src/ui.js`'), harness }), null);
  assert.equal(strictReason({ text: plan('QUICK'), harness }), null);
});

test('only a STRICT story without a bound has promises', () => {
  const files = (mode, criterion) => [spec([criterion]), plan(mode)];
  assert.equal(storyOpenPromises({ files: files('STRICT', EVADE), settings: SETTINGS }).promises.length, 1);
  assert.equal(storyOpenPromises({ files: files('STANDARD', EVADE), settings: SETTINGS }).promises.length, 0);
  const bounded = `${EVADE} It is never weaker than 3c90919 on \`test/fixtures/x.json\`.`;
  const result = storyOpenPromises({ files: files('STRICT', bounded), settings: SETTINGS });
  assert.equal(result.promises.length, 0);
  assert.equal(result.bound, 'never weaker than');
});

test('the patterns come from config, a malformed list reads as the default', () => {
  const custom = openPromiseSettings({ plan: { openPromisePatterns: { quantifiers: ['chaque'], classes: ['requête'], bounds: 'nope' } } });
  assert.deepEqual(custom.quantifiers, ['chaque']);
  assert.deepEqual(custom.bounds, SETTINGS.bounds);
  assert.equal(openPromises(spec(['Chaque requête est lue.', EVADE]), custom).length, 1);
});

// --- doctor --------------------------------------------------------------

function run(cwd, args) {
  try {
    return { code: 0, output: execFileSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) };
  } catch (err) {
    return { code: err.status ?? 1, output: `${err.stdout || ''}${err.stderr || ''}` };
  }
}

function project(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coding-flow-open-promise-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  assert.equal(run(dir, ['init']).code, 0);
  return dir;
}

function writeStory(dir, name, criterion, mode) {
  const epic = path.join(dir, 'epics', 'epic-01-guard');
  fs.mkdirSync(path.join(epic, name), { recursive: true });
  fs.writeFileSync(path.join(epic, name, 'spec.md'), spec([criterion]));
  fs.writeFileSync(path.join(epic, name, 'plan.md'), plan(mode));
  fs.writeFileSync(path.join(epic, name, 'tasks.md'), '# Tasks\n\n- [ ] do it\n');
  const entries = fs.readdirSync(epic).filter((entry) => entry.startsWith('story-')).sort();
  fs.writeFileSync(path.join(epic, 'index.md'), `# Epic 01\n\n## Stories\n\n${entries.map((entry, i) => `${i + 1}. [${entry}](${entry}/spec.md)`).join('\n')}\n`);
}

function openPromiseWarnings(dir) {
  const res = run(dir, ['doctor', '--json']);
  assert.equal(res.code, 0, res.output);
  return JSON.parse(res.output).warnings.filter((w) => w.code === 'open_promise');
}

test('doctor warns on a STRICT story with an open promise, quotes it and proposes the two shapes', (t) => {
  const dir = project(t);
  writeStory(dir, 'story-01-01-evade', EVADE, 'STRICT');

  const [warning, ...rest] = openPromiseWarnings(dir);
  assert.equal(rest.length, 0);
  assert.equal(warning.file, 'epics/epic-01-guard/story-01-01-evade/spec.md');
  assert.match(warning.message, /^epics\/epic-01-guard\/story-01-01-evade\/spec\.md:8: heuristic:/);
  assert.ok(warning.message.includes(`"${EVADE}"`), warning.message);
  assert.match(warning.message, /never weaker than <base> on <corpus>/);
  assert.match(warning.message, /split it \(a bounded first story, then a follow-up\)/);

  const plain = run(dir, ['doctor']);
  assert.equal(plain.code, 0, plain.output);
  assert.match(plain.output, /promises over an open input space/);
});

test('doctor is quiet when the promise names a base and a corpus, or the story is STANDARD', (t) => {
  const dir = project(t);
  writeStory(dir, 'story-01-01-bounded', `${EVADE} Never weaker than 3c90919 on \`test/fixtures/x.json\`.`, 'STRICT');
  writeStory(dir, 'story-01-02-standard', EVADE, 'STANDARD');

  assert.deepEqual(openPromiseWarnings(dir), []);
});

test('a finished story is past planning: doctor leaves it alone', (t) => {
  const dir = project(t);
  writeStory(dir, 'story-01-01-done', EVADE, 'STRICT');
  fs.writeFileSync(path.join(dir, 'epics', 'epic-01-guard', 'story-01-01-done', 'tasks.md'), '# Tasks\n\n## Status: done\n');

  assert.deepEqual(openPromiseWarnings(dir), []);
});
