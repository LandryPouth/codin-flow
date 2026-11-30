'use strict';

// Story 29-01: `ai-flow scan` looks at the lines a diff added, and only those,
// for four defects; `verify` records it and reads a finding as a contrary signal.

const { test } = require('node:test');
const assert = require('node:assert');
const { spawnSync, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const CLI = path.join(__dirname, '..', 'bin', 'ai-flow.js');
const STORY = 'epics/epic-01/story-01-01-widget';

function run(cwd, args) {
  const res = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8' });
  return { code: res.status, out: `${res.stdout}${res.stderr}`, stdout: res.stdout };
}

function git(cwd, args) {
  execFileSync('git', args, { cwd, stdio: ['ignore', 'ignore', 'ignore'] });
}

function write(dir, file, content) {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), content);
}

// A git repository on `main` with `files` committed, then on a feature branch.
function repo(t, files = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'coding-flow-scan-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  git(dir, ['init', '-q', '-b', 'main']);
  git(dir, ['config', 'user.email', 'test@example.com']);
  git(dir, ['config', 'user.name', 'Test']);
  write(dir, 'package.json', JSON.stringify({ name: 'app', dependencies: { lodash: '1.0.0' } }));
  for (const [file, content] of Object.entries(files)) write(dir, file, content);
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', 'base']);
  git(dir, ['checkout', '-q', '-b', 'feat/x']);
  return dir;
}

function commit(dir) {
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', 'work']);
}

function scanJson(dir, extra = []) {
  const res = run(dir, ['scan', '--json', ...extra]);
  return { ...res, json: JSON.parse(res.stdout) };
}

const PLACEHOLDER = 'export function pay() {\n  throw new Error("not implemented");\n}\n';

// Criterion 1.
test('an added not-implemented throw is one finding at its line, exit 1', (t) => {
  const dir = repo(t, { 'src/a.ts': 'export const a = 1;\n' });
  write(dir, 'src/a.ts', `export const a = 1;\n${PLACEHOLDER}`);
  commit(dir);

  const res = run(dir, ['scan']);
  assert.equal(res.code, 1, res.out);
  const lines = res.stdout.split('\n').filter((l) => l.includes('placeholder.not_implemented'));
  assert.equal(lines.length, 1, res.out);
  assert.match(lines[0], /^src\/a\.ts:3 placeholder\.not_implemented — .* → /);
});

// Criterion 2.
test('the same throw already at the merge base and untouched is not reported, exit 0', (t) => {
  const dir = repo(t, { 'src/a.ts': PLACEHOLDER });
  write(dir, 'src/a.ts', `${PLACEHOLDER}export const b = 2;\n`);
  commit(dir);

  const res = scanJson(dir);
  assert.equal(res.code, 0, res.out);
  assert.deepEqual(res.json.findings, []);
});

// Criterion 3.
test('an import of a package declared nowhere and installed nowhere is a phantom; installed but undeclared is silent', (t) => {
  const dir = repo(t);
  write(dir, 'src/b.ts', 'import x from "left-pad-ultra";\nimport y from "lodash";\nexport default [x, y];\n');

  const phantom = scanJson(dir);
  assert.equal(phantom.code, 1, phantom.out);
  assert.deepEqual(phantom.json.findings.map((f) => [f.file, f.line, f.rule]), [['src/b.ts', 1, 'import.phantom_dependency']]);
  assert.match(phantom.json.findings[0].message, /left-pad-ultra/);

  write(dir, 'node_modules/left-pad-ultra/package.json', '{"name":"left-pad-ultra"}');
  const installed = scanJson(dir);
  assert.equal(installed.code, 0, installed.out);
  assert.deepEqual(installed.json.findings, []);
});

// Criterion 4.
test('a tsconfig paths alias clears the import, and a tsconfig whose strings hold /* still parses', (t) => {
  const dir = repo(t);
  write(dir, 'src/c.ts', 'import { y } from "@/lib/y";\nimport { z } from "@app/lib/z";\nexport default [y, z];\n');

  const without = scanJson(dir);
  assert.deepEqual(without.json.findings.map((f) => f.rule), ['import.phantom_dependency'], 'control: @app/ is a package name without the alias');

  write(dir, 'tsconfig.json', [
    '{',
    '  // aliases',
    '  "compilerOptions": {',
    '    /* the app */',
    '    "baseUrl": ".",',
    '    "paths": { "@/*": ["./src/*"], "@app/*": ["./src/*"], },',
    '  },',
    '}',
  ].join('\n'));
  const res = scanJson(dir);
  assert.equal(res.code, 0, res.out);
  assert.deepEqual(res.json.findings, []);
});

// Criterion 5.
test('a suppression with a reason hides the finding and is listed; without a reason the finding stays', (t) => {
  const dir = repo(t, { 'src/d.test.ts': 'test("a", () => {});\n' });
  write(dir, 'src/d.test.ts', 'test("a", () => {});\n// ai-flow-scan-ignore test.only -- debugging the flaky suite\nit.only("b", () => {});\n');

  const res = scanJson(dir);
  assert.equal(res.code, 0, res.out);
  assert.deepEqual(res.json.findings, []);
  assert.deepEqual(res.json.suppressed.map((s) => [s.file, s.line, s.rule, s.reason]), [['src/d.test.ts', 3, 'test.only', 'debugging the flaky suite']]);
  assert.match(run(dir, ['scan']).stdout, /src\/d\.test\.ts:3 test\.only suppressed — debugging the flaky suite/);

  write(dir, 'src/d.test.ts', 'test("a", () => {});\n// ai-flow-scan-ignore test.only\nit.only("b", () => {});\n');
  const bare = scanJson(dir);
  assert.equal(bare.code, 1, bare.out);
  assert.deepEqual(bare.json.findings.map((f) => [f.line, f.rule]), [[3, 'test.only']]);
  assert.deepEqual(bare.json.suppressed, []);
});

// Criterion 7.
test('--json parses and holds findings and suppressed', (t) => {
  const dir = repo(t);
  write(dir, 'src/e.js', 'const m = require("./missing");\nmodule.exports = m;\n');

  const res = scanJson(dir);
  assert.equal(res.code, 1);
  assert.ok(Array.isArray(res.json.findings) && Array.isArray(res.json.suppressed));
  assert.deepEqual(Object.keys(res.json.findings[0]).sort(), ['file', 'fix', 'line', 'message', 'rule']);
  assert.equal(res.json.findings[0].rule, 'import.broken_relative_path');
});

