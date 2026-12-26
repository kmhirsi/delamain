import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import {
  checkImpact,
  choose,
  cleanImpact,
  contractFile,
  impactOf,
  impactText,
  impactTurn,
  lastImpactCost,
  lensesOf,
  problemsOf,
  repoFacts,
  repoPath,
  signOff,
  storyFile,
  testing,
  ticketTexts,
  unsigned,
} from './webui-impact.mjs';
import { loadSession, patchSession } from './webui-plan.mjs';
import { isSigned, revisionsFor } from './webui-revisions.mjs';

const tmp = () => mkdtempSync(path.join(tmpdir(), 'impact-'));

function sessionIn(home, session) {
  const dir = path.join(home, '.claude', 'swarm-plan');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, `${session.id}.json`), JSON.stringify(session));
}

const SCREEN = { id: 'mockups', title: 'Mockups step', view: '#plan' };
const withScreen = (more = {}) => ({
  id: 's1',
  idea: 'Lenses on the mockups step',
  decisions: [{ id: 'q1', question: 'Screens?', answer: 'yes', screens: [SCREEN] }],
  addedScreens: [SCREEN],
  ...more,
});

const RAW = {
  story: {
    text: 'As an owner, I want lenses, so that I see the change before Create.',
    category: 'Plan',
    stories: [
      { name: 'Plan a feature', change: 'extend', note: 'adds lenses' },
      { name: 'Fly to the moon', change: 'modify' },
      { name: 'Bogus', change: 'rewrite' },
    ],
  },
  places: [
    { id: 'plan', change: 'extend' },
    { id: 'nowhere', change: 'modify' },
    { id: 'lens', change: 'new' },
  ],
  ways: [{ from: 'plan', to: 'lens', change: 'new', label: 'open a lens' }],
  files: [
    { path: './src/a.mjs', change: 'edit', delta: '12.4', tickets: ['t1'], read: true },
    { path: 'src\\new.mjs', change: 'new', tickets: ['t1'] },
    { path: 'src/a.mjs', change: 'new' },
    { path: 'gone/b.mjs', change: 'edit' },
    { path: 'other/c.mjs', change: 'new' },
    { path: 'src/server.mjs', change: 'edit' },
    { path: 'docs/mockups/x/a.html', change: 'new' },
  ],
  interfaces: [
    { name: 'POST /plan/impact', change: 'add' },
    { name: 'POST /plan/mockup', change: 'change' },
    { name: 'POST /plan/ghost', change: 'change' },
    { name: 'the impact.json format', change: 'add' },
  ],
  components: [
    { name: 'Chips', change: 'extend' },
    { name: 'Lens tab', change: 'new' },
    { name: 'Buttons', change: 'reused' },
  ],
  deps: [
    { name: 'left-pad', source: 'npm', change: 'add', why: 'pads the lens titles' },
    { name: 'playwright', change: 'add', dev: true },
    { name: 'ghost-lib', change: 'remove' },
    { name: 'bogus', change: 'upgrade' },
    { change: 'add' },
  ],
  assets: [
    { path: 'src\\lens.svg', kind: 'icon', usedBy: ['Lens tab', 7], change: 'new' },
    { path: 'src/a.mjs', kind: 'data', change: 'new' },
    { path: 'art/logo.png', change: 'new' },
    { path: 'src/server.mjs', change: 'replace' },
    { path: 'src/gone.png', change: 'remove' },
    { path: 'docs/mockups/x/a.png', change: 'new' },
  ],
  screens: [
    { id: 'mockups', place: 'plan' },
    { id: 'lens-tab', place: 'lens' },
    { id: 'mockups', place: 'lens' },
    { id: 'ghost', place: 'plan' },
    { id: 'nowhere-screen', place: 'nowhere' },
    { id: 'no-place' },
  ],
  decisions: [
    { id: 'tabs', question: 'Tabs or panes?', options: ['tabs', 'panes'] },
    { question: 'One option?', options: ['only'] },
  ],
};

