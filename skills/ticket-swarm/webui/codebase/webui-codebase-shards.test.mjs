import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { goneOf, readMap } from '../../health/index.mjs';
import { LINES_MAX } from './webui-codebase-lines.mjs';
import {
  excerptsOf,
  FILE_CHARS,
  FOLD_MIN,
  isMapSource,
  mergeAreas,
  mergeShards,
  outlineOf,
  PARTS_MAX,
  candidatesOf,
  renderMap,
  restKeysOf,
  restListing,
  restPrompt,
  SHARD_MAX,
  SHARD_MIN,
  shardMap,
  shardPrompt,
  skeletonOf,
  subjectsOf,
} from './webui-codebase-shards.mjs';

const many = (folder, n, ext = 'mjs') =>
  Array.from({ length: n }, (_, i) => `${folder}/f${String(i).padStart(3, '0')}.${ext}`);

test('the skeleton puts every source file in one shard of at most SHARD_MAX files', () => {
  const tracked = [
    ...many('src/a', 70),
    ...many('src/b', 130),
    ...many('lib', 12),
    'README.md',
    'docs/x.md',
    'index.js',
  ];
  const { sources, shards, parts } = skeletonOf(tracked);
  assert.equal(sources.length, 213);
  const flat = shards.flat();
  assert.equal(flat.length, sources.length);
  assert.equal(new Set(flat).size, sources.length);
  assert.ok(shards.every((s) => s.length <= SHARD_MAX));
  assert.ok(shards.slice(0, -1).every((s) => s.length >= SHARD_MIN));
  assert.ok(parts.some((p) => p.folder === 'src/b'));
  assert.ok(!flat.includes('README.md'));
});

test('a small repo is one shard', () => {
  const { shards } = skeletonOf(['a.js', 'b/c.js', 'b/d.py']);
  assert.deepEqual(shards, [['a.js', 'b/c.js', 'b/d.py']]);
});

test('the merge drops untracked paths, keeps a file in its first area and joins areas of one name', () => {
  const tracked = ['a.js', 'b.js', 'c.js', 'd.js'];
  const merged = mergeShards(
    [
      {
        areas: [
          {
            part: 'App',
            name: 'Start',
            purpose: 'Starts it.',
            surface: 'the app',
            entry: 'a.js',
            files: [{ path: 'a.js', purpose: 'main' }, { path: './ghost.js' }],
          },
        ],
        outside: [{ name: 'GitHub', what: 'Hosting', packages: ['octokit'] }],
      },
      {
        areas: [{ part: 'app', name: 'start', purpose: '', files: [{ path: 'b.js' }, { path: 'a.js' }] }],
        outside: [{ name: 'github', what: '', reads: ['issue view'] }],
      },
      null,
    ],
    tracked,
  );
  assert.deepEqual(merged.dropped, ['ghost.js']);
  assert.equal(merged.areas.length, 1);
  assert.deepEqual(
    merged.areas[0].files.map((f) => f.path),
    ['a.js', 'b.js'],
  );
  assert.equal(merged.areas[0].entry, 'a.js');
  assert.deepEqual(merged.unplaced, ['c.js', 'd.js']);
  assert.equal(merged.outside.length, 1);
  assert.deepEqual(merged.outside[0].reads, ['issue view']);
});

