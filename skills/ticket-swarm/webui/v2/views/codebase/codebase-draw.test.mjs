import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BIG_FILE, drawWorld, hasLinks, isBig, onceEach, sharedPrefix } from './codebase-draw.mjs';
import { layoutWorld } from './codebase-layout.mjs';
import { wireTip } from './codebase-lens.mjs';

const file = (path, part, lines = 400) => ({ path, part, lines });
const NAMES = ['a', 'b', 'c'].map((name) => ({ name, file: 'store/index.mjs', used: true, reliedOnBy: ['Pages'] }));

const SNAPSHOT = {
  parts: [
    { name: 'Pages', tier: 'front', purpose: 'What a person sees', surface: 'the web' },
    { name: 'Store', tier: 'back', purpose: 'Keeps the notes' },
    { name: 'Tools', tier: 'back', purpose: 'Helpers' },
    { name: 'Lone', tier: 'back', purpose: 'Stands alone' },
  ],
  areas: [{ part: 'Pages', name: 'Pages', surface: 'the web' }],
  files: [
    file('pages/view-a.mjs', 'Pages'),
    file('pages/view-b.mjs', 'Pages', 900),
    file('pages/view-c.mjs', 'Pages'),
    file('pages/notes.md', 'Pages', 900),
    { ...file('pages/view-a.test.mjs', 'Pages', 60), dev: true },
    file('store/index.mjs', 'Store'),
    file('store/disk.mjs', 'Store'),
    file('tools/clamp.mjs', 'Tools'),
    file('lone/alone.mjs', 'Lone'),
  ],
  interfaces: [
    { part: 'Pages', hasInterface: false, reached: [] },
    {
      part: 'Store',
      hasInterface: true,
      files: ['store/index.mjs'],
      names: NAMES,
      around: [{ file: 'store/disk.mjs', uses: 5 }],
    },
    { part: 'Tools', hasInterface: false, reached: ['tools/clamp.mjs'] },
    { part: 'Lone', hasInterface: false, reached: [] },
  ],
  uses: [
    {
      user: 'Pages',
      part: 'Store',
      file: 'store/index.mjs',
      names: ['a', 'b', 'c'],
      uses: 2,
      userFiles: ['pages/view-a.mjs', 'pages/view-b.mjs'],
      around: false,
    },
    {
      user: 'Pages',
      part: 'Store',
      file: 'store/disk.mjs',
      names: ['d'],
      uses: 5,
      userFiles: ['pages/view-c.mjs'],
      around: true,
    },
    {
      user: 'Pages',
      part: 'Tools',
      file: 'tools/clamp.mjs',
      names: ['clamp'],
      uses: 1,
      userFiles: ['pages/view-a.mjs'],
      around: false,
      noInterface: true,
    },
  ],
  stories: [{ id: 'see', name: 'See notes', surface: 'In the Web UI', steps: [{ file: 'pages/view-a.mjs' }] }],
  findings: [
    {
      id: 'rule:pages-store',
      kind: 'rule',
      severity: 'error',
      text: 'Pages may not import the disk of Store',
      files: ['pages/view-c.mjs', 'store/disk.mjs'],
      pairs: [['pages/view-c.mjs', 'store/disk.mjs']],
      place: 'Store',
    },
  ],
};

const WORLD = layoutWorld(SNAPSHOT);

const flat = (items) => items.flatMap((item) => (item.kind === 'group' ? [item, ...flat(item.items)] : [item]));
const drawn = (options = {}, world = WORLD) =>
  flat(drawWorld(world, SNAPSHOT, { calm: true, numbered: false, ...options }));
const lines = (items) => items.filter((item) => item.kind === 'line' && item.cls.startsWith('cb-wire-line'));
const numbers = (items) => items.filter((item) => item.cls?.startsWith('cb-wire-n')).map((item) => item.value);
const kindsOf = (items) => lines(items).map((item) => item.cls.split(' ')[1]);
const fileOf = (path, options) => {
  const { rect } = WORLD.parts
    .flatMap((part) => part.areas.flatMap((area) => area.files))
    .find((one) => one.path === path);
  return drawn(options).find((item) => item.kind === 'group' && item.items[0]?.rect === rect);
};
const classesOf = (path, options) => fileOf(path, options).items[0].cls.split(' ');

const rectOf = (path) =>
  WORLD.parts.flatMap((part) => part.areas.flatMap((area) => area.files)).find((one) => one.path === path).rect;

const pins = (options) => drawn(options).filter((item) => item.cls?.startsWith('cb-pin '));

