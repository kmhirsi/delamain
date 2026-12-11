// The lenses of the Codebase view as data (#234 and #237, SPEC 5.10): the sentence on how modular the repo is, the
// findings list, the tip of a wire, the stories of the list and the counts of the bar, and the head and the file
// tints of Code quality (#238). A place is
// `{ part, area? }`, or null for the repo.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as lensModule from './codebase-lens.mjs';
import { findingsOf, modularSentence, storyBar, storyListOf, wireTip } from './codebase-lens.mjs';

const part = (name, state) => ({ name, state });
const face = (name, hasInterface) => ({
  part: name,
  files: [],
  hasInterface,
  names: [],
  reliedOnBy: ['A'],
  reached: hasInterface ? [] : [{ file: `${name}/x.mjs`, names: ['x'] }],
});
const finding = (id, severity, text, extra = {}) => ({ id, lens: 'structure', severity, text, ...extra });

/** Eight parts: 4 with clear contracts, 2 with no interface; 7 uses around, 3 cycles, 5 rule breaks. */
function counted() {
  const parts = [
    ...['A', 'B', 'C', 'D'].map((name) => part(name, 'Clear contracts')),
    part('E', 'No interface'),
    part('F', 'No interface'),
    part('G', 'In a cycle'),
    part('H', 'Breaks a rule'),
  ];
  const findings = [
    ...[1, 2, 3, 4, 5].map((n) => finding(`rule:H->${n}`, 'error', `Rule ${n}.`, { parts: ['H'], place: 'H' })),
    ...[1, 2, 3].map((n) => finding(`cycle:${n}`, 'warning', `Cycle ${n}.`, { parts: ['G'], place: 'G' })),
  ];
  const uses = Array.from({ length: 7 }, (_, n) => ({
    user: 'A',
    part: 'B',
    file: `b/${n}.mjs`,
    names: ['x'],
    uses: 1,
    userFiles: ['a/a.mjs'],
    around: true,
    noInterface: false,
  }));
  return {
    parts,
    uses,
    interfaces: parts.map((one) => face(one.name, !['E', 'F'].includes(one.name))),
    findings,
    lenses: { structure: findings, quality: [] },
    areas: [],
    files: [],
    stories: [],
    pairs: [],
  };
}

void test('modularSentence is one sentence with each count of the snapshot', () => {
  const sentence = modularSentence(counted());
  assert.equal(typeof sentence, 'string');
  assert.doesNotMatch(sentence.trim().replace(/\.$/u, ''), /[.!?]\s/u, `one sentence: ${sentence}`);
  const clauses = sentence.split(/[,;]|\band\b|\bbut\b/u);
  for (const [word, count] of [
    [/clear/iu, 4],
    [/around/iu, 7],
    [/no interface/iu, 2],
    [/cycle/iu, 3],
    [/rule/iu, 5],
  ]) {
    const clause = clauses.find((one) => word.test(one));
    assert.ok(clause, `${word} in: ${sentence}`);
    assert.match(clause, new RegExp(`\\b${count}\\b`, 'u'), `${count} for ${word} in: ${sentence}`);
  }
});

const TEXT = {
  rule: 'Command line must not use Web UI: cli/export.mjs imports webui/hud.mjs.',
  around: 'Web UI takes writeRecord from saves/store.mjs in 1 place, around the interface of Saves.',
  noPath: 'Story "Share a save" has no path in the code: it has no steps.',
  step: 'Story "Play a level", step 2 (rendering/draw.mjs) cannot reach step 3 (webui/hud.mjs).',
  noFace: 'Web UI, Physics use 1 file of Rendering (rendering/draw.mjs, 1 name), and Rendering names no interface.',
  pair: 'saves/format.mjs and rendering/palette.mjs changed in the same 5 commits and do not import each other.',
  unused: 'The interface of Saves offers exportSave and no part uses it; it is smaller without.',
  surface: '"game export" is a surface of Command line, and no story starts on it.',
  cycle: 'Physics → Rendering → Physics use each other in a ring: physics/index.mjs imports rendering/draw.mjs.',
  scattered: 'The area Settings of Web UI has its files in 4 folders (webui, saves, rendering, helpers).',
  map: 'Files not on the map (in no area of docs/MAP.md): tools/stray.mjs. Update the map.',
};

