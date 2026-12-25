import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { branchFacts } from './contract-facts.mjs';
import { contractOf } from './webui-contract.mjs';

const N = 7;
const IMPACT = `docs/mockups/p${N}/impact.json`;
const LANDING = `.claude/swarm/p${N}-landing.json`;
const RUN = `.claude/swarm/p${N}.json`;
const CAPTURED = `.claude/swarm/captures/p${N}`;
const AT = '2026-12-20T10:00:00.000Z';
const BODY = Array.from({ length: 12 }, (_, i) => `line ${i};`).join('\n');

function repo(t, { sub = '' } = {}) {
  const top = mkdtempSync(path.join(tmpdir(), 'contract-verdict-'));
  t.after(() => rmSync(top, { recursive: true, force: true, maxRetries: 5 }));
  const root = path.join(top, sub);
  const git = (...args) => execFileSync('git', ['-C', top, ...args], { encoding: 'utf8', windowsHide: true }).trim();
  const write = (file, value, home = root) => {
    const at = path.join(home, file);
    mkdirSync(path.dirname(at), { recursive: true });
    writeFileSync(at, typeof value === 'string' ? value : JSON.stringify(value));
  };
  const commit = (message, files = {}, gone = []) => {
    for (const [file, value] of Object.entries(files)) {
      write(file, value);
    }
    for (const file of gone) {
      rmSync(path.join(root, file));
    }
    git('add', '-A', '--', '.', ':(exclude,glob)**/.claude/**');
    git('commit', '-qm', message);
  };
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 't');
  git('config', 'user.email', 't@t.test');
  git('config', 'core.autocrlf', 'false');
  return { root, top, git, write, commit };
}

function feature(t, { impact, before = {}, after = {}, gone = [], ended = true, sub = '', local = {} }) {
  const own = repo(t, { sub });
  own.write(IMPACT, impact, own.top);
  own.commit('Before', { 'src/keep.mjs': 'keep', ...before });
  own.git('switch', '-qc', `parent/${N}`);
  own.commit('#8 Build it', after, gone);
  own.git('switch', '-q', 'main');
  for (const [file, value] of Object.entries({ ...(ended && { [LANDING]: { pr: { n: 9 } } }), ...local })) {
    own.write(file, value);
  }
  return own;
}

const verdictIn = async ({ root }, more) => (await contractOf(root, N, more)).verdict;

const states = ({ items }) => Object.fromEntries(Object.entries(items).map(([key, { state }]) => [key, state]));

const files = (...rows) => rows.map(([change, file]) => ({ change, path: file }));

const faces = (...rows) => rows.map(([change, name]) => ({ change, name }));

test('a feature without a contract, or without a branch, has no verdict', async (t) => {
  const own = repo(t);
  own.commit('Before', { 'src/keep.mjs': 'keep' });
  const without = await verdictIn(own);
  own.commit('The contract', { [IMPACT]: { files: files(['new', 'src/a.mjs']) } });
  const unbuilt = await verdictIn(own);

  assert.deepEqual([without.state, without.words], ['none', 'There is no contract']);
  assert.deepEqual([unbuilt.state, unbuilt.words, unbuilt.items], ['none', 'Nothing is built yet', {}]);
});

test('all agreed files changed as agreed: the contract was respected', async (t) => {
  const own = feature(t, {
    impact: { files: files(['new', 'src/a.mjs'], ['edit', 'src/b.mjs'], ['remove', 'src/c.mjs']) },
    before: { 'src/b.mjs': 'old', 'src/c.mjs': 'old' },
    after: { 'src/a.mjs': 'new file', 'src/b.mjs': 'now' },
    gone: ['src/c.mjs'],
  });
  const { state, words, counts } = await verdictIn(own);

  assert.deepEqual([state, words], ['respected', 'The contract was respected']);
  assert.deepEqual(counts, { agreed: 3, respected: 3, waiting: 0, missing: 0, off: 0, extra: 0, unknown: 0 });
});

