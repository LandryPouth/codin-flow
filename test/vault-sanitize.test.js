'use strict';

// What may leave a project for the vault (story 21-02): an allowlist, then the
// project's own secret detector. Table tests on the sanitizer, then the same
// hostile payloads through the writer, read back from a temp vault.

const { test } = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { sanitizePayload } = require('../bin/lib/vault-sanitize');
const { exportLanded, readmeText } = require('../bin/lib/vault');

// Built, never written whole: the guard would rightly refuse a literal token.
const TOKEN = ['gh', 'p_', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4'].join('');
const IDENTITY = { identity: ['someuser', 'somehost'] };

const BASE = { kind: 'landed', date: '2026-11-29', month: '2026-11', story: 'story-01-01-x', title: 'A clean title' };

test('a declared field with its declared shape is kept', () => {
  const payload = {
    ...BASE,
    epic: 'epic-01-y',
    mode: 'STRICT',
    rounds: 2,
    verdicts: ['fail', 'pass'],
    findings: { p0: 0, p1: 1, p2: 2, p3: 0 },
    pr: 72,
    proof: 'fresh',
    durationMin: 95,
    files: ['bin/lib/vault.js', 'test/vault.test.js'],
    findingTitles: ['Missing dry run'],
    metrics: { coverage: 91.5 },
  };
  const { value, dropped, refused } = sanitizePayload(payload, IDENTITY);
  assert.equal(refused, null);
  assert.deepEqual(dropped, []);
  assert.deepEqual(value, payload);
});

const HOSTILE = [
  ['an undeclared field (command output)', { output: 'npm ERR! at /home/x/project/index.js:3' }, 'output'],
  ['an undeclared field (stdout)', { stdout: 'PASS 12 tests' }, 'stdout'],
  ['an undeclared field (env)', { env: { HOME: '/home/x' } }, 'env'],
  ['an undeclared field (transcript)', { transcript: 'user: do it' }, 'transcript'],
  ['a title holding an absolute path', { title: 'Fix the crash in /home/x/project/a.js' }, 'title'],
  ['a title holding a Windows path', { title: 'Broken at C:\\Users\\x\\a.js' }, 'title'],
  ['a title holding the username', { title: 'Tested by someuser' }, 'title'],
  ['a title holding the hostname', { title: 'Ran on SomeHost' }, 'title'],
  ['a multi-line title (pasted output)', { title: 'line one\nline two' }, 'title'],
  ['a story that is not a slug', { story: '../../etc/passwd' }, 'story'],
  ['a count that is not an integer', { rounds: '2; rm -rf' }, 'rounds'],
  // Review round 1: what the first sanitizer kept.
  ['a title holding a file URL', { title: 'Opened file:///home/x/y' }, 'title'],
  ['a title holding a URL', { title: 'Moved to postgres://db:5432/x' }, 'title'],
  ['a title holding a one-segment absolute path', { title: 'see /etc for x' }, 'title'],
  ['a title holding a backslash path', { title: 'Users\\bob\\file' }, 'title'],
  ['a title holding user:pass@', { title: 'Log in as admin:hunter2@db' }, 'title'],
  ['a title holding an Obsidian embed', { title: 'See ![[Home]]' }, 'title'],
  ['a title holding an Obsidian link', { title: 'See [[inbox/x]]' }, 'title'],
  ['a title holding a line separator', { title: 'one\u2028two' }, 'title'],
  ['a title holding a bidi override', { title: 'abc\u202edcba' }, 'title'],
  ['a story naming the user', { story: 'story-01-someuser-fix' }, 'story'],
  ['an epic naming the host', { epic: 'epic-somehost' }, 'epic'],
  ['a project naming the user', { project: 'someuser-app' }, 'project'],
  ['a file list naming the user', { files: ['home/someuser/a.js'] }, 'files'],
  ['a metric key naming the host', { metrics: { somehost_ms: 3 } }, 'metrics'],
  // Review round 2: a path right after a backtick, a bracket or a `*`.
  ['a title holding a path in backticks', { title: 'Broke `/home/bob/app`' }, 'title'],
  ['a title holding a home path in backticks', { title: 'Leaked `~/.ssh/id_rsa`' }, 'title'],
  ['a title holding a path in brackets', { title: 'Read [/etc/shadow]' }, 'title'],
  ['a title holding a home path in stars', { title: 'Moved *~/secrets*' }, 'title'],
  ['a title holding a path in braces', { title: 'Wrote {/var/log/x}' }, 'title'],
  ["a title holding another user's home", { title: 'Copied ~bob/notes' }, 'title'],
  // Documented, not a leak: a slash command reads as an absolute path.
  ['a title naming a slash command', { title: 'Run /flow-run first' }, 'title'],
];

for (const [name, extra, field] of HOSTILE) {
  test(`dropped: ${name}`, () => {
    const { value, dropped, refused } = sanitizePayload({ ...BASE, ...extra }, IDENTITY);
    assert.equal(refused, null);
    assert.ok(dropped.includes(field), `${field} is dropped`);
    assert.equal(field in value, false);
  });
}

// Review round 2: the identity is matched on whole words, so a common user
// name (`root`, `node`, `runner`) no longer drops every slug that contains it.
test('the identity check matches whole words, not substrings', () => {
  const identity = { identity: ['root', 'node'] };
  const kept = sanitizePayload({ ...BASE, story: 'story-07-01-uprooted', epic: 'epic-07-nodes', title: 'Grassroots fix for nodemon' }, identity);
  assert.deepEqual(kept.dropped, []);
  assert.equal(kept.value.story, 'story-07-01-uprooted');
  for (const [field, value] of [['story', 'story-07-01-root-cause'], ['title', 'Runs as root'], ['metrics', { node_ms: 3 }], ['files', ['lib/node/a.js']]]) {
    const { dropped } = sanitizePayload({ ...BASE, [field]: value }, identity);
    assert.ok(dropped.includes(field), `${field} naming a whole word is dropped`);
  }
});

test('absolute and escaping paths are dropped from a file list, repo-relative ones kept', () => {
  const { value } = sanitizePayload({ ...BASE, files: ['/etc/passwd', 'src/a.js', '../outside.js', 'C:/x.js', '~/x'] }, IDENTITY);
  assert.deepEqual(value.files, ['src/a.js']);
});

test('the secret detector refuses the payload and names the field', () => {
  const { value, refused } = sanitizePayload({ ...BASE, findingTitles: [`leaked ${TOKEN}`] }, IDENTITY);
  assert.equal(value, null);
  assert.equal(refused.field, 'findingTitles');
  assert.equal(refused.pattern, 'GitHub token');
});

test('credentials written into a URL refuse the payload, even in a field the shapes would drop', () => {
  const { value, refused } = sanitizePayload({ ...BASE, title: 'Moved to postgres://admin:s3cr3t-pw@db.internal:5432/app' }, IDENTITY);
  assert.equal(value, null);
  assert.deepEqual(refused, { field: 'title', pattern: 'URL credentials' });
});

// --- through the writer, into a temp vault ------------------------------------

function project(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'coding-flow-vault-sanitize-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'app');
  const vault = path.join(dir, 'vault');
  fs.mkdirSync(root);
  // A vault is marked by its README (what `vault init` writes): nothing writes
  // into a folder without it.
  fs.mkdirSync(path.join(vault, 'coding-flow'), { recursive: true });
  fs.writeFileSync(path.join(vault, 'coding-flow', 'README.md'), readmeText());
  execFileSync('git', ['init', '-q'], { cwd: root });
  const env = { ...process.env, XDG_CONFIG_HOME: path.join(dir, 'xdg'), AI_FLOW_VAULT: vault };
  return { root, vault, env };
}

function filesUnder(dir) {
  return fs.readdirSync(dir, { recursive: true }).map(String).sort();
}

test('an events export with command output and absolute paths writes neither', (t) => {
  const { root, vault, env } = project(t);
  const result = exportLanded(
    [{ ...BASE, output: 'FAIL at /home/x/app/a.js', files: ['/home/x/app/a.js', 'lib/a.js'], title: 'Moved /srv/app/ data' }],
    { root, env },
  );
  assert.equal(result.rows, 1);

  const events = path.join(vault, 'coding-flow', 'projects', 'app', 'events', '2026-11.jsonl');
  const written = fs.readFileSync(events, 'utf8') + fs.readFileSync(path.join(vault, 'coding-flow', 'projects', 'app', 'landed', '2026-11.md'), 'utf8');
  assert.doesNotMatch(written, /FAIL at/);
  assert.doesNotMatch(written, /\/home\/x/);
  assert.doesNotMatch(written, /\/srv\/app/);
  const event = JSON.parse(fs.readFileSync(events, 'utf8').trim());
  assert.equal('output' in event, false);
  assert.equal('title' in event, false);
  assert.deepEqual(event.files, ['lib/a.js']);
});

test('a payload the secret detector fires on is refused, the field named, nothing written', (t) => {
  const { root, vault, env } = project(t);
  const before = filesUnder(vault);
  assert.throws(
    () => exportLanded([{ ...BASE, story: 'story-01-02-ok' }, { ...BASE, title: `token ${TOKEN}` }], { root, env }),
    /secret detector fired on the field "title" \(GitHub token\); nothing was written/,
  );
  assert.deepEqual(filesUnder(vault), before);
});

test("a project's own secretPatterns add to the defaults, they never switch them off", (t) => {
  const { root, vault, env } = project(t);
  fs.mkdirSync(path.join(root, '.coding-flow'));
  fs.writeFileSync(path.join(root, '.coding-flow', 'harness.json'), JSON.stringify({ secretPatterns: [{ name: 'house id', pattern: 'HOUSE-[0-9]{6}' }] }));
  const before = filesUnder(vault);
  assert.throws(() => exportLanded([{ ...BASE, title: `token ${TOKEN}` }], { root, env }), /field "title" \(GitHub token\)/);
  assert.throws(() => exportLanded([{ ...BASE, title: 'ticket HOUSE-123456' }], { root, env }), /field "title" \(house id\)/);
  assert.deepEqual(filesUnder(vault), before);
});
