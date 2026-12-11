// Coverage measured on demand: `measureCoverage` with a fake test run and a lock spy, on a fixture repo whose
// quality records come from `recordQuality`. Git and `jscpd` run for real.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as history from './quality-history.mjs';
import { git, commit, repo, fakeWorld, fileOf, source } from '../../fixtures/quality-history-harness.mjs';

const RECORDED = Date.UTC(2026, 0, 1, 10, 0, 0);
const MEASURED = Date.UTC(2026, 0, 2, 3, 4, 5);
const MEASURED_AT = new Date(MEASURED).toISOString();
const IN_PROGRESS = /a coverage run is in progress/u;
const NOT_NODE_TEST = 'No coverage: the test script does not use node --test';

const tapRow = (name, percent) => `# ${name} | ${percent} | 100.00 | 100.00 | `;

/** A module of `lines` lines. */
const filled = (lines) => Array.from({ length: lines }, (_, i) => `export const v${i} = ${i};\n`).join('');

/** The tap coverage report of `node --test` for `covered`, which maps a file under `src/` to its line percent. */
function report(covered) {
  const rows = Object.entries(covered).map(([file, percent]) => tapRow(` ${file.slice(4)}`, percent.toFixed(2)));
  return [
    '# tests 1',
    '# pass 1',
    '# start of coverage report',
    '# file | line % | branch % | funcs % | uncovered lines',
    tapRow('src', ''),
    ...rows,
    tapRow('all files', '50.00'),
    '# end of coverage report',
    '',
  ].join('\n');
}

/** A repo with `files` committed, and the quality record of that HEAD. */
async function setup(t, files) {
  const root = repo(t);
  commit(root, files, 2);
  const world = fakeWorld();
  const head = () => git(root, ['rev-parse', 'HEAD']).trim();
  const record = () => history.recordQuality({ root, dir: root, sha: head(), exec: world.exec, now: () => RECORDED });
  await record();
  return { root, world, head, record };
}

/** The options of one `measureCoverage` call, with the lock and the run spied. */
function spied(root, sha, output) {
  const seen = { locks: [], runs: [] };
  let held = 0;
  const opts = {
    root,
    dir: root,
    sha,
    now: () => MEASURED,
    lock: async (name, work) => {
      seen.locks.push(name);
      held += 1;
      try {
        return await work();
      } finally {
        held -= 1;
      }
    },
    run: async (line) => {
      seen.runs.push({ line, held });
      return output(line);
    },
  };
  return { opts, seen };
}

/** What a request answers: its value or the message of its refusal, as text. */
const answer = (opts) =>
  history.measureCoverage(opts).then(
    (value) => JSON.stringify(value) ?? '',
    (error) => String(error.message),
  );

const last = (root) => history.lastQualityRecord(root);

test('one run under the gates lock gives each file and the repo its coverage, with the HEAD and time', async (t) => {
  const edges = [
    ['src/a.js', 90, 'A'],
    ['src/b.js', 89.99, 'B'],
    ['src/c.js', 80, 'B'],
    ['src/d.js', 79.99, 'C'],
    ['src/e.js', 70, 'C'],
    ['src/f.js', 69.99, 'D'],
    ['src/g.js', 60, 'D'],
    ['src/h.js', 59.99, 'F'],
  ];
  const { root, head } = await setup(t, Object.fromEntries(edges.map(([name], i) => [name, source(0, i)])));
  const covered = Object.fromEntries(edges.map(([name, percent]) => [name, percent]));
  const { opts, seen } = spied(root, head(), () => report(covered));
  await history.measureCoverage(opts);

  assert.deepEqual(seen.locks, ['gates']);
  assert.equal(seen.runs.length, 1);
  assert.equal(seen.runs[0].held, 1, 'the run is not under the lock');
  assert.match(seen.runs[0].line, /\bnode\b.*--test\b/u);
  assert.match(seen.runs[0].line, /--experimental-test-coverage/u);
  const record = last(root);
  for (const [name, percent, grade] of edges) {
    const row = fileOf(record, name);
    assert.ok(Math.abs(row.coverage - percent / 100) < 1e-6, `${name}: coverage ${row.coverage}`);
    assert.equal(row.coverageGrade, grade, `${name} at ${percent} %`);
  }
  assert.match(record.coverageGrade, /^[A-F]$/u);
  assert.equal(record.sha, head());
  assert.match(record.grade, /^[A-F]$/u);
  assert.ok(JSON.stringify(record).includes(MEASURED_AT), `no time of the run: ${JSON.stringify(record)}`);
});