test('a file that is not there yet waits while the feature runs, and is missing once it ended', async (t) => {
  const own = feature(t, {
    impact: { files: files(['new', 'src/a.mjs'], ['edit', 'src/b.mjs'], ['remove', 'src/c.mjs']) },
    before: { 'src/b.mjs': 'old', 'src/c.mjs': 'old' },
    after: { 'src/a.mjs': 'new' },
    ended: false,
  });
  const running = await verdictIn(own);
  own.write(LANDING, { pr: { n: 9 } });
  const ended = await verdictIn(own);

  assert.deepEqual([running.state, running.words], ['running', '1 of 3 agreed things is there so far']);
  assert.deepEqual(Object.values(states(running)), ['respected', 'waiting', 'waiting']);
  assert.deepEqual([ended.state, ended.words], ['broken', '2 of 3 agreed things are missing']);
  assert.deepEqual(Object.values(states(ended)), ['respected', 'missing', 'missing']);
  assert.equal(ended.items['file:src/c.mjs'].why, 'The file is still there');
});

test('the wrong kind of change is off, with the reason', async (t) => {
  const own = feature(t, {
    impact: {
      files: files(['new', 'src/a.mjs'], ['edit', 'src/b.mjs'], ['remove', 'src/c.mjs'], ['edit', 'src/d.mjs']),
    },
    before: { 'src/a.mjs': 'old', 'src/b.mjs': 'the only one', 'src/c.mjs': 'old' },
    after: { 'src/a.mjs': 'now', 'src/c.mjs': 'now', 'src/d.mjs': 'something else' },
    gone: ['src/b.mjs'],
  });
  const { state, words, items } = await verdictIn(own);

  assert.deepEqual([state, words], ['broken', '4 of 4 agreed things are not as agreed']);
  assert.deepEqual(items['file:src/a.mjs'], {
    state: 'off',
    why: 'Agreed as a new file, but it was already there',
  });
  assert.match(items['file:src/b.mjs'].why, /deleted/u);
  assert.match(items['file:src/c.mjs'].why, /changed instead/u);
  assert.match(items['file:src/d.mjs'].why, /the file is new/u);
});

test('a renamed file is an agreed change, and neither of its names is an extra', async (t) => {
  const own = feature(t, {
    impact: { files: files(['edit', 'src/old.mjs']) },
    before: { 'src/old.mjs': BODY },
    after: { 'src/now.mjs': BODY },
    gone: ['src/old.mjs'],
  });
  const { state, items, extra } = await verdictIn(own);

  assert.deepEqual([state, extra], ['respected', []]);
  assert.deepEqual(items['file:src/old.mjs'], { state: 'respected', why: 'Moved to src/now.mjs' });
});

test('a changed file that nobody agreed is an extra with the commit that brought it', async (t) => {
  const own = feature(t, {
    impact: { files: files(['new', 'src/a.mjs']) },
    after: { 'src/a.mjs': 'new', 'lib/history.mjs': 'code too', 'lib/other.mjs': 'other' },
  });
  const { state, words, extra } = await verdictIn(own);
  const { key, kind, part, change, name, at, why } = extra.at(-1);

  assert.deepEqual([state, words], ['loose', 'All agreed work is there, and 2 files changed that nobody agreed']);
  assert.deepEqual(
    { key, kind, part, change, name, at, why, state: extra.at(-1).state },
    {
      key: 'file:lib/other.mjs',
      kind: 'file',
      part: 'code',
      change: 'new',
      name: 'other.mjs',
      at: ['lib/other.mjs'],
      why: 'Brought by #8 Build it',
      state: 'extra',
    },
  );
});

test('tests of agreed files, mockups, lockfiles, generated files and changelogs are no extras', async (t) => {
  const own = feature(t, {
    impact: { files: files(['new', 'src/a.mjs']) },
    after: {
      'src/a.mjs': 'new',
      'src/a.e2e.test.mjs': 'test',
      'src/other.test.mjs': 'test',
      'test/a.test.mjs': 'test',
      [`docs/mockups/p${N}/story.md`]: 'story',
      'docs/MAP.md': 'map',
      'package-lock.json': '{}',
      'dist/a.js': 'built',
      'CHANGELOG.md': 'log',
      '.agents/x.md': 'tool',
      'lib/far.test.mjs': 'a test of something else',
    },
  });
  const { extra } = await verdictIn(own);

  assert.deepEqual(
    extra.map(({ key }) => key),
    ['file:lib/far.test.mjs'],
  );
});