test('the rendered map reads back with every placed file on it and no gone path', () => {
  const tracked = [
    'index.html',
    'js/main.js',
    'js/view.js',
    'lib/x/one.py',
    'lib/x/two.py',
    'lib/x/three.py',
    'lib/x/four.py',
    'lib/x/data.json',
    'lib/y.py',
    'my file.js',
    'test/main.test.js',
  ];
  const merged = mergeShards(
    [
      {
        areas: [
          {
            part: 'Page',
            name: 'Loop',
            purpose: 'Runs the frame loop',
            surface: 'the game page',
            entry: 'js/main.js',
            files: [{ path: 'js/main.js', purpose: 'the loop' }, { path: 'my file.js' }],
          },
          { part: 'Page', name: 'View', purpose: 'Draws', files: [{ path: 'js/view.js' }] },
          {
            part: 'Lib',
            name: 'Math',
            purpose: 'Sums.',
            files: ['one', 'two', 'three', 'four'].map((n) => ({ path: `lib/x/${n}.py` })),
          },
          { part: 'Lib', name: 'Y', purpose: 'Y.', files: [{ path: 'lib/y.py' }] },
        ],
        outside: [{ name: 'Score server', what: 'Keeps high scores', reads: ['GET /scores'] }],
      },
    ],
    tracked,
  );
  const map = renderMap(
    {
      title: 'Map of Game',
      intro: 'A game',
      parts: [{ name: 'Library', purpose: 'Helpers', tier: 'back', areas: ['a3', 'a4'] }],
    },
    merged,
    tracked,
  );
  const read = readMap(map, tracked);
  assert.deepEqual(goneOf(map, tracked), []);
  const onMap = new Set(read.parts.flatMap((p) => p.areas.flatMap((a) => a.files)));
  for (const f of [
    'js/main.js',
    'js/view.js',
    'lib/x/one.py',
    'lib/x/two.py',
    'lib/x/data.json',
    'lib/y.py',
    'my file.js',
  ]) {
    assert.ok(onMap.has(f), f);
  }
  assert.equal(read.parts[0].name, 'Library');
  assert.equal(read.parts[0].tier, 'back');
  const loop = read.parts.flatMap((p) => p.areas).find((a) => a.name === 'Loop');
  assert.equal(loop.entry, 'js/main.js');
  assert.equal(loop.surface, 'the game page');
  assert.equal(read.outside.length, 1);
  assert.match(map, /`lib\/x\/`/u);
  assert.match(map, /`js\/main\.js`/u);
});

test('a folder of fewer than FOLD_MIN files lists its files by name, so no key file hides in it', () => {
  const tracked = ['app/Container.kt', 'app/Main.kt'];
  const merged = mergeShards(
    [{ areas: [{ part: 'App', name: 'Start', purpose: 'Starts.', files: tracked.map((p) => ({ path: p })) }] }],
    tracked,
  );
  const map = renderMap({ title: 'Map of App', intro: 'An app', parts: [] }, merged, tracked);
  assert.ok(FOLD_MIN > tracked.length);
  assert.doesNotMatch(map, /`app\/`/u);
  assert.match(map, /`app\/Container\.kt`/u);
});

test('a test goes to the file it tests, by stem, the nearest by path when two share it', () => {
  const subjects = subjectsOf([
    'a/x.js',
    'b/x.js',
    'b/__tests__/x.test.js',
    'src/foo.py',
    'tests/test_foo.py',
    'pkg/Bar.swift',
    'pkgTests/BarTests.swift',
    'go/run.go',
    'go/run_test.go',
    'test/helper.js',
    'lib/main.js',
    'test/main.test.mjs',
    'tests/fixtures/main.sh',
  ]);
  assert.deepEqual(Object.fromEntries(subjects), {
    'b/__tests__/x.test.js': 'b/x.js',
    'tests/test_foo.py': 'src/foo.py',
    'pkgTests/BarTests.swift': 'pkg/Bar.swift',
    'go/run_test.go': 'go/run.go',
    'test/main.test.mjs': 'lib/main.js',
  });
});

test('the skeleton puts each test in the shard of the file it tests', () => {
  const tracked = [...many('app', 70), ...many('lib', 70), ...many('test', 30, 'test.mjs'), 'test/helper.mjs'];
  const { sources, shards } = skeletonOf(tracked);
  assert.equal(shards.flat().length, sources.length);
  assert.equal(new Set(shards.flat()).size, sources.length);
  const at = (file) => shards.findIndex((shard) => shard.includes(file));
  for (let i = 0; i < 30; i++) {
    const n = String(i).padStart(3, '0');
    assert.equal(at(`test/f${n}.test.mjs`), at(`app/f${n}.mjs`), n);
  }
  assert.ok(at('test/helper.mjs') >= 0);
});

