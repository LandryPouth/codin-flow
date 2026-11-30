"use strict";

// Whether the proof reaches this change: patch coverage against the floor,
// tests weakened in the diff, open acceptance criteria and contrary signals —
// on top of coverage.js, which parses and measures the reports.

const fs = require("fs");
const path = require("path");

const { cwd } = require("./context");
const { currentTreeToken } = require("./identity");
const {
  loadCoverageReports,
  reportCandidates,
  packageOfFile,
  measurePatchCoverage,
  coverageTier,
  tierRank,
  resolveCoverageFloor,
} = require("./coverage");
const { readStoryPart, readStoryBundle, extractSection } = require("./story");
const { matchesPattern } = require("./util");
const { criterionItems, readSpecDrift } = require("./spec-drift");
const { readPolicyChanged, readBaseHarness } = require("./policy-drift");
const { defaultHighRiskPaths, defaultNonBehaviorGlobs, defaultHarnessConfig, harnessMode } = require("./harness-config");

// The default non-behavior entries that are also default high-risk paths: the
// migration and `.sql` globs (story 13-01).
const DEFAULT_MIGRATION_GLOBS = defaultNonBehaviorGlobs().filter((pattern) =>
  defaultHighRiskPaths().includes(pattern),
);
const {
  currentDiffBase,
  isScopedOut,
  changedFilesForCoverage,
  riskPathsInDiff,
  runGitText,
  changedLinesForCoverage,
  parseChangedText,
  deletedFilesInDiff,
  addedFilesInDiff,
} = require("./diff-scope");
const { tokensOf, bagOf, consume } = require("./test-tokens");
const {
  RISK_RANK,
  scoreStoryRisk,
  scoreDiffRisk,
  combineRisk,
  scoreCombinedRisk,
} = require("./risk");

// An escape hatch that leaves a mark. Some real changes cannot carry a test (a
// config-only cutover, a vendor bump); refusing them outright would only teach
// people to turn the gate off globally. So the story may declare an exemption —
// and it is copied verbatim into the evidence, printed on the verify, and carried
// into the PR body. The machine cannot judge the reason; it can make sure the
// claim is permanent and visible instead of silent.
function readTestExemption(storyDir) {
  if (!storyDir) {
    return null;
  }

  const bundle = readStoryBundle(storyDir);
  const text = extractSection(Object.values(bundle).join("\n\n"), "Test Exemption");

  return text.trim() ? text.trim() : null;
}

// A story's acceptance criteria are its claims. `verify` proves that the
// commands ran and passed; it has never had anything to say about the claims,
// so a story can go green with every criterion unimplemented. This does not fix
// that — it makes it visible. No gate, no verdict, no new configuration: the
// unticked claims are printed next to the green checkmark, and the reader
// decides.
//
// Deliberately NOT a binding from a criterion to a named test. That binding
// would be written by the same agent that writes the code, so it could only
// ever raise what the tool asserts on the agent's own word. The tool can accept
// a declaration that lowers its claim (`## Test Exemption`); it must not accept
// one that raises it. See docs/design-decisions.md entry 9.
function readAcceptanceCriteria(storyDir) {
  if (!storyDir) {
    return null;
  }

  const section = extractSection(readStoryPart(storyDir, "spec"), "Acceptance Criteria");

  if (!section.trim()) {
    return null;
  }

  const items = criterionItems(readStoryPart(storyDir, "spec"));

  // A criteria section written as prose rather than as a checklist is not a
  // defect to report — there is simply nothing countable in it.
  if (items.length === 0) {
    return null;
  }

  // A criterion is deferred on purpose when its line says `[~]` (the convention
  // `tasks.md` already uses) or when a `## Deferred Criteria` section names it.
  const named = deferredCriteriaNames(storyDir);
  const isDeferred = (item) =>
    item.state === "deferred" ||
    (item.state === "open" && named.some((name) => matchesDeferredName(name, normalizeCriterion(item.text))));

  return {
    total: items.length,
    unchecked: items.filter((item) => item.state !== "done" && !isDeferred(item)).map((item) => item.text),
    deferred: items.filter((item) => item.state !== "done" && isDeferred(item)).map((item) => item.text),
  };
}

// The criterion must appear in the deferred line (or equal it), never the other
// way round: a generic line such as "performance" must not defer every criterion
// that mentions it, and a one-word criterion must not hide inside any line.
function matchesDeferredName(name, criterion) {
  return name === criterion || (criterion.length >= 8 && name.includes(criterion));
}