const titles = (options) => drawn(options).filter((item) => item.kind === 'title' && item.langs);

const tipOf = (name) =>
  drawn()
    .find((item) => item.kind === 'group' && item.items.some((one) => one.kind === 'title' && one.part.name === name))
    .items.find((one) => one.kind === 'tip').value;

const dotOf = (path) => fileOf(path).items.filter((item) => item.cls === 'cb-dot');

const named = (...names) => names.map((name) => ({ path: `x/${name}` }));

void test('the fixture draws three kinds of wire, the use of three names counted once', () => {
  assert.deepEqual(WORLD.wires.map((wire) => wire.kind).toSorted(), [
    'forbidden',
    'no-interface',
    'through',
    'through',
    'through',
  ]);
  assert.equal(WORLD.wires.filter((wire) => wire.kind === 'through').length, 3, 'one wire for each name');
  assert.equal(onceEach(WORLD.wires).length, 3, 'one use for each id');
});

void test('at rest no use is a line: only the lines of the user to the front parts show', () => {
  const items = drawn();
  assert.deepEqual(lines(items), []);
  assert.deepEqual(numbers(items), []);
  assert.equal(items.filter((item) => item.cls === 'cb-user-wire l1').length, 1, 'the user reaches the one front part');
  assert.ok(
    items.some((item) => item.cls === 'cb-user-icon l1'),
    'the user is an icon at the first level',
  );
});

void test('pointing at the title of a part draws its bundles, one for each kind, each with its number', () => {
  const items = drawn({ trace: { part: 'Pages' } });
  assert.deepEqual(kindsOf(items).toSorted(), ['forbidden', 'no-interface', 'through']);
  assert.deepEqual(numbers(items).toSorted(), ['1', '2', '5']);
});

void test('a use that takes 3 names in 2 places is a 2 on its bundle, not a 6 and not a 3', () => {
  const wire = WORLD.wires.find((one) => one.kind === 'through');
  assert.equal(wire.uses, 2);
  assert.deepEqual(
    numbers(drawn({ trace: { part: 'Pages' } })).filter((one) => one === '2'),
    ['2'],
  );
  const sum = onceEach(WORLD.wires.filter((one) => one.kind === 'through')).reduce((total, one) => total + one.uses, 0);
  assert.equal(sum, 2);
});

void test('pointing at a title dims the parts that have no wire with the one pointed at', () => {
  const rest = drawn().filter((item) => item.dim).length;
  assert.ok(drawn({ trace: { part: 'Pages' } }).filter((item) => item.dim).length > rest);
});

void test('pointing at the ban badge draws only the forbidden imports, file to file', () => {
  const items = drawn({ trace: { part: 'Pages', kind: 'forbidden' } });
  assert.deepEqual(
    lines(items).map((item) => item.cls),
    ['cb-wire-line forbidden link'],
  );
  assert.deepEqual(numbers(items), [], 'no bundle, no number');
  const hot = items.filter((item) => item.cls?.startsWith('cb-hot')).map((item) => item.rect);
  assert.equal(hot.length, 2, 'the two files are lit');
  assert.ok(hot.includes(rectOf('pages/view-c.mjs')) && hot.includes(rectOf('store/disk.mjs')));
});

void test('pointing at a file draws its links to the files of other parts, and a file with none changes nothing', () => {
  const items = drawn({ trace: { file: 'store/disk.mjs' } });
  assert.deepEqual(
    lines(items).map((item) => item.cls),
    ['cb-wire-line forbidden link'],
  );
  assert.ok(hasLinks(WORLD, 'store/disk.mjs'));
  assert.ok(hasLinks(WORLD, 'pages/view-c.mjs'), 'the user of a file has its link too');
  assert.equal(hasLinks(WORLD, 'pages/notes.md'), false);
  assert.deepEqual(
    drawWorld(WORLD, SNAPSHOT, { calm: true, numbered: false, trace: { file: 'pages/notes.md' } }),
    drawWorld(WORLD, SNAPSHOT, { calm: true, numbered: false }),
  );
});

void test('every wire (not calm) draws all the bundles, one for each kind and pair', () => {
  const items = drawn({ calm: false });
  assert.deepEqual(kindsOf(items).toSorted(), ['forbidden', 'no-interface', 'through']);
  assert.deepEqual(numbers(items).toSorted(), ['1', '2', '5']);
});

void test('with a place in focus the bundles of that place are drawn, one for each kind and not one for each name', () => {
  const items = drawn({ place: { part: 'Store', area: null } });
  assert.deepEqual(kindsOf(items).toSorted(), ['forbidden', 'through']);
  assert.deepEqual(numbers(items).toSorted(), ['2', '5']);
  const lone = drawn({ place: { part: 'Lone', area: null } });
  assert.deepEqual(lines(lone), []);
});