const FACTS = {
  root: '/repo',
  stories: [{ name: 'Web UI', part: 'Plan', stories: [{ id: 'plan-a-feature', name: 'Plan a feature' }] }],
  map: [{ name: 'Web UI', areas: [{ name: 'Plan', files: ['src/a.mjs'] }] }],
  places: new Map([['plan', 'Plan view']]),
  packages: new Set(['playwright', 'prettier']),
  tracked: ['src/a.mjs', 'src/server.mjs', 'docs/MAP.md'],
};
const readFile = (file) => (file.endsWith('server.mjs') ? "route('/plan/mockup')" : '');

test('impactOf reads the first json fence, else the whole answer, and only an object', () => {
  assert.deepEqual(impactOf('Here.\n```json\n{"a":1}\n```\n```json\n{"b":2}\n```'), { a: 1 });
  assert.deepEqual(impactOf('{"a":1}'), { a: 1 });
  assert.equal(impactOf('```json\n[1]\n```'), null);
  assert.equal(impactOf('no json'), null);
});

test('cleanImpact keeps the known changes and fields, and decisions with two options', () => {
  const impact = cleanImpact(RAW);
  assert.deepEqual(
    impact.story.stories.map((s) => s.change),
    ['extend', 'modify'],
  );
  assert.equal(impact.files[0].path, 'src/a.mjs');
  assert.equal(impact.files[0].delta, 12);
  assert.equal(impact.files[1].path, 'src/new.mjs');
  assert.equal(impact.files[1].read, false);
  assert.deepEqual(
    impact.decisions.map((d) => d.id),
    ['tabs'],
  );
  assert.deepEqual(cleanImpact(null).files, []);
  assert.deepEqual(
    impact.deps.map((d) => [d.name, d.change, d.dev, d.note]),
    [
      ['left-pad', 'add', false, 'pads the lens titles'],
      ['playwright', 'add', true, ''],
      ['ghost-lib', 'remove', false, ''],
    ],
  );
  assert.equal(impact.assets[0].path, 'src/lens.svg');
  assert.deepEqual(impact.assets[0].usedBy, ['Lens tab', '7']);
  assert.equal(impact.assets.length, 6);
  assert.deepEqual(cleanImpact(null).deps, []);
  assert.deepEqual(cleanImpact(null).assets, []);
});

test('checkImpact checks a dep against package.json and an asset against the files of the repo', () => {
  const checked = checkImpact(cleanImpact(RAW), FACTS, readFile);
  assert.deepEqual(
    checked.deps.map((d) => [d.name, d.ok]),
    [
      ['left-pad', true],
      ['playwright', false],
      ['ghost-lib', false],
    ],
  );
  assert.match(checked.deps[1].why, /depends on playwright already/u);
  assert.match(checked.deps[2].why, /does not depend on ghost-lib/u);
  assert.deepEqual(
    checked.assets.map((a) => [a.path, a.ok]),
    [
      ['src/lens.svg', true],
      ['src/a.mjs', false],
      ['art/logo.png', false],
      ['src/server.mjs', true],
      ['src/gone.png', false],
      ['docs/mockups/x/a.png', false],
    ],
  );
  assert.match(checked.assets[1].why, /exists: replace it/u);
  assert.match(checked.assets[2].why, /No folder art/u);
  assert.match(checked.assets[4].why, /No such file/u);
  const code = problemsOf(checked).code;
  assert.ok(code.includes(checked.deps[1]) && code.includes(checked.assets[5]));
  const lines = testing.failures(checked);
  assert.ok(lines.includes('dep playwright (add): The repo depends on playwright already: leave it out.'));
  assert.ok(lines.some((line) => line.startsWith('asset art/logo.png (new): No folder art')));
});

test('a dep passes with a why when the repo has no package.json', () => {
  const checked = checkImpact(cleanImpact(RAW), { ...FACTS, packages: null }, readFile);
  assert.ok(checked.deps.every((d) => d.ok && /no package\.json/u.test(d.why)));
});

test('repoFacts: a repo with no journeys map has no places to check against, so the UX of its plan can pass', () => {
  assert.equal(repoFacts(tmp()).places, null);
  const root = tmp();
  mkdirSync(path.join(root, '.claude', 'journeys'), { recursive: true });
  const maps = { 'app-dark': { places: [{ id: 'home', name: 'Home' }] } };
  writeFileSync(path.join(root, '.claude', 'journeys', 'map.json'), JSON.stringify({ maps }));
  assert.deepEqual([...repoFacts(root).places], [['home', 'Home']]);
});