test('a map drawn again gives the top run the one there was, so its parts and words stay', async () => {
  const prompts = [];
  const run = ({ model, prompt }) => {
    if (model === 'tier2') {
      prompts.push(prompt);
      return { title: 'Map', intro: 'All.', parts: [], outside: [] };
    }
    return {
      areas: [{ part: 'App', name: 'Pause', purpose: 'Pauses.', files: [{ path: 'app/pause.js' }] }],
      outside: [],
    };
  };
  const given = { root: tmpdir(), tracked: ['app/pause.js'], run };
  await shardMap({ ...given, known: '# Map of Shop\n\n## The till\n' });
  await shardMap(given);
  assert.match(prompts[0], /keep its title, its intro, its part names/u);
  assert.ok(prompts[0].includes('## The till'));
  assert.doesNotMatch(prompts[1], /The map this repo has now/u);
});

test('the top run folds areas it calls the same into the first, files and surface with them', () => {
  const tracked = ['app/pause.js', 'test/pause.js', 'app/ideas.js'];
  const merged = mergeShards(
    [
      {
        areas: [
          { part: 'App', name: 'Pause', purpose: 'Pauses.', files: [{ path: 'app/pause.js' }] },
          {
            part: 'Tests',
            name: 'Pause menu',
            purpose: 'Tests.',
            surface: 'tray menu',
            files: [{ path: 'test/pause.js' }],
          },
          { part: 'App', name: 'Ideas', purpose: 'Ideas.', files: [{ path: 'app/ideas.js' }] },
        ],
      },
    ],
    tracked,
  );
  const folded = mergeAreas(merged, [['a1', 'a2'], ['ghost', 'a3'], 'bad']);
  assert.deepEqual(
    folded.areas.map((a) => [a.id, a.files.map((f) => f.path), a.surface]),
    [
      ['a1', ['app/pause.js', 'test/pause.js'], 'tray menu'],
      ['a3', ['app/ideas.js'], ''],
    ],
  );
  assert.equal(mergeAreas(merged, undefined).areas.length, 3);
});

test('numbered areas of one kind join into one area under the plain name', () => {
  const tracked = ['l/a.json', 'l/b.json', 'l/c.json'];
  const merged = mergeShards(
    [
      {
        areas: [
          { part: 'Assets', name: 'Translations (1 of 3)', purpose: 'Strings.', files: [{ path: 'l/a.json' }] },
          { part: 'Assets', name: 'Translations (2/3)', purpose: '', files: [{ path: 'l/b.json' }] },
          { part: 'Assets', name: 'Translations (Part 3 of 3)', purpose: '', files: [{ path: 'l/c.json' }] },
        ],
      },
    ],
    tracked,
  );
  assert.deepEqual(
    merged.areas.map((a) => [a.name, a.files.length]),
    [['Translations', 3]],
  );
  assert.match(shardPrompt(skeletonOf(tracked), tracked), /Every claim must hold for the whole file/u);
});