function normalizeCriterion(text) {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

// The lines of a `## Deferred Criteria` section, normalised for matching. Too
// short a line is skipped: "a" would otherwise "name" every criterion.
function deferredCriteriaNames(storyDir) {
  const text = extractSection(Object.values(readStoryBundle(storyDir)).join("\n\n"), "Deferred Criteria");

  return text
    .split(/\r?\n/)
    .map((line) => normalizeCriterion(line.replace(/^\s*[-*]\s*(\[[ xX~]\]\s*)?/, "")))
    .filter((line) => line.length >= 8);
}

// The line-level verdict, or null when it cannot be established — in which case
// the caller keeps the test-file heuristic. Never guesses: a missing report, an
// unparseable one, or one written before this run all mean "no line-level
// answer", not "uncovered".
function evaluatePatchCoverage({ config, behaviorFiles, testFiles = [], startedAt }) {
  // `testFiles` here are the ones that count as proof: strengthened or neutral,
  // never weakened-only (see scanTestWeakening).
  // Freshness is per report: a package whose report predates the run is ignored
  // on its own, and the others still count. A months-old lcov quietly waving a
  // change through is the failure this guards against.
  const report = loadCoverageReports(cwd, {
    candidates: reportCandidates(cwd, config.coverageReports),
    since: startedAt,
  });

  if (!report) {
    return null;
  }

  const changedLines = changedLinesForCoverage();
  const scoped = {};

  for (const file of behaviorFiles) {
    if (changedLines[file]) {
      scoped[file] = changedLines[file];
    }
  }

  if (Object.keys(scoped).length === 0) {
    return null;
  }

  const measured = measurePatchCoverage({
    report,
    changedLinesByFile: scoped,
  });

  // A behaviour file outside every report's package falls back to the test-file
  // rule for ITS package; the run's rung is the weakest of the two parts.
  const unprovenUnmeasured = measured.unmeasured.filter((file) => {
    const pkg = packageOfFile(cwd, file);
    return !testFiles.some((test) => packageOfFile(cwd, test) === pkg);
  });

  // Nothing executable changed and nothing unmeasured (comments, formatting) —
  // no line-level claim to make, so defer to the heuristic rather than report a
  // vacuous 100%.
  if (measured.totalLines === 0 && measured.unmeasured.length === 0) {
    return null;
  }

  const min = Number.isFinite(config.minPatchCoverage) ? config.minPatchCoverage : 80;

  return {
    ...measured,
    min,
    ok: measured.totalLines === 0 ? true : measured.percent >= min,
    unprovenUnmeasured,
    report: {
      path: report.path,
      format: report.format,
      reports: report.reports,
    },
  };
}

// --- Weakened tests -------------------------------------------------------
//
// The `evidence` rung is earned when a behaviour file and a test file both appear
// in the diff. Until now the *direction* of the test change was never read, so the
// cheapest way past the gate was to touch a test — and deleting an assertion,
// adding `.skip`, or removing the file outright all count as touching one. That is
// a hole in the proof, not a missing feature, and an agent does not have to be
// adversarial to fall into it: "the test was failing, so I removed the assertion"
// is an ordinary move.
//
// These are regexes over a diff, not a parse. They cannot tell a weakened test
// from a legitimately refactored one, which is why the result never blocks on its
// own — it only withholds the `evidence` rung from a diff whose test changes are
// *exclusively* weakening, and reports what it saw at every other rung.

// `.only` is deliberately in this list. It does not skip the test it marks; it
// silently skips every other test in the file, which is worse and easier to spot.
const SKIP_MARKERS = [
  /\.skip\s*\(/,
  /\.only\s*\(/,
  /\b(?:xit|xdescribe|xtest|xcontext)\s*\(/,
  /\b(?:it|test|describe)\.todo\s*\(/,
  /@pytest\.mark\.skip/,
  /@unittest\.skip/,
  /#\[ignore\]/,
  /\bt\.Skip(?:Now)?\s*\(/,
  /@(?:Ignore|Disabled)\b/,
];

// Markers only feed the WEAKENING signal (assertions removed), and are counted
// exactly as before story 19-08: whole raw lines. That story only narrows what
// STRENGTHENS (see `strengtheningOf`); reading markers through the token lexer
// made the weakening signal looser on diff-hunk fragments (plan.md, round 4).
const ASSERTION_MARKERS = [
  /\bexpect\s*\(/,
  /\bassert(?:_\w+|[A-Z]\w*)?\s*[(.]/,
  /\bshould\b/,
  /\bXCTAssert\w*\s*\(/,
  /\b(?:EXPECT|ASSERT)_\w+\s*\(/,
  /\brequire\.\w+\s*\(/,
  /\bt\.(?:is|deepEqual|throws|truthy|falsy)\s*\(/,
];

const countMatching = (lines, patterns) =>
  lines.filter((line) => patterns.some((pattern) => pattern.test(line))).length;
const countSkipMarkers = (lines) => countMatching(lines, SKIP_MARKERS);

// Story 19-08: a test edit strengthens unless it is provably neutral. Across
// every test file of the diff together, the code added is matched against the
// code removed (deleted and moved files included): a file whose added code is
// all found there only moved, renamed, re-split or reformatted test code. Each
// file is matched against its own removed code first, then against what is left
// of the others'. A leftover identifier, number or operator is new test code,
// whatever its framework; leftover strings alone (a renamed title, a changed
// message) are not.
function strengtheningOf(changes, removedElsewhere) {
  const pool = bagOf(removedElsewhere);
  const leftovers = new Map();

  for (const [file, change] of changes) {
    const own = bagOf(tokensOf(change.removed));
    leftovers.set(file, consume(own, tokensOf(change.added)));

    // What a file removed and did not take back itself is free for the others.
    for (const [token, count] of own) pool.set(token, (pool.get(token) || 0) + count);
  }

  const strengthened = new Set();
  for (const [file, left] of leftovers) {
    if (consume(pool, left).some((token) => !token.string)) strengthened.add(file);
  }

  return strengthened;
}

// The WEAKENING signal, exactly as before story 19-08 (efede92): the unstaged,
// staged and merge-base diffs summed, markers on raw lines, every deleted test
// file reported. Story 19-08 only narrows what STRENGTHENS; nothing here may
// change, or the gate gets looser somewhere (plan.md, re-scope).
function weakeningAsBefore(isTest) {
  const byFile = {};
  const { mergeBase } = currentDiffBase(cwd);
  const diffs = [["diff", "--find-renames"], ["diff", "--find-renames", "--cached"]];

  if (mergeBase) {
    diffs.push(["diff", "--find-renames", mergeBase]);
  }

  for (const argsForGit of diffs) {
    for (const [file, change] of Object.entries(parseChangedText(runGitText(argsForGit)))) {
      if (isTest(file)) {
        byFile[file] = byFile[file] || { added: [], removed: [] };
        byFile[file].added.push(...change.added);
        byFile[file].removed.push(...change.removed);
      }
    }
  }

  const findings = [];

  for (const file of deletedFilesInDiff().filter(isTest)) {
    findings.push({ file, signal: "deleted", detail: "the test file was removed" });
    delete byFile[file];
  }

  const unweakened = [];

  for (const [file, change] of Object.entries(byFile)) {
    const skipsAdded = countMatching(change.added, SKIP_MARKERS) - countMatching(change.removed, SKIP_MARKERS);
    const assertionDelta = countMatching(change.added, ASSERTION_MARKERS) - countMatching(change.removed, ASSERTION_MARKERS);

    if (skipsAdded > 0) {
      findings.push({ file, signal: "skipped", detail: `${skipsAdded} skip/only marker(s) added` });
    }

    if (assertionDelta < 0) {
      findings.push({ file, signal: "assertions-removed", detail: `${Math.abs(assertionDelta)} more assertion(s) removed than added` });
    }

    if (skipsAdded <= 0 && assertionDelta >= 0) {
      unweakened.push(file);
    }
  }

  return { findings, unweakened };
}

// What each test file adds, for the STRENGTHEN side only: one diff against the
// base (working tree included), untracked test files read whole — one that
// replaces a deleted test file (an `mv` not yet staged) is compared to it —
// and the deleted files' code free for any file to take back.
function testChangesForStrength(isTest) {
  const byFile = {};
  const base = scanBase();

  for (const argsForGit of base ? [["diff", "--find-renames", base]] : [["diff", "--find-renames"], ["diff", "--find-renames", "--cached"]]) {
    for (const [file, change] of Object.entries(parseChangedText(runGitText(argsForGit)))) {
      if (isTest(file)) {
        byFile[file] = byFile[file] || { added: [], removed: [] };
        byFile[file].added.push(...change.added);
        byFile[file].removed.push(...change.removed);
      }
    }
  }

  // Every name here is from the repository top, as `git diff` gives them.
  const top = runGitText(["rev-parse", "--show-toplevel"]).trim() || cwd;
  const oldLines = (file) => runGitText(["show", `${base || "HEAD"}:${file}`]).split(/\r?\n/);
  const deleted = new Map(deletedFilesInDiff().filter(isTest).map((file) => {
    const lines = oldLines(file);
    return [file, { lines, tokens: tokensOf(lines) }];
  }));

  for (const file of addedFilesInDiff().filter(isTest)) {
    if (!byFile[file]) {
      const lines = readTestText(path.join(top, file));
      // Binary or oversized: never read as test code, so it never strengthens.
      if (!lines) continue;
      const moved = closestDeleted(lines, deleted);
      byFile[file] = { added: lines, removed: moved ? moved.lines : [] };
      if (moved) deleted.delete(moved.file);
    }
  }

  for (const file of deletedFilesInDiff()) delete byFile[file];

  return { changes: Object.entries(byFile), removedElsewhere: [...deleted.values()].flatMap((old) => old.tokens) };
}

// Per test file: did this diff make it stronger, weaker, or neither? Weaker is
// read exactly as before (efede92). Stronger can only be narrower, by
// construction: efede92's verdict is computed first, from the same classifier
// and names (`classifyChangedFiles`); when it would have failed nothing
// strengthens, and when it would have passed, the strengthened files are those
// of ITS test-file list, unweakened, that add code which is not provably
// neutral. The token scan only removes files from that list, never adds one.
function scanTestWeakening(config) {
  const isTest = (file) => config.testGlobs.some((pattern) => matchesPattern(file, pattern)) && !isScopedOut(file, config);
  const { findings, unweakened } = weakeningAsBefore(isTest);
  const weakenedFiles = [...new Set(findings.map((f) => f.file))];
  const { testFiles } = classifyChangedFiles(config);
  const passedBefore = unweakened.length > 0 || (testFiles.length > 0 && findings.length === 0);
  const { changes, removedElsewhere } = testChangesForStrength(isTest);
  const adding = strengtheningOf(changes, removedElsewhere);
  const prefix = runGitText(["rev-parse", "--show-prefix"]).trim();
  // The scan names files from the repository top; an untracked file in
  // `testFiles` is named from the project.
  const scanned = (file) => (adding.has(file) || !prefix ? file : `${prefix}${file}`);
  const weakened = new Set(weakenedFiles);
  const strengthened = passedBefore
    ? [...new Set(testFiles.map(scanned).filter((file) => adding.has(file) && !weakened.has(file)))]
    : [];
  const neutral = changes.map(([file]) => file).filter((file) => !adding.has(file) && !weakened.has(file));
  const heldBack = [...adding].filter((file) => !strengthened.includes(file) && !weakened.has(file));

  return { findings, strengthened, neutral, heldBack, prefix, weakenedFiles, unweakened };
}

// The merge base, else HEAD when there is one: the single tree the scan diffs
// the working tree against.
function scanBase() {
  const { mergeBase } = currentDiffBase(cwd);
  return mergeBase || (runGitText(["rev-parse", "--verify", "-q", "HEAD"]).trim() ? "HEAD" : null);
}

// An untracked test file's lines, or null when it is not text worth reading:
// unreadable, over 1 MB, or holding a NUL byte (a binary snapshot).
const MAX_TEST_TEXT_BYTES = 1024 * 1024;

function readTestText(file) {
  try {
    if (fs.statSync(file).size > MAX_TEST_TEXT_BYTES) return null;
    const text = fs.readFileSync(file, "utf8");
    return text.includes("\0") ? null : text.split(/\r?\n/);
  } catch {
    return null;
  }
}

// The deleted test file an untracked one most resembles, when at least half
// of their tokens are shared: a move, possibly edited or reformatted. Used to
// name the file once and to read its weakening against what it was; what
// strengthens is decided by `strengtheningOf`.
function closestDeleted(lines, deleted) {
  const mine = tokensOf(lines);
  let best = null;

  for (const [file, old] of deleted) {
    const shared = mine.length - consume(bagOf(old.tokens), mine).length;
    const score = shared / Math.max(mine.length, old.tokens.length, 1);

    if (score >= 0.5 && (!best || score > best.score)) {
      best = { file, lines: old.lines, score };
    }
  }

  return best;
}

// Test files in the diff that neither strengthen nor weaken: the scan's neutral
// ones, plus a changed test file it saw no text change in (a pure rename, a
// binary snapshot).
function neutralTestFiles(testFiles, weakening) {
  const decided = new Set([...weakening.strengthened, ...weakening.weakenedFiles, ...(weakening.heldBack || [])]);
  const scanned = new Set([...decided, ...weakening.neutral]);
  // An untracked file arrives named from the project, not the top: one name each.
  const fromTop = (file) => (weakening.prefix && scanned.has(`${weakening.prefix}${file}`) ? `${weakening.prefix}${file}` : file);
  return [...new Set([...weakening.neutral, ...testFiles.map(fromTop).filter((file) => !decided.has(file))])];
}

function untestedReason(behaviorFiles, weakened, neutral) {
  const changed = `${behaviorFiles.length} behavior file(s) changed (${listFiles(behaviorFiles)})`;

  if (neutral.length > 0) {
    return (
      `${changed} and no test file adds new test code: ${neutral.length} only moved, renamed or reformatted ` +
      `(${listFiles(neutral)})${weakened ? ", the others were weakened" : ""}. ` +
      "To prove the change, add a test or an assertion that exercises the change, or produce a coverage report " +
      "(lcov.info or coverage-final.json) so its lines are measured."
    );
  }

  return weakened
    ? `${changed} and every test file in the diff was weakened. Touching a test is not the same as covering a change.`
    : `${changed} and no test file did. A green suite that was already green proves nothing about this change.`;
}

function listFiles(files, max = 3) {
  return files.slice(0, max).join(", ") + (files.length > max ? ` (+${files.length - max} more)` : "");
}

// What the diff changed, split the way every gate reads it: test files (proof),
// behavior files (what proof is owed for), and excluded files (prose,
// generated output). Shared with `claim.js` so a refactor claim and the coverage
// gate never disagree about which file is which.
function classifyChangedFiles(config) {
  const changedFiles = changedFilesForCoverage();
  const testFiles = changedFiles.filter((file) =>
    config.testGlobs.some((pattern) => matchesPattern(file, pattern)),
  );
  // A migration is behavior: letting non-behavior win made `DROP COLUMN` read as
  // "docs only". The non-behavior patterns that yield are the ones listed in
  // `highRiskPaths` too, plus the default overlap (`**/migrations/**`,
  // `**/*.sql`) so that a project's own `highRiskPaths` (`db/migrations/**`)
  // still catches them. A file matching a yielding pattern is behavior when it
  // also matches a high-risk path. A file merely sitting under a high-risk
  // directory (`packages/auth/tsconfig.json`, `docs/auth/setup.md`) stays
  // excluded, a `.sql` matching no high-risk path stays excluded, and prose is
  // never behavior, even inside `migrations/`.
  const riskPatterns = Array.isArray(config.highRiskPaths) ? config.highRiskPaths : defaultHighRiskPaths();
  const yielding = new Set([...riskPatterns, ...DEFAULT_MIGRATION_GLOBS]);
  const yieldingNonBehavior = config.nonBehaviorGlobs.filter((pattern) => yielding.has(pattern));
  const isMigration = (file) =>
    yieldingNonBehavior.some((pattern) => matchesPattern(file, pattern)) &&
    riskPatterns.some((pattern) => matchesPattern(file, pattern));
  const isExcluded = (file) =>
    config.nonBehaviorGlobs.some((pattern) => matchesPattern(file, pattern)) &&
    (matchesPattern(file, "**/*.md") || !isMigration(file));
  const excluded = changedFiles.filter((file) => !testFiles.includes(file) && isExcluded(file));
  const behaviorFiles = changedFiles.filter((file) => !excluded.includes(file) && !testFiles.includes(file));

  return { changedFiles, testFiles, excluded, behaviorFiles };
}

// `ctx.riskLevel` is null until the risk is scored: a result returned before that
// point (coverage off, no diff) has no level, so no floor applies to it.
function evaluateCoverageResult({ storyDir, config, exemption = null, startedAt = null }, ctx = { riskLevel: null }) {
  const skip = (reason) => ({ required: false, ok: true, reason, changedFiles: [], testFiles: [] });

  if (!config.requireTestChange) {
    return skip("disabled by harness config (requireTestChange: false)");
  }

  if (!currentTreeToken(cwd)) {
    return skip("not a git repository; the diff cannot be read");
  }

  const changedFiles = changedFilesForCoverage();

  if (changedFiles.length === 0) {
    // Nothing to judge is an answer, not a skipped check: say so plainly.
    return skip("no change to evaluate (nothing differs from the base branch or in the working tree)");
  }

  // No story is not "no risk". The diff answers on its own, which is what makes
  // this usable on a branch that never adopted the epics/ layout.
  const storyRisk = storyDir
    ? scoreStoryRisk(Object.values(readStoryBundle(storyDir)).join("\n"), config)
    : { level: "low", matchedTerms: [], reason: "no story to read." };
  const risk = combineRisk(storyRisk, scoreDiffRisk(riskPathsInDiff(), config));
  ctx.riskLevel = risk.level;

  if (risk.level === "low") {
    return skip(`risk is low (${risk.reason})`);
  }

  const { testFiles, excluded, behaviorFiles } = classifyChangedFiles(config);

  if (behaviorFiles.length === 0) {
    const parts = [];
    if (excluded.length) parts.push(`${excluded.length} file(s) excluded by nonBehaviorGlobs: ${listFiles(excluded)}`);
    if (testFiles.length) parts.push(`${testFiles.length} test file(s)`);
    return {
      required: true,
      ok: true,
      mode: "none",
      reason: `no behavior file changed (${parts.join("; ")})`,
      changedFiles,
      testFiles,
    };
  }

  // Read once and attach to every outcome below, including the green ones. A
  // measured 92% next to three deleted tests is a fact the reader needs; hiding
  // it because the number was good is the dishonesty the rungs exist to prevent.
  const weakening = scanTestWeakening(config);
  const withWeakening = (result) =>
    weakening.findings.length ? { ...result, weakenedTests: weakening.findings } : result;

  // Line-level proof when the suite produced a coverage report, the test-file
  // heuristic otherwise. The stronger measure always supersedes the weaker one:
  // "a test file moved" is a proxy for "the change is covered", and a proxy is
  // only worth using while the real thing is unavailable.
  // The measured path reads the test files that are not weakened, neutral ones
  // included, exactly as before story 19-08: only the test-file rung changed.
  const patch = evaluatePatchCoverage({
    config,
    behaviorFiles,
    testFiles: weakening.unweakened,
    startedAt,
  });

  if (patch) {
    const unmeasuredNote = patch.unmeasured.length
      ? `${patch.unmeasured.length} file(s) outside every coverage report are unmeasured: ` +
        patch.unmeasured.slice(0, 3).join(", ") +
        (patch.unmeasured.length > 3 ? ` (+${patch.unmeasured.length - 3} more)` : "")
      : "";

    if (patch.ok && patch.unprovenUnmeasured.length === 0) {
      // The weakest part decides the rung: with unmeasured files in the diff the
      // run is `evidence` (a test file moved in their package), never `verified`.
      if (patch.unmeasured.length > 0) {
        return {
          required: true,
          ok: true,
          mode: "test-file",
          reason:
            (patch.totalLines > 0
              ? `${patch.percent}% of the ${patch.totalLines} measured added line(s) are executed; `
              : "") + `${unmeasuredNote}, with a test file changed in their package`,
          riskSource: risk.source,
          changedFiles,
          testFiles,
          patch,
        };
      }

      return {
        required: true,
        ok: true,
        mode: "diff-lines",
        reason: `${patch.percent}% of the ${patch.totalLines} added line(s) are executed by the suite (min ${patch.min}%)`,
        riskSource: risk.source,
        changedFiles,
        testFiles,
        patch,
      };
    }

    const declaredForPatch = readTestExemption(storyDir) || (exemption && exemption.trim() ? exemption.trim() : null);

    if (declaredForPatch) {
      return {
        required: true,
        ok: true,
        mode: "diff-lines",
        reason: "declared test exemption",
        exemption: declaredForPatch,
        riskSource: risk.source,
        changedFiles,
        testFiles,
        patch,
      };
    }

    return {
      required: true,
      ok: false,
      mode: "diff-lines",
      reason: patch.ok
        ? `${unmeasuredNote}, and no test file changed in their package. ` +
          "No report reaches them; a green suite elsewhere proves nothing about them."
        : `only ${patch.percent}% of the ${patch.totalLines} added line(s) are executed by the suite ` +
          `(min ${patch.min}%). The suite ran; it did not reach this change.`,
      riskSource: risk.source,
      riskPaths: risk.matchedPaths,
      changedFiles,
      testFiles,
      behaviorFiles,
      patch,
    };
  }

  // The direction of the test change decides. A diff whose test files were only
  // weakened — assertions dropped, `.skip` added, the file deleted — has not shown
  // that anything covers this change, so it lands exactly where a diff with no test
  // change lands, and reaches the same exemption path. Since story 19-08 a neutral
  // edit (a rename, a reformat, an assertion moved) lands there too: it is named,
  // never counted as a strengthening, so a formatter cannot earn the rung.
  const neutral = neutralTestFiles(testFiles, weakening);
  const withTestDirection = (result) => {
    const withFindings = withWeakening(result);
    return neutral.length ? { ...withFindings, neutralTests: neutral } : withFindings;
  };

  if (weakening.strengthened.length > 0) {
    return withTestDirection({
      required: true,
      ok: true,
      mode: "test-file",
      reason: `${weakening.strengthened.length} test file(s) strengthened alongside ${behaviorFiles.length} behavior file(s)`,
      riskSource: risk.source,
      changedFiles,
      testFiles,
    });
  }

  // Two ways to declare the same thing: a section in the story (the normal path)
  // or `--test-exemption` on the command (the path for work with no story). Both
  // end up recorded verbatim in the evidence — that is the whole point.
  const declared = readTestExemption(storyDir) || (exemption && exemption.trim() ? exemption.trim() : null);

  if (declared) {
    return withTestDirection({
      required: true,
      ok: true,
      mode: "test-file",
      reason: "declared test exemption",
      exemption: declared,
      riskSource: risk.source,
      changedFiles,
      testFiles,
      behaviorFiles,
    });
  }

  return withTestDirection({
    required: true,
    ok: false,
    mode: "test-file",
    reason: untestedReason(behaviorFiles, weakening.findings.length > 0, neutral),
    riskSource: risk.source,
    riskPaths: risk.matchedPaths,
    changedFiles,
    testFiles,
    behaviorFiles,
  });
}

// The verdict, plus the name of the rung it landed on. Stamped in one place so
// no return path can forget it, and so `mode` stays what it has always been —
// how the answer was obtained — while `tier` says how strong the answer is.
function evaluateCoverage(options) {
  const ctx = { riskLevel: null };
  const result = evaluateCoverageResult(options, ctx);
  const floored = applyCoverageFloor(result, ctx.riskLevel, options.config);

  // A run held back by its floor keeps the rung it reached; `ok: false` and
  // `floor` say it is not enough.
  return { ...floored, tier: floored.floor ? floored.floor.reached : coverageTier(floored) };
}

// A run can pass its checks and still sit below the rung this project asks of
// its risk level. Only a measured-or-proxy pass is judged: an exemption is a
// written reason and satisfies any floor, and "not-required" never reached the
// bar to begin with. The reached rung is kept; only `ok` and the reason change.
function applyCoverageFloor(result, riskLevel, config) {
  if (!result.required || !result.ok || result.exemption || !riskLevel) {
    return result;
  }

  const reached = coverageTier(result);
  const required = resolveCoverageFloor(config)[riskLevel];

  if (reached === "not-required" || tierRank(reached) >= tierRank(required)) {
    return result;
  }

  return {
    ...result,
    ok: false,
    floor: { required, reached },
    reason:
      `coverage reached '${reached}' but ${riskLevel} risk requires '${required}' ` +
      `(coverageFloor.${riskLevel}). ${result.reason}`,
  };
}

// Executes the declared validation commands for one story and returns the
// evidence. Pure: it runs the commands and captures their results verbatim but
// writes nothing — the caller decides whether to persist it (writeVerifyEvidence)
// and what a red result means for its own flow. Shared by `harness verify` (a
// single story) and `run` (a batch), so both produce identical evidence.
//
// `skipCoverage`: for callers with no single story to attribute the change to
// (`worktree land`'s post-merge re-verify, story: null). The coverage gate reads
// the diff from the default branch to HEAD — for a re-verify run *after* a merge
// onto a long-lived epic branch, that is every story's accumulated diff since
// main, not just the one that was just landed, and `readTestExemption` cannot
// find a story-scoped exemption a landed story already earned. Judging the
// combined result on the commands it actually declares, not on a heuristic
// scoped to the wrong diff, is what "the same source `ai-flow verify` reads"
// (spec.md) means here — coverage stays a per-story concern.
// True when harness.json `freshTestsFor` lists this story's risk level. Risk is
// scored the way the coverage gate scores it: the story text and the diff.
function freshTestsRequired({ storyDir, config }) {
  if (!Array.isArray(config.freshTestsFor) || config.freshTestsFor.length === 0) {
    return false;
  }

  return config.freshTestsFor.includes(scoreCombinedRisk({ storyDir, config }).level);
}

// Signals that contradict a green verdict: tests deleted from the diff, and
// acceptance criteria the story itself still lists as open. Always collected;
// they only change `ok` where the project asked for strictness — `mode: strict`,
// or a high-risk story with `failOnContrarySignals: true`. Elsewhere they are
// warnings, so a project that never opted in sees a different summary line and
// the same verdict.
//
// `assertions-removed` is a warning even when enforced: refactors move
// assertions, and the detector is a regex over a diff.
//
// A written reason lowers the claim and is accepted: a deleted test file is
// excused by a Test Exemption that names it, an open criterion by `[~]` or a
// `## Deferred Criteria` section. Nothing here raises what the tool asserts.
const NO_CONTRARY = Object.freeze({
  enforced: false,
  ok: true,
  failures: Object.freeze([]),
  warnings: Object.freeze({
    deletedTests: Object.freeze([]),
    openCriteria: Object.freeze([]),
    assertionsRemoved: Object.freeze([]),
    criteriaChanged: Object.freeze([]),
    specInDiff: false,
    policyChanged: Object.freeze([]),
    scanFindings: Object.freeze([]),
  }),
});

// What the verdict depends on besides the tree: the mode, the flag, and the risk
// inputs that decide whether "high" applies. `.coding-flow/` is outside the tree
// token, so an edit to any of them must change this key to re-run a proof.
// Only an explicit `true` turns contrary signals into a failure.
function failsOnContrarySignals(config) {
  return config.failOnContrarySignals === true;
}

function contraryPolicy(config) {
  return {
    strict: harnessMode(config) === "strict",
    failOnContrarySignals: failsOnContrarySignals(config),
    riskTerms: config.highRiskTerms || null,
    riskPaths: config.highRiskPaths || null,
    policyGlobs: config.policyGlobs || null,
  };
}

// `text` names `target` when it appears as a whole path token: `index.test.ts`
// is not named by `reindex.test.ts`, and `a.test.ts` is not inside `data.test.ts`.
function mentionsPath(text, target) {
  const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  return new RegExp(`(^|[^\\w./-])${escaped}($|[^\\w-]|\\.(?!\\w))`).test(text);
}

// The settings that decide whether the signals fail are read from both the base
// (HEAD when there is no merge base) and the tree, and the stricter wins: a diff
// cannot step down from strict, drop failOnContrarySignals, or lower the risk
// that arms it — highRiskPaths, testGlobs (which hides structural signals) and
// ignoredPaths (which hides files) all count at the base.
const BASE_RISK_KEYS = ["highRiskPaths", "testGlobs", "ignoredPaths"];

// The base's harness. A base commit with none, or an unreadable one, counts as
// the defaults (`{}`), as `policyGlobs` does; null only when there is no base
// commit at all.
function readBaseConfig() {
  const base = currentDiffBase(cwd).mergeBase || "HEAD";
  if (!runGitText(["rev-parse", "--verify", "--quiet", `${base}^{commit}`]).trim()) return null;

  return readBaseHarness(base) || {};
}

// The config the diff is also scored with: the defaults, with the base's risk
// keys where the base declares them.
function baseRiskConfig(atBase) {
  const baseRisk = { ...defaultHarnessConfig() };
  for (const key of BASE_RISK_KEYS) {
    if (atBase && Array.isArray(atBase[key])) baseRisk[key] = atBase[key];
  }
  return baseRisk;
}

// The higher of the tree's risk and the diff scored with the base's risk keys.
function strictestRisk({ storyDir, config, atBase = readBaseConfig() }) {
  const tree = scoreCombinedRisk({ storyDir, config }).level;
  if (tree === "high" || !atBase) return tree;

  const baseRisk = baseRiskConfig(atBase);
  const atBaseLevel = scoreDiffRisk(riskPathsInDiff(cwd, baseRisk), baseRisk).level;
  return RISK_RANK[atBaseLevel] > RISK_RANK[tree] ? atBaseLevel : tree;
}

// The contrary-signal policy in force: the tree's (`policy`) and the base's,
// the stricter wins, so a diff cannot step down from strict or drop
// failOnContrarySignals to pass itself.
function contraryPolicyInForce(policy, atBase) {
  const base = atBase ? contraryPolicy(atBase) : { strict: false, failOnContrarySignals: false };
  return {
    strict: policy.strict || base.strict,
    failOnContrarySignals: policy.failOnContrarySignals || base.failOnContrarySignals,
  };
}

// A caller that already scored the risk passes `atBase` and `risk`, so neither
// is read twice.
function contraryEnforced({ storyDir, config, policy, atBase = readBaseConfig(), risk = null }) {
  const inForce = contraryPolicyInForce(policy, atBase);

  if (inForce.strict) return true;
  if (!inForce.failOnContrarySignals) return false;

  return (risk || strictestRisk({ storyDir, config, atBase })) === "high";
}

// `scan` is what `ai-flow scan` found on the diff under proof (story 29-01):
// each finding a contrary signal `scan-finding`, named "file:line rule".
function evaluateContrarySignals({ storyDir, config, exemption = null, criteria = null, policyChange = null, scan = null }) {
  const policy = contraryPolicy(config);
  const weakening = currentTreeToken(cwd) ? scanTestWeakening(config) : { findings: [] };
  const declared = [readTestExemption(storyDir), exemption && exemption.trim()].filter(Boolean).join("\n");
  const deletedFiles = weakening.findings.filter((finding) => finding.signal === "deleted").map((finding) => finding.file);
  const excused = (file) => {
    const base = path.posix.basename(file);
    // The full path always counts. A bare file name counts only when no other
    // deleted file shares it, so "index.test.ts" cannot excuse three of them.
    const uniqueBase = deletedFiles.filter((other) => path.posix.basename(other) === base).length === 1;

    return mentionsPath(declared, file) || (uniqueBase && mentionsPath(declared, base));
  };
  const deletedTests = deletedFiles.filter((file) => !excused(file));
  const assertionsRemoved = weakening.findings
    .filter((finding) => finding.signal === "assertions-removed")
    .map((finding) => finding.file);
  const openCriteria = criteria ? criteria.unchecked : [];

  const { criteriaChanged, specInDiff } = readSpecDrift(storyDir, currentDiffBase(cwd).mergeBase);
  const storySection = (title) => extractSection(Object.values(readStoryBundle(storyDir || "")).join("\n\n"), title);
  // As for a Policy Change below: a template comment alone is not a reason.
  const specChange = storySection("Spec Change").replace(/<!--[\s\S]*?(?:-->|$)/g, "").trim();

  const policyChanged = currentTreeToken(cwd) ? readPolicyChanged() : [];
  // A template's `<!-- why -->` placeholder is not a reason; an unclosed one
  // hides everything after it, as it would in rendered Markdown.
  const policySection = storySection("Policy Change").replace(/<!--[\s\S]*?(?:-->|$)/g, "").trim();
  const declaredPolicy = [policySection, policyChange && policyChange.trim()].filter(Boolean).join("\n");

  const scanFindings = scan && Array.isArray(scan.findings)
    ? scan.findings.map((finding) => `${finding.file}:${finding.line} ${finding.rule}`)
    : [];
  // A scan that could not run looked at nothing: in an enforced run that is
  // not a clean scan, as a security scanner that did not run is not (story 29-01).
  const scanNotExamined = scan && scan.notExamined ? String(scan.notExamined) : null;

  if (
    !scanNotExamined &&
    scanFindings.length === 0 &&
    policyChanged.length === 0 &&
    deletedTests.length === 0 &&
    openCriteria.length === 0 &&
    assertionsRemoved.length === 0 &&
    criteriaChanged.length === 0 &&
    !specInDiff
  ) {
    return NO_CONTRARY;
  }

  const enforced = contraryEnforced({ storyDir, config, policy });
  const drift = criteriaChanged.length > 0 || specInDiff;
  const failures = enforced
    ? contraryFailures({ deletedTests, openCriteria, criteriaChanged, specInDiff, specChange, policyChanged, declaredPolicy, scanFindings, scanNotExamined })
    : [];

  return {
    enforced,
    ok: failures.length === 0,
    failures,
    warnings: { deletedTests, openCriteria, assertionsRemoved, criteriaChanged, specInDiff, policyChanged, scanFindings, ...(scanNotExamined ? { scanNotExamined } : {}) },
    ...(drift && specChange ? { specChange } : {}),
    ...(policyChanged.length > 0 && declaredPolicy ? { policyChange: declaredPolicy } : {}),
  };
}

// The signals that fail an enforced run; each one a written section can lower
// to a claim says which section.
function contraryFailures({ deletedTests, openCriteria, criteriaChanged, specInDiff, specChange, policyChanged, declaredPolicy, scanFindings = [], scanNotExamined = null }) {
  const failures = [];

  if (scanNotExamined) {
    failures.push({
      signal: "scan-not-examined",
      detail: `the scan of this diff could not run (${scanNotExamined}): it looked at nothing, so it cannot count as clean. Fix the cause and verify again`,
      items: [scanNotExamined],
    });
  }

  // No written reason lowers it: the reason lives in the code, on an
  // `ai-flow-scan-ignore <rule> -- <reason>` comment the evidence copies.
  if (scanFindings.length > 0) {
    failures.push({
      signal: "scan-finding",
      detail:
        `${scanFindings.length} scan finding(s) on the lines this diff added: ${scanFindings.slice(0, 5).join(", ")}` +
        `${scanFindings.length > 5 ? ", …" : ""}. Fix each, or suppress it in the code with \`ai-flow-scan-ignore <rule> -- <reason>\``,
      items: scanFindings,
    });
  }

  if (deletedTests.length > 0) {
    failures.push({
      signal: "deleted-tests",
      detail: `${deletedTests.length} test file(s) deleted, and no Test Exemption names them: ${deletedTests.slice(0, 5).join(", ")}`,
      items: deletedTests,
    });
  }

  if (openCriteria.length > 0) {
    failures.push({
      signal: "open-criteria",
      detail:
        `${openCriteria.length} acceptance criterion(a) still open: ${openCriteria.slice(0, 5).join("; ")}` +
        `${openCriteria.length > 5 ? "; …" : ""}. Mark each [x], defer it with [~] or a '## Deferred Criteria' section`,
      items: openCriteria,
    });
  }

  // A written reason lowers the claim and is accepted, and is kept in the evidence.
  if ((criteriaChanged.length > 0 || specInDiff) && !specChange) {
    const what = specInDiff
      ? "the story's spec is born in this diff, so the specifier is the coder"
      : `${criteriaChanged.length} acceptance criterion(a) changed since the diff base: ${criteriaChanged.slice(0, 5).join("; ")}`;

    failures.push({
      signal: specInDiff ? "spec-in-diff" : "criteria-changed",
      detail: `${what}. Explain it in a '## Spec Change' section`,
      items: criteriaChanged,
    });
  }

  if (policyChanged.length > 0 && !declaredPolicy) {
    failures.push({
      signal: "policy-changed",
      detail:
        `${policyChanged.length} policy file(s) changed: ${policyChanged.slice(0, 5).join(", ")}. ` +
        "Say why in a '## Policy Change' section (or --policy-change \"reason\")",
      items: policyChanged,
    });
  }

  return failures;
}

module.exports = {
  failsOnContrarySignals,
  contraryPolicyInForce,
  baseRiskConfig,
  BASE_RISK_KEYS,
  readAcceptanceCriteria,
  classifyChangedFiles,
  scanTestWeakening,
  countSkipMarkers,
  evaluateCoverage,
  freshTestsRequired,
  NO_CONTRARY,
  contraryPolicy,
  contraryEnforced,
  readBaseConfig,
  strictestRisk,
  evaluateContrarySignals,
};