test('relative imports resolve with extensions, index files and .js written for a .ts file', (t) => {
  const dir = repo(t, { 'src/lib/index.ts': 'export {};\n', 'src/util.ts': 'export {};\n' });
  write(dir, 'src/f.ts', 'import "./lib";\nimport "./util.js";\nimport "./util";\nimport "../package.json";\nimport "./gone.js";\n');

  const res = scanJson(dir);
  assert.deepEqual(res.json.findings.map((f) => [f.line, f.rule]), [[5, 'import.broken_relative_path']]);
});

test('workspace packages, builtins, @types for a TypeScript file and import type are not phantoms', (t) => {
  const dir = repo(t, { 'packages/ui/package.json': '{"name":"@acme/ui"}' });
  write(dir, 'package.json', JSON.stringify({ name: 'app', devDependencies: { '@types/express': '5.0.0' } }));
  write(dir, 'src/g.ts', 'import { Button } from "@acme/ui";\nimport fs from "node:fs";\nimport path from "path/posix";\nimport { Request } from "express";\n');
  write(dir, 'src/h.js', 'import type { Response } from "express";\nconst e = require("express");\n');

  const res = scanJson(dir);
  assert.deepEqual(res.json.findings.map((f) => [f.file, f.line]), [['src/h.js', 2]]);
});

test('an import written inside a string, a comment or a template literal is text, not an import', (t) => {
  const dir = repo(t);
  write(dir, 'test/x.test.js', [
    'const fixture = `',
    'import x from "left-pad-ultra";',
    'it.only("inside a template", () => {});',
    '`;',
    "const line = 'it.only(\"in a string\")';",
    '// import y from "left-pad-mega";',
    'const r = /fit\\(/;',
  ].join('\n'));

  const res = scanJson(dir);
  assert.equal(res.code, 0, res.out);
  assert.deepEqual(res.json.findings, []);
});

test('a rename counts only the lines it changed; an untracked file counts whole', (t) => {
  const body = Array.from({ length: 20 }, (_, i) => `export const v${i} = ${i};`).join('\n');
  const dir = repo(t, { 'src/old.ts': `${body}\nthrow new Error("unimplemented");\n` });
  git(dir, ['mv', 'src/old.ts', 'src/new.ts']);
  fs.appendFileSync(path.join(dir, 'src/new.ts'), 'export const tail = 1;\n');
  commit(dir);
  write(dir, 'src/untracked.ts', 'export const a = 1;\nthrow new Error("stub");\n');

  const res = scanJson(dir);
  assert.deepEqual(res.json.findings.map((f) => [f.file, f.line, f.rule]), [['src/untracked.ts', 2, 'placeholder.not_implemented']]);
});

test('scan.rules off and scan.exclude silence a rule and a path; a bad scan config exits 2', (t) => {
  const dir = repo(t);
  write(dir, 'src/a.ts', PLACEHOLDER);
  write(dir, 'vendor/b.ts', 'import "./nowhere";\n');
  assert.equal(scanJson(dir).json.findings.length, 2);

  write(dir, '.coding-flow/config.json', JSON.stringify({ scan: { rules: { 'placeholder.not_implemented': 'off' }, exclude: ['vendor/**'] } }));
  const off = scanJson(dir);
  assert.equal(off.code, 0, off.out);

  write(dir, '.coding-flow/config.json', JSON.stringify({ scan: { rules: { 'no.such_rule': 'off' } } }));
  const bad = run(dir, ['scan']);
  assert.equal(bad.code, 2, bad.out);
  assert.match(bad.out, /no\.such_rule/);
});

// Windows CI: the project is reached through an 8.3 short name (RUNNER~1) that
// plain fs.realpathSync keeps and git expands, so `vendor/b.ts` was mapped to
// `../../runneradmin/.../vendor/b.ts` and escaped `scan.exclude`. Reproduced on
// every platform: a second spelling of the repository (a link) that a stubbed
// fs.realpathSync leaves alone, as Windows leaves a short name; .native resolves it.
test('scan.exclude holds when the project is reached through a spelling git does not print (Windows 8.3 short name)', (t) => {
  const dir = repo(t);
  write(dir, 'vendor/b.ts', 'import "./nowhere";\n');
  write(dir, '.coding-flow/config.json', JSON.stringify({ scan: { exclude: ['vendor/**'] } }));
  const alias = path.join(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'coding-flow-scan-alias-'))), 'RUNNER~1');
  t.after(() => fs.rmSync(path.dirname(alias), { recursive: true, force: true }));
  fs.symlinkSync(dir, alias, process.platform === 'win32' ? 'junction' : 'dir');

  const { scanDiff } = require('../bin/lib/scan');
  const realpathSync = fs.realpathSync;
  const keepsShortNames = (p) => path.resolve(String(p));
  keepsShortNames.native = realpathSync.native;
  fs.realpathSync = keepsShortNames;
  let result;
  try {
    result = scanDiff(alias, { mode: 'changed' });
  } finally {
    fs.realpathSync = realpathSync;
  }
  assert.deepEqual(result.findings, [], JSON.stringify(result.findings));
  assert.equal(result.scanned, 0);
});

test('exit codes: 2 for a bad range or argument, 3 outside a git repository; --staged and --diff read their own diff', (t) => {
  const dir = repo(t);
  assert.equal(run(dir, ['scan', '--diff', 'no-such-ref..HEAD']).code, 2);
  assert.equal(run(dir, ['scan', '--staged', '--diff', 'HEAD']).code, 2);
  assert.equal(run(dir, ['scan', '--bogus']).code, 2);

  const outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'coding-flow-scan-nogit-')));
  t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
  assert.equal(run(outside, ['scan']).code, 3);

  write(dir, 'src/s.ts', PLACEHOLDER);
  git(dir, ['add', 'src/s.ts']);
  write(dir, 'src/s.ts', 'export const fixed = 1;\n');
  const staged = scanJson(dir, ['--staged']);
  assert.deepEqual(staged.json.findings.map((f) => f.file), ['src/s.ts'], 'the index holds the placeholder');
  assert.deepEqual(scanJson(dir).json.findings, [], 'the working tree does not');

  commit(dir);
  write(dir, 'src/s.ts', PLACEHOLDER);
  commit(dir);
  assert.deepEqual(scanJson(dir, ['--diff', 'HEAD~1..HEAD']).json.findings.map((f) => f.line), [2]);
});

