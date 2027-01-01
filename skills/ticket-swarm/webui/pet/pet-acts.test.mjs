import assert from 'node:assert/strict';
import { test } from 'node:test';
import { petActs } from './pet-acts.mjs';

const HERE = {
  branch: 'main',
  head: 'a'.repeat(40),
  n: 0,
  staged: 0,
  remote: 'origin',
  url: 'host/notes',
  stamp: 's1',
};

function gitWith(looks = {}) {
  const done = [];
  const here = { ...HERE, ...looks.here };
  return {
    done,
    here,
    look: async ({ what }) => (what === 'here' ? { ok: true, ...here } : { ok: true, ...looks[what] }),
    act: async (body) => {
      done.push(body);
      return { ok: true, say: 'Done.', undo: { act: 'back' } };
    },
  };
}

const push = { push: { mine: [{}, {}], theirs: [], remote: 'origin', known: true, base: false } };

test('the card says what git says, and the press does exactly that', async () => {
  const git = gitWith(push);
  const acts = petActs(git);
  const act = { action: 'push' };
  const ready = await acts.prepare(act);
  assert.equal(ready.facts.title, 'Push 2 commits to origin');
  assert.equal(ready.facts.detail, 'to host/notes');
  assert.deepEqual(git.done, []);
  assert.equal((await acts.perform({ act, facts: ready.facts })).state, 'done');
  assert.deepEqual(git.done, [{ act: 'push', sure: true }]);
});

test('when the repo moved in between, nothing is done and the card shows the new facts', async () => {
  const git = gitWith(push);
  const acts = petActs(git);
  const act = { action: 'push' };
  const { facts } = await acts.prepare(act);
  git.here.stamp = 's2';
  const again = await acts.perform({ act, facts });
  assert.deepEqual([again.state, again.moved, again.facts.stamp], ['open', true, 's2']);
  assert.deepEqual(git.done, []);
});

const said = async (act, looks) => (await petActs(gitWith(looks)).prepare(act)).say;

test('what cannot be done says why, before any press', async () => {
  assert.match(await said({ action: 'push' }, { push: { ...push.push, mine: [] } }), /has everything of main/u);
  assert.match(
    await said({ action: 'push' }, { push: { ...push.push, theirs: [{}] } }),
    /1 commit that you do not have/u,
  );
  assert.match(await said({ action: 'commit', message: 'x' }), /nothing to commit/u);
  assert.match(await said({ action: 'merge_branch', name: 'x' }, { here: { n: 1 } }), /Commit or stash/u);
  assert.match(await said({ action: 'switch_branch', name: 'main' }), /on main already/u);
  assert.match((await petActs(null).prepare({ action: 'push' })).say, /not ready/u);
});

const how = async (n, clash) => {
  const ready = await petActs(gitWith({ checkout: { holder: null, n, clash } })).prepare({
    action: 'switch_branch',
    name: 'x',
  });
  return ready.facts.body.how;
};

test('going to a branch takes the files along, or leaves them in a stash when they clash', async () => {
  assert.deepEqual([await how(0, []), await how(2, []), await how(2, ['a'])], ['clean', 'take', 'stash']);
});