/** The order of the findings in SPEC 5.10. */
const SPEC_ORDER = [
  'rule',
  'around',
  'noPath',
  'step',
  'noFace',
  'pair',
  'unused',
  'surface',
  'cycle',
  'scattered',
  'map',
];

const FILES = [
  ['cli/export.mjs', 'Command line', 'Export command'],
  ['webui/play.mjs', 'Web UI', 'Play screen'],
  ['webui/hud.mjs', 'Web UI', 'Play screen'],
  ['webui/settings.mjs', 'Web UI', 'Settings'],
  ['saves/index.mjs', 'Saves', 'Save store'],
  ['saves/store.mjs', 'Saves', 'Save store'],
  ['saves/format.mjs', 'Saves', 'Save store'],
  ['rendering/draw.mjs', 'Rendering', 'Draw'],
  ['rendering/palette.mjs', 'Rendering', 'Draw'],
  ['physics/index.mjs', 'Physics', 'Motion'],
  ['tools/stray.mjs', 'Not on the map', 'tools'],
];

const storyFinding = (kind, text, places) => ({ kind, lens: 'structure', severity: 'warning', text, places });
const made = (id, text, parts, place, files, severity = 'warning') =>
  finding(id, severity, text, { parts, place, files });

/** The findings as the server gives them: not in the order of the spec. */
function listed() {
  const structure = [
    storyFinding('story-step-broken', TEXT.step, ['rendering/draw.mjs', 'webui/hud.mjs']),
    storyFinding('story-no-path', TEXT.noPath, ['docs/STORIES.md']),
    storyFinding('surface-no-story', TEXT.surface, ['cli/export.mjs']),
    made('map:tools/stray.mjs', TEXT.map, ['Not on the map'], 'Not on the map', ['tools/stray.mjs']),
    made('scattered:Web UI/Settings', TEXT.scattered, ['Web UI'], 'Settings', ['webui/settings.mjs']),
    made('cycle:Physics → Rendering → Physics', TEXT.cycle, ['Physics', 'Rendering'], 'Physics', [
      'physics/index.mjs',
      'rendering/draw.mjs',
    ]),
    made('unused:Saves', TEXT.unused, ['Saves'], 'Saves', ['saves/index.mjs']),
    made('no-interface:Rendering', TEXT.noFace, ['Rendering', 'Web UI', 'Physics'], 'Rendering', [
      'rendering/draw.mjs',
    ]),
    made('around:Web UI->Saves', TEXT.around, ['Web UI', 'Saves'], 'Saves', ['webui/play.mjs', 'saves/store.mjs']),
    made(
      'rule:Command line->Web UI',
      TEXT.rule,
      ['Command line'],
      'Command line',
      ['cli/export.mjs', 'webui/hud.mjs'],
      'error',
    ),
    made('pair:saves/format.mjs|rendering/palette.mjs', TEXT.pair, [], 'saves/format.mjs', [
      'saves/format.mjs',
      'rendering/palette.mjs',
    ]),
  ];
  const areas = [...new Set(FILES.map(([, name, area]) => `${name}\n${area}`))].map((key) => {
    const [name, area] = key.split('\n');
    return { part: name, name: area, files: FILES.filter((one) => one[2] === area).map((one) => one[0]) };
  });
  return {
    parts: [...new Set(FILES.map((one) => one[1]))].map((name) => ({ name, state: 'Clear contracts' })),
    areas,
    files: FILES.map(([path, name, area]) => ({ path, part: name, area, lines: 900 })),
    interfaces: [],
    uses: [],
    stories: [],
    pairs: [{ a: 'saves/format.mjs', b: 'rendering/palette.mjs', shared: 5, shareOfLess: 1 }],
    findings: structure.filter((one) => !one.id?.startsWith('pair:')),
    lenses: { structure, quality: [] },
  };
}

const textOf = (row) => row.text;
const numberOf = (row) => row.n;
const keyOf = (text) => Object.keys(TEXT).find((key) => TEXT[key] === text) ?? text;

