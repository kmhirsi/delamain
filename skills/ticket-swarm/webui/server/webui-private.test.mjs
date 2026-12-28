import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { chooseSetup, privateRoutes, setupFiles, writePrompt } from './webui-private.mjs';
import { enterPrivate } from '../../private/state.mjs';
import { git, NOTES, SHARED, teamRepo, write } from '../../fixtures/private-repos.mjs';

const PLAN = { sharedRepo: SHARED, ticketRepo: NOTES, exists: false, canPush: true, problems: [], warnings: [] };

async function serve(t, root, run) {
  const routes = privateRoutes({ root, run });
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const handler = (req.method === 'POST' ? routes.posts : routes.reads)[url.pathname];
    void handler(req.method === 'POST' ? req : { req, res, url }, res);
  });
  server.keepAliveTimeout = 10 * 60e3;
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => {
    server.closeAllConnections();
    server.close();
    routes.close();
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const get = async (path) => {
    const response = await fetch(`${origin}${path}`);
    return { status: response.status, body: await response.json() };
  };
  const post = async (path, body, from = origin) => {
    const response = await fetch(`${origin}${path}`, {
      method: 'POST',
      headers: { origin: from, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  return { get, post };
}

function cli(results) {
  const calls = [];
  const run = async (args) => {
    calls.push(args);
    return results.shift();
  };
  return { calls, run };
}

test('a repo others push to asks to choose, until a mode or a board is there', (t) => {
  const alone = teamRepo(t);
  git(alone.mine, 'config', 'user.email', 'me@example.com');
  assert.equal(chooseSetup(alone.mine), false);
  const { mine, publish, colleague } = teamRepo(t);
  publish('their work', { 'src/theirs.js': 'x\n' });
  git(colleague, 'commit', '-q', '--amend', '--no-edit', '--author=Other <other@example.com>');
  git(colleague, 'push', '-q', '-f', 'origin', 'main');
  git(mine, 'fetch', '-q', 'origin');
  assert.equal(chooseSetup(mine, { fresh: true }), true);
  write(mine, 'docs/agents/board.json', '{}');
  assert.equal(chooseSetup(mine, { fresh: true }), false);
});

test('the setup files say which are theirs and which are yours to write', (t) => {
  const { mine } = teamRepo(t, { 'CLAUDE.md': 'theirs\n' });
  write(mine, 'docs/MAP.md', 'mine\n');
  const kinds = Object.fromEntries(setupFiles(mine).map(({ path, kind }) => [path, kind]));
  assert.equal(kinds['CLAUDE.md'], 'theirs');
  assert.equal(kinds['docs/MAP.md'], 'private');
  assert.equal(kinds['CLAUDE.local.md'], 'missing');
  assert.equal(kinds['docs/design/'], 'missing');
});

test('the plan is the dry run of the CLI and creates nothing', async (t) => {
  const { mine } = teamRepo(t);
  const { calls, run } = cli([{ code: 0, out: JSON.stringify(PLAN), err: '' }]);
  const { get } = await serve(t, mine, run);
  const { status, body } = await get('/private/plan?repo=me%2Fother');
  assert.equal(status, 200);
  assert.deepEqual(body.plan, PLAN);
  assert.equal(body.others, 0);
  assert.ok(body.files.length > 0);
  assert.deepEqual(calls, [['setup', '--private', '--root', mine, '--repo', 'me/other', '--dry-run', '--json']]);
  assert.equal((await get('/private/plan?repo=--force')).status, 400);
  assert.equal(calls.length, 1);
});

test('setup runs only from the page and only once you say you are allowed', async (t) => {
  const { mine } = teamRepo(t);
  const { calls, run } = cli([{ code: 0, out: 'done\nWARNING The board was not set up\n', err: '' }]);
  const { post } = await serve(t, mine, run);
  assert.equal((await post('/private/setup', { repo: NOTES })).status, 400);
  assert.equal((await post('/private/setup', { repo: NOTES, allowed: true }, 'http://evil.test')).status, 403);
  assert.deepEqual(calls, []);
  const { status, body } = await post('/private/setup', { repo: NOTES, allowed: true });
  assert.equal(status, 200);
  assert.deepEqual(body.warnings, ['The board was not set up']);
  assert.match(body.prompt, /CLAUDE\.local\.md/u);
  assert.match(body.prompt, /never/iu);
  assert.deepEqual(calls, [['setup', '--private', '--root', mine, '--skills-home', '--repo', NOTES]]);
});

test('the prompt asks only for the files that are not written yet', (t) => {
  const { mine } = teamRepo(t);
  enterPrivate(mine, { sharedRepo: SHARED });
  write(mine, 'docs/MAP.md', '# Map\n\nAdd key modules and feature folders here as the codebase grows.\n');
  write(mine, 'docs/STORIES.md', '# Stories\n\n## Shop\n');
  assert.match(writePrompt(mine), /- docs\/MAP\.md \(only the starting text so far\)/u);
  write(mine, 'docs/MAP.md', '# Map\n\n## Shop\n');
  const prompt = writePrompt(mine);
  assert.match(prompt, /Written already, leave as they are: docs\/MAP\.md, docs\/STORIES\.md\./u);
  assert.match(prompt, /- docs\/design\/ \(missing\)/u);
  assert.doesNotMatch(prompt, /- docs\/(?:MAP|STORIES)/u);
});

test('a setup that fails says why', async (t) => {
  const { mine } = teamRepo(t);
  enterPrivate(mine, { sharedRepo: SHARED });
  const { run } = cli([{ code: 1, out: '', err: 'GitHub did not create it' }]);
  const { post } = await serve(t, mine, run);
  const { status, body } = await post('/private/setup', { repo: NOTES, allowed: true });
  assert.equal(status, 500);
  assert.match(body.error, /GitHub did not create it/u);
});

test('the private status names your files, the guards and the co-author line, and fixes them', async (t) => {
  const { mine } = teamRepo(t);
  enterPrivate(mine, { sharedRepo: SHARED });
  write(mine, 'docs/agents/board.json', JSON.stringify({ repo: NOTES }));
  write(mine, 'docs/MAP.md', 'map\n');
  const { get, post } = await serve(t, mine, cli([]).run);
  const before = (await get('/private')).body;
  assert.equal(before.sharedRepo, SHARED);
  assert.equal(before.ticketRepo, NOTES);
  assert.equal(before.coAuthor, true);
  assert.equal(before.lag, null);
  assert.equal(before.files.find((f) => f.path === 'docs/MAP.md').kind, 'private');
  assert.equal(before.rows.find((r) => r.id === 'hook').ok, false);
  assert.equal((await post('/private/guards', {})).status, 200);
  assert.equal((await post('/private/co-author', { on: false })).status, 200);
  const after = (await get('/private')).body;
  assert.equal(after.rows.find((r) => r.id === 'hook').ok, true);
  assert.equal(after.coAuthor, false);
  assert.equal((await get('/private/file?path=docs/MAP.md')).body.text, 'map\n');
  assert.equal((await get('/private/file?path=docs/agents/board.json')).status, 404);
  assert.equal((await get('/private/file?path=../secret')).status, 404);
  assert.equal((await post('/private/guards', {}, 'http://evil.example')).status, 403);
});

test('a repo outside private mode has no private status', async (t) => {
  const { mine } = teamRepo(t);
  const { get } = await serve(t, mine, cli([]).run);
  assert.equal((await get('/private')).status, 409);
});

test('a shared repo with no CLAUDE.md gets no such row, since private mode never writes one', (t) => {
  const { mine } = teamRepo(t);
  assert.ok(!setupFiles(mine).some(({ path }) => path === 'CLAUDE.md'));
});
