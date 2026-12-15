import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  appKey,
  atomsOf,
  buildReport,
  controlKey,
  declared,
  declaredCommands,
  declaredKeys,
  effectOf,
  endpointsOf,
  hashPattern,
  mergeCoverage,
  noVisibleEffect,
  pathPattern,
  sameWords,
  serves,
  severalWays,
  surfaceKey,
  unusedControls,
} from './interactions.mjs';

test('a path has its ids taken out', () => {
  assert.equal(pathPattern('/ticket?n=13'), '/ticket');
  assert.equal(pathPattern('/proof/p13/clip.mp4'), '/proof/:id/clip.mp4');
  assert.equal(pathPattern('/pipeline/units/42'), '/pipeline/units/:n');
});

test('a hash keeps its view and the choices of its query, not its ids', () => {
  assert.equal(hashPattern('#feature/12?sel=15'), '#feature/:n?sel=:n');
  assert.equal(hashPattern('#insights?scope=repo&range=24h'), '#insights?range=24h&scope=repo');
  assert.equal(hashPattern(''), '#');
});

test('a surface is told by its classes, what a panel shows and the words of a heading', () => {
  assert.equal(surfaceKey({ tag: 'dialog', cls: ['ask', 'delegate'] }), 'dialog.ask.delegate');
  // The shell class of every dialog tells none of them apart.
  assert.equal(surfaceKey({ tag: 'dialog', cls: ['dialog', 'ask', 'delegate'] }), 'dialog.ask.delegate');
  assert.equal(surfaceKey({ tag: 'dialog', cls: ['dialog', 'command-box'] }), 'dialog.command-box');
  assert.equal(surfaceKey({ tag: 'dialog', cls: ['ask'], title: 'Debug #14 Dark mode' }), 'dialog.ask "Debug"');
  assert.equal(
    surfaceKey({ tag: 'aside', id: 'inspector', shows: { tag: 'div', cls: ['orch'] } }),
    'aside#inspector › .orch',
  );
  assert.equal(surfaceKey({ tag: 'details', cls: [], summary: '3 checks' }), 'details "# checks"');
});

/** The raw description of the map node of ticket `n`. */
const node = (n) => ({
  tag: 'a',
  cls: ['mini', 'done'],
  data: { n: String(n) },
  href: `#feature/3?sel=${n}`,
  name: `#${n}, Dark mode`,
  scope: { tag: 'div', cls: ['graph'], data: {} },
});

test('each ticket node is one control, whatever its number', () => {
  assert.equal(controlKey(node(13)), controlKey(node(14)));
  assert.equal(controlKey(node(13)), '.graph › a.mini[data-n]');
});

test('a control is named by its own id, its data-act, its href or its role and label', () => {
  assert.equal(controlKey({ tag: 'button', id: 'refresh', name: 'Refresh' }), 'button#refresh');
  assert.equal(
    controlKey({ tag: 'button', id: 'command-3', data: { act: 'close' }, scope: { tag: 'aside', id: 'inspector' } }),
    'aside#inspector › button[data-act=close]',
  );
  assert.equal(
    controlKey({ tag: 'a', href: '#plan', scope: { tag: 'nav', cls: ['activity'] } }),
    'nav.activity › a[href=#plan]',
  );
  assert.equal(controlKey({ tag: 'button', role: 'tab', name: 'Log 12' }), 'button[role=tab] "Log #"');
  // A box that only takes the focus is named by its data: one control for every bar of a chart.
  assert.equal(controlKey({ tag: 'div', cls: ['bar'], name: 'Round 1: 2 tickets' }), '.bar');
});

const snap = (over = {}) => ({ hash: '#map', surfaces: [], focus: null, mutations: 0, ...over });

test('an effect is the route, the writes and the surfaces it opens; closes and reads only alone', () => {
  const open = effectOf(snap(), snap({ hash: '#feature/2', surfaces: ['aside#inspector'], mutations: 3 }), [
    { method: 'GET', path: '/ticket' },
    { method: 'POST', path: '/action' },
    { method: 'GET', path: '/events' },
  ]);
  assert.deepEqual(atomsOf(open), ['go to #feature/:n', 'POST /action', 'open aside#inspector']);
  const close = effectOf(snap({ surfaces: ['section#panel'] }), snap(), [{ method: 'GET', path: '/ticket' }]);
  assert.deepEqual(atomsOf(close), ['close section#panel']);
  const within = effectOf(snap({ hash: '#feature/2?sel=3' }), snap({ hash: '#feature/2' }), []);
  assert.deepEqual(atomsOf(within), ['#feature/:n?sel=:n → #feature/:n']);
});

