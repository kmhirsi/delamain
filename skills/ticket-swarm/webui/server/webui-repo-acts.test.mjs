import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { checkoutBranch, commitFiles, commitMessage, commitOffer } from './webui-repo-acts.mjs';

function repo() {
  const root = mkdtempSync(path.join(tmpdir(), 'repo-acts-'));
  const run = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: 'pipe' });
  mkdirSync(path.join(root, 'docs'));
  writeFileSync(path.join(root, 'docs', 'MAP.md'), '# Map\n');
  writeFileSync(path.join(root, 'a.txt'), 'a\n');
  run('init', '-q', '-b', 'main');
  run('config', 'user.email', 'owner@example.com');
  run('config', 'user.name', 'Owner');
  run('config', 'core.autocrlf', 'false');
  run('add', '.');
  run('commit', '-q', '-m', 'first');
  return { root, run, write: (file, text) => writeFileSync(path.join(root, file), text) };
}

describe('the commit the app offers', () => {
  it('words the message like a host does for an edit made on its site', () => {
    assert.equal(commitMessage([{ path: 'docs/MAP.md', fresh: false }]), 'Update MAP.md');
    assert.equal(commitMessage([{ path: 'docs/design/design-spec.json', fresh: true }]), 'Create design-spec.json');
  });

  it('offers only the files that changed, with their message and the branch', async () => {
    const { root, write } = repo();
    assert.deepEqual(await commitOffer(root, ['docs/MAP.md']), { branch: 'main', message: '', files: [] });
    write('docs/MAP.md', '# Map\n\n## Notes\n');
    write('docs/STORIES.md', '# Stories\n');
    assert.deepEqual(await commitOffer(root, ['docs/MAP.md', 'a.txt']), {
      branch: 'main',
      message: 'Update MAP.md',
      files: ['docs/MAP.md'],
    });
    const both = await commitOffer(root, ['docs/MAP.md', 'docs/STORIES.md']);
    assert.deepEqual([both.message, both.files], ['Update MAP.md and STORIES.md', ['docs/MAP.md', 'docs/STORIES.md']]);
    assert.equal((await commitOffer(root, ['docs/STORIES.md'])).message, 'Create STORIES.md');
    assert.deepEqual(await commitOffer(root, ['../x']), { branch: null, message: '', files: [] });
    assert.deepEqual(await commitOffer(mkdtempSync(path.join(tmpdir(), 'no-git-')), ['a']), {
      branch: null,
      message: '',
      files: [],
    });
  });

  it('commits the named files only, and leaves the rest of the work alone', async () => {
    const { root, run, write } = repo();
    write('docs/MAP.md', '# Map\n\n## Notes\n');
    write('a.txt', 'changed\n');
    const done = await commitFiles(root, ['docs/MAP.md'], '  Update\n MAP.md ');
    assert.equal(done.ok, true);
    assert.deepEqual([done.message, done.branch], ['Update MAP.md', 'main']);
    assert.match(done.sha, /^[0-9a-f]{7,}$/u);
    assert.equal(run('show', '--name-only', '--format=%s', 'HEAD').trim(), 'Update MAP.md\n\ndocs/MAP.md');
    assert.match(run('status', '--porcelain'), /^ M a\.txt$/mu);
  });

  it('offers and commits the files of a folder below the top of its repo', async () => {
    const { root, run } = repo();
    const below = path.join(root, 'notes');
    mkdirSync(path.join(below, 'docs'), { recursive: true });
    writeFileSync(path.join(below, 'docs', 'MAP.md'), '# Notes\n');
    assert.deepEqual(await commitOffer(below, ['docs/MAP.md']), {
      branch: 'main',
      message: 'Create MAP.md',
      files: ['docs/MAP.md'],
    });
    const done = await commitFiles(below, ['docs/MAP.md'], 'Create MAP.md');
    assert.equal(done.ok, true);
    assert.equal(run('show', '--name-only', '--format=%s', 'HEAD').trim(), 'Create MAP.md\n\nnotes/docs/MAP.md');
    assert.deepEqual((await commitOffer(below, ['docs/MAP.md'])).files, []);
  });

  it('answers with what git said when it does not commit', async () => {
    const { root } = repo();
    const nothing = await commitFiles(root, ['docs/MAP.md'], 'Update MAP.md');
    assert.equal(nothing.ok, false);
    assert.match(nothing.error, /nothing to commit|no changes added/u);
    assert.equal((await commitFiles(root, ['.git/config'], 'x')).ok, false);
    assert.equal((await commitFiles(root, ['docs/MAP.md'], '  ')).ok, false);
    assert.equal((await commitFiles(root, [], 'x')).ok, false);
  });
});

describe('the checkout the app offers', () => {
  it('checks a local branch out, and says why git refuses', async () => {
    const { root, run, write } = repo();
    run('branch', 'feature');
    assert.deepEqual(await checkoutBranch(root, 'feature'), { ok: true, branch: 'feature' });
    assert.equal(run('symbolic-ref', '--short', 'HEAD').trim(), 'feature');
    write('a.txt', 'on feature\n');
    run('commit', '-q', '-am', 'on feature');
    await checkoutBranch(root, 'main');
    write('a.txt', 'not saved\n');
    const refused = await checkoutBranch(root, 'feature');
    assert.equal(refused.ok, false);
    assert.match(refused.error, /would be overwritten by checkout/u);
    assert.equal(run('symbolic-ref', '--short', 'HEAD').trim(), 'main');
  });

  it('takes the name of a local branch and nothing else', async () => {
    const { root } = repo();
    assert.match((await checkoutBranch(root, 'gone')).error, /no local branch gone/u);
    const names = ['-f', '', 'a b', null, 'HEAD~1'];
    const answers = await Promise.all(names.map((name) => checkoutBranch(root, name)));
    assert.deepEqual(
      answers.map((answer) => answer.ok),
      names.map(() => false),
    );
  });
});