test('repoFacts reads the packages of package.json', () => {
  const root = tmp();
  writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({ dependencies: { a: '1' }, devDependencies: { b: '2' }, peerDependencies: { c: '3' } }),
  );
  assert.deepEqual([...repoFacts(root).packages].toSorted(), ['a', 'b', 'c']);
  assert.equal(repoFacts(tmp()).packages, null);
});

test('checkImpact checks stories, places, files and routes against the repo', () => {
  const checked = checkImpact(cleanImpact(RAW), FACTS, readFile);
  const [extend, moon] = checked.story.stories;
  assert.equal(extend.ok, true);
  assert.equal(moon.ok, false);
  assert.match(moon.why, /STORIES\.md/u);
  assert.deepEqual(
    checked.places.map((p) => [p.id, p.ok, p.name]),
    [
      ['plan', true, 'Plan view'],
      ['nowhere', false, 'nowhere'],
      ['lens', true, 'lens'],
    ],
  );
  assert.deepEqual(
    checked.files.map((f) => [f.path, f.ok]),
    [
      ['src/a.mjs', true],
      ['src/new.mjs', true],
      ['src/a.mjs', false],
      ['gone/b.mjs', false],
      ['other/c.mjs', false],
      ['src/server.mjs', false],
      ['docs/mockups/x/a.html', false],
    ],
  );
  assert.match(checked.files[5].why, /Not read/u);
  assert.match(checked.files[6].why, /Create writes the mockups/u);
  assert.equal(checked.files[0].area, 'Plan');
  assert.deepEqual(
    checked.interfaces.map((i) => i.ok),
    [true, true, false, true],
  );
  const problems = problemsOf(checked);
  assert.equal(problems.story.length, 2);
  assert.equal(problems.code.length, 6 + 2 + 4);
  assert.equal(testing.failures(checked).length, 8 + 2 + 4 + 2);
});

test('a place or way says which screens it is for, and an unknown screen does not check', () => {
  const raw = {
    places: [
      { id: 'plan', change: 'modify', on: ['Web-Mobile', 'web-mobile', 'dark'] },
      { id: 'plan', change: 'modify', on: ['tablet'] },
      { id: 'plan', change: 'modify' },
    ],
    ways: [{ from: 'plan', to: 'plan', change: 'new', on: ['web-mobile-dark'] }],
  };
  const clean = cleanImpact(raw);
  assert.deepEqual(clean.places[0].on, ['web-mobile', 'dark']);
  assert.equal('on' in clean.places[2], false);
  const facts = { ...FACTS, variants: new Set(['web-pc', 'web-mobile', 'dark', 'light', 'web-mobile-dark']) };
  const checked = checkImpact(clean, facts, readFile);
  assert.deepEqual(
    checked.places.map((p) => p.ok),
    [true, false, true],
  );
  assert.match(checked.places[1].why, /No screen tablet on the journeys map: use web-pc, web-mobile/u);
  assert.equal(checked.ways[0].ok, true);
  assert.match(storyFile(checked), /only on web-mobile, dark/u);
});

test('checkImpact passes every item, with a why, when the repo has nothing to check against', () => {
  const checked = checkImpact(cleanImpact(RAW), { stories: null, map: null, places: null, tracked: [] }, readFile);
  const problems = problemsOf(checked);
  assert.deepEqual([problems.story, problems.code], [[], []]);
  assert.deepEqual(
    problems.ui.map((p) => p.id),
    ['mockups'],
  );
  assert.match(checked.places[0].why, /journeys map/u);
});

test('routeOf finds the route of an interface name', () => {
  assert.equal(testing.routeOf('POST /plan/impact'), '/plan/impact');
  assert.equal(testing.routeOf('the impact.json format'), null);
});