void test('the finding pins are drawn only when asked for or with a place in focus, never under a story lens', () => {
  assert.equal(WORLD.pins.length, 1);
  assert.equal(pins({ numbered: false }).length, 0);
  assert.equal(pins({ numbered: true }).length, 1);
  assert.equal(pins({ numbered: true, stories: true }).length, 0);
});

void test('the map has titles only: no purpose, surface, interface or state is written on it', () => {
  const words = drawn({ logos: false })
    .filter((item) => item.kind === 'text' || item.kind === 'label' || item.kind === 'title')
    .map((item) => item.value ?? item.part.title.text);
  for (const part of WORLD.parts) {
    assert.ok(words.includes(part.title.text), `${part.name} has its title`);
  }
  const said = words.join('\n');
  for (const word of ['Keeps the notes', 'What a person sees', 'Interface', 'the web', 'No interface']) {
    assert.ok(!said.includes(word), `${word} is not on the map`);
  }
  assert.equal(drawn().filter((item) => item.cls?.startsWith('cb-part-purpose')).length, 0);
});

void test('the facts of a part are in the tip of its title, and the logos only when a language is picked', () => {
  assert.match(tipOf('Store'), /Keeps the notes/u);
  assert.match(tipOf('Store'), /Interface: 3 names, 71% of the uses go past it/u);
  assert.equal(
    titles({ logos: false }).every((item) => item.langs.length === 0),
    true,
  );
  assert.ok(titles({ logos: true }).every((item) => item.langs.length > 0));
});

void test('a file is grey, stronger grey over 800 lines of code, blue for the interface, with a dot when used past it', () => {
  assert.deepEqual(classesOf('pages/view-a.mjs'), ['cb-file']);
  assert.deepEqual(classesOf('pages/view-b.mjs'), ['cb-file', 'big']);
  assert.deepEqual(classesOf('pages/notes.md'), ['cb-file'], 'prose is never a large file');
  assert.deepEqual(classesOf('store/index.mjs'), ['cb-file', 'face']);
  assert.equal(dotOf('store/disk.mjs').length, 1);
  assert.equal(dotOf('store/index.mjs').length, 0);
  assert.equal(dotOf('pages/view-a.mjs').length, 0);
});

void test('the tint of a state is only in the quality lens, and the tint of a language only with one picked', () => {
  const states = { 'pages/view-a.mjs': { grade: 'D' } };
  const snapshot = { ...SNAPSHOT, fileStates: states };
  const classes = (options) => {
    const { rect } = WORLD.parts[0].areas[0].files[0];
    return flat(drawWorld(WORLD, snapshot, { calm: true, numbered: false, ...options })).find(
      (item) => item.kind === 'group' && item.items[0]?.rect === rect,
    ).items[0].cls;
  };
  assert.equal(classes({}), 'cb-file');
  assert.match(classes({ quality: true }), /tint-/u);
  assert.match(classes({ lang: 'javascript' }), /lang-javascript/u);
});

void test('a shared file name prefix is dropped from the names of the files of an area', () => {
  const names = drawn()
    .filter((item) => item.cls?.startsWith('cb-file-name'))
    .map((item) => item.value);
  assert.ok(names.length > 0, 'the names of the files are drawn');
  assert.ok(
    names.every((name) => !name.startsWith('view-')),
    names.join(' '),
  );
  assert.ok(names.includes('a.mjs'));
});

void test('sharedPrefix needs 3 files or 40% of them, and takes the first word before a dash', () => {
  assert.equal(sharedPrefix(named('webui-a.mjs', 'webui-b.mjs', 'webui-c.mjs', 'other.mjs')), 'webui-');
  assert.equal(sharedPrefix(named('webui-a.mjs', 'webui-b.mjs', 'x.mjs', 'y.mjs', 'z.mjs')), '');
  assert.equal(sharedPrefix(named('a.mjs', 'b.mjs', 'c.mjs')), '');
  assert.equal(sharedPrefix([]), '');
});

void test('only a file of code over 800 lines is big, not prose or data', () => {
  assert.equal(BIG_FILE, 800);
  assert.equal(isBig({ path: 'a.mjs', lines: 801 }), true);
  assert.equal(isBig({ path: 'a.mjs', lines: 800 }), false);
  assert.equal(isBig({ path: 'a.md', lines: 5000 }), false);
  assert.equal(isBig({ path: 'a.json', lines: 5000 }), false);
  assert.equal(isBig({ path: 'LICENSE', lines: 5000 }), false);
});