void test('findingsOf lists the Structure findings of the repo in the order of the spec', () => {
  const rows = findingsOf(listed(), 'structure', null);
  assert.deepEqual(
    rows.map((row) => keyOf(textOf(row))),
    SPEC_ORDER,
  );
});

void test('findingsOf gives each finding a pin number, not shared between places', () => {
  const rows = findingsOf(listed(), 'structure', null);
  for (const row of rows) {
    if (textOf(row) === TEXT.noPath) {
      assert.equal(numberOf(row), null, 'its place, docs/STORIES.md, is not on the map: it has no pin');
    } else {
      assert.ok(Number.isInteger(numberOf(row)) && numberOf(row) > 0, `a number for ${textOf(row)}`);
    }
  }
  assert.equal(numberOf(rows[0]), 1, 'the worst is pin 1');
  const of = (key) => numberOf(rows.find((row) => textOf(row) === TEXT[key]));
  assert.equal(new Set(['rule', 'around', 'noFace', 'cycle'].map(of)).size, 4);
});

for (const [place, has, hasNot] of [
  [{ part: 'Saves' }, ['around', 'unused'], ['cycle', 'scattered', 'map', 'rule']],
  [{ part: 'Web UI', area: 'Settings' }, ['scattered'], ['around', 'unused', 'cycle', 'rule']],
]) {
  void test(`findingsOf of ${place.area ?? place.part} has its findings, with the numbers of the repo`, () => {
    const all = findingsOf(listed(), 'structure', null);
    const rows = findingsOf(listed(), 'structure', place);
    const keys = rows.map((row) => keyOf(textOf(row)));
    for (const key of has) assert.ok(keys.includes(key), `${key} is listed: ${keys}`);
    for (const key of hasNot) assert.ok(!keys.includes(key), `${key} is not listed: ${keys}`);
    assert.deepEqual(
      keys,
      SPEC_ORDER.filter((key) => keys.includes(key)),
      'in the order of the spec',
    );
    for (const row of rows) {
      const same = all.find((one) => textOf(one) === textOf(row));
      assert.equal(numberOf(row), numberOf(same), `the number of ${textOf(row)}`);
    }
  });
}

const wire = (kind, extra = {}) => ({
  from: 'Screen',
  to: 'Rendering',
  kind,
  name: null,
  file: 'rendering/camera.mjs',
  names: ['viewMatrix', 'project'],
  uses: 6,
  userFiles: ['screen/view.mjs'],
  near: true,
  path: [],
  ...extra,
});

const SNAPSHOT = {
  parts: [{ name: 'Screen' }, { name: 'Rendering' }],
  files: [],
  uses: [],
  interfaces: [],
  findings: [
    finding('rule:Screen->Rendering', 'error', 'Screen must not use Rendering.', {
      files: ['screen/view.mjs', 'rendering/camera.mjs'],
      parts: ['Screen'],
      place: 'Screen',
    }),
  ],
};

const START = 'Screen takes viewMatrix and project from camera.mjs in 6 places';
const plain = (text) => text.replace(/\.$/u, '');

void test('wireTip of a use around an interface', () => {
  assert.equal(plain(wireTip(wire('around'), SNAPSHOT)), `${START}, around the interface of Rendering`);
});

void test('wireTip of a use through the interface', () => {
  const tip = wireTip(wire('through'), SNAPSHOT);
  assert.ok(tip.startsWith(START), tip);
  assert.doesNotMatch(tip, /around|no interface|forbid|rule|must not/iu);
});

void test('wireTip of a use of a part with no interface', () => {
  const tip = wireTip(wire('no-interface'), SNAPSHOT);
  assert.ok(tip.startsWith(START), tip);
  assert.match(tip, /Rendering (has|names) no interface/u);
});

void test('wireTip of a forbidden use', () => {
  const tip = wireTip(wire('forbidden'), SNAPSHOT);
  assert.ok(tip.startsWith(START), tip);
  assert.match(tip, /forbid|rule|must not/iu);
});

void test('wireTip counts one place as one place', () => {
  const tip = wireTip(wire('through', { names: ['project'], uses: 1 }), SNAPSHOT);
  assert.ok(tip.startsWith('Screen takes project from camera.mjs in 1 place'), tip);
  assert.doesNotMatch(tip, /1 places/u);
});