test('sign-offs: refused with failed items or open decisions, cleared by a choice, and needed for Create', () => {
  const home = tmp();
  sessionIn(home, withScreen({ id: 's0', impact: checkImpact(cleanImpact(RAW), FACTS, readFile) }));
  assert.throws(() => signOff({ home, id: 's0', lens: 'ui' }), /ui lens has items that do not check/u);
  const placed = { ...RAW, screens: [{ id: 'mockups', place: 'plan' }] };
  const impact = checkImpact(cleanImpact(placed), FACTS, readFile);
  sessionIn(home, withScreen({ impact }));
  assert.deepEqual(unsigned(loadSession({ home, id: 's1' })), ['story', 'code', 'ui']);
  assert.throws(() => signOff({ home, id: 's1', lens: 'story' }), /do not check/u);
  assert.throws(() => signOff({ home, id: 's1', lens: 'map' }), /Name a lens/u);
  assert.throws(() => signOff({ home, id: 's1', lens: 'ui' }), /Choose first: Tabs or panes\?/u);
  assert.throws(() => choose({ home, id: 's1', decision: 'tabs', option: 'grid' }), /No such/u);
  choose({ home, id: 's1', decision: 'tabs', option: 'panes' });
  assert.throws(
    () => signOff({ home, id: 's1', lens: 'ui' }),
    /Approve the mockups first: Mockups step, Chips component, Lens tab component/u,
  );
  patchSession({ home, id: 's1', patch: () => ({ approved: { mockups: 1, 'component-chips': 1 } }) });
  assert.throws(() => signOff({ home, id: 's1', lens: 'ui' }), /Approve the mockups first: Lens tab component$/u);
  patchSession({ home, id: 's1', patch: (s) => ({ approved: { ...s.approved, 'component-lens-tab': 2 } }) });
  const signed = signOff({ home, id: 's1', lens: 'ui' });
  assert.equal(signed.signoff.ui.at, signed.revisions.at(-1).n);
  assert.equal(isSigned(signed, 'ui'), true);
  const chosen = choose({ home, id: 's1', decision: 'tabs', option: 'tabs' });
  assert.equal(isSigned(chosen, 'ui'), false, 'a choice changes the UI lens since it was signed');
  assert.deepEqual(revisionsFor(chosen).signatures.ui.changes, [
    {
      kind: 'decision',
      key: 'tabs',
      change: 'changed',
      was: { ...chosen.revisions.at(-2).snap.impact.decisions[0], choice: 'panes' },
      now: { ...chosen.revisions.at(-2).snap.impact.decisions[0], choice: 'tabs' },
    },
  ]);

  sessionIn(
    home,
    withScreen({ id: 's2', impact: checkImpact(cleanImpact({}), FACTS, readFile), approved: { mockups: 1 } }),
  );
  for (const lens of ['story', 'code', 'ui']) {
    signOff({ home, id: 's2', lens });
  }
  assert.deepEqual(unsigned(loadSession({ home, id: 's2' })), []);
  assert.deepEqual(unsigned(signOff({ home, id: 's2', lens: 'code', on: false })), ['code']);
  assert.deepEqual(unsigned({ id: 's3', decisions: [] }), ['impact']);
  sessionIn(home, withScreen({ id: 's4' }));
  assert.throws(() => signOff({ home, id: 's4', lens: 'story' }), /no impact/u);
});

test('a plan with no screen but a new component has the UI lens, which waits for the component mockup', () => {
  const home = tmp();
  const impact = checkImpact(cleanImpact({ components: [{ name: 'Lens tab', change: 'new' }] }), FACTS, readFile);
  sessionIn(home, { id: 'parts', idea: 'A component', decisions: [], impact });
  const session = loadSession({ home, id: 'parts' });
  assert.deepEqual(lensesOf(session), ['story', 'code', 'ui']);
  assert.deepEqual(lensesOf(session, { withoutMockups: true }), ['story', 'code']);
  assert.throws(() => signOff({ home, id: 'parts', lens: 'ui' }), /Approve the mockups first: Lens tab component/u);
  patchSession({ home, id: 'parts', patch: () => ({ approved: { 'component-lens-tab': 1 } }) });
  assert.equal(isSigned(signOff({ home, id: 'parts', lens: 'ui' }), 'ui'), true);
  const reused = checkImpact(cleanImpact({ components: [{ name: 'Chips', change: 'reused' }] }), FACTS, readFile);
  sessionIn(home, { id: 'reuse', idea: 'Reuse', decisions: [], impact: reused });
  assert.deepEqual(lensesOf(loadSession({ home, id: 'reuse' })), ['story', 'code']);
});

