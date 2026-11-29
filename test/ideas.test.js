'use strict';

// Story 28-01: ideas from the repo. `ai-flow ideas scan` turns the signals the
// repository already writes (deferred criteria, unconfirmed assumptions,
// unchecked roadmap lines, "Later" items of landed epics, declared code
// markers) into sourced lines of `docs/ideas.md`; `next` shows three of them
// only when nothing is left to run; `ai-flow idea plan|park|kill` changes one.
// Every test builds a throwaway repository and asserts what is observable.

const { test } = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const CLI = path.join(__dirname, '..', 'bin', 'ai-flow.js');
const LEDGER = path.join('docs', 'ideas.md');

function sh(cwd, cmd, args) {
  return execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function run(cwd, args) {
  try {
    const output = execFileSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return { code: 0, output };
  } catch (err) {
    return { code: err.status ?? 1, output: `${err.stdout || ''}${err.stderr || ''}` };
  }
}

function initRepo(t) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'coding-flow-ideas-')));
  const repo = path.join(base, 'repo');
  fs.mkdirSync(repo);
  sh(repo, 'git', ['-c', 'init.defaultBranch=main', 'init', '-q']);
  sh(repo, 'git', ['config', 'user.email', 'test@example.com']);
  sh(repo, 'git', ['config', 'user.name', 'Test']);
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  return repo;
}

function write(repo, file, content) {
  fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
  fs.writeFileSync(path.join(repo, file), content);
}

function commitAll(repo) {
  sh(repo, 'git', ['add', '-A']);
  sh(repo, 'git', ['commit', '-q', '-m', 'fixture']);
}

// A captured green verify: the done story is proven, so `next` has no command.
function writeVerify(repo, storyPath) {
  write(
    repo,
    path.join('.coding-flow', 'runs', '1-verify.json'),
    JSON.stringify({ generatedAt: new Date().toISOString(), story: storyPath, ok: true, commandsFound: 1, results: [] }),
  );
}

const STORY = 'epics/epic-01-shop/story-01-01-cart';

// One done story with one deferred criterion and one unconfirmed assumption
// (also listed under the epic index's Readiness: counted once), and a roadmap
// with two unchecked lines and one checked line.
function fixture(repo, { roadmap = ['Push notifications', 'Advanced search'] } = {}) {
  write(
    repo,
    `${STORY}/story.md`,
    [
      '# Story 01-01 — Cart',
      '',
      '## Status: done',
      '',
      'Assumption (unconfirmed): the cart is kept for 30 days — ask the owner',
      '',
      '## Acceptance Criteria',
      '',
      '- [x] Given an item, when added, then the cart shows it.',
      '- [~] Given a cart, when exported, then a CSV is downloaded (deferred: no export yet).',
      '',
    ].join('\n'),
  );
  write(
    repo,
    'epics/epic-01-shop/index.md',
    '# Epic 01 — Shop\n\n## Readiness\n\n- Assumption (unconfirmed): the cart is kept for 30 days — ask the owner\n',
  );
  write(
    repo,
    'docs/roadmap.md',
    ['# Roadmap', '', '## Next', '', ...roadmap.map((line) => `- [ ] ${line}`), '- [x] Login', ''].join('\n'),
  );
  writeVerify(repo, STORY);
  commitAll(repo);
}

