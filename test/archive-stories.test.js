'use strict';

// `ai-flow archive --stories` and `ai-flow archive show` (story 31-04): a
// finished, merged story leaves the checkout while its epic stays. The same
// gate and the same `epics/INDEX.md` record as an epic archive (story 17-01);
// the epic's numbered line stays, rewritten as archived, so numbering and the
// dependency tree still read. Every test runs the CLI on a throwaway repository
// with a real `main` branch (and, where a criterion is about worktrees, a real
// linked worktree) and asserts what is observable: exit codes, the git index,
// the files on disk, the command output.

const { test } = require('node:test');
const assert = require('node:assert');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const CLI = path.join(__dirname, '..', 'bin', 'ai-flow.js');
const EPIC = 'epics/epic-08-evidence-levels';
const S1 = 'story-08-01-coverage-floor';
const S2 = 'story-08-02-policy-fingerprint';
const S3 = 'story-08-03-mutation-probe';

function git(dir, args) {
  return execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function run(dir, args) {
  const res = spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: 'utf8' });
  return { code: res.status, output: `${res.stdout}${res.stderr}`, stdout: res.stdout };
}

function write(dir, rel, content) {
  const file = path.join(dir, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function commit(dir, message) {
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', message]);
}

function head(dir) {
  return git(dir, ['rev-parse', 'HEAD']).trim();
}

// The epic index `/flow-plan` writes: a `## Stories` list of links and, when the
// stories branch, a dependency tree under `## Backbone`.
function epicIndex(stories, tree) {
  const lines = ['# Epic 08 — Evidence levels', '', '## Goal', '', 'Levels.', ''];
  if (tree) lines.push('## Backbone', '', '```text', tree, '```', '');
  lines.push('## Stories', '');
  stories.forEach((name, i) => lines.push(`${i + 1}. [${name}](${name}/story.md) — outcome ${i + 1} *(LIGHT)*`));
  lines.push('');
  return lines.join('\n');
}

function storyFile(name, status) {
  return `# Story ${name.slice(6, 11)} — ${name.slice(12).replace(/-/g, ' ')}\n\n## Acceptance Criteria\n\n- [x] it works\n\n## Status: ${status}\n`;
}

// A repository on `main`, committed and clean: one epic whose stories carry the
// given written statuses. `.coding-flow/runs/` is ignored, as in a real install.
function repo(t, statuses, { tree = null, command = null } = {}) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'coding-flow-archive-stories-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const dir = path.join(base, 'repo');
  fs.mkdirSync(dir);
  git(dir, ['init', '-q', '-b', 'main']);
  git(dir, ['config', 'user.email', 'test@example.com']);
  git(dir, ['config', 'user.name', 'Test']);
  git(dir, ['config', 'commit.gpgsign', 'false']);
  write(dir, '.coding-flow/config.json', `${JSON.stringify({ validation: { commands: [command || 'node -e "process.exit(0)"'] } }, null, 2)}\n`);
  write(dir, '.gitignore', '.coding-flow/runs/\n');
  const names = [S1, S2, S3].slice(0, statuses.length);
  write(dir, `${EPIC}/index.md`, epicIndex(names, tree));
  names.forEach((name, i) => {
    write(dir, `${EPIC}/${name}/story.md`, storyFile(name, statuses[i]));
    write(dir, `${EPIC}/${name}/notes.md`, `notes for ${name}\n`);
  });
  write(dir, 'README.md', '# Project\n');
  commit(dir, 'init');
  return { base, dir };
}

function filesUnder(dir, rel) {
  const out = {};
  const walk = (d) => {
    for (const name of fs.readdirSync(d).sort()) {
      const full = path.join(d, name);
      if (fs.statSync(full).isDirectory()) walk(full);
      else out[path.relative(dir, full)] = fs.readFileSync(full);
    }
  };
  walk(path.join(dir, rel));
  return out;
}

function snapshot(dir) {
  const files = [];
  const walk = (d) => {
    for (const name of fs.readdirSync(d).sort()) {
      if (name === '.git') continue;
      const full = path.join(d, name);
      if (fs.statSync(full).isDirectory()) walk(full);
      else files.push(`${path.relative(dir, full)}:${fs.readFileSync(full, 'utf8')}`);
    }
  };
  walk(dir);
  return { files: files.join('\n'), status: git(dir, ['status', '--porcelain']), cached: git(dir, ['diff', '--cached', '--name-status']) };
}

function index(dir) {
  return fs.readFileSync(path.join(dir, 'epics/INDEX.md'), 'utf8');
}

function doctorWarnings(dir) {
  const res = run(dir, ['doctor', '--json']);
  return JSON.parse(res.stdout).warnings || [];
}

const TREE = 's1\n├── s2\n└── s3';

test('two finished, merged stories are staged for deletion; the planned one is untouched', (t) => {
  const { dir } = repo(t, ['done', 'done', 'planned']);
  const sha = head(dir);

  const res = run(dir, ['archive', '--stories', EPIC]);

  assert.equal(res.code, 0, res.output);
  const cached = git(dir, ['diff', '--cached', '--name-status']);
  for (const name of [S1, S2]) {
    assert.equal(fs.existsSync(path.join(dir, EPIC, name)), false, `${name} left the checkout`);
    assert.match(cached, new RegExp(`^D\\t${EPIC}/${name}/story.md$`, 'm'), `${name} is staged for deletion`);
  }
  assert.ok(fs.existsSync(path.join(dir, EPIC, S3, 'story.md')), 'the planned story stays');
  assert.doesNotMatch(cached, new RegExp(S3), 'nothing of the planned story is staged');

  const epicIndexText = fs.readFileSync(path.join(dir, EPIC, 'index.md'), 'utf8');
  for (const name of [S1, S2]) {
    assert.match(epicIndexText, new RegExp(`^\\d\\. \\[${name}\\]\\(\\.\\./INDEX\\.md#${name}\\)[^\\n]*archived`, 'm'), `${name}'s line reads archived, with a link`);
  }
  assert.match(epicIndexText, new RegExp(`^3\\. \\[${S3}\\]\\(${S3}/story\\.md\\)`, 'm'), 'the planned line is as it was');
  assert.match(cached, new RegExp(`^M\\t${EPIC}/index.md$`, 'm'), 'the epic index rewrite is staged with the deletion');

  const record = index(dir);
  for (const name of [S1, S2]) {
    assert.ok(record.includes(`<a id="${name}"></a>`), `${name} has an anchor the epic line links to`);
    assert.ok(record.includes(`git checkout ${sha} -- ${EPIC}/${name}`), `${name} has its restore command`);
    assert.match(record, new RegExp(`coding-flow:archived-story ${EPIC}/${name} ${sha} done `), `${name}'s proof state as it stood`);
  }
  assert.doesNotMatch(record, new RegExp(`archived-story [^\\n]*${S3}`), 'the planned story is not recorded');
  assert.equal(head(dir), sha, 'nothing is committed');
});

test('a story with a linked worktree, or one that differs from main, is refused by name; the others proceed', (t) => {
  const { dir } = repo(t, ['done', 'done', 'done']);
  git(dir, ['checkout', '-q', '-b', 'develop']);
  write(dir, `${EPIC}/${S2}/notes.md`, 'changed on develop only\n');
  commit(dir, 'develop-only change');
  const added = run(dir, ['worktree', 'add', '--story', `${EPIC}/${S1}`]);
  assert.equal(added.code, 0, added.output);

  const res = run(dir, ['archive', '--stories', EPIC]);

  assert.equal(res.code, 0, res.output);
  assert.match(res.output, new RegExp(`${S1}[^\\n]*linked worktree`), 'the worktree reason is named');
  assert.match(res.output, new RegExp(`${S2}[^\\n]*differs from main`), 'the merge reason is named');
  assert.ok(fs.existsSync(path.join(dir, EPIC, S1, 'story.md')), 'the worktree story stays');
  assert.ok(fs.existsSync(path.join(dir, EPIC, S2, 'story.md')), 'the unmerged story stays');
  assert.equal(fs.existsSync(path.join(dir, EPIC, S3)), false, 'the third one was archived');
  assert.match(git(dir, ['diff', '--cached', '--name-status']), new RegExp(`^D\\t${EPIC}/${S3}/story.md$`, 'm'));
});

test('--dry-run writes and stages nothing and prints the plan with its bytes', (t) => {
  const { dir } = repo(t, ['done', 'done', 'planned']);
  const before = snapshot(dir);
  const bytes = Object.values({ ...filesUnder(dir, `${EPIC}/${S1}`), ...filesUnder(dir, `${EPIC}/${S2}`) }).reduce((sum, buf) => sum + buf.length, 0);

  const res = run(dir, ['archive', '--stories', EPIC, '--dry-run']);

  assert.equal(res.code, 0, res.output);
  assert.deepEqual(snapshot(dir), before, 'nothing written or staged');
  assert.match(res.output, /Dry run/);
  assert.match(res.output, new RegExp(`${EPIC}/${S1}`));
  assert.match(res.output, new RegExp(`${EPIC}/${S2}`));
  assert.doesNotMatch(res.output, new RegExp(S3));
  assert.match(res.output, new RegExp(`\\b${bytes} bytes`), 'the bytes it would remove');

  const json = JSON.parse(run(dir, ['archive', '--stories', EPIC, '--dry-run', '--json']).stdout);
  assert.equal(json.dryRun, true);
  assert.deepEqual(json.archived.map((s) => s.rel), [`${EPIC}/${S1}`, `${EPIC}/${S2}`]);
  assert.equal(json.bytes, bytes);
  assert.deepEqual(snapshot(dir), before, 'the JSON dry run wrote nothing either');
});

test('archived stories: status counts them, doctor stays quiet, their numbers stay reserved', (t) => {
  // 01 planned, 02 and 03 done: the archived numbers are the highest ones.
  const { dir } = repo(t, ['planned', 'done', 'done']);
  assert.equal(run(dir, ['archive', '--refresh']).code, 0);
  commit(dir, 'index');
  assert.equal(run(dir, ['archive', '--stories', EPIC]).code, 0);
  commit(dir, 'archive 08-02 and 08-03');

  const text = run(dir, ['status']);
  assert.equal(text.code, 0, text.output);
  assert.match(text.output, /epic-08-evidence-levels[^\n]*archived \(2\)/, 'the epic shows an archived count');
  assert.doesNotMatch(text.output, new RegExp(`- ${S2}`), 'an archived story is not listed as a live one');

  const json = JSON.parse(run(dir, ['status', '--json']).stdout);
  const epic = json.epics.find((e) => e.name === 'epic-08-evidence-levels');
  assert.deepEqual(epic.archivedStories.map((s) => s.name), [S2, S3]);
  assert.equal(epic.nextStoryNumber, '04', 'a new story does not reuse an archived number');

  const warnings = doctorWarnings(dir);
  const codes = warnings.map((w) => w.code);
  assert.ok(!codes.includes('story_entry_not_linked'), JSON.stringify(warnings, null, 2));
  assert.ok(!codes.includes('duplicate_story_number'), JSON.stringify(warnings, null, 2));
  assert.ok(!codes.includes('epic_index_stale'), JSON.stringify(warnings, null, 2));
  assert.match(index(dir), /- 2 archived/, 'the live section counts them');

  // A story written under an archived number collides with it.
  write(dir, `${EPIC}/story-08-03-something-else/story.md`, storyFile('story-08-03-something-else', 'planned'));
  const reused = doctorWarnings(dir).find((w) => w.code === 'duplicate_story_number');
  assert.ok(reused, 'reusing an archived number warns');
  assert.match(reused.message, new RegExp(S3));
});

test('the restore command brings the story back byte for byte', (t) => {
  const { dir } = repo(t, ['done', 'planned']);
  const before = filesUnder(dir, `${EPIC}/${S1}`);
  assert.equal(run(dir, ['archive', '--stories', EPIC]).code, 0);
  commit(dir, 'archive 08-01');
  assert.equal(fs.existsSync(path.join(dir, EPIC, S1)), false);

  const line = index(dir).match(new RegExp(`git checkout ([0-9a-f]{40}) -- (${EPIC}/${S1})`));
  assert.ok(line, index(dir));
  git(dir, ['checkout', line[1], '--', line[2]]);

  assert.deepEqual(filesUnder(dir, `${EPIC}/${S1}`), before);
});

test('the epic archived later absorbs its archived stories, once', (t) => {
  const { dir } = repo(t, ['done', 'planned']);
  assert.equal(run(dir, ['archive', '--stories', EPIC]).code, 0);
  commit(dir, 'archive 08-01');
  write(dir, `${EPIC}/${S2}/story.md`, storyFile(S2, 'done'));
  commit(dir, '08-02 done');

  const res = run(dir, ['archive', EPIC]);

  assert.equal(res.code, 0, res.output);
  const text = index(dir);
  assert.equal(text.split(`coding-flow:archived-story ${EPIC}/${S1} `).length - 1, 1, 'the earlier story is recorded once');
  assert.equal(text.split(`<a id="${S1}"></a>`).length - 1, 1);
  assert.doesNotMatch(text, /coding-flow:archived-stories /, 'the per-epic story group was absorbed');
  const entry = text.slice(text.indexOf('<!-- coding-flow:archived 08 evidence-levels -->'));
  assert.ok(entry.includes(`${EPIC}/${S1}`), 'the epic entry includes the earlier story');
  assert.match(entry, /08-02/, 'and the story archived with it');
});

test('archive show prints an archived story from its commit without restoring it', (t) => {
  const { dir } = repo(t, ['done', 'planned']);
  const original = fs.readFileSync(path.join(dir, EPIC, S1, 'story.md'), 'utf8');
  assert.equal(run(dir, ['archive', '--stories', EPIC]).code, 0);
  commit(dir, 'archive 08-01');

  for (const arg of ['08/01', 'epic-08-evidence-levels/01', '08-01', S1]) {
    const res = run(dir, ['archive', 'show', arg]);
    assert.equal(res.code, 0, `${arg}: ${res.output}`);
    assert.ok(res.output.includes(original), `${arg}: the story text is printed`);
    assert.match(res.output, /notes for story-08-01/, `${arg}: every file is printed`);
  }
  assert.equal(fs.existsSync(path.join(dir, EPIC, S1)), false, 'nothing was restored');
  assert.equal(git(dir, ['status', '--porcelain']), '', 'the tree is untouched');

  const missing = run(dir, ['archive', 'show', '08/02']);
  assert.notEqual(missing.code, 0, 'a story that is not archived is refused');
});

test('dependents: s1 archived, s2 and s3 planned — status, next, place, doctor and worktree add read s1 as finished', (t) => {
  const { dir } = repo(t, ['done', 'planned', 'planned'], { tree: TREE });
  assert.equal(run(dir, ['archive', '--refresh']).code, 0);
  commit(dir, 'index');
  assert.equal(run(dir, ['archive', '--stories', EPIC]).code, 0);
  commit(dir, 'archive 08-01');

  const status = run(dir, ['status']);
  assert.equal(status.code, 0, status.output);
  assert.match(status.output, /archived \(1\)/);

  const next = run(dir, ['next']);
  assert.equal(next.code, 0, next.output);
  assert.doesNotMatch(next.output, new RegExp(S1), 'the archived story is neither missing nor blocking');
  assert.match(next.output, new RegExp(`worktree place --epic ${EPIC} --story ${EPIC}/${S2}`), 'the dependent is next');

  const warnings = doctorWarnings(dir);
  for (const code of ['story_entry_not_linked', 'duplicate_story_number', 'epic_index_stale']) {
    assert.ok(!warnings.some((w) => w.code === code), `${code}: ${JSON.stringify(warnings, null, 2)}`);
  }

  const placed = run(dir, ['worktree', 'place', '--epic', EPIC, '--story', `${EPIC}/${S2}`, '--json']);
  assert.equal(placed.code, 0, placed.output);
  assert.equal(JSON.parse(placed.stdout).label, 's2', 'the tree still reads: s2 keeps its label');

  const added = run(dir, ['worktree', 'add', '--story', `${EPIC}/${S3}`]);
  assert.equal(added.code, 0, added.output);
});

test('dependents: an archived story inside a chain counts as finished for autoland', { skip: process.platform === 'win32' && 'open bug (docs/DOGFOODING.md 2026-10-16): on Windows the landed worktree directory stays locked (EBUSY)' }, (t) => {
  // s1 alone; s2 ── s3 is one chain. s2 is archived; s3 then finishes the chain.
  const { dir } = repo(t, ['planned', 'done', 'planned'], { tree: 's1\n\ns2 ── s3' });
  assert.equal(run(dir, ['archive', '--stories', EPIC]).code, 0);
  commit(dir, 'archive 08-02');

  assert.equal(run(dir, ['worktree', 'place', '--epic', EPIC, '--story', `${EPIC}/${S1}`, '--json']).code, 0);
  const placed = JSON.parse(run(dir, ['worktree', 'place', '--epic', EPIC, '--story', `${EPIC}/${S3}`, '--json']).stdout);
  assert.equal(placed.created, true, 'chain s2 gets its own worktree');
  const wt = placed.location;

  write(wt, 'src.txt', 'story 3 work\n');
  commit(wt, 'feat: story 3');
  execFileSync(process.execPath, [CLI, 'verify', '--story', `${EPIC}/${S3}`], { cwd: wt, stdio: 'ignore' });
  write(wt, `${EPIC}/${S3}/story.md`, storyFile(S3, 'done'));
  commit(wt, 'chore: 08-03 done');

  const res = run(wt, ['worktree', 'autoland', '--epic', EPIC, '--story', `${EPIC}/${S3}`, '--json']);
  assert.equal(res.code, 0, res.output);
  const result = JSON.parse(res.stdout);
  assert.equal(result.landed, true, `the archived member did not block the chain: ${res.output}`);
  assert.ok(fs.readFileSync(path.join(dir, 'src.txt'), 'utf8').includes('story 3 work'), 'the chain landed on main');
  assert.equal(fs.existsSync(path.join(dir, EPIC, S2)), false, 'the archived story stays archived');
});

test('an in-flight dependent in a worktree still verifies and lands after its dependency is archived on main', { skip: process.platform === 'win32' && 'open bug (docs/DOGFOODING.md 2026-10-16): on Windows the landed worktree directory stays locked (EBUSY)' }, (t) => {
  const { dir } = repo(t, ['done', 'planned'], { tree: 's1 ── s2' });
  const added = run(dir, ['worktree', 'add', '--story', `${EPIC}/${S2}`]);
  assert.equal(added.code, 0, added.output);
  const wt = git(dir, ['worktree', 'list', '--porcelain']).split('\n').filter((l) => l.startsWith('worktree ')).map((l) => l.slice(9)).find((p) => p !== dir);
  assert.ok(fs.existsSync(path.join(wt, EPIC, S1, 'story.md')), "the worktree's branch carries the dependency's files");

  const archived = run(dir, ['archive', '--stories', EPIC]);
  assert.equal(archived.code, 0, archived.output);
  assert.equal(fs.existsSync(path.join(dir, EPIC, S1)), false);
  commit(dir, 'archive 08-01');

  assert.ok(fs.existsSync(path.join(wt, EPIC, S1, 'story.md')), 'the worktree is untouched by the archive');
  write(wt, 'src.txt', 'story 2 work\n');
  write(wt, `${EPIC}/${S2}/story.md`, storyFile(S2, 'done'));
  commit(wt, 'feat: story 2');
  const verify = run(wt, ['verify', '--story', `${EPIC}/${S2}`]);
  assert.equal(verify.code, 0, verify.output);

  const land = run(dir, ['worktree', 'land', path.basename(wt)]);
  assert.equal(land.code, 0, land.output);
  assert.ok(fs.readFileSync(path.join(dir, 'src.txt'), 'utf8').includes('story 2 work'), 'the dependent landed');
  assert.equal(fs.existsSync(path.join(dir, EPIC, S1)), false, 'the land did not bring the archived story back');
  assert.ok(index(dir).includes(`${EPIC}/${S1}`), 'its record is intact');
  assert.ok(fs.existsSync(path.join(dir, EPIC, S2, 'story.md')));
});

test('archive --stories with no epic does every live epic', (t) => {
  const { dir } = repo(t, ['done', 'planned']);
  write(dir, 'epics/epic-09-other/index.md', '# Epic 09 — Other\n\n## Stories\n\n1. [story-09-01-x](story-09-01-x/story.md) — x\n');
  write(dir, 'epics/epic-09-other/story-09-01-x/story.md', storyFile('story-09-01-x', 'done'));
  commit(dir, 'epic 09');

  const res = run(dir, ['archive', '--stories', '--json']);

  assert.equal(res.code, 0, res.output);
  assert.deepEqual(JSON.parse(res.stdout).archived.map((s) => s.rel).sort(), [`${EPIC}/${S1}`, 'epics/epic-09-other/story-09-01-x']);
  assert.ok(fs.existsSync(path.join(dir, EPIC, S2)));
});

test("an archived story's old red evidence does not fail audit --check", (t) => {
  const { dir } = repo(t, ['done', 'planned']);
  const runs = path.join(dir, '.coding-flow', 'runs');
  const evidence = (story, ok, name) => write(dir, `.coding-flow/runs/${name}-verify.json`, `${JSON.stringify({ ok, story, generatedAt: `2026-11-01T00:00:0${name.slice(-1)}.000Z`, commandSource: 'config', results: [] })}\n`);
  evidence(`${EPIC}/${S1}`, false, 'run-1');
  evidence(`${EPIC}/${S2}`, true, 'run-2');
  assert.notEqual(run(dir, ['audit', '--check']).code, 0, 'the red run fails the gate while the story is on disk');

  assert.equal(run(dir, ['archive', '--stories', EPIC]).code, 0);
  commit(dir, 'archive 08-01');

  const res = run(dir, ['audit', '--check']);
  assert.equal(res.code, 0, res.output);
  assert.doesNotMatch(res.output, new RegExp(S1));
  assert.ok(fs.existsSync(runs), 'the evidence itself is kept');
});