test('what a map ticket of the plan writes is agreed work', async (t) => {
  const own = feature(t, {
    impact: { files: files(['new', 'src/a.mjs']), places: [{ id: 'home', change: 'edit' }] },
    after: { 'src/a.mjs': 'new' },
  });
  own.git('switch', '-q', `parent/${N}`);
  own.commit('#9 Recapture the Design map', { 'walks/uncovered.json': '{}' });
  own.git('switch', '-q', 'main');

  assert.deepEqual((await verdictIn(own)).extra, []);
});

test('an agreed export is looked up in the code of both sides', async (t) => {
  const own = feature(t, {
    impact: {
      files: files(['edit', 'src/a.mjs']),
      interfaces: faces(
        ['add', 'freshOne(input) (export of a.mjs)'],
        ['add', 'oldOne'],
        ['add', 'neverThere'],
        ['change', 'oldOne()'],
        ['change', 'stillOne'],
        ['remove', 'goneOne'],
        ['remove', 'stillOne()'],
      ),
    },
    before: {
      'src/a.mjs': 'export const oldOne = 1;\nexport function goneOne() {}\n',
      'src/b.mjs': 'export const stillOne = 1;\n',
    },
    after: {
      'src/a.mjs': 'export const oldOne = 2;\nexport async function freshOne(input) {}\n',
      'src/a.test.mjs': 'const neverThere = 1;',
    },
  });
  const verdict = await verdictIn(own);
  const { 'file:src/a.mjs': _file, ...found } = states(verdict);

  assert.deepEqual(found, {
    'face:freshOne(input) (export of a.mjs)': 'respected',
    'face:oldOne': 'off',
    'face:neverThere': 'missing',
    'face:oldOne()': 'respected',
    'face:stillOne': 'missing',
    'face:goneOne': 'respected',
    'face:stillOne()': 'missing',
  });
  assert.equal(verdict.items['face:stillOne'].why, 'It is there, but its file did not change');
});

test('an agreed route and an agreed command are looked up as what they are', async (t) => {
  const own = feature(t, {
    impact: {
      interfaces: faces(
        ['add', 'POST /plan/export'],
        ['add', 'GET /plan'],
        ['add', 'GET /plan/none'],
        ['add', 'GET /notes/:id'],
        ['add', 'notes export --dry'],
        ['add', 'notes publish'],
        ['add', 'notes forget'],
      ),
    },
    before: {
      'package.json': { name: 'notes', bin: { notes: 'src/cli.mjs' } },
      'src/routes.mjs': "const reads = { '/plan': plan };\n",
      'src/page.mjs': 'page',
    },
    after: {
      'src/routes.mjs': "const reads = { '/plan': plan, '/plan/export': out, '/notes/:id': one };\n",
      'src/page.mjs': "fetch('/plan');\n",
      'src/cli.mjs': "if (args.includes('--dry')) {}\nif (name === 'publish') {}\n",
    },
  });

  assert.deepEqual(states(await verdictIn(own)), {
    'face:POST /plan/export': 'respected',
    'face:GET /plan': 'off',
    'face:GET /plan/none': 'missing',
    'face:GET /notes/:id': 'respected',
    'face:notes export --dry': 'respected',
    'face:notes publish': 'respected',
    'face:notes forget': 'missing',
  });
});

test('a name that is not code is unknown, and the words say so', async (t) => {
  const own = feature(t, {
    impact: {
      files: files(['new', 'src/a.mjs']),
      interfaces: faces(['change', 'the format of the saved board']),
      components: faces(['extend', 'State marks']),
    },
    after: { 'src/a.mjs': 'new' },
  });
  const { state, words, items } = await verdictIn(own);

  assert.equal(state, 'respected');
  assert.equal(words, 'Nothing agreed is missing, but 2 of 3 agreed things could not be checked');
  assert.match(items['face:the format of the saved board'].why, /not one that code can be searched for/u);
  assert.equal(items['component:State marks'].state, 'unknown');
});