const step = (n, reach, extra = {}) => ({
  n,
  text: `Step ${n} happens.`,
  file: `saves/file${n}.mjs`,
  part: 'Saves',
  name: null,
  reach,
  broken: false,
  frame: null,
  ...extra,
});

const story = (id, steps) => ({
  id,
  name: id,
  text: `About ${id}.`,
  surface: 'In the Web UI',
  part: 'Web UI',
  hasPath: steps.length > 0,
  steps,
});

/** Three stories with a path, of which `unclear` cross an unclear contract, and four stories with no path. */
function snapshotWith(second = 'around') {
  return {
    parts: [],
    files: [],
    stories: [
      story('clear', [step(1, 'first'), step(2, 'interface'), step(3, 'declared')]),
      story('around', [step(1, 'first'), step(2, second), step(3, second)]),
      story('cycle', [step(1, 'first'), step(2, 'cycle')]),
      ...['a', 'b', 'c', 'd'].map((id) => story(id, [])),
    ],
  };
}

const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven'];

/** Each number that the bar says, in figures or in words. */
const numbersOf = (bar) =>
  (
    JSON.stringify(bar)
      .toLowerCase()
      .match(/\d+|\b(?:zero|one|two|three|four|five|six|seven)\b/gu) ?? []
  ).map((one) => (WORDS.includes(one) ? WORDS.indexOf(one) : Number(one)));

void test('the bar counts the stories with a path and those that cross an unclear contract', () => {
  const numbers = numbersOf(storyBar(snapshotWith()));
  assert.ok(numbers.includes(3), `3 stories have a path: ${numbers}`);
  assert.ok(numbers.includes(2), `2 cross an unclear contract: ${numbers}`);
});

void test('a story whose steps are all clear is not counted as unclear', () => {
  const numbers = numbersOf(storyBar(snapshotWith('interface')));
  assert.ok(numbers.includes(3), `3 stories have a path: ${numbers}`);
  assert.ok(numbers.includes(1), `1 crosses an unclear contract: ${numbers}`);
  assert.ok(!numbers.includes(2), `not 2: ${numbers}`);
});

void test('the list has each story, also one with no path, with its steps in the order of the doc', () => {
  const list = storyListOf(snapshotWith());
  assert.deepEqual(
    list.map((one) => one.id),
    ['clear', 'around', 'cycle', 'a', 'b', 'c', 'd'],
  );
  assert.deepEqual(
    list[0].steps.map((one) => one.n),
    [1, 2, 3],
  );
  assert.equal(list[3].steps.length, 0);
});

void test('a step of the list has what happens, its file, the name it goes through and its frame', () => {
  const steps = [
    step(1, 'first', { frame: 'The Save button' }),
    step(2, 'interface', { name: 'writeSave', part: 'Store', file: 'store/index.mjs' }),
  ];
  const parts = [{ name: 'Saves', surface: 'In the Web UI' }, { name: 'Store' }];
  const [one] = storyListOf({ parts, files: [], stories: [story('save', steps)] });
  const [first, second] = one.steps.map((entry) => JSON.stringify(entry));
  for (const text of ['Step 1 happens.', 'Saves', 'file1.mjs', 'The Save button']) {
    assert.ok(first.includes(text), `${text} in ${first}`);
  }
  for (const text of ['Step 2 happens.', 'Store', 'index.mjs', 'writeSave']) {
    assert.ok(second.includes(text), `${text} in ${second}`);
  }
  assert.doesNotMatch(first, /no frame/iu, 'a front step has its frame');
  assert.match(second, /no frame/iu, 'a plumbing step says it has no frame');
});

// The Code quality lens (#238). The shape of the head is not fixed, so the tests read the values it holds.

const leaves = (value) =>
  value !== null && typeof value === 'object' ? Object.values(value).flatMap(leaves) : [String(value)];
const headText = (records) => leaves(lensModule.qualityHead(records)).join(' | ');

const issuesOf = (count) =>
  Array.from({ length: count }, (_, n) => ({ check: 'return-statements', line: n + 1, value: 6, threshold: 4 }));