// Review round 1: the focused-test shapes the rule claims, and the test files it reads.
test('test.only: Playwright test.describe.only, .only.each, and a Cypress .cy.ts file are focused tests', (t) => {
  const dir = repo(t);
  write(dir, 'e2e/a.spec.ts', 'test.describe.only("checkout", () => {});\n');
  write(dir, 'src/b.test.ts', 'it.only.each([1, 2])("n %i", () => {});\ntest.only.each([3])("m %i", () => {});\n');
  write(dir, 'cypress/e2e/c.cy.ts', 'it.only("visits", () => {});\n');
  write(dir, 'src/d.test.ts', 'helpers.it.only("not a focus", () => {});\n');

  const res = scanJson(dir);
  assert.deepEqual(res.json.findings.map((f) => [f.file, f.line, f.rule]), [
    ['cypress/e2e/c.cy.ts', 1, 'test.only'],
    ['e2e/a.spec.ts', 1, 'test.only'],
    ['src/b.test.ts', 1, 'test.only'],
    ['src/b.test.ts', 2, 'test.only'],
  ]);
});

test('placeholder: throw Error(...) without new and a thrown NotImplementedError class are found', (t) => {
  const dir = repo(t);
  write(dir, 'src/p.ts', 'export function a() {\n  throw Error("not implemented");\n}\nexport function b() {\n  throw new NotImplementedError();\n}\nexport function c() {\n  throw new Error("refused");\n}\n');

  const res = scanJson(dir);
  assert.deepEqual(res.json.findings.map((f) => [f.line, f.rule]), [[2, 'placeholder.not_implemented'], [5, 'placeholder.not_implemented']]);
});

test('an added line beginning "++ " is a line of the file, not a diff header', (t) => {
  const dir = repo(t, { 'src/n.ts': 'let n = 0;\n' });
  write(dir, 'src/n.ts', 'let n = 0;\n++ n;\nthrow new Error("not implemented");\n');
  commit(dir);

  const res = scanJson(dir);
  assert.deepEqual(res.json.findings.map((f) => [f.file, f.line, f.rule]), [['src/n.ts', 3, 'placeholder.not_implemented']]);
});

test('--explain names what a rule matches and how it can be wrong', (t) => {
  const dir = repo(t);
  const res = run(dir, ['scan', '--explain', 'import.phantom_dependency']);
  assert.equal(res.code, 0);
  assert.match(res.stdout, /Can be wrong:/);
  assert.equal(run(dir, ['scan', '--explain', 'nope']).code, 2);
});

test('a source line the secret heuristic flags is masked in the finding', (t) => {
  const dir = repo(t);
  const key = `sk_live_${'a1B2c3D4e5F6'.repeat(2)}`;
  write(dir, 'src/k.ts', `throw new Error("not implemented: ${key}");\n`);

  const res = run(dir, ['scan']);
  assert.equal(res.code, 1, res.out);
  assert.doesNotMatch(res.out, new RegExp(key));
  assert.match(res.out, /\[masked\]/);
});

// --- verify -----------------------------------------------------------------

// `base` is committed with the install; `change` is the story's work (by
// default an added placeholder in src/pay.ts).
function verifyRepo(t, harness = {}, { base = {}, change = (dir) => write(dir, 'src/pay.ts', PLACEHOLDER) } = {}) {
  const dir = repo(t, base);
  assert.equal(run(dir, ['init', '--minimal']).code, 0);
  const configPath = path.join(dir, '.coding-flow', 'config.json');
  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  config.validation = { commands: ['node -e "process.exit(0)"'], quality: [] };
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
  const harnessPath = path.join(dir, '.coding-flow', 'harness.json');
  fs.writeFileSync(harnessPath, JSON.stringify({ ...JSON.parse(fs.readFileSync(harnessPath, 'utf8')), ...harness }, null, 2));
  write(dir, `${STORY}/spec.md`, '# Widget\n\n## Acceptance Criteria\n\n- [x] it works\n');
  write(dir, `${STORY}/plan.md`, '# Plan\n');
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', 'install']);
  git(dir, ['branch', '-f', 'main', 'HEAD']);
  change(dir);
  commit(dir);
  return dir;
}

function verify(dir, json = true) {
  const res = run(dir, ['verify', '--no-cache', '--story', STORY, '--test-exemption', 'scan fixture', ...(json ? ['--json'] : [])]);
  return json ? { ...res, json: JSON.parse(res.stdout.slice(res.stdout.indexOf('{'))) } : res;
}

// Criterion 6.
test('verify: strict project → NOT PROVEN with scan-finding naming file and line', (t) => {
  const dir = verifyRepo(t, { mode: 'strict' });

  const res = verify(dir);
  assert.equal(res.json.ok, false, res.out);
  assert.equal(res.json.commandsOk, true, res.out);
  const failure = res.json.contrary.failures.find((f) => f.signal === 'scan-finding');
  assert.ok(failure, JSON.stringify(res.json.contrary));
  assert.match(failure.detail, /src\/pay\.ts:2 placeholder\.not_implemented/);
  assert.deepEqual(res.json.scan.findings.map((f) => [f.file, f.line]), [['src/pay.ts', 2]]);

  const text = verify(dir, false);
  assert.match(text.out, /NOT PROVEN/);
  assert.match(text.out, /Scan: src\/pay\.ts:2 placeholder\.not_implemented/);
});

// Criterion 6.
test('verify: default project → verdict unchanged, the finding listed and in the evidence', (t) => {
  const dir = verifyRepo(t);

  const res = verify(dir);
  assert.equal(res.json.ok, true, res.out);
  assert.equal(res.code, 0, res.out);
  assert.deepEqual(res.json.contrary.warnings.scanFindings, ['src/pay.ts:2 placeholder.not_implemented']);
  assert.deepEqual(res.json.scan.suppressed, []);

  const text = verify(dir, false);
  assert.match(text.out, /1 scan finding/);
  assert.match(text.out, /Scan: src\/pay\.ts:2 placeholder\.not_implemented/);
});

