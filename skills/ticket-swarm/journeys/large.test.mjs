// The large repo of the benchmark: its size, its imports, its docs and its board.
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { SIZE, largeRepo, largeScene } from './large.mjs';

const SMALL = { parts: 6, areas: 3, files: 8 };
const sources = (repo) => Object.keys(repo).filter((file) => file.startsWith('src/'));

test('the large repo has a file for each part, area and file of its size', () => {
  assert.equal(sources(largeRepo(SMALL)).length, 6 * 3 * 8);
  assert.equal(SIZE.parts * SIZE.areas * SIZE.files, 2520);
});

test('the same size gives the same repo', () => {
  assert.deepEqual(largeRepo(SMALL), largeRepo(SMALL));
});

test('each import of the large repo names a file of the repo and a name that file exports', () => {
  const repo = largeRepo(SMALL);
  for (const file of sources(repo)) {
    for (const [, name, from] of repo[file].matchAll(/^(?:import|export) \{ (\w+) \} from '([^']+)';$/gmu)) {
      const target = path.posix.join(path.posix.dirname(file), from);
      assert.ok(repo[target], `${file} imports ${from}, which is no file`);
      assert.match(repo[target], new RegExp(`export (?:function ${name}\\(|\\{ ${name} \\})`, 'u'));
    }
  }
});

test('the map doc names each part with its interface, and each step of a story names a file', () => {
  const repo = largeRepo(SMALL);
  const interfaces = [...repo['docs/MAP.md'].matchAll(/Interface: `([^`]+)`/gu)].map(([, file]) => file);
  assert.equal(interfaces.length, SMALL.parts);
  for (const file of interfaces) {
    assert.ok(repo[file], `${file} is no file`);
  }
  const steps = [...repo['docs/STORIES.md'].matchAll(/^\d+\. [^`\n]*`([^`\n]+)`/gmu)].map(([, file]) => file);
  assert.ok(steps.length > 0);
  for (const file of steps) {
    assert.ok(repo[file], `${file} is no file`);
  }
});

test('the board of the large scene has features at each moment, with a file for each ticket at work', () => {
  const { data, swarm, fileOf } = largeScene(SMALL, 12);
  assert.equal(data.features.length, 12);
  const statuses = new Set(data.features.map((board) => board.parent.status));
  assert.deepEqual([...statuses].toSorted(), ['Done', 'In progress', 'In review', 'Ready']);
  const working = data.features.flatMap((board) => board.children).filter((child) => child.agents);
  assert.ok(working.length > 0);
  const repo = largeRepo(SMALL);
  for (const child of working) {
    assert.ok(repo[fileOf(child.n)], `#${child.n} changes no file of the repo`);
  }
  const asks = Object.keys(swarm).filter((file) => file.startsWith('ask'));
  assert.equal(asks.length, working.length);
  const numbers = data.features.flatMap((board) => [board.parent.n].concat(board.children.map((child) => child.n)));
  assert.equal(new Set(numbers).size, numbers.length, 'each ticket has its own number');
});