const qualityRecord = (at, grade, count) => ({
  sha: at.replaceAll(/\D/gu, '').padEnd(40, '0'),
  at,
  grade,
  ratio: 0.31,
  architecture: { issues: count },
  files: [{ file: 'a/a.mjs', grade, lines: 100, issues: issuesOf(count), churn: 1 }],
});
/** One week before the last record there were `before` issues; the other records give other differences. */
const weekOf = (before, now) => [
  qualityRecord('2026-05-01T10:00:00.000Z', 'A', 29),
  qualityRecord('2026-05-08T09:00:00.000Z', 'B', before),
  qualityRecord('2026-05-12T10:00:00.000Z', 'C', 41),
  qualityRecord('2026-05-15T10:00:00.000Z', 'D', now),
];

void test('qualityHead holds the grade, the issues and their change over a week', () => {
  const head = headText(weekOf(13, 17));
  assert.match(head, /\bD\b/u, `the grade of the last record in: ${head}`);
  assert.match(head, /(?<![\d-])17(?!\d)/u, `the issues in: ${head}`);
  assert.match(head, /(?<!\d)4(?!\d)/u, `4 more than a week before in: ${head}`);
});

void test('qualityHead tells more issues from fewer', () => {
  assert.notEqual(headText(weekOf(13, 17)), headText(weekOf(21, 17)));
});

void test('qualityHead with no record does not throw', () => {
  assert.doesNotThrow(() => lensModule.qualityHead([]));
});

const tintOf = (grade, coverage = 0.9) =>
  JSON.stringify(lensModule.fileTint({ path: 'a/a.mjs', grade, coverage, issues: [], churn: 0, lines: 100 }));

void test('fileTint gives one tint for each state of a file', () => {
  assert.equal(tintOf('A'), tintOf('B'), 'Healthy');
  assert.equal(tintOf('D'), tintOf('F'), 'Needs work');
  assert.equal(new Set([tintOf('A'), tintOf('C'), tintOf('D')]).size, 3);
});

void test('fileTint does not change with the tests of a file', () => {
  assert.equal(tintOf('C', 0.9), tintOf('C', 0.1));
  assert.equal(tintOf('C', 0.9), tintOf('C', null));
});

// Agents at work (#240).

/** The place of ticket `n`, as the view model has it, with the number of its ticket. */
const placed = (n, of, area, files, isFace = false) => ({ ticket: n, n, part: of, area, files, interface: isFace });
const SAVES = {
  parts: [{ name: 'Saves', interfaceFiles: ['saves/index.mjs'] }, { name: 'Web UI' }, { name: 'Command line' }],
  interfaces: [
    {
      part: 'Saves',
      files: ['saves/index.mjs'],
      hasInterface: true,
      names: [{ name: 'loadSave', file: 'saves/index.mjs', reliedOnBy: ['Web UI', 'Command line'] }],
      reliedOnBy: ['Web UI', 'Command line'],
    },
  ],
  uses: ['Web UI', 'Command line'].map((user) => ({
    user,
    part: 'Saves',
    file: 'saves/index.mjs',
    names: ['loadSave'],
    uses: 1,
    around: false,
  })),
};
const workOf = async (places) => (await import('./codebase-lens.mjs')).workFindings(places, SAVES);