test('verify: a scan that cannot run is not examined, never clean', (t) => {
  const dir = verifyRepo(t);
  const configPath = path.join(dir, '.coding-flow', 'config.json');
  fs.writeFileSync(configPath, JSON.stringify({ ...JSON.parse(fs.readFileSync(configPath, 'utf8')), scan: { exclude: 'not-a-list' } }));

  const res = verify(dir);
  assert.equal(res.json.scan.findings, undefined);
  assert.match(res.json.scan.notExamined, /scan\.exclude/);
  assert.match(verify(dir, false).out, /Scan: not examined/);
});

// Review round 1: a scan that looked at nothing is no clean scan where the run is enforced.
test('verify: strict project and a scan that cannot run → NOT PROVEN with scan-not-examined', (t) => {
  const dir = verifyRepo(t, { mode: 'strict' });
  fs.writeFileSync(path.join(dir, 'src/pay.ts'), 'export const pay = 1;\n');
  commit(dir);
  const configPath = path.join(dir, '.coding-flow', 'config.json');
  fs.writeFileSync(configPath, JSON.stringify({ ...JSON.parse(fs.readFileSync(configPath, 'utf8')), scan: { exclude: 'not-a-list' } }));

  const res = run(dir, ['verify', '--no-cache', '--story', STORY, '--test-exemption', 'scan fixture', '--policy-change', 'scan fixture', '--json']);
  const json = JSON.parse(res.stdout.slice(res.stdout.indexOf('{')));
  assert.equal(json.ok, false, res.out);
  assert.equal(json.commandsOk, true, res.out);
  const failure = json.contrary.failures.find((f) => f.signal === 'scan-not-examined');
  assert.ok(failure, JSON.stringify(json.contrary));
  assert.match(failure.detail, /scan\.exclude/);
});

test('verify: a green proof whose scan could not run is not replayed', (t) => {
  const dir = verifyRepo(t);
  const configPath = path.join(dir, '.coding-flow', 'config.json');
  fs.writeFileSync(configPath, JSON.stringify({ ...JSON.parse(fs.readFileSync(configPath, 'utf8')), scan: { exclude: 'not-a-list' } }));
  const args = ['verify', '--story', STORY, '--test-exemption', 'scan fixture'];

  const first = run(dir, args);
  assert.equal(first.code, 0, first.out);
  const second = run(dir, args);
  assert.equal(second.code, 0, second.out);
  assert.doesNotMatch(second.out, /already proved/);
});

// The shapes measured on bethl (develop~60..develop, 2026-11-25), replayed:
// the one real phantom it holds, and the 1 533 `@/` imports that must stay silent.
test('bethl shapes: a root script requiring an undeclared package is found; @/ aliases in a workspace app are not', (t) => {
  const dir = repo(t, { 'apps/web/package.json': '{"name":"web","dependencies":{"next":"15.0.0"}}' });
  write(dir, 'apps/web/tsconfig.json', '{ "compilerOptions": { "paths": { "@/*": ["./*"] } } }');
  write(dir, 'apps/web/lib/y.ts', 'export const y = 1;\n');
  write(dir, 'apps/web/app/page.tsx', 'import { y } from "@/lib/y";\nimport Link from "next/link";\nexport default () => y;\n');
  write(dir, 'scripts/design-system-pdf.mjs', 'import { createRequire } from "node:module";\nconst require = createRequire(import.meta.url);\nconst { chromium } = require("@playwright/test");\n');

  const res = scanJson(dir);
  assert.deepEqual(res.json.findings.map((f) => [f.file, f.line, f.rule]), [['scripts/design-system-pdf.mjs', 3, 'import.phantom_dependency']]);
});

// Review round 2: an untracked code file the scan cannot read is not a clean scan.
const cannotChmod = process.platform === 'win32' || (process.getuid && process.getuid() === 0);
test('an untracked code file the scan cannot read → scan exits 3, verify records it not examined', { skip: cannotChmod && 'chmod 000 does not deny a read here' }, (t) => {
  const dir = verifyRepo(t);
  write(dir, 'src/locked.ts', PLACEHOLDER);
  fs.chmodSync(path.join(dir, 'src/locked.ts'), 0o000);
  try {
    const res = run(dir, ['scan']);
    assert.equal(res.code, 3, res.out);
    assert.match(res.out, /could not run — .*src\/locked\.ts/);

    const v = verify(dir);
    assert.equal(v.json.scan.findings, undefined, v.out);
    assert.match(v.json.scan.notExamined, /src\/locked\.ts/);
  } finally {
    fs.chmodSync(path.join(dir, 'src/locked.ts'), 0o644);
  }
});

// Review round 2: the focused-test shapes still missed in round 1.
test('test.only: test.describe.parallel.only, test.describe.serial.only and it.only.each`table` are focused tests', (t) => {
  const dir = repo(t);
  write(dir, 'e2e/a.spec.ts', 'test.describe.parallel.only("p", () => {});\ntest.describe.serial.only("s", () => {});\n');
  write(dir, 'src/b.test.ts', 'it.only.each`\n  a | b\n`("t", () => {});\ntest.describe.parallel("not focused", () => {});\n');

  const res = scanJson(dir);
  assert.deepEqual(res.json.findings.map((f) => [f.file, f.line, f.rule]), [
    ['e2e/a.spec.ts', 1, 'test.only'],
    ['e2e/a.spec.ts', 2, 'test.only'],
    ['src/b.test.ts', 1, 'test.only'],
  ]);
});

// Review round 3: a rename from a path the scan skips brings its whole file in.
for (const from of ['src/pay.txt', 'fixtures/pay.ts']) {
  test(`a rename from ${from} (not scanned) to src/pay.ts counts every line as added; STRICT is NOT PROVEN`, (t) => {
    const dir = verifyRepo(t, { mode: 'strict' }, { base: { [from]: PLACEHOLDER }, change: (d) => { fs.mkdirSync(path.join(d, 'src'), { recursive: true }); git(d, ['mv', from, 'src/pay.ts']); } });

    const res = scanJson(dir);
    assert.equal(res.code, 1, res.out);
    assert.deepEqual(res.json.findings.map((f) => [f.file, f.line, f.rule]), [['src/pay.ts', 2, 'placeholder.not_implemented']]);

    const v = verify(dir);
    assert.equal(v.json.ok, false, v.out);
    assert.ok(v.json.contrary.failures.find((f) => f.signal === 'scan-finding'), JSON.stringify(v.json.contrary));
  });
}

