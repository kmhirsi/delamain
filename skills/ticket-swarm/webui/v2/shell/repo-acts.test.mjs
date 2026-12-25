import '../views/agents/agent-test-dom.mjs';
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { checkoutOffer, commitOffer } from './repo-acts.mjs';

const realFetch = globalThis.fetch;
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

function serve(answers) {
  const asked = [];
  globalThis.fetch = async (url, sent = {}) => {
    asked.push({ url, body: sent.body ? JSON.parse(sent.body) : null });
    const answer = answers(url);
    return new Response(JSON.stringify(answer.body ?? answer), {
      status: answer.status ?? 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  return asked;
}

afterEach(() => {
  globalThis.fetch = realFetch;
});

const press = (el) => el.listeners.get('click')?.forEach((act) => act({ preventDefault() {} }));

void test('the commit offer stays hidden while no file of it differs from the commit', async () => {
  const asked = serve(() => ({ branch: 'main', message: '', files: [] }));
  const el = commitOffer(['docs/MAP.md', 'docs/STORIES.md']);
  await settled();
  assert.equal(el.hidden, true);
  assert.equal(asked[0].url, '/repo/commit?file=docs%2FMAP.md&file=docs%2FSTORIES.md');
});

void test('the commit offer shows the message and the branch, and commits its files with the words of the field', async () => {
  const done = [];
  const asked = serve((url) =>
    url.startsWith('/repo/commit?')
      ? { branch: 'main', message: 'Update MAP.md', files: ['docs/MAP.md'] }
      : { ok: true, message: 'Place the new files', sha: '1a2b3c4', branch: 'main' },
  );
  const el = commitOffer(['docs/MAP.md'], { onDone: (answer) => done.push(answer) });
  await settled();
  assert.equal(el.hidden, false);
  const field = el.querySelector('.commit-message');
  assert.equal(field.value, 'Update MAP.md');
  assert.match(el.textContent, /on main/u);
  field.value = '  Place the new files ';
  press(el.querySelector('[data-act="commit"]'));
  await settled();
  assert.deepEqual(asked.at(-1), {
    url: '/repo/commit',
    body: { files: ['docs/MAP.md'], message: 'Place the new files' },
  });
  assert.match(el.textContent, /Committed: Place the new files 1a2b3c4 on main/u);
  assert.equal(done.length, 1);
});

void test('a commit that git refuses keeps the offer, with the words of git', async () => {
  serve((url) =>
    url.startsWith('/repo/commit?')
      ? { branch: '', message: 'Create find-a-note.mjs', files: ['journeys/stories/find-a-note.mjs'] }
      : { status: 409, body: { error: 'pre-commit hook failed' } },
  );
  const el = commitOffer(['journeys/stories/find-a-note.mjs']);
  await settled();
  assert.match(el.textContent, /on a detached HEAD/u);
  const button = el.querySelector('[data-act="commit"]');
  press(button);
  await settled();
  const failed = el.querySelector('.commit-error');
  assert.equal(failed.hidden, false);
  assert.match(failed.textContent, /pre-commit hook failed/u);
  assert.equal(button.disabled, false, 'the owner can try again');
});

void test('the checkout offer names the branch, and says why git refused', async () => {
  const calls = [];
  const answers = [{ error: 'Your local changes would be overwritten.' }, { ok: true, branch: 'feat/x' }];
  const done = [];
  const [button, failed] = checkoutOffer('feat/x', {
    checkout: async (branch) => {
      calls.push(branch);
      return answers.shift();
    },
    onDone: (answer) => done.push(answer),
  });
  assert.equal(button.textContent, 'Check out feat/x');
  press(button);
  await settled();
  assert.match(failed.textContent, /git did not check feat\/x out:\nYour local changes would be overwritten\./u);
  assert.equal(failed.hidden, false);
  assert.equal(done.length, 0);
  press(button);
  await settled();
  assert.deepEqual(calls, ['feat/x', 'feat/x']);
  assert.deepEqual(done, [{ ok: true, branch: 'feat/x' }]);
});