const readLedger = (repo) => fs.readFileSync(path.join(repo, LEDGER), 'utf8');
const ledgerLines = (repo) => readLedger(repo).split('\n').filter((line) => /^- \[/.test(line));
const idOf = (line) => line.match(/— id: (\S+)/)[1];

// Criterion 1.
test('the scan writes one proposed line per signal, each with its source and id', (t) => {
  const repo = initRepo(t);
  fixture(repo);

  const result = run(repo, ['ideas', 'scan']);
  assert.equal(result.code, 0, result.output);

  const lines = ledgerLines(repo);
  assert.equal(lines.length, 4, readLedger(repo));
  for (const line of lines) {
    assert.match(line, /^- \[proposed\] /);
    assert.match(line, / — source: (roadmap|deferred|assumption):\S/);
    assert.match(line, / — id: [0-9a-f]{6}$/);
    assert.match(line, / — size: (story|epic) /);
  }
  assert.equal(lines.filter((line) => line.includes('source: roadmap:docs/roadmap.md:')).length, 2);
  assert.equal(lines.filter((line) => line.includes(`source: deferred:${STORY}/story.md:`)).length, 1);
  assert.equal(lines.filter((line) => line.includes('source: assumption:epics/epic-01-shop')).length, 1);
  assert.ok(!readLedger(repo).includes('Login'), 'a checked roadmap line is not an idea');
});

// Criterion 2.
test('a second scan leaves the ledger byte for byte unchanged', (t) => {
  const repo = initRepo(t);
  fixture(repo);

  run(repo, ['ideas', 'scan']);
  const first = readLedger(repo);
  const again = run(repo, ['ideas', 'scan']);

  assert.equal(again.code, 0, again.output);
  assert.equal(readLedger(repo), first);
  assert.match(again.output, /no new idea/i);
});

test('an id follows the source, not the line number or the ledger wording', (t) => {
  const repo = initRepo(t);
  fixture(repo);
  run(repo, ['ideas', 'scan']);
  const before = ledgerLines(repo).map(idOf).sort();

  // The roadmap gains a paragraph above its items; the maintainer rewords and
  // reorders the ledger by hand.
  write(repo, 'docs/roadmap.md', ['# Roadmap', '', 'Intro.', '', '## Next', '', '- [ ] Push notifications', '- [ ] Advanced search', ''].join('\n'));
  const edited = readLedger(repo)
    .split('\n')
    .reverse()
    .map((line) => line.replace(/^- \[proposed\] [^—]*/, '- [proposed] Reworded by hand '))
    .join('\n');
  fs.writeFileSync(path.join(repo, LEDGER), `${edited}\n`);
  commitAll(repo);
  const handEdited = readLedger(repo);

  run(repo, ['ideas', 'scan']);
  assert.equal(readLedger(repo), handEdited, 'nothing re-added');
  assert.deepEqual(ledgerLines(repo).map(idOf).sort(), before);
});

// Criterion 3.
test('a killed idea is never re-added and never shown by next', (t) => {
  const repo = initRepo(t);
  fixture(repo);
  run(repo, ['ideas', 'scan']);
  const roadmap = ledgerLines(repo).find((line) => line.includes('Push notifications'));
  const id = idOf(roadmap);

  const kill = run(repo, ['idea', 'kill', id, 'no mobile app planned']);
  assert.equal(kill.code, 0, kill.output);
  assert.ok(ledgerLines(repo).some((line) => line.startsWith('- [killed: no mobile app planned] Push notifications')));

  run(repo, ['ideas', 'scan']);
  assert.equal(ledgerLines(repo).length, 4);
  assert.equal(ledgerLines(repo).filter((line) => line.includes(`id: ${id}`)).length, 1);

  const next = run(repo, ['next']);
  assert.equal(next.code, 0, next.output);
  assert.match(next.output, /Ideas/);
  assert.ok(!next.output.includes(id), next.output);
  assert.ok(!next.output.includes('Push notifications'), next.output);
});

// Criterion 4.
test('a story with a command to run means no Ideas block', (t) => {
  const repo = initRepo(t);
  fixture(repo);
  write(repo, 'epics/epic-01-shop/story-01-02-checkout/story.md', '# Story 01-02 — Checkout\n\nnothing yet\n');
  commitAll(repo);

  const result = run(repo, ['next']);
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /\[planned\]/);
  assert.doesNotMatch(result.output, /Ideas/);
  assert.doesNotMatch(result.output, /idea plan/);

  const json = JSON.parse(run(repo, ['next', '--json']).output);
  assert.deepEqual(json.ideas, []);
});