test('a plan with no screen signs Story and Code off: the open decisions hold the Code lens', () => {
  const home = tmp();
  const impact = checkImpact(cleanImpact({ decisions: RAW.decisions }), FACTS, readFile);
  sessionIn(home, { id: 'lean', idea: 'A lean plan', decisions: [], impact });
  const lean = loadSession({ home, id: 'lean' });
  assert.deepEqual(lensesOf(lean), ['story', 'code']);
  assert.deepEqual(unsigned(lean), ['story', 'code']);
  signOff({ home, id: 'lean', lens: 'story' });
  assert.throws(() => signOff({ home, id: 'lean', lens: 'code' }), /Choose first/u);
  choose({ home, id: 'lean', decision: 'tabs', option: 'panes' });
  assert.deepEqual(unsigned(signOff({ home, id: 'lean', lens: 'code' })), []);
  assert.deepEqual(unsigned(choose({ home, id: 'lean', decision: 'tabs', option: 'tabs' })), ['code']);
  assert.deepEqual(lensesOf(withScreen(), { withoutMockups: true }), ['story', 'code']);
  assert.deepEqual(
    unsigned({ ...withScreen({ impact }), signoff: { story: true, code: true } }, { withoutMockups: true }),
    [],
  );
});

const contractDraft = {
  title: 'Lenses',
  tickets: [
    { id: 't1', title: 'Draw the lenses', screens: ['mockups'] },
    { id: 't2', title: 'Store the impact' },
  ],
};