test("a shard prompt carries each file's opening, cut to its share, so the run needs no tool", () => {
  const root = mkdtempSync(path.join(tmpdir(), 'shards-'));
  mkdirSync(path.join(root, 'src'));
  writeFileSync(path.join(root, 'src/a.js'), 'export const a = 1;\n');
  writeFileSync(path.join(root, 'src/big.js'), 'x'.repeat(FILE_CHARS.max * 2));
  const excerpts = excerptsOf(root, ['src/a.js', 'src/big.js', 'src/gone.js'], 1000);
  assert.equal(excerpts[0].text, 'export const a = 1;\n');
  assert.ok(excerpts[1].text.startsWith('x'.repeat(FILE_CHARS.min)));
  assert.match(excerpts[1].text, /more characters\)$/u);
  assert.ok(excerpts[1].text.length < FILE_CHARS.min + 60);
  assert.equal(excerpts[2].text, '');
  const skeleton = skeletonOf(['src/a.js', 'src/big.js']);
  const prompt = shardPrompt(skeleton, ['src/a.js', 'src/big.js'], excerpts.slice(0, 2));
  assert.match(prompt, /do not open files with tools/u);
  assert.match(prompt, /=== src\/a\.js ===\nexport const a = 1;/u);
  assert.doesNotMatch(shardPrompt(skeleton, ['src/a.js']), /===/u);
});

test('code under a build/ folder is the build scripts and maps as source; dist/ and vendor/ do not', () => {
  assert.ok(isMapSource('build/main.rs'));
  assert.ok(isMapSource('tools/build/index.js'));
  assert.ok(!isMapSource('dist/index.js'));
  assert.ok(!isMapSource('build/vendor/x.js'));
  assert.ok(!isMapSource('build/notes.md'));
  assert.deepEqual(skeletonOf(['build/main.rs', 'src/lib.rs', 'dist/a.js']).sources, ['build/main.rs', 'src/lib.rs']);
});

test('a cut file carries an outline of what the rest of it defines, so no mode or target goes unseen', () => {
  const make = ['install:', '\tnpm ci', 'build: install', '\tnpm run build', 'lint:', '\tnpm run lint'].join('\n');
  assert.deepEqual(outlineOf(make, 1000), ['install:', 'build: install', 'lint:']);
  const sh = [
    'remove_tags() {',
    '  aws ec2 delete-tags',
    '}',
    'if [ "$mode" == "tags" ]; then',
    '  remove_tags',
    'fi',
  ].join('\n');
  assert.deepEqual(outlineOf(sh, 1000), ['remove_tags() {', 'if [ "$mode" == "tags" ]; then']);
  assert.deepEqual(outlineOf('const a = 1;\nsuspend fun create(title: String)\n', 1000), [
    'suspend fun create(title: String)',
  ]);
  assert.deepEqual(outlineOf('def a():\ndef b():\n', 8), ['def a():']);
  const root = mkdtempSync(path.join(tmpdir(), 'shards-'));
  writeFileSync(path.join(root, 'Makefile'), `${'#'.repeat(FILE_CHARS.min)}\n${make}\n`);
  const [excerpt] = excerptsOf(root, ['Makefile'], 1);
  assert.match(
    excerpt.text,
    /the rest of the file defines:\ninstall:\nbuild: install\nlint:\n… \(\d+ more characters\)$/u,
  );
});