test('a rename between two scanned code paths still counts only the lines it changed', (t) => {
  const dir = repo(t, { 'src/old.ts': PLACEHOLDER });
  git(dir, ['mv', 'src/old.ts', 'src/new.ts']);
  commit(dir);

  const res = scanJson(dir);
  assert.equal(res.code, 0, res.out);
  assert.deepEqual(res.json.findings, []);
});

// Review round 3: git calls a file with a NUL binary and lists no line of it.
test('a tracked code file git calls binary (a NUL in a string) is scanned whole', (t) => {
  const dir = repo(t);
  write(dir, 'src/bin.ts', 'export const z = "a\0b";\nthrow new Error("not implemented");\n');
  commit(dir);

  const res = scanJson(dir);
  assert.equal(res.code, 1, res.out);
  assert.deepEqual(res.json.findings.map((f) => [f.file, f.line, f.rule]), [['src/bin.ts', 2, 'placeholder.not_implemented']]);
});

// Review round 3: the base the scan read from is recorded and printed.
test('verify: the scan base is in the evidence and on the Scan: line', (t) => {
  const dir = verifyRepo(t);

  const res = verify(dir);
  assert.match(res.json.scan.base, /^[0-9a-f]{40}$/, res.out);
  assert.equal(res.json.scan.base, res.json.diffBase.mergeBase || res.json.scan.base);
  const text = verify(dir, false);
  assert.match(text.out, new RegExp(`Scan: 1 finding on the diff since ${res.json.scan.base}`));
});