test('a component is found as a function, a class or a custom element', async (t) => {
  const own = feature(t, {
    impact: {
      components: faces(
        ['new', 'Theme switch'],
        ['new', 'ColourPicker'],
        ['new', 'note-card'],
        ['new', 'MissingThing'],
        ['extend', 'RoundPips'],
        ['extend', 'TierBadge'],
        ['reused', 'TierMark'],
      ),
    },
    before: {
      'src/ui.mjs': 'export class RoundPips {}\n',
      'src/tier.mjs': 'export class TierBadge {}\nexport class TierMark {}\n',
    },
    after: {
      'src/ui.mjs': [
        'export class RoundPips { more }',
        'export const themeSwitch = () => 1;',
        'export class ColourPicker {}',
        "customElements.define('note-card', X);",
      ].join('\n'),
    },
  });

  assert.deepEqual(states(await verdictIn(own)), {
    'component:Theme switch': 'respected',
    'component:ColourPicker': 'respected',
    'component:note-card': 'respected',
    'component:MissingThing': 'missing',
    'component:RoundPips': 'respected',
    'component:TierBadge': 'missing',
    'component:TierMark': 'respected',
  });
});

test('dependencies are read from package.json on both sides, and one nobody agreed is an extra', async (t) => {
  const own = feature(t, {
    impact: {
      files: files(['new', 'src/a.mjs']),
      deps: faces(['add', 'came'], ['add', 'was'], ['add', 'none'], ['remove', 'went'], ['remove', 'stays']),
    },
    before: { 'package.json': { dependencies: { was: '1', went: '1', stays: '1' } } },
    after: {
      'src/a.mjs': 'new',
      'package.json': { dependencies: { was: '1', stays: '1' }, devDependencies: { came: '1', sneaked: '1' } },
    },
  });
  const verdict = await verdictIn(own);

  assert.deepEqual(states(verdict), {
    'file:src/a.mjs': 'respected',
    'dep:came': 'respected',
    'dep:was': 'off',
    'dep:none': 'missing',
    'dep:went': 'respected',
    'dep:stays': 'missing',
  });
  assert.deepEqual(
    verdict.extra.map(({ key, state }) => [key, state]),
    [['dep:sneaked', 'extra']],
  );
});

test('without a package.json a dependency is unknown, and an asset is read like a file', async (t) => {
  const own = feature(t, {
    impact: {
      deps: faces(['add', 'came']),
      assets: files(['replace', 'img/a.png'], ['new', 'img/b.png']),
    },
    before: { 'img/a.png': 'old' },
    after: { 'img/a.png': 'now' },
  });

  assert.deepEqual(states(await verdictIn(own)), {
    'dep:came': 'unknown',
    'asset:img/a.png': 'respected',
    'asset:img/b.png': 'missing',
  });
});

const story = (id, ...places) => ({ id, steps: places.map((place) => ({ place })) });

const walk = ({ places, edges = [], stories = [] }) => ({
  maps: {
    'web-pc-light': {
      target: 'web-pc',
      scheme: 'light',
      places: places.map((id) => ({ id, name: id, shot: `${id}.png` })),
      edges: edges.map(([from, to, own]) => ({ from, to, uses: [{ story: own }] })),
      stories,
    },
  },
});

const PLACES = {
  files: files(['edit', 'src/home/home.mjs'], ['edit', 'src/home/more.mjs']),
  places: [
    { id: 'home', change: 'edit' },
    { id: 'export', change: 'new' },
    { id: 'help', change: 'remove' },
    { id: 'about', change: 'edit' },
  ],
  ways: [
    { from: 'home', to: 'export', change: 'new' },
    { from: 'export', to: 'home', change: 'new' },
    { from: 'home', to: 'help', change: 'remove' },
  ],
};