test('the files no shard sees are the rest, listed whole or by folder when there are many', () => {
  const tracked = [
    'src/a.js',
    'README.md',
    'Cargo.toml',
    'dist/bundle.js',
    '.github/workflows/ci.yml',
    ...many('tests/fixtures/x', 400, 'txt'),
  ];
  const { sources, rest } = skeletonOf(tracked);
  assert.deepEqual(sources, ['src/a.js']);
  assert.ok(rest.includes('dist/bundle.js'));
  assert.equal(rest.length, tracked.length - 1);
  assert.deepEqual(restListing(['a.md', 'b/c.yml']), ['a.md', 'b/c.yml']);
  const lines = restListing(rest, 50);
  assert.ok(lines.length <= 50);
  assert.ok(
    lines.some((l) => l.startsWith('tests/fixtures/x/ (400 files')),
    lines.join('\n'),
  );
  assert.ok(lines.includes('Cargo.toml'));
  assert.deepEqual(restKeysOf(rest), ['Cargo.toml', 'README.md', '.github/workflows/ci.yml']);
  assert.match(restPrompt(skeletonOf(tracked), lines), /tests\/fixtures\/x\/ \(400 files/u);
});

test('a folder in an answer stands for its files no area has yet', () => {
  const tracked = ['src/a.js', 'docs/a.md', 'docs/b.md', 'ci/x.yml'];
  const merged = mergeShards(
    [
      { areas: [{ part: 'App', name: 'Core', purpose: 'Core.', files: [{ path: 'src/a.js' }] }], outside: [] },
      {
        areas: [
          {
            part: 'Docs',
            name: 'Guide',
            purpose: 'The guide.',
            files: [{ path: 'docs/' }, { path: 'docs/a.md' }, { path: 'src/' }],
          },
          { part: 'Repo', name: 'CI', purpose: 'CI.', files: [{ path: 'ci' }, { path: 'nope/' }] },
        ],
        outside: [],
      },
    ],
    tracked,
  );
  const files = Object.fromEntries(merged.areas.map((a) => [a.name, a.files.map((f) => f.path)]));
  assert.deepEqual(files, { Core: ['src/a.js'], Guide: ['docs/a.md', 'docs/b.md'], CI: ['ci/x.yml'] });
  assert.deepEqual(merged.dropped, ['nope/']);
});

test('a shard is told never to write about the excerpt it saw', () => {
  assert.match(
    shardPrompt(skeletonOf(['a.js']), ['a.js'], [{ file: 'a.js', text: 'x' }]),
    /Never write about the excerpt/u,
  );
});

test('a repo past the line limit is mapped by folder, and the map still holds every file', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'shards-'));
  mkdirSync(path.join(root, 'net'), { recursive: true });
  writeFileSync(path.join(root, 'net/net.c'), '/* the network core */\n');
  const tracked = [
    'main.c',
    'net/net.c',
    ...many('drivers', 60, 'c'),
    ...Array.from({ length: 90 }, (_, i) => many(`drivers/d${i}`, 45, 'c')).flat(),
    ...many('net', 70, 'c'),
  ].toSorted();
  assert.ok(tracked.length > LINES_MAX);
  const prompts = [];
  const run = ({ model, prompt }) => {
    if (model === 'tier2') return { title: 'Map', intro: 'All.', parts: [], outside: [] };
    prompts.push(prompt);
    const files = prompt
      .slice(prompt.indexOf('Your files:'))
      .split('\n')
      .filter((line) => line.startsWith('- '))
      .map((line) => ({ path: line.slice(2) }));
    const areas = files.map((file) => ({ part: 'All', name: file.path, purpose: 'Does it.', files: [file] }));
    return { areas, outside: [] };
  };
  const made = await shardMap({ root, tracked, run });
  assert.ok(made.shards < 5, `${made.shards} shards for ${tracked.length} files`);
  assert.ok(prompts.some((prompt) => prompt.includes('- drivers/*\n')));
  assert.ok(
    prompts.some((prompt) => /71 files: [^\n]+\nThe opening of net\/net\.c:\n\/\* the network core/u.test(prompt)),
  );
  const read = readMap(made.map, tracked);
  assert.deepEqual(read.unmapped, []);
  assert.deepEqual(goneOf(made.map, tracked), []);
  const direct = read.parts.flatMap((part) => part.areas).find((area) => area.name === 'drivers/');
  assert.equal(direct.files.length, 60);
  assert.ok(made.map.includes('`drivers/*`'));
});

const areaOf = (id, part, name, file) => ({ id, part, name, purpose: 'Work', files: [{ path: file, purpose: '' }] });