// Criterion 5.
test('with nothing to run, next prints three ideas, roadmap first, and the plan command', (t) => {
  const repo = initRepo(t);
  // 5 candidates: 3 roadmap lines, 1 deferred, 1 assumption. The roadmap is
  // written last in the file order the scan reads, and still comes first.
  fixture(repo, { roadmap: ['Push notifications', 'Advanced search', 'Saved searches'] });

  const result = run(repo, ['next']);
  assert.equal(result.code, 0, result.output);
  const block = result.output.slice(result.output.indexOf('Ideas'));
  const ideaLines = block.split('\n').filter((line) => /^ {2}[0-9a-f]{6} /.test(line));

  assert.equal(ideaLines.length, 3, result.output);
  assert.match(ideaLines[0], /^ {2}[0-9a-f]{6} Push notifications \(epic\) — roadmap$/);
  assert.ok(ideaLines.every((line) => line.endsWith('— roadmap')), 'three roadmap lines outrank the rest');
  const firstId = ideaLines[0].trim().split(' ')[0];
  assert.match(result.output, new RegExp(`ai-flow idea plan ${firstId}`));
  assert.equal(fs.existsSync(path.join(repo, LEDGER)), false, 'next writes nothing');
});

test('next orders ideas roadmap, then deferred, then assumption', (t) => {
  const repo = initRepo(t);
  fixture(repo, { roadmap: ['Push notifications'] });

  const result = run(repo, ['next']);
  const kinds = result.output
    .split('\n')
    .filter((line) => /^ {2}[0-9a-f]{6} /.test(line))
    .map((line) => line.split(' — ').pop());
  assert.deepEqual(kinds, ['roadmap', 'deferred', 'assumption']);
});

// Criterion 6.
test('kill without a reason exits non-zero and changes nothing', (t) => {
  const repo = initRepo(t);
  fixture(repo);
  run(repo, ['ideas', 'scan']);
  const before = readLedger(repo);
  const id = idOf(ledgerLines(repo)[0]);

  const result = run(repo, ['idea', 'kill', id]);
  assert.notEqual(result.code, 0);
  assert.match(result.output, /reason/i);
  assert.equal(readLedger(repo), before);

  const blank = run(repo, ['idea', 'kill', id, '   ']);
  assert.notEqual(blank.code, 0);
  assert.equal(readLedger(repo), before);
});

// Criterion 7.
test('a declared marker in code is an idea at its file:line; the same text in a test is not', (t) => {
  const repo = initRepo(t);
  write(repo, '.coding-flow/config.json', JSON.stringify({ ideas: { markers: ['À venir'] } }));
  write(repo, 'prisma/schema.prisma', 'model Notification {\n  id String\n  // À venir : RENTAL_REMINDER, pas encore produit\n}\n');
  write(repo, 'test/notification.test.js', "// À venir : the same words in a test\n");
  write(repo, 'docs/notes.md', 'À venir in prose\n');
  commitAll(repo);

  const result = run(repo, ['ideas', 'scan']);
  assert.equal(result.code, 0, result.output);
  const lines = ledgerLines(repo);
  assert.equal(lines.length, 1, readLedger(repo));
  assert.match(lines[0], / — source: marker:prisma\/schema\.prisma:3 — /);
  assert.match(lines[0], /RENTAL_REMINDER/);
});

test('with no marker declared, code is not searched', (t) => {
  const repo = initRepo(t);
  write(repo, 'src/a.js', '// À venir\n');
  commitAll(repo);

  run(repo, ['ideas', 'scan']);
  assert.equal(fs.existsSync(path.join(repo, LEDGER)), false, 'no idea, no ledger');
});

// Criterion 8.
test('next --json lists the ideas it shows with id, what, size and source', (t) => {
  const repo = initRepo(t);
  fixture(repo);

  const result = run(repo, ['next', '--json']);
  assert.equal(result.code, 0, result.output);
  const json = JSON.parse(result.output);
  assert.equal(json.items.length, 0);
  assert.equal(json.ideas.length, 3);
  for (const idea of json.ideas) {
    assert.match(idea.id, /^[0-9a-f]{6}$/);
    assert.equal(typeof idea.what, 'string');
    assert.match(idea.size, /^(story|epic)$/);
    assert.match(idea.source, /^(roadmap|deferred|assumption):/);
  }
  assert.equal(json.ideas[0].source.startsWith('roadmap:'), true);
});

