// Hidden pairs (#229): files that change in the same commits and import nobody in common, on temp git repos; and the
// fix-first group of the quality findings.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pairsOf } from './architecture-pairs.mjs';
import { architectureCounts, pairFindings, qualityFindings } from './architecture-findings.mjs';
import { makeArchitectureRepo } from '../../fixtures/architecture-harness.mjs';

const ENV = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
/** Async, so the tests below run side by side: a git spawn is slow on a loaded Windows machine. */
const exec = (cmd, args, { input, ...options } = {}) =>
  new Promise((resolve, reject) => {
    const child = execFile(cmd, args, { encoding: 'utf8', maxBuffer: 256 << 20, ...options }, (error, stdout) =>
      error ? reject(error) : resolve(stdout),
    );
    // A git command that reads no input may exit before the write: ignore its EPIPE.
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
const git = async (cwd, ...args) => (await exec('git', args, { cwd, env: ENV })).trim();

/** A `git fast-import` data block. */
const block = (text) => `data ${Buffer.byteLength(text)}\n${text}\n`;

/**
 * Build a repo from `commits` (each a list of files to change) in one `git fast-import`:
 * a commit per git spawn is what made this file slow under load.
 */
async function repoOf(t, commits, extra = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'pairs-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  await git(root, 'init', '-q', '-b', 'main');
  const contents = new Map(Object.entries(extra));
  let stream = '';
  commits.forEach((files, i) => {
    const n = i + 1;
    stream += `commit refs/heads/main\nmark :${n}\ncommitter F <f@example.com> ${1700000000 + n} +0000\n`;
    stream += block(`c${n}`);
    if (n > 1) stream += `from :${n - 1}\n`;
    const changed = n === 1 ? [...new Set([...contents.keys(), ...files])] : files;
    for (const file of files) contents.set(file, `${contents.get(file) ?? ''}export const v${n} = ${n};\n`);
    for (const file of changed) stream += `M 100644 inline ${file}\n${block(contents.get(file))}`;
  });
  await exec('git', ['fast-import', '--quiet'], { cwd: root, env: ENV, input: stream });
  await git(root, 'reset', '-q', '--hard');
  return root;
}

const times = (count, files) => Array.from({ length: count }, () => files);

const shaOf = (root) => git(root, 'rev-parse', 'HEAD');
const run = async (root, uses = []) => pairsOf({ root, sha: await shaOf(root), exec, uses });
const names = (pair) => [pair.a, pair.b].toSorted();

describe('hidden pairs', { concurrency: true }, () => {
  test('the fixture hidden pair is found with its shared commits and share', async (t) => {
    const repo = makeArchitectureRepo();
    t.after(() => repo.cleanup());
    // The fixture has 4 shared commits; two more bring the pair to the 5-commit threshold.
    const more = (n) => {
      for (const file of ['saves/format.mjs', 'rendering/palette.mjs']) {
        appendFileSync(
          path.join(repo.root, file),
          `export const MORE${n} = ${n};
`,
        );
      }
      return git(repo.root, 'commit', '-q', '--no-verify', '-a', '-m', `More ${n}`);
    };
    await more(4);
    await more(5);
    const pairs = await pairsOf({ root: repo.root, sha: await shaOf(repo.root), exec, uses: [] });
    const pair = pairs.find((one) => names(one).join() === ['rendering/palette.mjs', 'saves/format.mjs'].join());
    assert.ok(pair, JSON.stringify(pairs));
    assert.equal(pair.shared, 6);
    assert.equal(pair.shareOfLess, 1);
    const finding = pairFindings({ pairs }).find((one) => one.files.join() === [pair.a, pair.b].join());
    assert.ok(finding, JSON.stringify(pairFindings({ pairs })));
    assert.equal(finding.lens, 'structure');
    assert.match(finding.text, /rendering\/palette\.mjs/u);
    assert.match(finding.text, /saves\/format\.mjs/u);
    assert.match(finding.text, /100%/u);
  });

  test('5 shared commits and 50% of the less changed file make a pair; 4 commits make none', async (t) => {
    const four = await repoOf(t, times(4, ['a/one.js', 'b/two.js']));
    assert.deepEqual(await run(four), []);
    const root = await repoOf(t, times(5, ['a/one.js', 'b/two.js']));
    const pairs = await run(root);
    assert.equal(pairs.length, 1);
    assert.deepEqual(names(pairs[0]), ['a/one.js', 'b/two.js']);
    assert.equal(pairs[0].shared, 5);
  });

  test('a pair under 50% of the commits of the file that changed less is no pair', async (t) => {
    const apart = Array.from({ length: 7 }, () => [['b/two.js'], ['a/one.js']]).flat();
    const root = await repoOf(t, [...times(5, ['a/one.js', 'b/two.js']), ...apart]);
    assert.deepEqual(await run(root), []);
  });

  test('a commit of more than 30 files makes no pair', async (t) => {
    const many = Array.from({ length: 31 }, (_, i) => `big/f${i}.js`);
    const root = await repoOf(t, times(6, many));
    assert.deepEqual(await run(root), []);
  });

  test('files that import each other are no hidden pair', async (t) => {
    const root = await repoOf(t, times(6, ['a/one.js', 'b/two.js']));
    assert.equal((await run(root)).length, 1);
    assert.deepEqual(await run(root, [{ file: 'a/one.js', target: 'b/two.js', names: [] }]), []);
    assert.deepEqual(await run(root, [{ file: 'b/two.js', target: 'a/one.js', names: [] }]), []);
  });

  test('a file with its own test is no pair', async (t) => {
    const root = await repoOf(t, times(6, ['a/one.js', 'a/one.test.js', 'b/two.js']), { '.keep': '' });
    const pairs = await run(root);
    assert.ok(
      pairs.every((pair) => !names(pair).includes('a/one.js')),
      JSON.stringify(pairs),
    );
  });

  test('a doc and a file it names by path are no pair; a doc that does not name it still is', async (t) => {
    const root = await repoOf(t, times(6, ['docs/SPEC.md', 'src/one.js']));
    const sha = await shaOf(root);
    const named = new Map([['docs/SPEC.md', 'The loader lives in src/one.js.']]);
    assert.deepEqual(await pairsOf({ root, sha, exec, docs: named }), []);
    const other = new Map([['docs/SPEC.md', 'Nothing about files here.']]);
    assert.equal((await pairsOf({ root, sha, exec, docs: other })).length, 1);
    assert.equal((await pairsOf({ root, sha, exec })).length, 1);
  });

  test('a SKILL.md names a file next to it by its short path', async (t) => {
    const root = await repoOf(t, times(6, ['skills/x/SKILL.md', 'skills/x/run.mjs']));
    const docs = new Map([['skills/x/SKILL.md', 'Start with `run.mjs`.']]);
    assert.deepEqual(await pairsOf({ root, sha: await shaOf(root), exec, docs }), []);
  });

  test('two code files with no link are still a pair next to a doc that names others', async (t) => {
    const root = await repoOf(t, times(6, ['a/one.js', 'b/two.js', 'docs/SPEC.md']));
    const docs = new Map([['docs/SPEC.md', 'See a/one.js only.']]);
    const pairs = await pairsOf({ root, sha: await shaOf(root), exec, docs });
    assert.ok(
      pairs.some((pair) => names(pair).join() === 'a/one.js,b/two.js'),
      JSON.stringify(pairs),
    );
    assert.ok(!pairs.some((pair) => names(pair).includes('docs/SPEC.md') && names(pair).includes('a/one.js')));
  });
});

/** A file of the quality record that needs work, with the given churn. */
const row = (file, churn, grade = 'D') => ({
  file,
  grade,
  churn,
  coverage: 0.9,
  issues: [{ check: 'file-lines', value: 900, threshold: 300, line: 1 }],
});

describe('fix first', { concurrency: true }, () => {
  test('a file that changed once and needs work is not fix first; one that changed 3 times is', () => {
    const found = qualityFindings({}, [{ files: [row('src/once.js', 1), row('src/often.js', 3)] }]);
    const fix = found.filter((one) => one.kind === 'fix-first').map((one) => one.places[0]);
    assert.deepEqual(fix, ['src/often.js']);
    assert.ok(
      found.some((one) => one.kind === 'needs-work' && one.places[0] === 'src/once.js'),
      JSON.stringify(found),
    );
  });
});

describe('needs work', { concurrency: true }, () => {
  test('only a file graded D or F needs work; a file graded C with issues does not', () => {
    const found = qualityFindings({}, [
      { files: [row('src/c.js', 1, 'C'), row('src/d.js', 1, 'D'), row('src/f.js', 1, 'F')] },
    ]);
    const needs = found.filter((one) => one.kind === 'needs-work').map((one) => one.places[0]);
    assert.deepEqual(needs.toSorted(), ['src/d.js', 'src/f.js'], JSON.stringify(found));
  });

  test('a file graded C that changes often is not fix first', () => {
    const found = qualityFindings({}, [{ files: [row('src/c.js', 3, 'C')] }]);
    assert.equal(
      found.some((one) => one.kind === 'fix-first'),
      false,
      JSON.stringify(found),
    );
  });
});

const FILES = [
  { path: 'src/tiny.js', lines: 10 },
  { path: 'src/big.js', lines: 400 },
  { path: 'src/pass.js', lines: 3 },
  { path: 'src/lib.js', lines: 100 },
];
const snap = {
  files: FILES,
  exports: [
    { file: 'src/tiny.js', names: ['a', 'b', 'c'], own: 3, params: 2, importers: 1 },
    { file: 'src/big.js', names: ['x'], own: 1, params: 0, importers: 2 },
    { file: 'src/pass.js', names: ['a', 'b'], own: 0, params: 0, importers: 1 },
    { file: 'src/lib.js', names: ['used', 'spare'], own: 2, params: 0, importers: 1 },
  ],
  links: [{ file: 'src/main.js', target: 'src/lib.js', names: ['used'] }],
  interfaces: [{ part: 'p', files: ['src/pass.js'], names: [], unused: [] }],
  pairs: [{ a: 'x.js', b: 'y.js', shared: 6, shareOfLess: 1 }],
};

describe('thin modules and unused exports', { concurrency: true }, () => {
  test('a module under 8 lines for each export and parameter is thin; a big one is not', () => {
    const thin = qualityFindings(snap, []).filter((one) => one.kind === 'thin-module');
    const places = new Set(thin.map((one) => one.places[0]));
    assert.ok(places.has('src/tiny.js'), JSON.stringify(thin));
    assert.ok(!places.has('src/big.js'), JSON.stringify(thin));
  });

  test('an interface file that only passes names on is no thin module', () => {
    const thin = qualityFindings(snap, []).filter((one) => one.kind === 'thin-module');
    assert.ok(!thin.some((one) => one.places.includes('src/pass.js')), JSON.stringify(thin));
  });

  test('a module with no importer is no thin module', () => {
    const alone = { ...snap, exports: [{ file: 'src/tiny.js', names: ['a'], own: 1, params: 0, importers: 0 }] };
    assert.equal(qualityFindings(alone, []).filter((one) => one.kind === 'thin-module').length, 0);
  });

  test('a name of any file that no import takes is an unused export', () => {
    const unused = qualityFindings(snap, []).filter((one) => one.kind === 'unused-exports');
    assert.ok(
      unused.some(
        (one) => one.places.includes('src/lib.js') && /spare/u.test(one.text) && !/used,|: used/u.test(one.text),
      ),
      JSON.stringify(unused),
    );
  });

  test('no finding shows a time to fix', () => {
    const records = [{ files: [row('src/often.js', 3)] }];
    const text = qualityFindings(snap, records)
      .map((one) => one.text)
      .join('\n');
    assert.doesNotMatch(text, /\b\d+\s*(min|minutes|hours|h)\b/iu);
  });
});

describe('quality order', { concurrency: true }, () => {
  test('groups come in order: fix first, needs work, thinly tested, thin modules, unused exports', () => {
    const records = [
      {
        files: [
          row('src/often.js', 3),
          row('src/once.js', 1),
          { file: 'src/cov.js', grade: 'B', churn: 3, coverage: 0.2, issues: [] },
        ],
      },
    ];
    const kinds = [...new Set(qualityFindings(snap, records).map((one) => one.kind))];
    assert.deepEqual(kinds, ['fix-first', 'needs-work', 'thinly-tested', 'thin-module', 'unused-exports']);
  });

  test('within fix first the file with more churn times issues comes first', () => {
    const records = [{ files: [row('src/a.js', 3), row('src/b.js', 9)] }];
    const first = qualityFindings({}, records).filter((one) => one.kind === 'fix-first');
    assert.deepEqual(
      first.map((one) => one.places[0]),
      ['src/b.js', 'src/a.js'],
    );
  });

  test('the worst issue is a sentence in each finding', () => {
    const found = qualityFindings({}, [{ files: [row('src/a.js', 3)] }]);
    assert.match(found[0].text, /too long/u);
  });
});

describe('architecture counts', { concurrency: true }, () => {
  test('the counts hold hidden pairs, thin modules and the issues of the record', () => {
    const counts = architectureCounts(snap, { files: [row('src/a.js', 1), row('src/b.js', 1)] }, []);
    assert.equal(counts.hiddenPairs, 1);
    assert.ok(counts.thin >= 1);
    assert.equal(counts.issues, 2);
    for (const key of ['ruleBreaks', 'cycles', 'around', 'noInterface', 'noPath']) {
      assert.equal(typeof counts[key], 'number', key);
    }
  });
});
