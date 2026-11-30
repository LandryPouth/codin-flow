'use strict';

// Two spellings of one directory (a Windows 8.3 short name next to git's long
// one, a macOS /var symlink) must not turn `../repo-worktrees/x` into a climb to
// the users directory and back. A symlink stands in for the short name here.

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { relativePath } = require('../bin/lib/util');

test('relativePath reads through a second spelling of the same directory', (t) => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'coding-flow-relpath-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  fs.mkdirSync(path.join(base, 'real', 'repo'), { recursive: true });
  fs.mkdirSync(path.join(base, 'real', 'repo-worktrees', 'story-01-01-a'), { recursive: true });
  // A junction needs no admin right on Windows; a 'dir' symlink does.
  fs.symlinkSync(path.join(base, 'real'), path.join(base, 'alias'), process.platform === 'win32' ? 'junction' : 'dir');

  const cwd = path.join(base, 'alias', 'repo');
  const worktree = path.join(base, 'real', 'repo-worktrees', 'story-01-01-a');

  assert.equal(relativePath(cwd, worktree), '../repo-worktrees/story-01-01-a');
  assert.equal(relativePath(cwd, path.join(base, 'real', 'repo')), '.');
});

// 19-11 on the macOS CI: a land names its evidence before the file is read back,
// and a file that does not exist yet must still read through the second spelling
// of its directory (/var/… beside /private/var/…), never as a climb to the root.
test('relativePath reads a file that does not exist yet through a second spelling', (t) => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'coding-flow-relpath-missing-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  fs.mkdirSync(path.join(base, 'real', 'repo'), { recursive: true });
  fs.symlinkSync(path.join(base, 'real'), path.join(base, 'link'), process.platform === 'win32' ? 'junction' : 'dir');
  const missing = path.join(base, 'link', 'repo', '.coding-flow', 'runs', 'x-verify.json');
  assert.equal(relativePath(path.join(base, 'real', 'repo'), missing), '.coding-flow/runs/x-verify.json');
});
