import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { makeArchitectureRepo } from '../../fixtures/architecture-harness.mjs';
import { architectureFile } from '../../health/architecture-record.mjs';
import { checkoutOf } from '../../health/architecture/checkout.mjs';
import { keptThread } from '../server/kept-thread.mjs';
import { buildCheckout, buildCommit } from './webui-codebase-build.mjs';

for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_')) {
    Reflect.deleteProperty(process.env, name);
  }
}

const BUILD = new URL('webui-codebase-build.mjs', import.meta.url);

function made(t) {
  const repo = makeArchitectureRepo();
  t.after(() => repo.cleanup());
  const at = (file) => path.join(repo.root, file);
  return {
    ...repo,
    at,
    git: (...args) => execFileSync('git', ['-C', repo.root, ...args], { encoding: 'utf8' }).trim(),
    forget: () => rmSync(architectureFile(repo.root), { force: true }),
  };
}

const EDITS = [
  ['an edit', ({ at }) => appendFileSync(at('saves/store.mjs'), "import '../rendering/palette.mjs';\n")],
  ['a new file', ({ at }) => writeFileSync(at('webui/fresh.mjs'), "import '../saves/index.mjs';\n")],
  ['a rename of a name offered', ({ at }) => appendFileSync(at('saves/index.mjs'), 'export const late = 1;\n')],
  ['a deleted file', ({ at }) => rmSync(at('webui/hud.mjs'))],
  [
    'an edit of the map',
    ({ at }) =>
      writeFileSync(at('docs/MAP.md'), readFileSync(at('docs/MAP.md'), 'utf8').replace('## Physics', '## Motion')),
  ],
  [
    'a new commit',
    ({ git }) => {
      git('add', '-A');
      git('commit', '-q', '--no-verify', '-m', 'All of it');
    },
  ],
];

test('after each edit the kept readings give what a first reading gives', { timeout: 120_000 }, async (t) => {
  const repo = made(t);
  const seen = new Set();
  for await (const [name, edit] of [['the first reading', () => {}], ...EDITS]) {
    edit(repo);
    const checkout = await checkoutOf(repo.root);
    repo.forget();
    const warm = await buildCheckout(repo.root, checkout);
    repo.forget();
    const first = keptThread(BUILD);
    const cold = await first.call('buildCheckout', repo.root, checkout);
    await first.close();
    assert.deepEqual({ ...warm, at: null }, { ...cold, at: null }, name);
    seen.add(warm.sha);
  }
  assert.equal(seen.size, EDITS.length + 1, 'each edit gives another map');
});

test('a map of a commit has the text given in place of a file', async (t) => {
  const repo = made(t);
  const plain = await buildCommit(repo.root, repo.sha);
  assert.equal(plain.sha, repo.sha);
  const map = readFileSync(repo.at('docs/MAP.md'), 'utf8').replace('## Physics', '## Motion');
  const given = await buildCommit(repo.root, repo.sha, { 'docs/MAP.md': map });
  assert.ok(given.parts.some((part) => part.name === 'Motion'));
  assert.ok(!plain.parts.some((part) => part.name === 'Motion'));
});
