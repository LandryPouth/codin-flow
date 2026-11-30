'use strict';

// Story 14-07: per-function CRAP and length read from an lcov report. These drive
// the measuring module on hand-written reports and sources, so each number below
// can be checked by hand: `crap = c² × (1 − cov)³ + c`, c = distinct BRDA lines + 1.

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { crapScore, parseLcovFunctions, measureFile } = require('../bin/lib/complexity');

const FIXTURES = path.join(__dirname, 'fixtures', 'complexity');

function dir(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'coding-flow-complexity-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

// A function of `branches` one-line `if`s, plus its lcov record: every line is a
// DA line, hit or not, and every `if` line a BRDA line.
function branchy(name, branches, { hit }) {
  const body = Array.from({ length: branches }, (_, i) => `  if (x === ${i}) return ${i};`);
  const source = [`function ${name}(x) {`, ...body, '  return -1;', '}', ''].join('\n');
  const last = branches + 3;
  const lcov = [
    'SF:src/branchy.js',
    `FN:1,${name}`,
    ...Array.from({ length: last }, (_, i) => `DA:${i + 1},${hit ? 1 : 0}`),
    ...body.map((_, i) => `BRDA:${i + 2},0,0,${hit ? 1 : 0}`),
    'end_of_record',
    '',
  ].join('\n');

  return { source, lcov };
}

function measure(t, file, source, lcov) {
  const root = dir(t);
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), source);

  return measureFile(root, file, parseLcovFunctions(lcov).get(file));
}

test('a function of 10 branch lines at 0% coverage has CRAP 132 (11² + 11)', (t) => {
  const { source, lcov } = branchy('route', 10, { hit: false });
  const [fn] = measure(t, 'src/branchy.js', source, lcov);

  assert.equal(fn.decisions, 11);
  assert.equal(fn.coverage, 0);
  assert.equal(fn.crap, 132);
  assert.equal(fn.length, 13);
});

test('the same function fully covered has CRAP 11', (t) => {
  const { source, lcov } = branchy('route', 10, { hit: true });
  const [fn] = measure(t, 'src/branchy.js', source, lcov);

  assert.equal(fn.coverage, 1);
  assert.equal(fn.crap, 11);
});

test('the formula, with partial coverage', () => {
  assert.equal(crapScore(1, 1), 1);
  assert.equal(crapScore(4, 0.5), 6);
  assert.equal(crapScore(11, 0), 132);
});

test('a coverage.py lcov for a .py file: functions found, bounded by the next FN', () => {
  const lcov = parseLcovFunctions(fs.readFileSync(path.join(FIXTURES, 'coverage-py.lcov'), 'utf8'));
  const fns = measureFile(FIXTURES, 'app.py', lcov.get('app.py'));

  assert.deepStrictEqual(fns.map(({ name, line, end }) => ({ name, line, end })), [
    { name: 'parse', line: 4, end: 9 },
    { name: 'Runner.run', line: 13, end: 17 },
    { name: 'main', line: 20, end: 21 },
  ]);
  assert.deepStrictEqual(fns.map((fn) => fn.decisions), [3, 2, 1]);
  assert.equal(fns[0].coverage, 5 / 6);
  assert.equal(fns[2].crap, 1);
});

test('an lcov 2 FN record carrying its end line is taken as written', (t) => {
  const source = 'def a():\n    return 1\n\n\ndef b():\n    return 2\n';
  const [a] = measure(t, 'm.py', source, 'SF:m.py\nFN:1,2,a\nFN:5,6,b\nDA:1,1\nDA:2,1\nend_of_record\n');

  assert.equal(a.end, 2);
});

// The brace cases story 13-06's ratchet measured, kept now that it is retired.
test('an inline callback that starts mid-line is measured whole', (t) => {
  const source = [
    'module.exports = items.map(function (item) {',
    '  const a = 1;',
    '  return item + a;',
    '});',
    '',
  ].join('\n');
  const [fn] = measure(t, 'src/cb.js', source, 'SF:src/cb.js\nFN:1,(anonymous_0)\nend_of_record\n');

  assert.equal(fn.length, 4);
});