test('the repo coverage grade is covered lines over relevant lines, not a mean of the files', async (t) => {
  const { root, head } = await setup(t, { 'src/big.js': filled(900), 'src/small.js': filled(100) });
  const { opts } = spied(root, head(), () => report({ 'src/big.js': 95, 'src/small.js': 0 }));
  await history.measureCoverage(opts);
  assert.equal(last(root).coverageGrade, 'B');
});

test('a record of a new HEAD runs nothing and keeps the last coverage with its HEAD and time', async (t) => {
  const { root, world, head, record } = await setup(t, { 'src/a.js': source(0, 1) });
  const measured = head();
  const { opts, seen } = spied(root, measured, () => report({ 'src/a.js': 85 }));
  await history.measureCoverage(opts);

  const newHead = async (version) => {
    commit(root, { 'src/a.js': source(0, version) }, 1);
    await record();
    const next = last(root);
    assert.equal(next.sha, head());
    assert.notEqual(next.sha, measured);
    assert.ok(Math.abs(fileOf(next, 'src/a.js').coverage - 0.85) < 1e-6);
    assert.equal(fileOf(next, 'src/a.js').coverageGrade, 'B');
    assert.equal(next.coverageGrade, 'B');
    const text = JSON.stringify(next);
    assert.ok(text.includes(measured), `the measured HEAD is lost: ${text}`);
    assert.ok(text.includes(MEASURED_AT), `the measured time is lost: ${text}`);
  };
  await newHead(2);
  await newHead(3);
  assert.equal(seen.runs.length, 1);
  assert.deepEqual(
    world.calls.filter((line) => /--experimental-test-coverage|\s--test\b/u.test(line)),
    [],
  );
  assert.deepEqual(world.locks, []);
});

test('a second request while one runs is refused, and one after it runs', async (t) => {
  const { root, head } = await setup(t, { 'src/a.js': source(0, 1) });
  const output = report({ 'src/a.js': 75 });
  const gate = Promise.withResolvers();
  const started = Promise.withResolvers();
  let calls = 0;
  const { opts, seen } = spied(root, head(), () => {
    calls += 1;
    if (calls > 1) {
      return output;
    }
    started.resolve();
    return gate.promise;
  });
  const first = history.measureCoverage(opts);
  await Promise.race([started.promise, first]);

  const second = await answer(opts);
  gate.resolve(output);
  await first;
  assert.match(second, IN_PROGRESS);
  assert.equal(seen.runs.length, 1);
  assert.equal(fileOf(last(root), 'src/a.js').coverageGrade, 'C');

  assert.doesNotMatch(await answer(opts), IN_PROGRESS);
  assert.equal(seen.runs.length, 2);
});

test('a test script without node --test runs nothing and says why', async (t) => {
  const manifest = JSON.stringify({
    name: 'widget',
    type: 'module',
    scripts: { test: 'vitest run' },
  });
  const { root, head } = await setup(t, { 'package.json': manifest, 'src/a.js': source(0, 1) });
  const { opts, seen } = spied(root, head(), () => report({ 'src/a.js': 100 }));
  await answer(opts);
  assert.deepEqual(seen.runs, []);
  const record = last(root);
  assert.ok(String(record.note).includes(NOT_NODE_TEST), `note: ${record.note}`);
  assert.equal(record.coverageGrade, null);
  assert.equal(fileOf(record, 'src/a.js').coverage, null);
});

test('a failed run keeps the previous coverage and puts the end of its output in the note', async (t) => {
  const { root, head, record } = await setup(t, { 'src/a.js': source(0, 1) });
  const measured = head();
  await history.measureCoverage(spied(root, measured, () => report({ 'src/a.js': 65 })).opts);
  commit(root, { 'src/a.js': source(0, 2) }, 1);
  await record();

  const output = `START-OF-OUTPUT ${'noise '.repeat(2000)} END-OF-OUTPUT`;
  const failing = spied(root, head(), () => {
    throw new Error(output);
  });
  await answer(failing.opts);

  assert.equal(failing.seen.runs.length, 1);
  const after = last(root);
  assert.ok(Math.abs(fileOf(after, 'src/a.js').coverage - 0.65) < 1e-6);
  assert.equal(fileOf(after, 'src/a.js').coverageGrade, 'D');
  assert.equal(after.coverageGrade, 'D');
  assert.ok(JSON.stringify(after).includes(measured), 'the HEAD of the kept coverage is lost');
  assert.match(String(after.note), /END-OF-OUTPUT/u);
  assert.doesNotMatch(String(after.note), /START-OF-OUTPUT/u);

  // The failed run is over: the next request is not refused.
  const next = spied(root, head(), () => report({ 'src/a.js': 100 }));
  await history.measureCoverage(next.opts);
  assert.equal(fileOf(last(root), 'src/a.js').coverageGrade, 'A');
});