test('a use with no change is silent, but not a press, a typing or a key that moved the focus', () => {
  const none = effectOf(snap(), snap(), []);
  assert.equal(noVisibleEffect({ kind: 'pointer', effect: none }), true);
  assert.equal(noVisibleEffect({ kind: 'press', simulated: true, effect: none }), false);
  assert.equal(noVisibleEffect({ kind: 'type', effect: none }), false);
  assert.equal(noVisibleEffect({ kind: 'key', effect: { ...none, focus: true } }), false);
  assert.equal(noVisibleEffect({ kind: 'pointer', effect: { ...none, dom: true } }), false);
});

const go = (to) => effectOf(snap(), snap({ hash: to }), []);
const act = (over) => ({ journey: 'j', step: 's', view: 'map', ...over });
const pointer = (key, label, effect, extra = {}) =>
  act({ kind: 'pointer', control: { key, label, area: 'shell' }, label, effect, ...extra });

test('the ways to one effect are grouped, with whether their words differ', () => {
  const acts = [
    pointer('nav › a[href=#plan]', 'Plan', go('#plan')),
    pointer('a.primary[href=#plan]', 'New feature', go('#plan'), { step: 't' }),
    act({ kind: 'key', keys: 'g p', label: 'G p', effect: go('#plan') }),
    pointer('nav › a[href=#agents]', 'Agents', go('#agents')),
  ];
  const [group, ...rest] = severalWays(acts);
  assert.equal(rest.length, 0);
  assert.deepEqual(group.effects, ['go to #plan']);
  assert.equal(group.ways.length, 3);
  assert.equal(group.words, true);
});

test('same words: used controls with different effects; a toggle or an instance is no clash', () => {
  const acts = [
    pointer('#a › button "Open"', 'Open', go('#plan')),
    pointer('#b › button "Open"', 'Open', go('#agents')),
    // One toggle, two effects: one control.
    pointer('button#pause', 'Pause', go('#map?p=1')),
    pointer('button#pause', 'Pause', go('#map')),
  ];
  const clashes = sameWords(acts, []);
  assert.equal(clashes.length, 1);
  assert.equal(clashes[0].label, 'open');
  const controls = [
    { key: 'nav › a[href=#map]', label: 'Map', area: 'shell', at: 'j/a' },
    { key: 'header › a[href=#map]', label: 'Map', area: 'feature', at: 'j/b' },
    { key: '.seg › button[data-item]', label: 'Claude', area: 'agents', at: 'j/c' },
    { key: '.seg › button[data-provider=claude]', label: 'Claude', area: 'map', at: 'j/d' },
    { key: 'aside#inspector › button[data-act=close]', label: 'Close', area: 'aside#inspector', at: 'j/e' },
    { key: 'button#panel-close', label: 'Close', area: 'section#panel', at: 'j/f' },
    { key: 'nav.docs › a[href=#health/docs/map]', label: 'Map', area: 'health', at: 'j/g' },
    { key: 'nav.seg › a[href=#insights?range=7d]', label: '7 d', area: 'insights', at: 'j/h' },
    { key: 'nav.seg › a[href=#insights?range=30d]', label: '30 d', area: 'insights', at: 'j/h' },
    { key: 'nav.crumbs › a[href=#codebase]', label: 'repo', area: 'codebase', at: 'j/i' },
    { key: 'nav.crumbs › a[href=#codebase?lens=quality]', label: 'repo', area: 'codebase', at: 'j/k' },
  ];
  // Buttons nobody used say nothing of their effect; two links of one label to two places clash.
  const unused = sameWords([], controls);
  assert.deepEqual(
    unused.map((c) => [c.label, c.items.map((i) => i.effect)]),
    [['map', ['go to #map', 'go to #health/docs/map']]],
  );
});

test('the controls nobody used are listed by place', () => {
  const controls = [
    { key: 'button#a', label: 'A', area: 'shell', at: 'j/s' },
    { key: 'button#b', label: 'B', area: 'map', at: 'j/s' },
    { key: 'button#c', label: 'C', area: 'map', at: 'j/s' },
  ];
  const unused = unusedControls(controls, [pointer('button#a', 'A', go('#plan'))]);
  assert.deepEqual(
    unused.map((a) => [a.area, a.controls.map((c) => c.key)]),
    [['map', ['button#b', 'button#c']]],
  );
});