// Commands.
test('idea plan marks it planned and prints the /flow-plan prompt with its source', (t) => {
  const repo = initRepo(t);
  fixture(repo);
  const shown = JSON.parse(run(repo, ['next', '--json']).output).ideas[0];

  const dry = run(repo, ['idea', 'plan', shown.id, '--dry-run']);
  assert.equal(dry.code, 0, dry.output);
  assert.equal(fs.existsSync(path.join(repo, LEDGER)), false, 'a dry run writes nothing');

  const result = run(repo, ['idea', 'plan', shown.id]);
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /\/flow-plan /);
  assert.ok(result.output.includes(shown.what));
  assert.ok(result.output.includes(shown.source));
  const line = ledgerLines(repo).find((entry) => entry.includes(`id: ${shown.id}`));
  assert.match(line, /^- \[planned\] /);

  const next = JSON.parse(run(repo, ['next', '--json']).output);
  assert.ok(!next.ideas.some((idea) => idea.id === shown.id), 'a planned idea is not proposed again');
});

test('idea park parks it; an unknown id is refused', (t) => {
  const repo = initRepo(t);
  fixture(repo);
  run(repo, ['ideas', 'scan']);
  const id = idOf(ledgerLines(repo)[1]);

  assert.equal(run(repo, ['idea', 'park', id]).code, 0);
  assert.match(ledgerLines(repo)[1], /^- \[parked\] /);

  const before = readLedger(repo);
  const unknown = run(repo, ['idea', 'park', 'ffffff']);
  assert.notEqual(unknown.code, 0);
  assert.match(unknown.output, /ffffff/);
  assert.equal(readLedger(repo), before);
});

test('ideas lists every idea with its status, and a vanished source as stale', (t) => {
  const repo = initRepo(t);
  fixture(repo);
  run(repo, ['ideas', 'scan']);
  // The deferred criterion is delivered after all: its source is gone.
  const story = fs.readFileSync(path.join(repo, STORY, 'story.md'), 'utf8').replace('- [~]', '- [x]');
  write(repo, `${STORY}/story.md`, story);
  commitAll(repo);

  const result = run(repo, ['ideas']);
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /proposed .*Push notifications/);
  assert.match(result.output, /stale .*CSV/);

  const json = JSON.parse(run(repo, ['ideas', '--json']).output);
  const deferred = json.ideas.find((idea) => idea.source.startsWith('deferred:'));
  assert.equal(deferred.stale, true);
  assert.equal(deferred.status, 'proposed');

  const next = JSON.parse(run(repo, ['next', '--json']).output);
  assert.ok(!next.ideas.some((idea) => idea.id === deferred.id), 'a stale idea is not shown');
});

test('the scan creates docs/ when missing, and --dry-run writes nothing', (t) => {
  const repo = initRepo(t);
  write(repo, `${STORY}/story.md`, '# Cart\n\n## Status: done\n\n## Acceptance Criteria\n\n- [~] Export a CSV\n');
  commitAll(repo);

  const dry = run(repo, ['ideas', 'scan', '--dry-run']);
  assert.equal(dry.code, 0, dry.output);
  assert.match(dry.output, /Export a CSV/);
  assert.equal(fs.existsSync(path.join(repo, 'docs')), false);

  assert.equal(run(repo, ['ideas', 'scan']).code, 0);
  assert.equal(ledgerLines(repo).length, 1);
});

test('later items of a landed epic are ideas; those of an epic still running are not', (t) => {
  const repo = initRepo(t);
  write(repo, 'epics/epic-01-shop/story-01-01-cart/story.md', '# Cart\n\n## Status: done\n');
  write(repo, 'epics/epic-01-shop/index.md', '# Shop\n\n## Out of scope\n\n- Gift cards\n- [x] Coupons\n\n## Later\n\n- Wish lists\n');
  write(repo, 'epics/epic-02-blog/story-02-01-post/story.md', '# Post\n\n## Status: in-progress\n');
  write(repo, 'epics/epic-02-blog/index.md', '# Blog\n\n**Out of scope**\n\n- Comments\n');
  write(repo, 'epics/epic-03-faq/story-03-01-page/story.md', '# Page\n\n## Status: done\n');
  write(repo, 'epics/epic-03-faq/index.md', '# FAQ\n\n**Hors périmètre**\n\n- Search the FAQ\n\nA paragraph.\n\n- Not under the heading\n');
  commitAll(repo);

  run(repo, ['ideas', 'scan']);
  const text = readLedger(repo);
  assert.match(text, /\] Gift cards — .*source: later:epics\/epic-01-shop\/index\.md:5 — /);
  assert.match(text, /\] Wish lists — /);
  assert.match(text, /\] Search the FAQ — /);
  assert.doesNotMatch(text, /Coupons|Comments|Not under the heading/);
});