// Review round 3: an added symlink is read as its target: not examined, never clean.
test('an added symlink with a code name is not examined: scan exits 3, verify records it', { skip: process.platform === 'win32' && 'symlinks need privileges on Windows' }, (t) => {
  const dir = verifyRepo(t, { mode: 'strict' }, {
    base: { 'src/real.txt': PLACEHOLDER },
    change: (d) => fs.symlinkSync('real.txt', path.join(d, 'src/pay.ts')),
  });

  const res = run(dir, ['scan']);
  assert.equal(res.code, 3, res.out);
  assert.match(res.out, /could not run — .*src\/pay\.ts \(a symlink/);
  const v = verify(dir);
  assert.equal(v.json.ok, false, v.out);
  assert.match(v.json.scan.notExamined, /src\/pay\.ts/);

  fs.symlinkSync('real.txt', path.join(dir, 'src/untracked.ts'));
  assert.match(run(dir, ['scan']).out, /src\/untracked\.ts \(a symlink/);
});

// Review round 3: a green proof that carries no scan was never scanned.
test('verify: a green proof with no scan field is not replayed', (t) => {
  const dir = verifyRepo(t);
  const args = ['verify', '--story', STORY, '--test-exemption', 'scan fixture'];
  assert.equal(run(dir, args).code, 0);
  assert.match(run(dir, args).out, /already proved/);

  const runs = path.join(dir, '.coding-flow', 'runs');
  for (const name of fs.readdirSync(runs).filter((n) => n.endsWith('-verify.json'))) {
    const evidence = JSON.parse(fs.readFileSync(path.join(runs, name), 'utf8'));
    delete evidence.scan;
    fs.writeFileSync(path.join(runs, name), JSON.stringify(evidence));
  }
  assert.doesNotMatch(run(dir, args).out, /already proved/);
});

// --- story 36-03: the scan is quiet on ordinary code ---------------------------

// Criterion 1 (36-03): a test file is told by the harness `testGlobs` too.
test('36-03: a test double under test/ that throws "not implemented" is quiet; a Mocha test/pay.js with it.only( is found', (t) => {
  const dir = repo(t);
  write(dir, 'test/helpers/fake-gateway.js', 'exports.charge = () => {\n  throw new Error("not implemented");\n};\n');
  write(dir, 'test/pay.js', 'describe("pay", () => {\n  it.only("charges", () => {});\n});\n');
  write(dir, 'src/pay.js', 'exports.pay = () => {\n  throw new Error("not implemented");\n};\n');

  const res = scanJson(dir);
  assert.equal(res.code, 1, res.out);
  assert.deepEqual(res.json.findings.map((f) => [f.file, f.line, f.rule]), [
    ['src/pay.js', 2, 'placeholder.not_implemented'],
    ['test/pay.js', 2, 'test.only'],
  ]);
});

// Criterion 2 (36-03): "stub" counts only as the whole message or its label.
test('36-03: "Cannot restore a stub…" is quiet; "stub", "stubbed" and "stub: …" are still findings', (t) => {
  const dir = repo(t);
  write(dir, 'src/sinon.js', 'exports.restore = () => {\n  throw new Error("Cannot restore a stub that was never wrapped");\n};\n');
  write(dir, 'src/a.js', 'exports.a = () => { throw new Error("stub"); };\n');
  write(dir, 'src/b.js', 'exports.b = () => { throw new Error(\'Stubbed\'); };\n');
  write(dir, 'src/c.js', 'exports.c = () => { throw new Error(`stub: pay the invoice`); };\n');

  const res = scanJson(dir);
  assert.equal(res.code, 1, res.out);
  assert.deepEqual(res.json.findings.map((f) => [f.file, f.rule]), [
    ['src/a.js', 'placeholder.not_implemented'],
    ['src/b.js', 'placeholder.not_implemented'],
    ['src/c.js', 'placeholder.not_implemented'],
  ]);
});

// Criterion 3 (36-03): a multi-line import is suppressed from above its first line.
test('36-03: an ignore comment above a multi-line import\'s first line suppresses its finding; one elsewhere does not', (t) => {
  const dir = repo(t);
  write(dir, 'src/m.ts', [
    '// ai-flow-scan-ignore import.phantom_dependency -- provided by the host app at runtime',
    'import {',
    '  a,',
    '  b,',
    '} from "host-only-sdk";',
    'export default [a, b];',
    '',
  ].join('\n'));
  write(dir, 'src/n.ts', [
    '// ai-flow-scan-ignore import.phantom_dependency -- not for the import below',
    'export const z = 1;',
    'import {',
    '  c,',
    '} from "left-pad-ultra";',
    'export default c;',
    '',
  ].join('\n'));

  const res = scanJson(dir);
  assert.equal(res.code, 1, res.out);
  assert.deepEqual(res.json.findings.map((f) => [f.file, f.line, f.rule]), [['src/n.ts', 5, 'import.phantom_dependency']]);
  assert.deepEqual(res.json.suppressed.map((s) => [s.file, s.line, s.rule, s.reason]), [
    ['src/m.ts', 5, 'import.phantom_dependency', 'provided by the host app at runtime'],
  ]);
});

// Criterion 4 (36-03): generated files are skipped by name and by header.
test('36-03: *.generated.ts, a // @generated first line, .min.mjs and .min.cjs are skipped; the same code elsewhere is found', (t) => {
  const dir = repo(t);
  write(dir, 'src/api.generated.ts', PLACEHOLDER);
  write(dir, 'src/client.ts', `// @generated by openapi-gen, do not edit\n${PLACEHOLDER}`);
  write(dir, 'src/vendor.min.mjs', PLACEHOLDER);
  write(dir, 'src/vendor.min.cjs', PLACEHOLDER);
  write(dir, 'src/real.ts', `// not @generated: written by hand\n${PLACEHOLDER}`);

  const res = scanJson(dir);
  assert.equal(res.code, 1, res.out);
  assert.deepEqual(res.json.findings.map((f) => [f.file, f.rule]), [['src/real.ts', 'placeholder.not_implemented']]);
  assert.equal(res.json.scanned, 1, res.out);
});

// Criterion 5 (36-03): a JSX comment's closing `*/}` is not part of the reason.
test('36-03: a JSX comment suppression records the reason without its closing */}', (t) => {
  const dir = repo(t);
  write(dir, 'src/page.tsx', [
    'export function Page() {',
    '  return (',
    '    <div>',
    '      {/* ai-flow-scan-ignore import.broken_relative_path -- lazy chunk */}',
    '      {import("./chunk-built-later")}',
    '    </div>',
    '  );',
    '}',
    '',
  ].join('\n'));
  write(dir, 'src/other.tsx', 'export function Other() {\n  return <div>{import("./also-missing")}</div>;\n}\n');

  const res = scanJson(dir);
  assert.deepEqual(res.json.suppressed.map((s) => [s.file, s.line, s.reason]), [['src/page.tsx', 5, 'lazy chunk']]);
  assert.deepEqual(res.json.findings.map((f) => [f.file, f.rule]), [['src/other.tsx', 'import.broken_relative_path']]);
});

// Criterion 6 (36-03): an ignore comment naming an unknown rule is named.
test('36-03: an ignore comment naming an unknown rule leaves the finding, which says so', (t) => {
  const dir = repo(t, { 'src/d.test.ts': 'test("a", () => {});\n' });
  write(dir, 'src/d.test.ts', 'test("a", () => {});\n// ai-flow-scan-ignore test-only -- debugging the flaky suite\nit.only("b", () => {});\n');

  const res = scanJson(dir);
  assert.equal(res.code, 1, res.out);
  assert.deepEqual(res.json.findings.map((f) => [f.line, f.rule]), [[3, 'test.only']]);
  assert.match(res.json.findings[0].message, /names an unknown rule "test-only"/);
  assert.deepEqual(res.json.suppressed, []);

  write(dir, 'src/d.test.ts', 'test("a", () => {});\n// ai-flow-scan-ignore test.only -- debugging the flaky suite\nit.only("b", () => {});\n');
  const known = scanJson(dir);
  assert.equal(known.code, 0, known.out);
  assert.equal(known.json.suppressed.length, 1, known.out);
});

// Criterion 7 (36-03): a suppression reaches the verify evidence and its Scan: line.
test('36-03 verify: a suppressed finding is in evidence.scan.suppressed and on the Scan: line', (t) => {
  const dir = verifyRepo(t, { mode: 'strict' }, {
    change: (d) => write(d, 'src/pay.ts', 'export function pay() {\n  // ai-flow-scan-ignore placeholder.not_implemented -- the abstract base, overridden per gateway\n  throw new Error("not implemented");\n}\n'),
  });

  const res = verify(dir);
  assert.equal(res.json.ok, true, res.out);
  assert.deepEqual(res.json.scan.findings, []);
  assert.deepEqual(res.json.scan.suppressed.map((s) => [s.file, s.line, s.rule, s.reason]), [
    ['src/pay.ts', 3, 'placeholder.not_implemented', 'the abstract base, overridden per gateway'],
  ]);
  const runs = path.join(dir, '.coding-flow', 'runs');
  const written = fs.readdirSync(runs).filter((n) => n.endsWith('-verify.json'))
    .map((n) => JSON.parse(fs.readFileSync(path.join(runs, n), 'utf8')));
  assert.ok(written.some((e) => e.scan && e.scan.suppressed.some((s) => s.reason === 'the abstract base, overridden per gateway')), 'written evidence');

  const text = verify(dir, false);
  assert.match(text.out, /Scan: src\/pay\.ts:3 placeholder\.not_implemented suppressed — the abstract base, overridden per gateway/);
});

// Criterion 8 (36-03): the run skill an agent reads names the scan and the way out.
test('36-03: the flow-run skill (template and generated copy) names ai-flow scan and the suppression with a reason', () => {
  for (const file of ['templates/.claude/skills/flow-run/SKILL.md', 'skills/flow-run/SKILL.md']) {
    const skill = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
    assert.match(skill, /`ai-flow scan`/, file);
    assert.match(skill, /`ai-flow scan --explain <rule>`/, file);
    assert.match(skill, /`\/\/ ai-flow-scan-ignore <rule> -- <reason>`/, file);
  }
});

// --- story 36-03, review round 1: quieter must not mean blind ------------------

function verifyWithPolicyChange(dir) {
  const res = run(dir, ['verify', '--no-cache', '--story', STORY, '--test-exemption', 'scan fixture', '--policy-change', 'scan fixture', '--json']);
  return { ...res, json: JSON.parse(res.stdout.slice(res.stdout.indexOf('{'))) };
}

function setTestGlobs(dir, globs) {
  const harnessPath = path.join(dir, '.coding-flow', 'harness.json');
  fs.writeFileSync(harnessPath, JSON.stringify({ ...JSON.parse(fs.readFileSync(harnessPath, 'utf8')), testGlobs: globs }, null, 2));
}

// P1: a `// @generated` header the diff added to an existing file hides nothing.
test('36-03 r1: a @generated header added to an existing file does not skip it; strict verify is NOT PROVEN', (t) => {
  const dir = verifyRepo(t, { mode: 'strict' }, {
    base: { 'src/pay.ts': 'export const a = 1;\n' },
    change: (d) => write(d, 'src/pay.ts', `// @generated\nexport const a = 1;\n${PLACEHOLDER}import x from "nopkg";\nexport default x;\n`),
  });

  const res = verify(dir);
  assert.equal(res.json.ok, false, res.out);
  assert.deepEqual(res.json.scan.findings.map((f) => [f.file, f.line, f.rule]), [
    ['src/pay.ts', 4, 'placeholder.not_implemented'],
    ['src/pay.ts', 6, 'import.phantom_dependency'],
  ]);
  assert.ok(res.json.contrary.failures.find((f) => f.signal === 'scan-finding'), JSON.stringify(res.json.contrary));
});

// P1/P2: a file skipped as generated is named, never silently dropped.
test('36-03 r1: a new file skipped as generated (by name or by header) is listed in skipped, in the evidence and on the Scan: line', (t) => {
  const dir = verifyRepo(t, { mode: 'strict' }, {
    base: { 'src/old.ts': '// @generated by codegen\nexport const a = 1;\n' },
    change: (d) => {
      write(d, 'src/pay.generated.ts', PLACEHOLDER);
      write(d, 'src/client.ts', `// @generated by openapi-gen\n${PLACEHOLDER}`);
      write(d, 'src/old.ts', `// @generated by codegen\nexport const a = 1;\n${PLACEHOLDER}`);
    },
  });

  const res = verify(dir);
  assert.deepEqual(res.json.scan.findings, []);
  assert.deepEqual(res.json.scan.skipped.map((s) => s.file), ['src/client.ts', 'src/old.ts', 'src/pay.generated.ts']);
  assert.ok(res.json.scan.skipped.every((s) => /generated/.test(s.reason)), JSON.stringify(res.json.scan.skipped));

  const text = verify(dir, false);
  assert.match(text.out, /Scan: src\/pay\.generated\.ts skipped — /);
  assert.match(text.out, /Scan: src\/client\.ts skipped — /);

  const cli = scanJson(dir, ['--diff', 'main..HEAD']);
  assert.deepEqual(cli.json.skipped.map((s) => s.file), ['src/client.ts', 'src/old.ts', 'src/pay.generated.ts']);
});

// P2: a rename from a scanned path into a skipped name is still scanned.
test('36-03 r1: a rename from src/pay.ts to src/pay.generated.ts still scans the lines it changed', (t) => {
  const body = Array.from({ length: 12 }, (_, i) => `export const v${i} = ${i};`).join('\n') + '\n';
  const dir = repo(t, { 'src/pay.ts': body });
  git(dir, ['mv', 'src/pay.ts', 'src/pay.generated.ts']);
  write(dir, 'src/pay.generated.ts', `${body}${PLACEHOLDER}`);
  commit(dir);

  const res = scanJson(dir);
  assert.equal(res.code, 1, res.out);
  assert.deepEqual(res.json.findings.map((f) => [f.file, f.line, f.rule]), [['src/pay.generated.ts', 14, 'placeholder.not_implemented']]);
});

// P2: widening `testGlobs` in the diff does not hide a placeholder, even declared.
test('36-03 r1: testGlobs widened to src/** with a --policy-change still finds the placeholder; strict verify is NOT PROVEN', (t) => {
  const dir = verifyRepo(t, { mode: 'strict' }, {
    change: (d) => {
      write(d, 'src/pay.ts', PLACEHOLDER);
      const harnessPath = path.join(d, '.coding-flow', 'harness.json');
      const harness = JSON.parse(fs.readFileSync(harnessPath, 'utf8'));
      setTestGlobs(d, [...(harness.testGlobs || []), 'src/**']);
    },
  });

  const res = verifyWithPolicyChange(dir);
  assert.equal(res.json.ok, false, res.out);
  assert.deepEqual(res.json.scan.findings.map((f) => [f.file, f.rule]), [['src/pay.ts', 'placeholder.not_implemented']]);
});

// P2: narrowing `testGlobs` in the diff does not hide a focused test the base calls a test.
test('36-03 r1: testGlobs narrowed to [] in the diff still finds it.only in a Mocha test/pay.js (the base globs count)', (t) => {
  const dir = verifyRepo(t, { mode: 'strict' }, {
    change: (d) => {
      write(d, 'test/pay.js', 'describe("pay", () => {\n  it.only("charges", () => {});\n});\n');
      setTestGlobs(d, []);
    },
  });

  const res = verifyWithPolicyChange(dir);
  assert.equal(res.json.ok, false, res.out);
  assert.deepEqual(res.json.scan.findings.map((f) => [f.file, f.line, f.rule]), [['test/pay.js', 2, 'test.only']]);
});

// P2: the default testGlobs (`**/spec/**`, `**/e2e/**`, `**/test/**`) do not hide placeholders.
test('36-03 r1: a placeholder in src/spec/, src/e2e/ or a nested test/ is found; only a root test/ or tests/ is quiet; .only in src/e2e/ is found', (t) => {
  const dir = repo(t);
  write(dir, 'src/spec/openapi.ts', PLACEHOLDER);
  write(dir, 'src/e2e/x.ts', PLACEHOLDER);
  write(dir, 'packages/api/test/helpers.ts', PLACEHOLDER);
  write(dir, 'tests/fake.ts', PLACEHOLDER);
  write(dir, 'src/e2e/login.js', 'describe("login", () => {\n  it.only("works", () => {});\n});\n');

  const res = scanJson(dir);
  assert.equal(res.code, 1, res.out);
  assert.deepEqual(res.json.findings.map((f) => [f.file, f.rule]), [
    ['packages/api/test/helpers.ts', 'placeholder.not_implemented'],
    ['src/e2e/login.js', 'test.only'],
    ['src/e2e/x.ts', 'placeholder.not_implemented'],
    ['src/spec/openapi.ts', 'placeholder.not_implemented'],
  ]);
});

// P2: "stub" as the first or last word of the message is a placeholder.
test('36-03 r1: "stub implementation", "This is a stub", "TODO stub", "stub - fill later", "method stub", "stubbed out" are findings; a stub mid-sentence is not', (t) => {
  const found = ['stub implementation', 'This is a stub', 'TODO stub', 'stub - fill later', 'method stub', 'stubbed out', 'Stub.'];
  const quiet = ['Cannot restore a stub that was never wrapped', 'Stubs cannot be restored twice', 'stubborn value'];
  const dir = repo(t);
  write(dir, 'src/s.ts', [...found, ...quiet].map((m, i) => `export function f${i}() { throw new Error("${m}"); }`).join('\n') + '\n');

  const res = scanJson(dir);
  assert.deepEqual(res.json.findings.map((f) => f.line), found.map((_, i) => i + 1), res.out);
});

// --- story 36-03, review round 2: the fixes are sound ---------------------------

// P3: a `@generated` header is the file's own only if the base opened with it.
test('36-03 r2: deleting the lines above a base @generated comment does not skip the file; a regenerated header is still skipped', (t) => {
  const dir = repo(t, {
    'src/pay.ts': '// Copyright Acme\n// @generated by hand, not really\nexport const a = 1;\n',
    'src/client.ts': '// @generated by openapi-gen v1\nexport const b = 1;\n',
  });
  write(dir, 'src/pay.ts', `// @generated by hand, not really\nexport const a = 1;\n${PLACEHOLDER}`);
  write(dir, 'src/client.ts', `// @generated by openapi-gen v2\nexport const b = 1;\n${PLACEHOLDER}`);
  commit(dir);

  for (const extra of [[], ['--diff', 'main..HEAD'], ['--diff', 'main...HEAD']]) {
    const res = scanJson(dir, extra);
    assert.deepEqual(res.json.findings.map((f) => [f.file, f.line, f.rule]), [['src/pay.ts', 4, 'placeholder.not_implemented']], `${extra.join(' ')}\n${res.out}`);
    assert.deepEqual(res.json.skipped.map((s) => s.file), ['src/client.ts'], res.out);
  }

  // Staged: the base is HEAD.
  write(dir, 'src/pay.ts', `// @generated by hand, not really\nexport const a = 1;\n${PLACEHOLDER}export const c = 2;\n`);
  git(dir, ['reset', '-q', '--soft', 'main']);
  const staged = scanJson(dir, ['--staged']);
  assert.deepEqual(staged.json.findings.map((f) => [f.file, f.rule]), [['src/pay.ts', 'placeholder.not_implemented']], staged.out);
});

// P3: with no harness at the base, the default testGlobs count for test.only.
test('36-03 r2 verify: no harness at the base and testGlobs [] in the tree still finds it.only in a Mocha test/pay.js (the default globs count)', (t) => {
  const dir = repo(t);
  assert.equal(run(dir, ['init', '--minimal']).code, 0);
  const configPath = path.join(dir, '.coding-flow', 'config.json');
  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  config.validation = { commands: ['node -e "process.exit(0)"'], quality: [] };
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
  write(dir, `${STORY}/spec.md`, '# Widget\n\n## Acceptance Criteria\n\n- [x] it works\n');
  write(dir, `${STORY}/plan.md`, '# Plan\n');
  git(dir, ['add', '-A']);
  git(dir, ['rm', '-q', '--cached', '.coding-flow/harness.json']);
  git(dir, ['commit', '-q', '-m', 'install without a harness']);
  git(dir, ['branch', '-f', 'main', 'HEAD']);
  assert.throws(() => git(dir, ['cat-file', '-e', 'main:.coding-flow/harness.json']));
  setTestGlobs(dir, []);
  write(dir, 'test/pay.js', 'describe("pay", () => {\n  it.only("charges", () => {});\n});\n');
  commit(dir);

  const res = verifyWithPolicyChange(dir);
  assert.deepEqual(res.json.scan.findings.map((f) => [f.file, f.line, f.rule]), [['test/pay.js', 2, 'test.only']], res.out);
});

// P3: "stub" as a noun in an ordinary message is not a placeholder.
test('36-03 r2: "stub server started", "Stub not found", "Unknown stub", "Invalid pay stub" are quiet; the labelled stubs are still found', (t) => {
  const found = ['stub', 'Stubbed', 'stub: pay', 'stub implementation', 'This is a stub', 'TODO stub', 'stub - fill later', 'method stub', 'stubbed out', 'Stub.', 'a stub!'];
  const quiet = ['stub server started', 'Stub not found', 'Unknown stub', 'Invalid pay stub', 'stub.restore is not a function', 'Cannot restore a stub that was never wrapped'];
  const dir = repo(t);
  write(dir, 'src/s.ts', [...found, ...quiet].map((m, i) => `export function f${i}() { throw new Error("${m}"); }`).join('\n') + '\n');

  const res = scanJson(dir);
  assert.deepEqual(res.json.findings.map((f) => f.line), found.map((_, i) => i + 1), res.out);
});

// P3: verify's scan reads the base harness of the project it is given, not of the cwd.
test('36-03 r2: scanForVerify reads the base testGlobs from the root it is given, wherever the process stands', (t) => {
  const dir = verifyRepo(t, { testGlobs: ['checks/**'] }, {
    change: (d) => {
      write(d, 'checks/pay.js', 'describe("pay", () => {\n  it.only("charges", () => {});\n});\n');
      setTestGlobs(d, []);
    },
  });
  const elsewhere = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'coding-flow-elsewhere-')));
  t.after(() => fs.rmSync(elsewhere, { recursive: true, force: true }));
  const script = `const { scanForVerify } = require(${JSON.stringify(path.join(__dirname, '..', 'bin', 'lib', 'scan.js'))});
process.stdout.write(JSON.stringify(scanForVerify(${JSON.stringify(dir)}, "main")));`;
  const out = execFileSync(process.execPath, ['-e', script], { cwd: elsewhere, encoding: 'utf8' });

  assert.deepEqual(JSON.parse(out).findings.map((f) => [f.file, f.line, f.rule]), [['checks/pay.js', 2, 'test.only']], out);
});