const SAVED = {
  '.claude/journeys/capture.json': {
    version: 1,
    commit: 'x',
    at: AT,
    stories: {},
    places: { home: ['src/home/'], help: ['src/help/'], about: ['src/about/'] },
  },
  '.claude/journeys/map.json': walk({
    places: ['home', 'help', 'about'],
    edges: [['home', 'help', 'tour']],
    stories: [story('tour', 'home', 'help')],
  }),
};

const onStory = (verdict) =>
  Object.fromEntries(Object.entries(states(verdict)).filter(([key]) => /^(?:place|way):/u.test(key)));

test('a changed place is read from its files, and a new one waits for the capture of the branch', async (t) => {
  const own = feature(t, {
    impact: PLACES,
    before: { 'src/home/home.mjs': 'old', 'src/home/more.mjs': 'old' },
    after: { 'src/home/home.mjs': 'now' },
    ended: false,
    local: SAVED,
  });
  const running = await verdictIn(own);
  own.write(LANDING, { pr: { n: 9 } });
  const ended = await verdictIn(own);

  assert.deepEqual(running.items['place:home'], { state: 'waiting', why: '1 of 2 files behind it changed' });
  assert.deepEqual([...new Set(Object.values(onStory(running)))], ['waiting']);
  assert.deepEqual(onStory(ended), {
    'place:home': 'respected',
    'place:export': 'unknown',
    'place:help': 'unknown',
    'place:about': 'missing',
    'way:home>export': 'unknown',
    'way:export>home': 'unknown',
    'way:home>help': 'unknown',
  });
});

test('once the branch was walked, its map tells which places and ways came and went', async (t) => {
  const own = feature(t, {
    impact: PLACES,
    before: { 'src/home/home.mjs': 'old', 'src/home/more.mjs': 'old' },
    after: { 'src/home/home.mjs': 'now', 'src/home/more.mjs': 'now' },
    local: {
      ...SAVED,
      [`${CAPTURED}/capture.json`]: { at: AT },
      [`${CAPTURED}/map.json`]: walk({
        places: ['home', 'export'],
        edges: [['home', 'export', 'tour']],
        stories: [story('tour', 'home', 'export')],
      }),
    },
  });
  const verdict = await verdictIn(own);

  assert.deepEqual(onStory(verdict), {
    'place:home': 'respected',
    'place:export': 'respected',
    'place:help': 'respected',
    'place:about': 'missing',
    'way:home>export': 'respected',
    'way:export>home': 'missing',
    'way:home>help': 'respected',
  });
  assert.equal(verdict.items['way:export>home'].why, 'The walk of the branch does not come by it');
});

test('a place gone from half a walk is unknown, and a new place that main has is off', async (t) => {
  const own = feature(t, {
    impact: {
      places: [
        { id: 'help', change: 'remove' },
        { id: 'home', change: 'new' },
      ],
    },
    after: { 'src/a.mjs': 'new' },
    local: {
      ...SAVED,
      [`${CAPTURED}/capture.json`]: { at: AT },
      [`${CAPTURED}/map.json`]: walk({ places: ['home'], stories: [story('other', 'home')] }),
    },
  });
  const { items } = await verdictIn(own);

  assert.deepEqual(items['place:help'], { state: 'unknown', why: 'Not captured again: tour' });
  assert.deepEqual(items['place:home'], { state: 'off', why: 'Agreed as a new place, but it was already there' });
});

test('a new place is unknown while the new walk that shows it was not captured', async (t) => {
  const own = feature(t, {
    impact: { places: [{ id: 'export', change: 'new' }] },
    after: { 'journeys/stories/export.mjs': 'the new walk' },
    local: {
      ...SAVED,
      [`${CAPTURED}/capture.json`]: { at: AT },
      [`${CAPTURED}/map.json`]: walk({ places: ['home'], stories: [story('tour', 'home')] }),
    },
  });

  assert.deepEqual((await verdictIn(own)).items['place:export'], {
    state: 'unknown',
    why: 'The new walk export was not captured',
  });
});