test('a hand-written ledger is kept: its lines, its ids, and an idea it already names is not added twice', (t) => {
  const repo = initRepo(t);
  fixture(repo, { roadmap: ['Push notifications (FCM or similar)'] });
  write(
    repo,
    LEDGER,
    [
      '# Idées pour la suite',
      '',
      '## Notifications',
      '',
      '- [proposed] Push notifications — why: asked twice — source: roadmap:docs/roadmap.md — size: epic — id: push-notifications',
      '- [planned] Agency module — why: next — source: user:2026-11-25 — size: epic — id: agency-module — plan: epics/epic-45',
      '',
    ].join('\n'),
  );
  commitAll(repo);
  const before = readLedger(repo);

  run(repo, ['ideas', 'scan']);
  const after = readLedger(repo);
  assert.ok(after.startsWith(before), 'the hand-written lines are kept as they were');
  assert.doesNotMatch(after.slice(before.length), /Push notifications/);

  assert.equal(run(repo, ['idea', 'park', 'push-notifications']).code, 0);
  assert.match(readLedger(repo), /^- \[parked\] Push notifications — why: asked twice/m);
  assert.match(readLedger(repo), /— id: agency-module — plan: epics\/epic-45$/m);
});

// Review round 1 (P1): a CRLF ledger (Windows, core.autocrlf=true) is read
// like an LF one and written back with its own line ending.
test('a CRLF ledger: a re-scan adds nothing and a killed idea stays out of next', (t) => {
  const repo = initRepo(t);
  fixture(repo);
  run(repo, ['ideas', 'scan']);
  const id = idOf(ledgerLines(repo).find((line) => line.includes('Push notifications')));
  assert.equal(run(repo, ['idea', 'kill', id, 'no mobile app planned']).code, 0);
  const file = path.join(repo, LEDGER);
  fs.writeFileSync(file, readLedger(repo).replace(/\n/g, '\r\n'));
  const crlf = readLedger(repo);

  const rescan = run(repo, ['ideas', 'scan']);
  assert.equal(rescan.code, 0, rescan.output);
  assert.match(rescan.output, /No new idea/);
  assert.equal(readLedger(repo), crlf, 'a scan with nothing to add leaves the CRLF ledger unchanged');

  const next = run(repo, ['next']);
  assert.ok(!next.output.includes('Push notifications'), next.output);

  const other = idOf(ledgerLines(repo).find((line) => line.includes('Advanced search')));
  assert.equal(run(repo, ['idea', 'park', other]).code, 0);
  const after = readLedger(repo);
  assert.ok(!/[^\r]\n/.test(after), 'every line still ends with CRLF');
  assert.match(after, /- \[parked\] Advanced search/);
  assert.equal(after.split('\r\n').filter((line) => /^- \[/.test(line)).length, 4);
});

// Review round 1 (P2): a kill reason is the user's.
test('plan or park on a killed idea is refused without --force, and allowed with it', (t) => {
  const repo = initRepo(t);
  fixture(repo);
  run(repo, ['ideas', 'scan']);
  const id = idOf(ledgerLines(repo).find((line) => line.includes('Push notifications')));
  assert.equal(run(repo, ['idea', 'kill', id, 'no mobile app planned']).code, 0);
  const before = readLedger(repo);

  for (const verb of ['plan', 'park']) {
    const refused = run(repo, ['idea', verb, id]);
    assert.equal(refused.code, 1, refused.output);
    assert.match(refused.output, /killed: no mobile app planned/);
    assert.match(refused.output, /--force/);
    assert.equal(readLedger(repo), before);
  }

  const forced = run(repo, ['idea', 'park', id, '--force']);
  assert.equal(forced.code, 0, forced.output);
  assert.ok(ledgerLines(repo).some((line) => line.startsWith('- [parked] Push notifications')));
});

// Review round 1 (P2): an id on two lines is ambiguous.
test('an id on two ledger lines is refused by idea, flagged by ideas, and not shown by next', (t) => {
  const repo = initRepo(t);
  fixture(repo);
  write(repo, LEDGER, [
    '# Ideas',
    '',
    '- [proposed] Dark mode — why: asked — source: roadmap:docs/roadmap.md:9 — size: epic — id: dark-mode',
    '- [proposed] Dark theme — why: asked — source: roadmap:docs/roadmap.md:10 — size: epic — id: dark-mode',
    '',
  ].join('\n'));
  const before = readLedger(repo);

  const refused = run(repo, ['idea', 'plan', 'dark-mode']);
  assert.equal(refused.code, 1, refused.output);
  assert.match(refused.output, /appears 2 times/);
  assert.equal(readLedger(repo), before);

  const list = run(repo, ['ideas']);
  assert.match(list.output, /Dark mode .*duplicate id/);
  assert.match(list.output, /Dark theme .*duplicate id/);
  assert.equal(JSON.parse(run(repo, ['ideas', '--json']).output).ideas.filter((idea) => idea.duplicate).length, 2);

  const next = JSON.parse(run(repo, ['next', '--json']).output);
  assert.ok(!next.ideas.some((idea) => idea.id === 'dark-mode'), JSON.stringify(next.ideas));
});

// Review round 1 (P3).
test('ideas scan with nothing to add creates no directory outside git; scan --json is refused', (t) => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'coding-flow-ideas-nogit-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));

  const scan = run(base, ['ideas', 'scan']);
  assert.equal(scan.code, 0, scan.output);
  assert.match(scan.output, /No idea found; docs\/ideas\.md not created\./);
  assert.ok(!fs.existsSync(path.join(base, '.coding-flow')), '.coding-flow/ was created');
  assert.ok(!fs.existsSync(path.join(base, 'docs')), 'docs/ was created');

  const json = run(base, ['ideas', 'scan', '--json']);
  assert.equal(json.code, 1, json.output);
  assert.match(json.output, /--json/);
});

