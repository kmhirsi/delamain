import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findPlace } from './app-places.mjs';
import { runApp } from './app-tools.mjs';

const HOST = 'src/terminal/host.mjs';
const record = {
  parts: [{ name: 'Server', areas: [{ name: 'Terminal' }], lines: 90, state: 'Healthy' }],
  areas: [{ name: 'Terminal', part: 'Server', files: [HOST, 'src/terminal/index.mjs'], lines: 90 }],
  files: [
    { path: HOST, lines: 80, part: 'Server', area: 'Terminal' },
    { path: 'src/terminal/index.mjs', lines: 10, part: 'Server', area: 'Terminal' },
    { path: 'src/page/index.mjs', lines: 10, part: 'Page', area: null },
  ],
  uses: [{ user: 'Page', part: 'Server' }],
  links: [
    { file: 'src/terminal/index.mjs', target: HOST },
    { file: 'src/terminal/host.test.mjs', target: HOST },
    { file: 'docs/MAP.md', target: HOST },
  ],
  findings: [
    {
      id: 'scatter:Terminal',
      lens: 'quality',
      severity: 'warning',
      title: 'Scattered',
      measure: '3 folders',
      place: 'Server/Terminal',
      text: 'Its files sit in 3 folders.',
    },
    {
      id: 'spread:Server/Terminal',
      lens: 'structure',
      severity: 'warning',
      title: 'Spread',
      measure: '2 folders',
      files: [HOST],
      text: '',
    },
    { id: 'hint', lens: 'structure', severity: 'info', title: 'A hint', measure: '', files: [HOST], text: '' },
  ],
  stories: [
    { id: 'open-it', name: 'Open a terminal', text: 'The owner opens it.', steps: [{ text: 'Press it.', file: HOST }] },
  ],
};
const root = import.meta.dirname;
const find = (view, about) => findPlace({ root, record }, { view, about });

test('a file by its short name: who uses it, what is found, and its exact address', () => {
  const { ok, place, text } = find('codebase', 'host.mjs');
  assert.equal(ok, true);
  assert.equal(place.hash, `#codebase/Server/Terminal?file=${HOST}`);
  assert.deepEqual(place.trail, ['Architecture', 'Server', 'Terminal']);
  assert.match(text, /Used by: src\/terminal\/index\.mjs, and 1 test\./u);
  assert.match(text, /Findings: none\.\nIts area Terminal has 2 findings: Scattered, Spread\./u);
  assert.doesNotMatch(text, /MAP\.md|A hint/u);
});

test('a name that two files have asks for the whole path', () => {
  assert.match(find('codebase', 'index.mjs').text, /2 files have that name: .*Ask again with the whole path/u);
  assert.equal(find('codebase', './src/page/index.mjs').place.file, 'src/page/index.mjs');
});

test('an area, a part, a finding and a story each have a place', () => {
  assert.equal(find('codebase', 'terminal').place.hash, '#codebase/Server/Terminal');
  assert.match(find('codebase', 'Server').text, /Used by: Page/u);
  assert.equal(find('codebase', '[scatter:Terminal]').place.hash, '#codebase/Server/Terminal?lens=quality');
  assert.equal(find('codebase', 'spread:Server/Terminal').place.hash, '#codebase/Server/Terminal');
  assert.match(find('codebase', 'terminal').text, /Findings \(2\)/u);
  assert.equal(find('design', 'open a terminal').place.hash, '#design/open-it');
  assert.equal(find('ui', 'Colour').place.hash, '#ui/colour');
});

test('what is not there says so, and names what is near it', () => {
  assert.match(find('codebase', 'app-places.mjs').text, /is in the repo and not on the map/u);
  assert.match(find('codebase', 'hos').text, /Near it: src\/terminal\/host\.mjs/u);
  assert.match(find('codebase', '../../../package.json').text, /has nothing named/u);
  assert.match(find('git', 'x').text, /Give "view"/u);
  assert.match(find('codebase', ' ').text, /Give "about"/u);
  assert.match(findPlace({ root, record: null }, { view: 'codebase', about: 'x' }).text, /no record of this repo yet/u);
});

test('go says whether the page moves or a card waits', async () => {
  const go = (asked) => runApp('go', { view: 'codebase', about: 'host.mjs', asked }, root, () => record);
  assert.match((await go(true)).text, /^The page opens host\.mjs/u);
  assert.match((await go(false)).text, /^The owner gets a card/u);
  assert.match((await go('true')).text, /^The owner gets a card/u);
  assert.equal((await runApp('go', { view: 'codebase', about: 'zzz' }, root, () => record)).isError, true);
});