void test('workFindings: an interface file in work names the ticket, the file and the relying parts', async () => {
  const found = await workOf([placed(317, 'Saves', 'Save store', ['saves/index.mjs'], true)]);
  assert.equal(found.length, 1);
  const [one] = found;
  assert.match(one.text, /#317 is changing the interface of Saves/u);
  for (const wanted of ['index.mjs', 'Web UI', 'Command line']) {
    assert.ok(one.text.includes(wanted), `${wanted} in: ${one.text}`);
  }
  assert.ok(!['error', 'warning'].includes(one.severity), 'a notice');
});

void test('workFindings: two tickets in one area are one finding that names both', async () => {
  const found = await workOf([
    placed(317, 'Saves', 'Save store', ['saves/store.mjs']),
    placed(318, 'Saves', 'Save store', ['saves/format.mjs']),
  ]);
  assert.equal(found.length, 1);
  for (const wanted of ['#317', '#318', 'Save store']) {
    assert.ok(found[0].text.includes(wanted), `${wanted} in: ${found[0].text}`);
  }
});

void test('workFindings: one ticket per area and no interface file is no finding', async () => {
  assert.deepEqual(await workOf([]), []);
  assert.deepEqual(
    await workOf([
      placed(317, 'Saves', 'Save store', ['saves/store.mjs']),
      placed(318, 'Web UI', 'Play screen', ['webui/play.mjs']),
    ]),
    [],
  );
});

// #310: a lens change only recolors. `worldFor(snapshot, { layout, pins })` lays the snapshot out once;
// `lensWorld(world, lens)` gives the world of a lens and calls no layout function.
const countingLaying = () => {
  const calls = { layout: 0, pins: 0 };
  const layout = (snapshot) => {
    calls.layout += 1;
    return { width: 1, height: 1, parts: [], wires: [], stories: [], storyPaths: {}, pins: [snapshot] };
  };
  const pins = () => {
    calls.pins += 1;
    return [];
  };
  return { calls, laying: { layout, pins } };
};

void test('lensWorld: a lens change calls no layout function', () => {
  const { calls, laying } = countingLaying();
  const world = lensModule.worldFor(SNAPSHOT, laying);
  assert.ok(world, 'a world for the snapshot');
  assert.equal(calls.layout, 1, 'the snapshot is laid out once');
  const before = { ...calls };
  for (const lens of ['quality', 'stories', 'structure', 'quality', null]) {
    const shown = lensModule.lensWorld(world, lens);
    assert.ok(shown, `a world for ${lens}`);
    assert.equal(shown.parts, world.parts, `${lens} keeps the parts`);
    assert.equal(shown.wires, world.wires, `${lens} keeps the wires`);
  }
  assert.deepEqual(calls, before, 'no layout call on a lens change');
});

void test('lensWorld: Code quality shows its own pins, Structure the structure pins', () => {
  const { laying } = countingLaying();
  const world = lensModule.worldFor(SNAPSHOT, laying);
  assert.equal(lensModule.lensWorld(world, 'quality').pins, world.qualityPins);
  assert.equal(lensModule.lensWorld(world, 'structure').pins, world.pins);
});

void test('worldFor: a new snapshot is laid out again', () => {
  const { calls, laying } = countingLaying();
  lensModule.worldFor({ ...SNAPSHOT }, laying);
  lensModule.worldFor({ ...SNAPSHOT }, laying);
  assert.equal(calls.layout, 2, 'each snapshot calls the layout');
});

void test('the Security lens has its own findings and one sentence of their counts', () => {
  const security = [
    { id: 'security:brings:GitHub', kind: 'security-brings', lens: 'security', severity: 'warning', parts: ['A', 'B'] },
    { id: 'security:port:A', kind: 'security-port', lens: 'security', severity: 'warning', parts: ['A'], place: 'A' },
    { id: 'security:shell:A', kind: 'security-shell', lens: 'security', severity: 'info', parts: ['A'], place: 'A' },
    { id: 'security:shell:B', kind: 'security-shell', lens: 'security', severity: 'info', parts: ['B'], place: 'B' },
  ];
  const snapshot = { ...counted(), lenses: { structure: [], quality: [], security } };
  assert.deepEqual(
    findingsOf(snapshot, 'security').map((one) => one.id),
    security.map((one) => one.id),
  );
  assert.deepEqual(
    findingsOf(snapshot, 'security', { part: 'B' }).map((one) => one.id),
    ['security:brings:GitHub', 'security:shell:B'],
  );
  assert.deepEqual(findingsOf(snapshot, 'structure'), []);
  const sentence = lensModule.securitySentence(snapshot);
  assert.match(sentence, /1 outside system brings in/u);
  assert.match(sentence, /1 part opens a port/u);
  assert.match(sentence, /no part can do what is hard to undo/u);
  assert.match(sentence, /2 parts run command lines through a shell/u);
  assert.match(lensModule.securitySentence(counted()), /Nothing found/u);
});