// Review round 2 (P2): an item whose text holds a field separator.
test('an item whose text contains " — id: " is added once: a second scan adds nothing', (t) => {
  const repo = initRepo(t);
  fixture(repo, { roadmap: ['Rename the export column — id: legacy-ref (and — why: field)'] });
  assert.equal(run(repo, ['ideas', 'scan']).code, 0);
  const once = readLedger(repo);
  assert.equal(ledgerLines(repo).filter((line) => line.includes('Rename the export column')).length, 1);

  const rescan = run(repo, ['ideas', 'scan']);
  assert.match(rescan.output, /No new idea/, rescan.output);
  assert.equal(readLedger(repo), once);
  const listed = JSON.parse(run(repo, ['ideas', '--json']).output).ideas.find((idea) => idea.what.includes('Rename'));
  assert.match(listed.id, /^[0-9a-f]{6}$/);
  assert.equal(listed.stale, false);
});

// Review round 2 (P2): any status the user wrote is theirs.
test('a hand-written status other than a bare proposed/planned/parked is refused without --force', (t) => {
  const repo = initRepo(t);
  fixture(repo);
  write(repo, LEDGER, [
    '# Ideas',
    '',
    '- [parked: until Q3 budget] Dark mode — why: asked — source: user:2026-11-01 — size: epic — id: dark-mode',
    '- [wip] Light mode — why: asked — source: user:2026-11-01 — size: epic — id: light-mode',
    '- [planned] Sepia — why: asked — source: user:2026-11-01 — size: epic — id: sepia',
    '- [ ] Night — why: asked — source: user:2026-11-01 — size: epic — id: night',
    '',
  ].join('\n'));
  const before = readLedger(repo);

  for (const [id, status] of [['dark-mode', 'parked: until Q3 budget'], ['light-mode', 'wip']]) {
    for (const verb of ['plan', 'park']) {
      const refused = run(repo, ['idea', verb, id]);
      assert.equal(refused.code, 1, refused.output);
      assert.ok(refused.output.includes(`[${status}]`), refused.output);
      assert.match(refused.output, /--force/);
    }
    const kill = run(repo, ['idea', 'kill', id, 'not now']);
    assert.equal(kill.code, 1, kill.output);
    assert.equal(readLedger(repo), before);
  }

  assert.equal(run(repo, ['idea', 'park', 'sepia']).code, 0);
  assert.equal(run(repo, ['idea', 'plan', 'night']).code, 0);
  assert.equal(run(repo, ['idea', 'plan', 'dark-mode', '--force']).code, 0);
  assert.match(readLedger(repo), /^- \[parked\] Sepia/m);
  assert.match(readLedger(repo), /^- \[planned\] Night/m);
  assert.match(readLedger(repo), /^- \[planned\] Dark mode/m);
  assert.match(readLedger(repo), /^- \[wip\] Light mode/m);
});