test('an expression arrow inside a call is one line, whatever braces follow it', (t) => {
  const source = [
    'function f(dirty) {',
    '  report(',
    '    dirty.map((line) => `  ${line}`).join("\\n"),',
    '  );',
    '  return wrap(() => {',
    '    return 1;',
    '  });',
    '}',
    '',
  ].join('\n');
  const [, arrow] = measure(t, 'src/arrow.js', source, 'SF:src/arrow.js\nFN:1,f\nFN:3,(anonymous_1)\nend_of_record\n');

  assert.equal(arrow.end, 3);
  assert.equal(arrow.length, 1);
});

test('braces inside strings, templates, comments and regexes do not end a function', (t) => {
  const source = [
    'function tricky() {',
    "  const s = '}';",
    '  const t = `${"}"} }`;',
    '  // }',
    '  /* } */',
    '  const r = /[}]/;',
    '  return s + t + r;',
    '}',
    '',
    'function after() {}',
    '',
  ].join('\n');
  const [fn] = measure(t, 'src/t.js', source, 'SF:src/t.js\nFN:1,tricky\nFN:10,after\nend_of_record\n');

  assert.equal(fn.end, 8);
});

test('a nested function does not cut its parent short in a brace source', (t) => {
  const source = ['function outer() {', '  function inner() {', '    return 1;', '  }', '  return inner();', '}', ''].join('\n');
  const [outer, inner] = measure(t, 'src/n.js', source, 'SF:src/n.js\nFN:1,outer\nFN:2,inner\nend_of_record\n');

  assert.equal(outer.length, 6);
  assert.equal(inner.length, 3);
});

// Found in review (14-07): each made a function measure the wrong length.
test('V8 class field initializers are not a function, and a function entry is not a decision', (t) => {
  const source = ['class A {', '  x = 1;', '  f() {', '    return this.x;', '  }', '}', ''].join('\n');
  const lcov = 'SF:src/a.js\nFN:1,<instance_members_initializer>\nFN:3,f\nBRDA:1,0,0,1\nBRDA:3,1,0,1\nDA:1,1\nDA:3,1\nend_of_record\n';
  const fns = measure(t, 'src/a.js', source, lcov);

  assert.deepStrictEqual(fns.map(({ name, length, decisions }) => ({ name, length, decisions })), [{ name: 'f', length: 3, decisions: 1 }]);
});

test('a regex literal after return does not swallow the closing brace', (t) => {
  const source = ['function f(s) {', '  return /\\{/.test(s);', '}', '', 'function g() {}', ''].join('\n');
  const [f] = measure(t, 'src/r.js', source, 'SF:src/r.js\nFN:1,f\nFN:5,g\nend_of_record\n');

  assert.equal(f.end, 3);
});

test('a brace that never closes falls back to the next function, not one line', (t) => {
  const source = ['function f() {', '  const a = "unterminated', '  return a;', '', 'function g() {}', ''].join('\n');
  const [f] = measure(t, 'src/u.js', source, 'SF:src/u.js\nFN:1,f\nFN:5,g\nend_of_record\n');

  assert.equal(f.end, 3);
});

test('Kotlin is bounded by the next FN: an expression body does not span the next function', (t) => {
  const source = ['fun a() = 1', '', 'fun b(): Int {', '    return 2', '}', ''].join('\n');
  const [a] = measure(t, 'src/K.kt', source, 'SF:src/K.kt\nFN:1,a\nFN:3,b\nend_of_record\n');

  assert.equal(a.end, 1);
});

// Story 36-02: a regex literal inside a template interpolation once read a
// 10-line function as 452 lines (`guard.js` `absoluteGlob`, 29-04).
test('a regex holding {, } or a backtick inside an interpolation does not stretch the function', (t) => {
  const source = [
    'function absoluteGlob(x) {',
    '  const open = `${x.replace(/[*?[{\\\\]/g, "\\\\$&")}/`;',
    '  const close = `${x.replace(/}/g, "")}`;',
    '  const tick = `${x.replace(/`/g, "")}`;',
    '  return open + close + tick;',
    '}',
    '',
    'function after() {',
    '  return { a: 1 };',
    '}',
    '',
  ].join('\n');
  const [fn, after] = measure(t, 'src/g.js', source, 'SF:src/g.js\nFN:1,absoluteGlob\nFN:8,after\nend_of_record\n');

  assert.deepStrictEqual([fn.end, fn.length, fn.unsure], [6, 6, undefined]);
  assert.equal(after.end, 10);
});