const storiesFile = (...rows) =>
  ['# Stories', '## App', ...rows.map(([name, text]) => `### ${name}\n\n${text}\n`)].join('\n');

test('a story is read from docs/STORIES.md on both sides', async (t) => {
  const own = feature(t, {
    impact: {
      files: files(['new', 'src/a.mjs']),
      story: {
        stories: faces(
          ['new', 'Export a note'],
          ['extend', 'Read a note'],
          ['modify', 'Find a note'],
          ['new', 'Print a note'],
        ),
      },
    },
    before: { 'docs/STORIES.md': storiesFile(['Read a note', 'Old.'], ['Find a note', 'Same.']) },
    after: {
      'src/a.mjs': 'new',
      'docs/STORIES.md': storiesFile(['Read a note', 'Now.'], ['Find a note', 'Same.'], ['Export a note', 'New.']),
    },
  });
  const verdict = await verdictIn(own);

  assert.deepEqual(states(verdict), {
    'file:src/a.mjs': 'respected',
    'story:Export a note': 'respected',
    'story:Read a note': 'respected',
    'story:Find a note': 'missing',
    'story:Print a note': 'missing',
  });
  assert.deepEqual(verdict.extra, []);
});

const shot = (id, checks) => ({ id, theme: 'light', shots: { light: { image: `shots/${id}.png` } }, checks });

test('a screen is off when a UI check fails, respected when it was shot, and missing without a shot', async (t) => {
  const own = feature(t, {
    impact: null,
    before: { [`docs/mockups/p${N}/checks.json`]: { screens: [{ id: 'good' }, { id: 'bad' }, { id: 'none' }] } },
    after: { 'src/a.mjs': 'new' },
    local: {
      [`.claude/swarm/shots/p${N}/8/1/ui-check.json`]: {
        screens: [shot('good', [{ state: 'pass' }]), shot('bad', [{ state: 'fail' }, { state: 'fail' }])],
      },
    },
  });
  const verdict = await verdictIn(own);

  assert.deepEqual(states(verdict), { 'screen:good': 'respected', 'screen:bad': 'off', 'screen:none': 'missing' });
  assert.equal(verdict.items['screen:bad'].why, '2 checks fail');
  assert.equal(verdict.words, '1 of 3 agreed things is missing, and 1 is not as agreed');
});

test('the paths of an app in a subfolder match the ones of its contract', async (t) => {
  const own = feature(t, {
    sub: 'app',
    impact: { files: files(['new', 'src/a.mjs']), interfaces: faces(['add', 'freshOne']) },
    after: { 'src/a.mjs': 'export const freshOne = 1;' },
  });
  const { touched, verdict } = await contractOf(own.root, N);

  assert.deepEqual(touched, ['src/a.mjs']);
  assert.deepEqual([verdict.state, verdict.counts.respected], ['respected', 2]);
});

test('the verdict stays the same after the branch was merged into main', async (t) => {
  const own = feature(t, {
    impact: { files: files(['new', 'src/a.mjs']), interfaces: faces(['add', 'freshOne']) },
    after: { 'src/a.mjs': 'export const freshOne = 1;' },
  });
  own.commit('Other work', { 'src/other.mjs': 'other' });
  own.git('merge', '-q', '--no-ff', '-m', 'Merge it', `parent/${N}`);
  own.commit('Later work', { 'src/later.mjs': 'later' });
  const { state, counts } = await verdictIn(own);

  assert.deepEqual([state, counts.respected, counts.extra], ['respected', 2, 0]);
});

test('the work of main that the branch caught up with is no extra', async (t) => {
  const own = feature(t, { impact: { files: files(['new', 'src/a.mjs']) }, after: { 'src/a.mjs': 'new' } });
  own.commit('Work of main', { 'lib/main.mjs': 'main' });
  own.git('switch', '-q', `parent/${N}`);
  own.git('merge', '-q', '--no-ff', '-m', 'Catch up', 'main');
  own.git('switch', '-q', 'main');

  assert.equal((await verdictIn(own)).state, 'respected');
});

