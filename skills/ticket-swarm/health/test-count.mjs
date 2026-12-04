// How many tests the gates of main ran, and whether that number dropped since the previous HEAD of main.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { result } from './shared.mjs';

/** The summary lines of the test runners; the group is the count. */
const SUMMARIES = [
  // node --test, with the tap reporter (`#`) or the spec reporter (`ℹ`).
  /^(?:#|ℹ) tests (?<n>\d+)\s*$/gmu,
  // vitest: `Tests  1 failed | 9 passed (10)`.
  /^\s*Tests {2,}.*\((?<n>\d+)\)\s*$/gmu,
  // jest: `Tests:       1 skipped, 9 passed, 10 total`.
  /^Tests:\s.*?(?<n>\d+) total\s*$/gmu,
];
/** node --test output that was cut down to its pass line. */
const PASSED = /^(?:#|ℹ) pass (?<n>\d+)\s*$/gmu;

const sum = (found) => (found.length > 0 ? found.reduce((total, m) => total + Number(m.groups.n), 0) : null);

/**
 * The number of tests in the output of one gate, over each test summary in it; null with no summary.
 * @returns {number | null}
 */
export function testCount(output) {
  const text = stripVTControlCharacters(String(output ?? ''));
  const found = SUMMARIES.flatMap((pattern) => Array.from(text.matchAll(pattern)));
  return sum(found.length > 0 ? found : [...text.matchAll(PASSED)]);
}

const fileOf = (root) => path.join(root, '.claude', 'swarm', 'health-tests.json');

function stored(root) {
  try {
    return JSON.parse(readFileSync(fileOf(root), 'utf8'));
  } catch {
    return null;
  }
}

/**
 * The outcome of the `tests-ran` check for the gate `outputs` at `sha`. With `keep` the count is stored for the
 * next HEAD; a run with a failed gate may have stopped part way, so it does not keep its count.
 */
export function testsRan(root, { sha, outputs, keep }) {
  const at = sha.slice(0, 8);
  const counts = outputs.map((output) => testCount(output)).filter((n) => n !== null);
  const tests = counts.reduce((total, n) => total + n, 0);
  if (tests === 0) {
    const what = counts.length > 0 ? '0 tests ran' : 'no test count in the gate output';
    return result('fail', `${what} at ${at}`);
  }
  const last = stored(root);
  // A second run of one HEAD (after a restart) compares with the same previous HEAD as the first.
  const base = last?.sha === sha ? last.previous : last;
  const dropped = tests < base?.tests;
  if (keep) {
    const file = fileOf(root);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ sha, tests, ...(dropped && { previous: base }) }));
  }
  return dropped
    ? result('fail', `the tests dropped from ${base.tests} at ${base.sha.slice(0, 8)} to ${tests} at ${at}`)
    : result('pass', `${tests} tests at ${at}`);
}
