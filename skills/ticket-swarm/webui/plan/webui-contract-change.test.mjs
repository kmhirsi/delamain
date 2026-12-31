import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { acceptChange, drawingFor, readChange, viewText } from './webui-contract-change.mjs';
import { signOff } from './webui-impact.mjs';
import { loadSession, patchSession } from './webui-plan.mjs';
import { isSigned } from './webui-revisions.mjs';
import { contextOf, viewAgents } from './webui-view-agents.mjs';
import { answerTool } from '../../mcp/contract-mcp.mjs';

const made = [];
after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const fresh = (name) => {
  const dir = mkdtempSync(path.join(tmpdir(), name));
  made.push(dir);
  return dir;
};

const SCREEN = { id: 'list', title: 'The list', view: '#list' };
const IMPACT = {
  story: {
    text: 'As an owner, I want a theme.',
    category: 'App',
    stories: [{ name: 'Pick a theme', change: 'new', ok: true }],
  },
  places: [{ id: 'themes', change: 'new', note: '', ok: true }],
  ways: [],
  files: [{ path: 'src/a.mjs', change: 'edit', delta: 3, tickets: [], read: true, note: '', ok: true }],
  interfaces: [],
  components: [{ name: 'Switch', change: 'new', note: 'on and off' }],
  deps: [],
  assets: [],
  screens: [{ id: 'list', place: 'themes', ok: true }],
  decisions: [],
};

function placed(more = {}) {
  const root = fresh('cc-root-');
  const home = fresh('cc-home-');
  mkdirSync(path.join(root, 'src'));
  writeFileSync(path.join(root, 'src/a.mjs'), 'export const a = 1;\n');
  writeFileSync(path.join(root, 'src/b.mjs'), 'export const b = 1;\n');
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['add', '-A'], { cwd: root });
  const dir = path.join(home, '.claude', 'swarm-plan');
  mkdirSync(dir, { recursive: true });
  const session = {
    id: 'p1',
    root,
    name: 'A dark theme',
    idea: 'A dark theme',
    state: 'done',
    decisions: [],
    draft: { title: 'A dark theme', body: 'The scope.', tickets: [], shows: 'changes' },
    scope: { ok: true },
    addedScreens: [SCREEN],
    impact: IMPACT,
    ...more,
  };
  writeFileSync(path.join(dir, 'p1.json'), JSON.stringify(session));
  return { root, home, now: () => loadSession({ home, id: 'p1' }) };
}

const EDIT_B = {
  title: 'The theme also reads b',
  set: { files: [{ path: 'src/b.mjs', change: 'edit', read: true, note: 'reads it' }] },
};

test('a change adds, replaces and drops items by key, and keeps every other item', () => {
  const { root, now } = placed();
  const added = readChange({ root, session: now(), lens: 'code' }, EDIT_B);
  assert.deepEqual(added.lines, [{ noun: 'file', name: 'src/b.mjs', act: 'add', change: 'edit', note: 'reads it' }]);
  assert.deepEqual(
    added.impact.files.map((one) => one.path),
    ['src/a.mjs', 'src/b.mjs'],
  );
  assert.deepEqual(added.impact.story, IMPACT.story);
  const swapped = readChange(
    { root, session: now(), lens: 'ui' },
    { title: 'A slider', set: { components: [{ name: 'Slider', change: 'new' }] }, drop: { components: ['Switch'] } },
  );
  assert.deepEqual(
    swapped.impact.components.map((one) => one.name),
    ['Slider'],
  );
  assert.deepEqual(
    swapped.lines.map(({ act, name }) => [act, name]),
    [
      ['add', 'Slider'],
      ['drop', 'Switch'],
    ],
  );
});

test('a change that does not check is told to the agent, and so is one with nothing in it', () => {
  const { root, now } = placed();
  const say = (lens, input) => readChange({ root, session: now(), lens }, input).error;
  assert.match(
    say('code', { title: 'x', set: { files: [{ path: 'src/no.mjs', change: 'edit', read: true }] } }),
    /src\/no\.mjs/u,
  );
  assert.match(
    say('code', { title: 'x', set: { files: [{ path: 'src/b.mjs', change: 'rewrite' }] } }),
    /no valid "change"/u,
  );
  assert.match(say('code', { title: 'x', drop: { files: ['src/zz.mjs'] } }), /there is no "src\/zz\.mjs"/u);
  assert.match(say('code', { title: 'x' }), /empty/u);
  assert.match(say('code', { set: EDIT_B.set }), /Give "title"/u);
  assert.match(say('ui', EDIT_B), /empty/u, 'a view takes only its own items');
});