test('an odd contract never throws, and says what it cannot read', async (t) => {
  const own = feature(t, {
    impact: {
      files: [null, { change: 'new' }, { change: 'edit', path: 'src/*.mjs' }, 'text'],
      interfaces: [{ change: 'add' }, { change: 'add', name: '((' }, 4],
      components: [{ name: '***', change: 'new' }],
      deps: 'none',
      places: [{ change: 'new' }],
      ways: [{}],
    },
    after: { 'src/a.mjs': 'new' },
  });
  const { items } = await verdictIn(own);

  assert.deepEqual([...new Set(Object.values(items).map((one) => one.state))], ['unknown']);
  assert.ok(Object.values(items).every(({ why }) => why));
});

const run = (...phases) => ({
  [RUN]: { tickets: Object.fromEntries(phases.map((phase, i) => [8 + i, { phase }])) },
});

test('the feature has ended when its tickets are done or its pull request is open', async (t) => {
  const own = feature(t, {
    impact: { files: [{ path: 'src/b.mjs', change: 'new', tickets: ['a', 'b'] }] },
    after: { 'src/a.mjs': 'new' },
    ended: false,
  });
  const over = async (boards, local = {}) => {
    for (const [file, value] of Object.entries(local)) {
      own.write(file, value);
    }
    return (await verdictIn(own, { boards })).state !== 'running';
  };
  const board = (state, pr = null) => [{ parent: { n: N, pr }, children: [{ n: 8, state }] }];
  const session = { published: { parent: N, created: [{ number: 8 }, { number: 9 }, { number: 10 }] } };

  assert.equal(await over([]), false, 'nothing is known');
  assert.equal(await over(board('OPEN')), false, 'the board has an open ticket');
  assert.equal(await over(board('CLOSED')), true, 'every ticket on the board is closed');
  assert.equal(await over(board('OPEN', { state: 'OPEN' })), true, 'the pull request is open');
  assert.equal(await over([], run('done', 'running')), false, 'a ticket runs');
  assert.equal(await over([], run('done')), false, 'the contract names a second ticket');
  assert.equal(await over([], run('done', 'done')), true, 'the run is done');
  assert.equal(await over([], { '.claude/swarm-plan/x.json': session }), false, 'the plan made a third ticket');
  assert.equal(await over([], { [LANDING]: { step: 'tests', state: 'done' } }), false, 'a catch-up is no review');
  assert.equal(await over([], { [LANDING]: { step: 'ci', state: 'run' } }), true, 'the review has started');
});

test('the branch is read again only when it moved', async (t) => {
  const own = feature(t, { impact: { files: files(['new', 'src/a.mjs']) }, after: { 'src/a.mjs': 'new' } });
  const read = () => {
    const [ownSha, mainSha] = [`parent/${N}`, 'main'].map((ref) => own.git('rev-parse', ref));
    return branchFacts(own.root, N, { ownSha, mainSha, impact: {} });
  };
  const first = await read();
  const again = await read();
  own.git('switch', '-q', `parent/${N}`);
  own.commit('More', { 'src/b.mjs': 'more' });
  const moved = await read();

  assert.equal(again, first);
  assert.deepEqual([first.changes.has('src/b.mjs'), moved.changes.has('src/b.mjs')], [false, true]);
});

test('a thing agreed twice is one item of the verdict, and the worst of the two counts', async (t) => {
  const own = feature(t, {
    impact: { files: files(['edit', 'src/b.mjs'], ['new', 'src/b.mjs'], ['new', 'src/a.mjs'], ['new', 'src/a.mjs']) },
    before: { 'src/b.mjs': 'old' },
    after: { 'src/a.mjs': 'new file', 'src/b.mjs': 'now' },
  });
  const { counts, items } = await verdictIn(own);
  assert.deepEqual(states({ items }), { 'file:src/b.mjs': 'off', 'file:src/a.mjs': 'respected' });
  assert.deepEqual([counts.agreed, counts.respected, counts.off], [2, 1, 1]);
});