// Review round 2 (P3): a long item is cut on code points.
test('a long item is clipped without splitting an emoji', (t) => {
  const repo = initRepo(t);
  fixture(repo, { roadmap: [`${'a'.repeat(118)}🚀 rocket launch and more words after it`] });
  assert.equal(run(repo, ['ideas', 'scan']).code, 0);
  const line = ledgerLines(repo).find((entry) => entry.includes('aaaa'));
  assert.ok(!line.includes('\uFFFD'), line);
  assert.ok(line.includes('🚀…'), line);
});

// Review round 2 (P3): the user's line endings and trailing blank lines are theirs.
test('a mixed-EOL ledger keeps each line ending and its trailing blank lines', (t) => {
  const repo = initRepo(t);
  fixture(repo);
  write(repo, LEDGER, [
    '# Ideas\r\n',
    '\n',
    '- [proposed] Dark mode — why: asked — source: user:2026-11-01 — size: epic — id: dark-mode\r\n',
    '- [proposed] Sepia — why: asked — source: user:2026-11-01 — size: epic — id: sepia\n',
    '\n',
    '\n',
  ].join(''));

  assert.equal(run(repo, ['idea', 'park', 'sepia']).code, 0);
  assert.equal(readLedger(repo), [
    '# Ideas\r\n',
    '\n',
    '- [proposed] Dark mode — why: asked — source: user:2026-11-01 — size: epic — id: dark-mode\r\n',
    '- [parked] Sepia — why: asked — source: user:2026-11-01 — size: epic — id: sepia\n',
    '\n',
    '\n',
  ].join(''));

  assert.equal(run(repo, ['ideas', 'scan']).code, 0);
  const after = readLedger(repo);
  assert.ok(after.startsWith('# Ideas\r\n\n- [proposed] Dark mode — why: asked — source: user:2026-11-01 — size: epic — id: dark-mode\r\n- [parked] Sepia'), after);
  assert.ok(after.endsWith('\r\n\n\n'), JSON.stringify(after.slice(-12)));
  assert.equal(after.split(/\r?\n/).filter((entry) => /^- \[/.test(entry)).length, 6);
});

// Review round 2 (P3): a refused id writes nothing, not even the lock directory.
test('a refused idea id outside git creates no directory', (t) => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'coding-flow-ideas-nogit-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));

  const refused = run(base, ['idea', 'plan', 'nope']);
  assert.equal(refused.code, 1, refused.output);
  assert.match(refused.output, /no idea "nope"/);
  assert.ok(!fs.existsSync(path.join(base, '.coding-flow')), '.coding-flow/ was created');
});

// Review round 2 (P3): the usage names each form with its own flags.
test('ideas --help shows "ideas [--json]" and "ideas scan [--dry-run]"', () => {
  const help = run(os.tmpdir(), ['ideas', '--help']);
  assert.match(help.output, /ai-flow ideas \[--json\]/);
  assert.match(help.output, /ai-flow ideas scan \[--dry-run\]/);
  assert.doesNotMatch(help.output, /scan\] \[--json\]/);
});