test('an accepted change asks again for the approval of its own view only', () => {
  const { root, home, now } = placed();
  patchSession({
    home,
    id: 'p1',
    patch: () => ({}),
    revision: { by: 'planner', what: 'made', parts: ['ui', 'story', 'code'] },
  });
  signOff({ home, id: 'p1', lens: 'story' });
  signOff({ home, id: 'p1', lens: 'code' });
  acceptChange(
    { root, home },
    { id: 'p1', lens: 'code', input: EDIT_B, reads: new Set(['src/b.mjs']), ask: 'Read b too' },
  );
  const after1 = now();
  assert.equal(after1.impact.files.find((one) => one.path === 'src/b.mjs').read, true);
  assert.equal(after1.impact.files.find((one) => one.path === 'src/a.mjs').read, true);
  assert.equal(isSigned(after1, 'story'), true);
  assert.equal(isSigned(after1, 'code'), false);
  assert.deepEqual(after1.revisions.at(-1).parts, ['code']);
  assert.equal(after1.revisions.at(-1).ask, 'Read b too');
});

test('a file the agent never opened stays marked as not read', () => {
  const { root, home, now } = placed();
  acceptChange({ root, home }, { id: 'p1', lens: 'code', input: EDIT_B, reads: new Set() });
  assert.equal(now().impact.files.find((one) => one.path === 'src/b.mjs').read, false);
});

test('the architecture can start from the chat, and the other two views cannot', () => {
  const { root, home, now } = placed({ impact: null });
  assert.match(readChange({ root, session: now(), lens: 'ui' }, { title: 'x' }).error, /UI is not started/u);
  acceptChange({ root, home }, { id: 'p1', lens: 'code', input: EDIT_B, reads: new Set(['src/b.mjs']) });
  assert.deepEqual(now().impact.waits, ['ui', 'story']);
  assert.equal(now().impact.files.length, 1);
});

test('nothing changes once the tickets are on the board', () => {
  const { root, now } = placed({ published: { parent: 4 } });
  assert.match(readChange({ root, session: now(), lens: 'code' }, EDIT_B).error, /on the board/u);
  assert.match(drawingFor(now(), { screen: 'list', ask: 'x' }).error, /on the board/u);
});

test('a drawing is for a screen of the plan by id or name, or for a new one with a title', () => {
  const { now } = placed();
  assert.equal(drawingFor(now(), { screen: 'the list', ask: 'Larger' }).screen.id, 'list');
  assert.match(drawingFor(now(), { screen: 'nope', ask: 'x' }).error, /The screens are list/u);
  assert.deepEqual(
    (({ screen, fresh: isNew }) => [screen.id, isNew])(
      drawingFor(now(), { screen: 'menu', title: 'The menu', ask: 'x' }),
    ),
    ['menu', true],
  );
});

test('the tools answer the agent, and write nothing', () => {
  const { root, home, now } = placed();
  const place = { root, home, id: 'p1', lens: 'code' };
  const before = JSON.stringify(now());
  assert.match(answerTool(place, 'read_contract', { view: 'ui' }).text, /not drawn yet/u);
  assert.equal(answerTool(place, 'propose_change', EDIT_B).isError, false);
  assert.equal(answerTool(place, 'draw_screen', { screen: 'list', ask: 'x' }).isError, true, 'only UI draws');
  assert.equal(JSON.stringify(now()), before);
  assert.match(viewText({ home, session: now() }, 'code'), /src\/a\.mjs/u);
});

test('a message carries the plan once, and after that only the part that changed', () => {
  const { root, home } = placed();
  const role = { plan: 'p1', lens: 'code' };
  const first = contextOf({ root, home }, role);
  assert.deepEqual(
    first.parts.map((part) => part.label),
    ['The scope of the plan', 'This view of the contract', 'Where the other views stand'],
  );
  assert.deepEqual(contextOf({ root, home }, role, first.seen).parts, []);
  acceptChange({ root, home }, { id: 'p1', lens: 'code', input: EDIT_B, reads: new Set() });
  assert.deepEqual(
    contextOf({ root, home }, role, first.seen).parts.map((part) => part.label),
    ['This view of the contract'],
  );
});

test('an accepted change is undone, until its view changes again', () => {
  const { root, home, now } = placed();
  const role = { plan: 'p1', lens: 'code' };
  const agents = viewAgents({ root, home });
  patchSession({ home, id: 'p1', patch: () => ({}), revision: { by: 'planner', what: 'made', parts: ['code'] } });
  const one = agents.accept(role, { input: EDIT_B, reads: new Set() });
  agents.undo(role, one.planRev);
  assert.equal(now().impact.files.length, 1);
  const two = agents.accept(role, { input: EDIT_B, reads: new Set() });
  agents.accept(role, { input: { title: 'And not a', drop: { files: ['src/a.mjs'] } }, reads: new Set() });
  assert.throws(() => agents.undo(role, two.planRev), /changed again/u);
});