test('a division or a comment holding / inside an interpolation is not read as a regex', (t) => {
  const source = [
    'function ratio(a, b, c) {',
    '  const share = `${a / b}% of ${a / b / c}`;',
    '  const note = `${a /* a { and a / */ + b}`;',
    '  const line = `${',
    '    a // the { here is a comment, / too',
    '  }`;',
    '  return share + note + line;',
    '}',
    '',
    'function after() {}',
    '',
  ].join('\n');
  const [fn] = measure(t, 'src/d.js', source, 'SF:src/d.js\nFN:1,ratio\nFN:10,after\nend_of_record\n');

  assert.deepStrictEqual([fn.end, fn.unsure], [8, undefined]);
});

test('a brace count that swallows the next function is unsure, and bounded by it', (t) => {
  // `if (x) /{/` is a regex, but after `)` the counter reads a division: the `{`
  // is counted and the body "closes" on the next function's brace.
  const source = [
    'function f(x) {',
    '  if (x) /{/.test(x);',
    '  return x;',
    '}',
    '',
    'function g() {',
    '  return 1;',
    '}',
    '',
  ].join('\n');
  const [f, g] = measure(t, 'src/s.js', source, 'SF:src/s.js\nFN:1,f\nFN:6,g\nend_of_record\n');

  assert.deepStrictEqual([f.end, f.unsure], [4, true]);
  assert.equal(g.unsure, undefined);
});

test('a body that never closes is unsure; a nested function is not', (t) => {
  const open = ['function f() {', '  const a = "unterminated', '  return a;', '', 'function g() {}', ''].join('\n');
  const [f] = measure(t, 'src/u.js', open, 'SF:src/u.js\nFN:1,f\nFN:5,g\nend_of_record\n');
  const nested = ['function outer() {', '  function inner() {', '    return 1;', '  }', '  return inner();', '}', ''].join('\n');
  const [outer, inner] = measure(t, 'src/n.js', nested, 'SF:src/n.js\nFN:1,outer\nFN:2,inner\nend_of_record\n');

  assert.equal(f.unsure, true);
  assert.deepStrictEqual([outer.unsure, inner.unsure], [undefined, undefined]);
});

// Story 36-02, review round 1.
test('a / after a postfix ++ or -- inside an interpolation is a division', (t) => {
  const source = [
    'function step(i, j) {',
    '  const s = `${i++ / 2} of {`;',
    '  const r = `${j-- / 2} of }`;',
    '  return s + r;',
    '}',
    '',
    'function after() {',
    '  return 1;',
    '}',
    '',
  ].join('\n');
  const [fn] = measure(t, 'src/p.js', source, 'SF:src/p.js\nFN:1,step\nFN:7,after\nend_of_record\n');

  assert.deepStrictEqual([fn.end, fn.unsure], [5, undefined]);
});

test('a template text line at column 0 holding an arrow is not a sibling function', (t) => {
  const body = Array.from({ length: 20 }, (_, i) => `  const v${i} = ${i};`);
  const source = ['function help(items) {', '  const text = `Usage:', 'Items: ${items.map((i) => i.name).join(", ")}',
    '${items.map((i) => `- ${i}`).join("\\n")}', '`;', ...body, '  return text;', '}', ''].join('\n');
  const [fn] = measure(t, 'src/h.js', source, 'SF:src/h.js\nFN:1,help\nFN:3,anonymous_1\nFN:4,anonymous_2\nend_of_record\n');

  assert.deepStrictEqual([fn.end, fn.length, fn.unsure], [27, 27, undefined]);
});

test('an expression-bodied arrow does not take its parent\'s closing line', (t) => {
  const source = [
    'function outer() {',
    '  const add = (a) =>',
    '    a + 1;',
    '}',
    '',
  ].join('\n');
  const [outer, add] = measure(t, 'src/e.js', source, 'SF:src/e.js\nFN:1,outer\nFN:2,add\nend_of_record\n');

  assert.equal(outer.end, 4);
  assert.deepStrictEqual([add.end, add.unsure], [3, undefined]);
});

// Story 36-02, review round 2.
test('a function starting on the closing line of a callback does not make it unsure', (t) => {
  const source = ['load().then((x) => {', '  use(x);', '}).catch((e) => {', '  log(e);', '});', ''].join('\n');
  const [then, caught] = measure(t, 'src/c.js', source, 'SF:src/c.js\nFN:1,anonymous_0\nFN:3,anonymous_1\nend_of_record\n');

  assert.deepStrictEqual([then.end, then.unsure, caught.end], [3, undefined, 5]);
});
