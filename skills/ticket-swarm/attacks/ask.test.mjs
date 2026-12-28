import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attackAgents } from './agents.mjs';
import { attackAsk, repairAsk, sabotageAsk } from './ask.mjs';
import { homeOf, languageFor, libraryOf } from './languages.mjs';

const treeOf = (files) => ({ has: (file) => Object.hasOwn(files, file), textOf: (file) => files[file] ?? null });
const model = {
  actors: [{ id: 'guest', name: 'A guest', does: 'knocks', holds: 'a browser' }],
  assets: [{ id: 'safe', name: 'The safe' }],
};
const threatOn = (file) => ({
  id: 'walk-in',
  title: 'Walks in',
  from: 'guest',
  to: 'safe',
  in: [{ file: 'door', line: 3 }],
  guard: { file, line: 7, text: 'lock()' },
  why: 'The lock.',
});

const CASES = [
  [
    'src/lock.ts',
    'node',
    'package.json',
    '{"devDependencies":{"fast-check":"4"}}',
    'fast-check',
    /delamain-attack\.mjs in the root/u,
  ],
  ['app/lock.py', 'python', 'requirements-dev.txt', 'pytest\nhypothesis==6\n', 'hypothesis', /delamain_attack\.py/u],
  [
    'web/lock.go',
    'go',
    'go.mod',
    'require pgregory.net/rapid v1\n',
    'pgregory.net/rapid',
    /delamain_attack_test\.go in web, in the same package/u,
  ],
  [
    'crates/a/src/lock.rs',
    'rust',
    'crates/a/Cargo.toml',
    '[dev-dependencies]\nproptest = "1"\n',
    'proptest',
    /crates\/a\/tests\/delamain_attack\.rs/u,
  ],
  ['src/lock.c', 'c', 'vcpkg.json', '{"dependencies":["theft"]}', 'theft', /delamain_attack\.c /u],
  ['src/lock.cc', 'cpp', 'CMakeLists.txt', 'find_package(rapidcheck)', 'rapidcheck', /delamain_attack\.cpp/u],
];

test('each language gets its own file, and the library that the project has, or a generator with a seed', () => {
  for (const [file, id, manifest, text, library, place] of CASES) {
    const tree = treeOf({ [file]: '', [manifest]: text });
    const language = languageFor(file, tree);
    assert.equal(language.id, id);
    assert.equal(libraryOf(language, file, tree), library);
    const { text: said, brief } = attackAsk(threatOn(file), model, { language, tree });
    assert.match(brief, place);
    assert.ok(brief.includes(`Search with ${library}, which the project already has.`));
    assert.ok(said.endsWith(language.lock));
    const bare = attackAsk(threatOn(file), model, { language, tree: treeOf({ [file]: '', [manifest]: '' }) });
    assert.match(bare.brief, /has no library for this\. Search with .*seed.* Add no package\./u);
  }
});

test('a name that only looks like the library does not count, and a file of no known language gives no attack', () => {
  const tree = treeOf({ 'package.json': '{"dependencies":{"@me/fast-check-kit":"1"}}' });
  assert.equal(libraryOf(languageFor('a.js', tree), 'a.js', tree), null);
  assert.equal(languageFor('lock.rb', tree), null);
  assert.equal(languageFor('lock.h', treeOf({ 'lock.h': 'namespace a {\n}' })).id, 'cpp');
  assert.equal(languageFor('lock.h', treeOf({ 'lock.h': 'int lock(void);' })).id, 'c');
  const rust = languageFor('crates/a/src/x.rs');
  assert.equal(homeOf(rust, 'crates/a/src/x.rs', treeOf({ 'Cargo.toml': '', 'crates/a/Cargo.toml': '' })), 'crates/a');
});

test('the author of the attack hears of the sabotage but never what it is, and its author stays in the file of the guard', () => {
  const tree = treeOf({ 'app/lock.py': '' });
  const language = languageFor('app/lock.py', tree);
  const { brief } = attackAsk(threatOn('app/lock.py'), model, { language, tree });
  assert.match(brief, /weakened it in a small way that you are not told/u);
  assert.doesNotMatch(brief, /attacks\.json|\.claude/u);
  const repair = repairAsk(threatOn('app/lock.py'), model, { language, tree, attack: 'SOURCE', told: 'OUTPUT' });
  assert.match(repair, /SOURCE[\s\S]*OUTPUT$/u);
  assert.doesNotMatch(repair, /sabotage|weakened|removed the guard/iu);
  assert.match(
    sabotageAsk(threatOn('app/lock.py'), model),
    /two changes to app\/lock\.py, each on its own and to this file only/u,
  );
});

test('an agent that fails or gives no answer is said so, and the cheap model is the default', async () => {
  const seen = [];
  const agentsWith = (run) =>
    attackAgents({
      root: '/r',
      threat: threatOn('a.py'),
      model,
      language: languageFor('a.py'),
      tree: treeOf({}),
      run: async (given) => {
        seen.push(given);
        return run();
      },
    });
  const bad = await agentsWith(() => ({ status: 'fail', detail: 'no answer' })).sabotage({ refused: null });
  assert.match(bad.error, /no answer/u);
  const gone = await agentsWith(() => {
    throw new Error('not found');
  }).repair({ attack: 'a', told: 'b' });
  assert.match(gone.error, /could not start: not found/u);
  assert.deepEqual([seen[0].model, seen[0].role], [undefined, 'attack']);
});
