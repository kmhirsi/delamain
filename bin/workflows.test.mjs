import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const read = (name) => readFileSync(path.join(import.meta.dirname, '..', '.github', 'workflows', name), 'utf8');

const jobsOf = (text) =>
  Object.fromEntries(
    text
      .slice(text.indexOf('\njobs:\n') + 7)
      .split(/^ {2}(?=[\w-]+:$)/mu)
      .filter((job) => job.trim())
      .map((job) => [job.slice(0, job.indexOf(':')), job]),
  );

const mayWrite = (job) => /^ {6}(?:id-token|contents): write$/mu.test(job);

test('only the job that publishes may publish, and it runs no code of a package', () => {
  const text = read('publish.yml');
  const jobs = jobsOf(text);
  assert.doesNotMatch(text.slice(0, text.indexOf('\njobs:\n')), /: write/u);
  const able = Object.keys(jobs).filter((name) => jobs[name].includes('id-token: write'));
  assert.deepEqual(able, ['publish']);
  assert.match(jobs.publish, /^ {4}needs: test$/mu);
  assert.doesNotMatch(jobs.publish, /npm ci|npm test|npm run|cache:/u);
  for (const [line] of jobs.publish.matchAll(/npm (?:install|publish).*/gu)) {
    assert.match(line, /--ignore-scripts/u, line);
  }
});

test('a job that may write uses fixed versions only', () => {
  const jobs = jobsOf(read('publish.yml'));
  const writers = Object.values(jobs).filter(mayWrite);
  assert.equal(writers.length, 2);
  for (const job of writers) {
    for (const { groups } of job.matchAll(/uses: (?<name>\S+)/gu)) {
      assert.match(groups.name, /@[\da-f]{40}$/u, groups.name);
    }
    assert.doesNotMatch(job, /@latest/u);
  }
});

test('the packages of Delamain are checked for known vulnerabilities, each week too', () => {
  const text = read('audit.yml');
  assert.match(text, /schedule:/u);
  assert.match(text, /package-lock\.json/u);
  assert.match(text, /npm audit --package-lock-only/u);
});
