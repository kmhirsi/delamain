import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { acceptedOn, actingOn, draftAct, draftOn, forgetAccepted, onDrafts, refreshDrafts } from './drafts.mjs';

const realFetch = globalThis.fetch;

function serve(answers) {
  const asked = [];
  globalThis.fetch = async (url, sent = {}) => {
    asked.push({ url, body: sent.body ? JSON.parse(sent.body) : null });
    const answer = answers(url, sent);
    return new Response(JSON.stringify(answer.body ?? answer), {
      status: answer.status ?? 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  return asked;
}

const MAP = { id: 'd1', view: 'codebase', title: 'A new area' };
const SHEET = { id: 'd2', view: 'ui', title: 'A warmer accent' };

afterEach(async () => {
  serve(() => ({ drafts: [] }));
  await refreshDrafts();
  forgetAccepted('codebase');
  forgetAccepted('ui');
  globalThis.fetch = realFetch;
});

void test('a view reads its open draft once the list and the draft are loaded, and is told once', async () => {
  let told = 0;
  const off = onDrafts(() => {
    told += 1;
  });
  const asked = serve((url) => (url === '/pet/drafts' ? { drafts: [MAP] } : { ...MAP, preview: { name: 'map' } }));
  assert.equal(draftOn('codebase'), null);
  await refreshDrafts();
  assert.deepEqual(draftOn('codebase'), { ...MAP, preview: { name: 'map' } });
  assert.equal(draftOn('ui'), null);
  assert.equal(told, 1);
  await refreshDrafts();
  assert.equal(told, 1, 'the same list tells nobody');
  assert.deepEqual(
    asked.map((one) => one.url),
    ['/pet/drafts', '/pet/draft?id=d1', '/pet/drafts'],
    'a draft is loaded once',
  );
  off();
});

void test('a draft that is not in the list any more is gone from its view', async () => {
  serve((url) => (url === '/pet/drafts' ? { drafts: [MAP] } : MAP));
  await refreshDrafts();
  serve(() => ({ drafts: [] }));
  await refreshDrafts();
  assert.equal(draftOn('codebase'), null);
});

void test('accept remembers the draft of its view until another opens or the view forgets it', async () => {
  let open = [SHEET];
  const asked = serve((url) => {
    if (url === '/pet/draft/accept') {
      open = [];
      return { ok: true };
    }
    return url === '/pet/drafts' ? { drafts: open } : SHEET;
  });
  await refreshDrafts();
  const acting = draftAct('accept', 'd2');
  assert.equal(actingOn('d2'), 'accept', 'the press shows at once');
  assert.deepEqual(await acting, { ok: true });
  assert.equal(actingOn('d2'), null);
  assert.deepEqual(asked.find((one) => one.url === '/pet/draft/accept').body, { id: 'd2' });
  assert.equal(draftOn('ui'), null);
  assert.deepEqual(acceptedOn('ui'), SHEET);
  open = [{ ...SHEET, id: 'd3' }];
  await refreshDrafts();
  assert.equal(acceptedOn('ui'), null, 'a new draft takes its place');
});

void test('a refused accept remembers nothing, and a commit sends its message', async () => {
  const asked = serve((url) => {
    if (url === '/pet/draft/accept') {
      return { status: 409, body: { error: 'src/theme.css changed on disk since the draft.' } };
    }
    return url === '/pet/drafts' ? { drafts: [SHEET] } : url === '/pet/draft/commit' ? { ok: true } : SHEET;
  });
  await refreshDrafts();
  const refused = await draftAct('accept', 'd2');
  assert.match(refused.error, /changed on disk/u);
  assert.equal(acceptedOn('ui'), null);
  await draftAct('commit', 'd2', { message: 'Update theme.css' });
  assert.deepEqual(asked.find((one) => one.url === '/pet/draft/commit').body, {
    id: 'd2',
    message: 'Update theme.css',
  });
});

void test('an accepted draft keeps what the server says of its commit, and then the commit that was made', async () => {
  let open = [MAP];
  const offer = { branch: 'main', message: 'Update MAP.md', sha: null, error: null };
  serve((url) => {
    if (url === '/pet/draft/accept') {
      open = [];
      return { ok: true, patch: { state: 'accepted', commit: offer } };
    }
    if (url === '/pet/draft/commit') {
      return { ok: true, patch: { state: 'committed', commit: { ...offer, sha: 'db18439' } } };
    }
    return url === '/pet/drafts' ? { drafts: open } : { ...MAP, state: 'open', preview: { name: 'map' } };
  });
  await refreshDrafts();
  await draftAct('accept', 'd1');
  assert.deepEqual(acceptedOn('codebase'), { ...MAP, state: 'accepted', commit: offer, preview: { name: 'map' } });
  await draftAct('commit', 'd1', { message: 'Update MAP.md' });
  assert.equal(acceptedOn('codebase').state, 'committed');
  assert.equal(acceptedOn('codebase').commit.sha, 'db18439');
  assert.deepEqual(acceptedOn('codebase').preview, { name: 'map' }, 'the view keeps what it drew');
});

void test('a commit that git refused keeps the accepted draft, with what git said', async () => {
  let open = [MAP];
  const offer = { branch: 'main', message: 'Update MAP.md', sha: null, error: null };
  serve((url) => {
    if (url === '/pet/draft/accept') {
      open = [];
      return { ok: true, patch: { state: 'accepted', commit: offer } };
    }
    if (url === '/pet/draft/commit') {
      return { status: 409, body: { error: 'The pre-commit hook failed.' } };
    }
    return url === '/pet/drafts' ? { drafts: open } : MAP;
  });
  await refreshDrafts();
  await draftAct('accept', 'd1');
  await draftAct('commit', 'd1');
  assert.equal(acceptedOn('codebase').state, 'accepted');
  assert.match(acceptedOn('codebase').commit.error, /pre-commit hook failed/u);
});
