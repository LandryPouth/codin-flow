'use strict';

// Story 19-09: a failed review is cleared by a new review round, not by a
// green verify. `review capture --verdict pass` right after a `fail` needs
// `--round <failed round + 1>` (or `--accept "<reason>"`); a STRICT story
// needs two consecutive passing rounds after a fail before `status` calls its
// review clean.

const { test } = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const CLI = path.join(__dirname, '..', 'bin', 'ai-flow.js');

function run(cwd, args) {
  try {
    const output = execFileSync(process.execPath, [CLI, ...args], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { code: 0, output };
  } catch (err) {
    return { code: err.status ?? 1, output: `${err.stdout || ''}${err.stderr || ''}` };
  }
}

function git(cwd, args) {
  execFileSync('git', args, { cwd, stdio: ['ignore', 'ignore', 'ignore'] });
}

function repoWithStory(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'coding-flow-review-rounds-'));
  const repo = path.join(base, 'repo');
  const storyRel = 'epics/epic-01-x/story-01-01-y';
  fs.mkdirSync(path.join(repo, storyRel), { recursive: true });
  fs.writeFileSync(path.join(repo, storyRel, 'story.md'), '# Story 01.01\n');
  git(repo, ['init', '-q']);
  git(repo, ['config', 'user.email', 'test@example.com']);
  git(repo, ['config', 'user.name', 'Test']);
  git(repo, ['config', 'commit.gpgsign', 'false']);
  assert.equal(run(repo, ['init']).code, 0);
  fs.writeFileSync(path.join(repo, '.gitignore'), '.coding-flow/runs/\n');
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '-m', 'base']);
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  return { repo, storyRel };
}

// The same STRICT shape status-review.test.js uses: a done story on a work
// branch whose diff touches a high-risk path.
function strictDoneStory(repo, storyRel) {
  git(repo, ['branch', '-M', 'main']);
  git(repo, ['checkout', '-q', '-b', 'work']);
  fs.appendFileSync(path.join(repo, storyRel, 'story.md'), '\n## Status: done\n');
  fs.writeFileSync(path.join(repo, 'payment.js'), 'module.exports = {};\n');
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '-m', 'mark done, touch a high-risk path']);
}

function standardDoneStory(repo, storyRel) {
  git(repo, ['branch', '-M', 'main']);
  git(repo, ['checkout', '-q', '-b', 'work']);
  fs.appendFileSync(path.join(repo, storyRel, 'story.md'), '\n## Status: done\n');
  fs.writeFileSync(path.join(repo, 'notes.txt'), 'plain change\n');
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '-m', 'mark done, plain change']);
}

function reviewFiles(repo) {
  const dir = path.join(repo, '.coding-flow', 'runs');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((name) => name.endsWith('-review.json')).sort();
}

function readReview(repo, name) {
  return JSON.parse(fs.readFileSync(path.join(repo, '.coding-flow', 'runs', name), 'utf8'));
}

function storyOf(repo, storyRel) {
  const { code, output } = run(repo, ['status', '--json']);
  assert.equal(code, 0, output);
  for (const epic of JSON.parse(output).epics) {
    for (const story of epic.stories) {
      if (story.path === storyRel) return story;
    }
  }
  throw new Error(`story ${storyRel} not found`);
}

function capture(repo, storyRel, ...extra) {
  return run(repo, ['review', 'capture', '--story', storyRel, ...extra]);
}

test('a pass right after a failed review, without a new round, is refused and writes nothing', (t) => {
  const { repo, storyRel } = repoWithStory(t);
  capture(repo, storyRel, '--verdict', 'fail', '--p1', '2');
  const before = reviewFiles(repo);

  const res = capture(repo, storyRel, '--verdict', 'pass');
  assert.notEqual(res.code, 0, res.output);
  assert.match(res.output, /a failed review is cleared by a new review of the whole diff, not by verify alone/);
  assert.match(res.output, /ai-flow review capture --story epics\/epic-01-x\/story-01-01-y --verdict pass --round 2/);
  assert.deepEqual(reviewFiles(repo), before, 'a refused capture writes no evidence');
  assert.equal(storyOf(repo, storyRel).review, 'fail');
});