test('contractFile: a lean contract with no screen, a full one with its screens and components', () => {
  const impact = checkImpact(cleanImpact(RAW), FACTS, readFile);
  const lean = contractFile({
    parent: 42,
    draft: contractDraft,
    impact,
    choices: { tabs: 'panes' },
    signoff: { story: true, code: true },
    lenses: ['story', 'code'],
  });
  assert.match(lean, /^# Contract of #42: Lenses/u);
  assert.match(lean, /It holds while #42 is open/u);
  assert.match(lean, /Weight: lean, no screen\./u);
  assert.match(lean, /Signed: UX yes, Architecture yes\./u);
  assert.match(lean, /Files: story\.md, impact\.json\./u);
  assert.match(lean, /## Story\n\nAs an owner, I want lenses/u);
  assert.match(lean, /- edit: src\/a\.mjs/u);
  assert.match(lean, /Tabs or panes\? Chosen: panes\./u);
  assert.match(lean, /- t2: Store the impact/u);
  assert.match(lean, /## Dependencies\n\n- add: left-pad, from npm\. pads the lens titles/u);
  assert.match(lean, /- add: playwright \(dev\)/u);
  assert.match(lean, /## Assets\n\n- new: src\/lens\.svg \(icon\), used by Lens tab, 7/u);
  assert.doesNotMatch(lean, /## Screens|## Components/u);

  const screens = [{ id: 'mockups', title: 'Mockups step', version: 3, pngFile: 'x.png', checks: [{}, {}] }];
  const full = contractFile({
    parent: 42,
    draft: contractDraft,
    impact,
    screens,
    signoff: {},
    lenses: ['story', 'code', 'ui'],
  });
  assert.match(full, /Weight: full, 1 screen\./u);
  assert.match(full, /Signed: UX no, Architecture no, UI no\./u);
  assert.match(full, /Files: story\.md, impact\.json, checks\.json, mockups\.html\./u);
  assert.match(full, /- Mockups step: mockups\.html, version 3, picture mockups\.png, 2 checks/u);
  assert.match(full, /## Components\n\n- extend: Chips/u);
  assert.match(full, /- t1: Draw the lenses \(.*screens mockups\)/u);

  const part = {
    id: 'component-lens-tab',
    title: 'Lens tab component',
    component: 'Lens tab',
    version: 2,
    checks: [{}],
  };
  const withPart = contractFile({
    parent: 42,
    draft: contractDraft,
    impact,
    screens: [...screens, part],
    signoff: {},
    lenses: ['story', 'code', 'ui'],
  });
  assert.match(withPart, /Weight: full, 1 screen, 1 component mockup\./u);
  assert.match(withPart, /mockups\.html, component-lens-tab\.html\./u);
  assert.match(withPart, /- new: Lens tab\. Mockup: component-lens-tab\.html, version 2, 1 checks/u);
  assert.match(withPart, /- extend: Chips\n/u);
  assert.doesNotMatch(withPart.split('## Components')[0], /Lens tab component/u);
});

test('storyFile and impactText write what Create stores and adds to each ticket', () => {
  const impact = checkImpact(cleanImpact(RAW), FACTS, readFile);
  const story = storyFile(impact, { tabs: 'panes' });
  assert.match(story, /^# As an owner, I want lenses/u);
  assert.match(story, /- extend: Plan a feature\. adds lenses/u);
  assert.match(story, /- new: plan to lens \(open a lens\)/u);
  assert.match(story, /Tabs or panes\? Chosen: panes\./u);
  const body = impactText({ id: 't1', body: 'Do it.', screens: ['mockups'] }, impact);
  assert.match(body, /Touches: src\/a\.mjs \(edit\), src\/new\.mjs \(new\)/u);
  assert.match(body, /- \[ \] Extend the Chips component in the UI view/u);
  assert.match(body, /- \[ \] Add the Lens tab component in the UI view/u);
  assert.doesNotMatch(body, /Buttons/u);
  assert.equal(impactText({ id: 't9', body: 'Other.' }, impact), 'Other.');
  assert.equal(impactText({ id: 't1', body: 'Same.' }, null), 'Same.');
});

test('repoPath makes a path a tool call named into a path of the repo', () => {
  const root = path.resolve('/repo');
  assert.equal(repoPath(root, path.join(root, 'src', 'a.mjs')), 'src/a.mjs');
  assert.equal(repoPath(root, './src/a.mjs'), 'src/a.mjs');
});

const line = (v) => `${JSON.stringify(v)}\n`;
const readCall = (file) => ({ type: 'tool_use', id: file, name: 'Read', input: { file_path: file } });
const answer = (text, cost, reads = []) =>
  [
    line({ type: 'system', subtype: 'init', session_id: 'i1' }),
    line({
      type: 'assistant',
      session_id: 'i1',
      message: { role: 'assistant', content: [...reads.map(readCall), { type: 'text', text }] },
    }),
    line({ type: 'result', subtype: 'success', is_error: false, session_id: 'i1', result: text, total_cost_usd: cost }),
  ].join('');

function fakeClaude(streams, seen = []) {
  const queue = [...streams];
  return (command, argv) => {
    const child = new EventEmitter();
    child.pid = process.pid;
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.stdin = new PassThrough();
    child.stdin.on('data', (d) => seen.push(String(d)));
    child.kill = () => true;
    const out = Array.isArray(argv) ? (queue.shift() ?? '') : '';
    setImmediate(() => {
      child.stdout.end(out);
      child.stderr.end();
      setImmediate(() => {
        child.exitCode = 0;
        child.emit('exit', 0, null);
        child.emit('close', 0, null);
      });
    });
    return child;
  };
}

test('an impact turn with a failed item is told why and written again, then saved as a revision with the old sign-offs cleared', async () => {
  const home = tmp();
  const root = tmp();
  writeFileSync(path.join(root, 'a.mjs'), '');
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['add', 'a.mjs'], { cwd: root });
  sessionIn(home, withScreen({ signoff: { story: true }, choices: { old: 'x' } }));
  const bad =
    '```json\n{"files":[{"path":"nope/x.mjs","change":"edit"},{"path":"a.mjs","change":"edit","read":true}]}\n```';
  const good = '```json\n{"story":{"text":"As an owner..."},"files":[{"path":"a.mjs","change":"edit"}]}\n```';
  const seen = [];
  const spawn = fakeClaude([answer(bad, 0.1), answer(good, 0.2, [path.join(root, 'a.mjs')])], seen);
  const impact = await impactTurn({ home, root, spawn, cfg: {}, provider: 'claude' }, { id: 's1', ask: 'fewer files' });
  assert.equal(impact.story.text, 'As an owner...');
  assert.equal(impact.ask, 'fewer files');
  const saved = loadSession({ home, id: 's1' });
  assert.deepEqual(saved.signoff, {});
  assert.deepEqual(saved.choices, {});
  assert.equal(saved.impact.story.text, 'As an owner...');
  assert.ok(Math.abs(saved.costUsd - 0.3) < 1e-9);
  const rev = saved.revisions.at(-1);
  assert.deepEqual([rev.by, rev.what, rev.parts], ['planner', 'Impact again: fewer files', ['story', 'code', 'ui']]);
  assert.ok(Math.abs(rev.costUsd - 0.3) < 1e-9);
  assert.match(seen.join(''), /file nope\/x\.mjs \(edit\): No such file/u);
  assert.match(seen.join(''), /file a\.mjs \(edit\): Not read/u);
  assert.deepEqual(
    impact.files.map((f) => [f.path, f.read, f.ok]),
    [['a.mjs', true, true]],
  );
});

test('an impact turn with no JSON twice is refused and saves nothing', async () => {
  const home = tmp();
  sessionIn(home, withScreen());
  const spawn = fakeClaude([answer('no json', 0.1), answer('still none', 0.1)]);
  await assert.rejects(
    impactTurn({ home, root: tmp(), spawn, cfg: {}, provider: 'claude' }, { id: 's1' }),
    /could not be read/u,
  );
  assert.equal(loadSession({ home, id: 's1' }).impact, undefined);
  await assert.rejects(impactTurn({ home, root: tmp(), spawn, cfg: {} }, { id: 'nope' }), /No such session/u);
});

test('checkImpact places each screen on the journeys map or on a new place, and names the screens left out', () => {
  const facts = { ...FACTS, screens: ['mockups', 'lens-tab', 'nowhere-screen', 'review'] };
  const checked = checkImpact(cleanImpact(RAW), facts, readFile);
  assert.deepEqual(
    checked.screens.map((p) => [p.id, p.place, p.ok]),
    [
      ['mockups', 'plan', true],
      ['lens-tab', 'lens', true],
      ['mockups', 'lens', false],
      ['ghost', 'plan', false],
      ['nowhere-screen', 'nowhere', false],
      ['review', '', false],
    ],
  );
  assert.equal(checked.screens[0].name, 'Plan view');
  assert.equal(checked.screens[1].fresh, true);
  assert.match(checked.screens[2].why, /has a place already/u);
  assert.match(checked.screens[3].why, /no screen ghost/u);
  assert.match(checked.screens[4].why, /No place nowhere/u);
  assert.match(checked.screens[5].why, /Name the place/u);
  assert.equal(problemsOf(checked).ui.length, 4);
  assert.ok(testing.failures(checked).includes('screen review: Name the place this screen shows.'));
  const contract = contractFile({
    parent: 7,
    draft: contractDraft,
    impact: checked,
    screens: [
      { id: 'mockups', version: 1 },
      { id: 'lens-tab', version: 2 },
    ],
    lenses: ['story', 'code', 'ui'],
  });
  assert.match(contract, /- mockups: mockups\.html, version 1, 0 checks, at Plan view/u);
  assert.match(contract, /- lens-tab: lens-tab\.html, version 2, 0 checks, at lens \(new place\)/u);
});

test('a screen with no journeys map to check against passes with a why', () => {
  const checked = checkImpact(cleanImpact(RAW), { ...FACTS, places: null, screens: ['ghost'] }, readFile);
  assert.equal(checked.screens.find((p) => p.id === 'ghost').ok, true);
  assert.match(checked.screens.find((p) => p.id === 'ghost').why, /journeys map/u);
});

test('a new file goes to the area that holds most of its folder, then to the names most like its own, else to New files', () => {
  const map = [
    {
      name: 'Web UI',
      areas: [
        { name: 'UI view', files: ['webui/ui.mjs'] },
        { name: 'Server', files: ['webui/server.mjs', 'webui/webui-trust.mjs'] },
        { name: 'Plan', files: ['plan/plan-seat.mjs', 'plan/index.mjs'] },
        { name: 'Usage', files: ['plan/usage-panel.mjs', 'plan/other.mjs'] },
        { name: 'Left', files: ['even/a.mjs'] },
        { name: 'Right', files: ['even/b.mjs'] },
      ],
    },
  ];
  const area = (file, change = 'new') => testing.areaOf(map, { path: file, change });
  assert.deepEqual(area('webui/ui.mjs', 'edit'), { part: 'Web UI', area: 'UI view' });
  assert.equal(area('webui/ui-new.mjs').area, 'Server', 'most files of the folder win over a like name');
  assert.equal(area('plan/usage-bar.mjs').area, 'Usage', 'a tie goes to the longest shared start of a name');
  assert.deepEqual(area('even/zoo.mjs'), { part: null, area: 'New files' });
  assert.deepEqual(area('nowhere/x.mjs'), { part: null, area: 'New files' });
  assert.deepEqual(area('nowhere/x.mjs', 'edit'), { part: null, area: null });
});

const TICKET_BODY = [
  '## What to build',
  'Add `src/remote-panel.mjs` with `openTunnel(root)`.',
  '## Acceptance',
  '- It opens',
  '## Test seam',
  'Call `openTunnel` with a fake process.',
].join('\n\n');

test('the impact turn gets what each ticket says about its files and its seam, cut to a size', async () => {
  const home = tmp();
  const root = tmp();
  sessionIn(
    home,
    withScreen({ draft: { title: 'R', body: '', tickets: [{ id: 't1', title: 'One', body: TICKET_BODY }] } }),
  );
  const seen = [];
  const good = '```json\n{"story":{"text":"As an owner..."}}\n```';
  await impactTurn(
    { home, root, spawn: fakeClaude([answer(good, 0.1)], seen), cfg: {}, provider: 'claude' },
    { id: 's1' },
  );
  assert.match(seen.join(''), /src\/remote-panel\.mjs/u);
  assert.match(seen.join(''), /with a fake process/u);
  assert.doesNotMatch(seen.join(''), /It opens/u);

  const long = `## What to build\n\n${'A line of the ticket.\n'.repeat(1000)}`;
  const [one] = ticketTexts([{ id: 't1', title: 'One', body: long }]);
  assert.ok(one.build.length < 2500 && one.build.endsWith('…'));
  const many = ticketTexts(Array.from({ length: 60 }, (_, i) => ({ id: `t${i}`, title: 'T', body: long })));
  assert.ok(JSON.stringify(many).length < 70_000);
  assert.equal(ticketTexts([{ id: 't2', title: 'Two', body: 'Only prose.' }])[0].build, 'Only prose.');
});

const secondsIn = (s) => new Date(Date.UTC(2026, 11, 20, 10, 0, s)).toISOString();

test('the last impact turn is priced with its retry, and without the runs before it', () => {
  const root = tmp();
  assert.equal(lastImpactCost(root), null);
  const dir = path.join(root, '.claude', 'swarm');
  mkdirSync(dir, { recursive: true });
  const runs = [
    { t: secondsIn(0), role: 'lens', costUsd: 3, durationMs: 60e3 },
    { t: secondsIn(1000), role: 'lens', costUsd: 4.57, durationMs: 395e3 },
    { t: secondsIn(1149), role: 'lens', costUsd: 5.54, durationMs: 141e3 },
    { t: secondsIn(1200), role: 'planner', costUsd: 9, durationMs: 1e3 },
  ];
  writeFileSync(path.join(dir, 'usage.jsonl'), runs.map((one) => `${JSON.stringify(one)}\n`).join(''));
  const { usd, ms } = lastImpactCost(root);
  assert.equal(usd.toFixed(2), '10.11');
  assert.equal(ms, 536e3);
});

test('a choice is a revision that names the option and its question', () => {
  const home = tmp();
  const impact = checkImpact(cleanImpact({ decisions: RAW.decisions }), FACTS, readFile);
  sessionIn(home, { id: 'pick', idea: 'A choice', decisions: [], impact });
  const chosen = choose({ home, id: 'pick', decision: 'tabs', option: 'panes' });
  assert.equal(chosen.revisions.at(-1).what, 'Chose "panes" for: Tabs or panes?');
});