test('an area the top run forgot joins the part that holds its neighbours, not a part of its own', () => {
  const tracked = ['drivers/net/a.c', 'drivers/net/b.c', 'fs/c.c', 'drivers/gpu/d.c'];
  const merged = {
    areas: [
      areaOf('a1', 'Network cards', 'Ring', tracked[0]),
      areaOf('a2', 'Network cards', 'Queue', tracked[1]),
      areaOf('a3', 'Files', 'Inodes', tracked[2]),
      areaOf('a4', 'Graphics', 'Panel', tracked[3]),
    ],
    outside: [],
  };
  const parts = [
    { name: 'Networking', purpose: 'Sends', areas: ['a1'] },
    { name: 'Storage', purpose: 'Keeps', areas: ['a3'] },
  ];
  const map = renderMap({ title: 'Map', intro: 'A kernel', parts }, merged, tracked, { folded: true });
  const back = readMap(map, tracked);
  assert.deepEqual(
    back.parts.map((part) => [part.name, part.areas.map((one) => one.name)]),
    [
      ['Networking', ['Ring', 'Queue', 'Panel']],
      ['Storage', ['Inodes']],
    ],
  );
});

const placedOn = (map, tracked) =>
  readMap(map, tracked).parts.map((part) => [part.name, part.areas.map((one) => one.name)]);

const answerOf = (line) => ({ areas: [{ part: 'App', name: 'Core', purpose: 'Core.', files: [{ path: line }] }] });

test('a folder with a space in its path places its files, and the map that names it reads back whole', () => {
  const tracked = [...many('my app/deep dir', 6), 'my app/main.mjs', 'my-app/other.mjs'];
  for (const name of ['my app/', 'my app']) {
    const merged = mergeShards([answerOf(name)], tracked);
    assert.deepEqual(merged.dropped, []);
    assert.deepEqual(merged.unplaced, ['my-app/other.mjs'], name);
    const map = renderMap({ title: 'Map', intro: 'An app', parts: [] }, merged, tracked);
    assert.deepEqual(goneOf(map, tracked), []);
    assert.deepEqual(readMap(map, tracked).unmapped, ['my-app/other.mjs'], name);
    assert.match(map, /`my\?app\/deep\?dir\/\*\*`/u);
  }
  assert.deepEqual(mergeShards([answerOf('my app/*')], tracked).areas[0].files, [
    { path: 'my app/main.mjs', purpose: '' },
  ]);
});

test('a map by folder holds the files of folders with a space, when only the retry places them', async () => {
  const tracked = Array.from({ length: 90 }, (_, i) => many(`my app/part ${i}`, 50, 'c')).flat();
  assert.ok(tracked.length > LINES_MAX);
  const asked = new Set();
  const run = ({ model, prompt }) => {
    if (model === 'tier2') return { title: 'Map', intro: 'All.', parts: [], outside: [] };
    const lines = prompt
      .slice(prompt.indexOf('Your files:'))
      .split('\n')
      .filter((line) => line.startsWith('- '))
      .map((line) => line.slice(2));
    const files = lines.filter((line) => asked.has(line)).map((line) => ({ path: line }));
    lines.forEach((line) => asked.add(line));
    return { areas: [{ part: 'All', name: 'All', purpose: 'Does it.', files }], outside: [] };
  };
  const made = await shardMap({ root: tmpdir(), tracked, run, parallel: 1 });
  assert.equal(made.retried, tracked.length);
  assert.equal(made.unplaced, 0);
  assert.deepEqual(readMap(made.map, tracked).unmapped, []);
  assert.deepEqual(goneOf(made.map, tracked), []);
});

const nestedOf = (i) => (i < 40 ? `lib/g${i % 4}/d${i}` : `d${i}`);