test('a function ran when it ran in any journey; anonymous ones are counted', () => {
  const code = mergeCoverage(
    [
      {
        'v2/a.mjs': [
          [10, 'draw', 2, false],
          [40, '', 5, false],
          [80, 'keep', 9, true],
        ],
      },
      {
        'v2/a.mjs': [
          [10, 'draw', 2, true],
          [40, '', 5, false],
          [80, 'keep', 9, false],
        ],
      },
    ],
    ['v2/a.mjs', 'v2/b.mjs'],
  );
  assert.equal(code.functions, 3);
  assert.equal(code.never, 1);
  assert.deepEqual(code.files, [{ file: 'v2/a.mjs', total: 3, never: 1, names: [], anonymous: 1 }]);
  assert.deepEqual(code.unloaded, ['v2/b.mjs']);
});

test('the endpoints are read from the comparisons, the route tables, the prefixes and the comments', () => {
  const text = [
    "const PREFIX = '/proof/';",
    'const posts = {',
    "  '/plan/answer': answer,",
    "  '/plan': plan,",
    '};',
    "if (req.method === 'POST' && Object.hasOwn(posts, url.pathname)) {}",
    "if (req.method === 'GET' && url.pathname === '/lessons') {}",
    'if (url.pathname.startsWith(PREFIX)) {}',
    "if (url.pathname === '/events') {}",
    '/** `POST /retro` runs a retro. */',
  ].join('\n');
  const found = endpointsOf([{ name: 'x.mjs', text }]).map((e) => `${e.method} ${e.path}`);
  assert.deepEqual(found, [
    'GET /events',
    'GET /lessons',
    'POST /plan',
    'POST /plan/answer',
    'GET /proof/*',
    'POST /retro',
  ]);
  assert.equal(serves({ method: 'GET', path: '/proof/*' }, { method: 'GET', path: '/proof/:id/a.png' }), true);
  assert.equal(serves({ method: 'POST', path: '/plan' }, { method: 'POST', path: '/plan/answer' }), false);
});

/** A key map of three keys and one chord. */
const keyAction = ([first, second], view) => {
  if (second) {
    return first === 'g' && second === 'm' ? 'view:map' : null;
  }
  return { escape: 'close', j: view === 'inbox' ? 'next' : null }[first] ?? null;
};

test('the key map is asked of the app for each view, its views merged', () => {
  const keys = declaredKeys(keyAction, ['map', 'inbox'], "if (view() === 'inbox' && x) `answer:${k}`");
  assert.deepEqual(
    keys.map((k) => `${k.keys}=${k.action}@${k.views.join(',')}`),
    ['escape=close@map,inbox', 'g m=view:map@map,inbox', 'j=next@inbox', 'a letter=answer@inbox'],
  );
  assert.equal(appKey('Control+k'), 'ctrl+k');
  assert.equal(appKey('Space'), ' ');
});

/** A command search that knows two commands. */
const match = () => [
  { id: 'view:map', label: 'Go to Map' },
  { id: 'panel', label: 'Panel' },
];

test('the command kinds are those with no model and those the source makes', () => {
  const source = "id: `ticket:${n}`; id: `${due}:${n}`; if (due !== 'start') {}";
  assert.deepEqual(
    declaredCommands(match, source).map((c) => c.id),
    ['view:map', 'panel', 'ticket', 'start'],
  );
});

test('what the app declares holds its views, commands, keys and endpoints', async () => {
  const decl = await declared();
  assert.ok(decl.routes.includes('map'));
  assert.ok(decl.commands.some((c) => c.id === 'view:plan'));
  assert.ok(decl.keys.some((k) => k.keys === 'ctrl+k' && k.action === 'command'));
  assert.ok(decl.endpoints.some((e) => e.method === 'POST' && e.path === '/plan/answer'));
  assert.ok(decl.files.includes('v2/shell/commands.mjs'));
});

test('the report counts what was reached and used', () => {
  const raw = {
    id: 'j',
    acts: [act({ kind: 'key', keys: 'ctrl+k', action: 'command', label: 'Ctrl K', effect: go('#plan') })],
    requests: [{ method: 'POST', path: '/x', step: 's' }],
    hashes: [{ hash: '#plan', step: 's' }],
    controls: [{ key: 'button#a', label: 'A', area: 'shell', at: 's' }],
    code: {},
  };
  const decl = {
    routes: ['map', 'plan'],
    commands: [{ id: 'panel', label: 'Panel' }],
    keys: [{ keys: 'ctrl+k', action: 'command', views: ['map'] }],
    endpoints: [{ method: 'GET', path: '/plan' }],
    files: [],
  };
  const report = buildReport([raw], decl);
  assert.deepEqual(report.summary.routes, { all: 2, reached: 1 });
  assert.deepEqual(report.summary.keys, { all: 1, reached: 1 });
  assert.deepEqual(report.entries.unknown, [{ method: 'POST', path: '/x', at: 'j/s' }]);
  assert.equal(report.summary.unused, 1);
});