test('a pass declared as the next round is captured with its round and the failed review it clears', (t) => {
  const { repo, storyRel } = repoWithStory(t);
  capture(repo, storyRel, '--verdict', 'fail', '--p1', '1');
  const [failed] = reviewFiles(repo);

  const res = capture(repo, storyRel, '--verdict', 'pass', '--round', '2');
  assert.equal(res.code, 0, res.output);
  const passed = reviewFiles(repo).find((name) => name !== failed);
  const evidence = readReview(repo, passed);
  assert.equal(evidence.round, 2);
  assert.equal(evidence.after, `.coding-flow/runs/${failed}`);
  assert.equal(readReview(repo, failed).round, 1, 'the first review of a story is round 1');

  const story = storyOf(repo, storyRel);
  assert.equal(story.review, 'pass');
  assert.equal(story.reviewRound, 2);
  assert.equal(story.reviewAfter, `.coding-flow/runs/${failed}`);
});

test('a round that skips a number is refused', (t) => {
  const { repo, storyRel } = repoWithStory(t);
  capture(repo, storyRel, '--verdict', 'fail', '--p1', '1');
  const before = reviewFiles(repo);

  const res = capture(repo, storyRel, '--verdict', 'pass', '--round', '3');
  assert.notEqual(res.code, 0, res.output);
  assert.match(res.output, /--round 3 .*round 2/);
  assert.deepEqual(reviewFiles(repo), before);
});

test('a STRICT story needs two consecutive passing rounds after a fail; a fail in between restarts the count', (t) => {
  const { repo, storyRel } = repoWithStory(t);
  strictDoneStory(repo, storyRel);

  assert.equal(capture(repo, storyRel, '--verdict', 'fail', '--p1', '1').code, 1);
  assert.equal(capture(repo, storyRel, '--verdict', 'pass', '--round', '2').code, 0);
  let story = storyOf(repo, storyRel);
  assert.equal(story.reviewRequired, true);
  assert.equal(story.review, 'confirming', 'one clean round after a fail is not enough for STRICT');
  assert.match(run(repo, ['status']).output, /review: pass — one more round required \(STRICT\)/);

  assert.equal(capture(repo, storyRel, '--verdict', 'fail', '--p1', '1', '--round', '3').code, 1);
  assert.equal(capture(repo, storyRel, '--verdict', 'pass', '--round', '4').code, 0);
  assert.equal(storyOf(repo, storyRel).review, 'confirming', 'a fail in between restarts the count');

  assert.equal(capture(repo, storyRel, '--verdict', 'pass', '--round', '5').code, 0);
  story = storyOf(repo, storyRel);
  assert.equal(story.review, 'pass');
  assert.doesNotMatch(run(repo, ['status']).output, /one more round required/);
});

test('a STANDARD story is clean after one passing round following a fail', (t) => {
  const { repo, storyRel } = repoWithStory(t);
  standardDoneStory(repo, storyRel);
  capture(repo, storyRel, '--verdict', 'fail', '--p1', '1');
  assert.equal(capture(repo, storyRel, '--verdict', 'pass', '--round', '2').code, 0);
  assert.equal(storyOf(repo, storyRel).review, 'pass');
});

test('with no failed review, a pass needs no new flag, and each capture is the next round', (t) => {
  const { repo, storyRel } = repoWithStory(t);
  assert.equal(capture(repo, storyRel, '--verdict', 'pass').code, 0);
  assert.equal(capture(repo, storyRel, '--verdict', 'pass').code, 0);
  const rounds = reviewFiles(repo).map((name) => readReview(repo, name).round);
  assert.deepEqual(rounds, [1, 2]);
  assert.equal(storyOf(repo, storyRel).review, 'pass');
});

test('--accept captures a pass after a fail without a round, and stores the reason', (t) => {
  const { repo, storyRel } = repoWithStory(t);
  capture(repo, storyRel, '--verdict', 'fail', '--p1', '1');
  const [failed] = reviewFiles(repo);

  const res = capture(repo, storyRel, '--verdict', 'pass', '--accept', 'the maintainer read the fix');
  assert.equal(res.code, 0, res.output);
  const evidence = readReview(repo, reviewFiles(repo).find((name) => name !== failed));
  assert.equal(evidence.acceptedRisk, 'the maintainer read the fix');
  assert.deepEqual(evidence.acceptedFor, ['round']);
  assert.equal(evidence.after, `.coding-flow/runs/${failed}`);
});