void test('with no stories the user keeps the icon at every level', () => {
  const icons = drawn({}, { ...WORLD, stories: [], storyWires: [] }).filter(
    (item) => item.kind === 'icon' && item.mark === 'user',
  );
  assert.deepEqual(
    icons.map((item) => item.cls),
    ['cb-user-icon'],
  );
});

void test('the stories are on the user from the second level, or at every level in the Stories lens', () => {
  const levels = (options) =>
    drawn(options)
      .filter((item) => item.cls?.startsWith('cb-story '))
      .map((item) => item.cls);
  assert.ok(levels({}).length > 0);
  assert.ok(
    levels({}).every((cls) => cls.includes(' l2')),
    'level 2 only',
  );
  assert.ok(
    levels({ stories: true }).every((cls) => !cls.includes(' l2')),
    'every level',
  );
  assert.equal(drawn({ stories: true }).filter((item) => item.cls === 'cb-user-icon l1').length, 0);
});

void test('the tests are one closed box under the line, which says what a press opens', () => {
  assert.ok(WORLD.fold, 'the world has the box of the tests');
  const items = drawn();
  assert.ok(items.some((item) => item.kind === 'rect' && item.cls === 'cb-fold'));
  assert.ok(items.some((item) => item.kind === 'tip' && /Press to open them/u.test(item.value)));
});

const storeTip = (bad, quality) => {
  const snapshot = {
    parts: [{ name: 'Store', tier: 'back', state: 'In a cycle' }],
    files: [file('store/bad.mjs', 'Store', bad), file('store/good.mjs', 'Store', 3000)],
    fileStates: { 'store/bad.mjs': { grade: 'D' }, 'store/good.mjs': { grade: 'A' } },
  };
  return flat(drawWorld(layoutWorld(snapshot), snapshot, { calm: true, quality }))
    .filter((item) => item.kind === 'tip')
    .map((item) => item.value)
    .find((value) => value.startsWith('Store'));
};

void test('the tip of a title says the state of its part, and the debt in the quality lens', () => {
  assert.match(storeTip(1000, false), /In a cycle/u);
  assert.match(storeTip(1000, true), /Healthy/u);
  assert.doesNotMatch(storeTip(1000, true), /In a cycle/u);
  assert.match(storeTip(1100, true), /Debt builds up/u);
});

void test('the tip of a bundle says the uses of its pair, then the sentence of each', () => {
  const tips = drawn({ calm: false })
    .filter((item) => item.kind === 'tip')
    .map((item) => item.value);
  for (const wire of WORLD.wires.filter((one) => one.kind !== 'outside')) {
    assert.ok(
      tips.some((value) => value.split('\n').includes(wireTip(wire, SNAPSHOT))),
      wireTip(wire, SNAPSHOT),
    );
  }
});

void test('a ring draws the import of each step, also one inside a part, and lights the files of it alone', () => {
  const ring = [
    ['pages/view-a.mjs', 'store/index.mjs'],
    ['store/index.mjs', 'store/disk.mjs'],
    ['store/disk.mjs', 'pages/view-a.mjs'],
  ];
  const items = drawn({ trace: { ring, kind: 'ring' } });
  assert.deepEqual(
    lines(items).map((item) => item.cls),
    ['cb-wire-line ring link', 'cb-wire-line ring link', 'cb-wire-line ring link'],
  );
  const hot = items.filter((item) => item.cls?.startsWith('cb-hot')).map((item) => item.rect);
  assert.deepEqual(hot.length, 3);
  assert.ok(ring.every(([file_]) => hot.includes(rectOf(file_))));
  assert.ok(items.some((item) => item.kind === 'tip' && item.value === 'store/index.mjs imports store/disk.mjs'));
});

test('the marks of a contract dim the parts that do not change, and an open part is seen as ever', () => {
  const impact = { files: [{ path: 'pages/notes.md', change: 'edit' }], interfaces: [] };
  const dimmed = (options) =>
    drawWorld(WORLD, SNAPSHOT, { calm: true, numbered: false, impact, ...options })
      .filter((item) => item.dim && item.kind === 'group')
      .flatMap((item) => flat([item]))
      .filter((item) => item.kind === 'title' && item.langs)
      .map((item) => item.part.name);

  assert.ok(dimmed({}).includes('Store'));
  assert.ok(!dimmed({}).includes('Pages'));
  assert.ok(!dimmed({ place: { part: 'Store', area: null } }).includes('Store'));
});