test('a map has at most PARTS_MAX parts, whatever the top run says, and keeps every area', () => {
  const tracked = Array.from({ length: 60 }, (_, i) => many(nestedOf(i), i < 4 ? 9 : 1)).flat();
  const areas = Array.from({ length: 60 }, (_, i) => ({
    ...areaOf(`a${i + 1}`, `Part ${i}`, `Area ${i}`, ''),
    files: many(nestedOf(i), i < 4 ? 9 : 1).map((file) => ({ path: file, purpose: '' })),
  }));
  const parts = areas.map(({ id, part }) => ({ name: part, purpose: 'Works', areas: [id] }));
  for (const given of [[], parts]) {
    for (const folded of [false, true]) {
      const map = renderMap({ title: 'Map', intro: 'All', parts: given }, { areas, outside: [] }, tracked, { folded });
      const placed = placedOn(map, tracked);
      assert.equal(placed.length, PARTS_MAX);
      assert.deepEqual(placed.flatMap(([, names]) => names).toSorted(), areas.map((one) => one.name).toSorted());
      assert.deepEqual(readMap(map, tracked).unmapped, []);
      const [, first] = placed.find(([name]) => name === 'Part 0');
      assert.ok(first.includes('Area 4') && !first.includes('Area 5'), 'a part joins the one in its own folder');
    }
  }
});

test('a map by file keeps every purpose, and an area the top run forgot keeps its own part', () => {
  const tracked = [...many('src', 45), 'src/sub/z.mjs', 'src/auth/login.mjs'];
  const wide = {
    ...areaOf('a1', 'UI', 'Main', ''),
    files: many('src', 45).map((p) => ({ path: p, purpose: 'draws' })),
  };
  const areas = [wide, areaOf('a2', 'Core', 'Sums', tracked[45]), areaOf('a3', 'Auth', 'Login', tracked[46])];
  const parts = [
    { name: 'User interface', purpose: 'Shows', areas: ['a1'] },
    { name: 'Logic', purpose: 'Sums', areas: ['a2'] },
  ];
  const map = renderMap({ title: 'Map', intro: 'An app', parts }, { areas, outside: [] }, tracked);
  assert.equal(map.match(/\(draws\)/gu)?.length, 45);
  assert.deepEqual(placedOn(map, tracked), [
    ['User interface', ['Main']],
    ['Logic', ['Sums']],
    ['Auth', ['Login']],
  ]);
});

test('in a map by folder a forgotten area joins the part with the longest shared folder, not the largest', () => {
  const tracked = ['src/ui/a.mjs', 'src/ui/b.mjs', 'src/ui/c.mjs', 'src/server/auth/key.mjs', 'src/server/auth/in.mjs'];
  const areas = [
    ...tracked.slice(0, 3).map((file, i) => areaOf(`a${i + 1}`, 'UI', `View ${i}`, file)),
    areaOf('a4', 'Server', 'Keys', tracked[3]),
    areaOf('a5', 'Auth', 'Login', tracked[4]),
  ];
  const parts = [
    { name: 'User interface', purpose: 'Shows', areas: ['a1', 'a2', 'a3'] },
    { name: 'Backend', purpose: 'Serves', areas: ['a4'] },
  ];
  const map = renderMap({ title: 'Map', intro: 'An app', parts }, { areas, outside: [] }, tracked, { folded: true });
  assert.deepEqual(placedOn(map, tracked)[1], ['Backend', ['Keys', 'Login']]);
});

test('a package named under Outside is not a file that is gone', () => {
  const map = [
    '# Map',
    '',
    '## App',
    '',
    'The app.',
    '',
    '- **Start**: It starts. `src/a.js`, `src/lost.js`',
    '',
    '## Outside',
    '',
    '- **Azure**: The cloud. Packages: `@azure/identity`, `fs/promises`.',
  ].join('\n');
  assert.deepEqual(goneOf(map, ['src/a.js']), ['src/lost.js']);
});

test('the candidate parts are named by a shallower folder when there are too many', () => {
  const parts = ['a/x/one', 'a/x/two', 'a/y', 'b'].map((folder) => ({ folder, files: 3 }));
  assert.deepEqual(candidatesOf(parts, 4), ['a/x/one (3)', 'a/x/two (3)', 'a/y (3)', 'b (3)']);
  assert.deepEqual(candidatesOf(parts, 3), ['a/x (6)', 'a/y (3)', 'b (3)']);
  assert.deepEqual(candidatesOf(parts, 1), ['a (9)', 'b (3)']);
});