test('an --accept for open findings does not skip the STRICT confirming round; one for the round itself does', (t) => {
  const { repo, storyRel } = repoWithStory(t);
  strictDoneStory(repo, storyRel);
  capture(repo, storyRel, '--verdict', 'fail', '--p1', '1');

  const forFindings = capture(repo, storyRel, '--verdict', 'pass', '--round', '2', '--p1', '1', '--accept', 'take P1');
  assert.equal(forFindings.code, 0, forFindings.output);
  const latest = reviewFiles(repo).at(-1);
  assert.deepEqual(readReview(repo, latest).acceptedFor, ['open-findings']);
  assert.equal(storyOf(repo, storyRel).review, 'confirming', 'accepting a P1 is not accepting the missing round');

  capture(repo, storyRel, '--verdict', 'fail', '--p1', '1', '--round', '3');
  const forRound = capture(repo, storyRel, '--verdict', 'pass', '--accept', 'the maintainer read the fix');
  assert.equal(forRound.code, 0, forRound.output);
  assert.deepEqual(readReview(repo, reviewFiles(repo).at(-1)).acceptedFor, ['round']);
  assert.equal(storyOf(repo, storyRel).review, 'pass', 'the user accepted the round itself');
});

test('status --json keeps the history visible: passes in a row since the last fail, and whether a fail came before', (t) => {
  const { repo, storyRel } = repoWithStory(t);
  capture(repo, storyRel, '--verdict', 'pass');
  let story = storyOf(repo, storyRel);
  assert.equal(story.reviewCleanInARow, 1);
  assert.equal(story.reviewHadFail, false);

  capture(repo, storyRel, '--verdict', 'fail', '--p1', '1');
  capture(repo, storyRel, '--verdict', 'pass', '--round', '3');
  capture(repo, storyRel, '--verdict', 'pass', '--round', '4');
  story = storyOf(repo, storyRel);
  assert.equal(story.reviewCleanInARow, 2);
  assert.equal(story.reviewHadFail, true);
  assert.equal(story.reviewRound, 4);
});

test('--round takes only a plain whole number', (t) => {
  const { repo, storyRel } = repoWithStory(t);
  capture(repo, storyRel, '--verdict', 'fail', '--p1', '1');
  const before = reviewFiles(repo);
  for (const raw of ['0x2', '2e0', '2.0', ' 2']) {
    const res = capture(repo, storyRel, '--verdict', 'pass', '--round', raw);
    assert.notEqual(res.code, 0, `--round "${raw}" must be refused: ${res.output}`);
    assert.match(res.output, /--round must be a positive whole number/);
  }
  assert.deepEqual(reviewFiles(repo), before);
});

test('the plain output names the round', (t) => {
  const { repo, storyRel } = repoWithStory(t);
  const res = capture(repo, storyRel, '--verdict', 'pass');
  assert.equal(res.code, 0, res.output);
  assert.match(res.output, /\(epics\/epic-01-x\/story-01-01-y: pass, round 1\)/);
});

test('a pass after a fail with an open P1 and no new round names both refusals', (t) => {
  const { repo, storyRel } = repoWithStory(t);
  capture(repo, storyRel, '--verdict', 'fail', '--p1', '1');
  const res = capture(repo, storyRel, '--verdict', 'pass', '--p1', '1');
  assert.notEqual(res.code, 0);
  assert.match(res.output, /0 P0 and 1 P1 are open/);
  assert.match(res.output, /a failed review is cleared by a new review of the whole diff, not by verify alone/);
  assert.match(res.output, /--round 2/);
});

// Story 31-05: a nit costs no round. A pass whose findings are all P3 is captured
// as is, with no new round after it; 19-09's round rule still holds after a fail,
// and an open P1 still refuses the pass.
test('a pass with only P3 findings is captured without a new round; after a fail it is that fail\'s next round', (t) => {
  const { repo, storyRel } = repoWithStory(t);
  const first = capture(repo, storyRel, '--verdict', 'pass', '--p3', '2', '--json');
  assert.equal(first.code, 0, first.output);
  const evidence = JSON.parse(first.output);
  assert.equal(evidence.round, 1);
  assert.equal(evidence.findingCounts.p3, 2);
  assert.equal(evidence.acceptedRisk, undefined, 'nothing to accept');
  assert.equal(storyOf(repo, storyRel).review, 'pass');

  const { repo: failed, storyRel: story } = repoWithStory(t);
  capture(failed, story, '--verdict', 'fail', '--p1', '1');
  const unround = capture(failed, story, '--verdict', 'pass', '--p3', '2');
  assert.notEqual(unround.code, 0, 'a fail is still cleared by a review round');
  assert.match(unround.output, /--round 2/);
  const next = capture(failed, story, '--verdict', 'pass', '--p3', '2', '--round', '2', '--json');
  assert.equal(next.code, 0, next.output);
  assert.equal(JSON.parse(next.output).acceptedRisk, undefined);

  const p1 = capture(repo, storyRel, '--verdict', 'pass', '--p1', '1', '--p3', '2');
  assert.notEqual(p1.code, 0, 'an open P1 still refuses the pass');
  assert.match(p1.output, /1 P1 are open/);
});
