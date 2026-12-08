// The map reader (#253): `Surface:`, `Interface:` and `Contract:` written inside the paragraph of a part, as
// `docs/MAP.md` writes them (SPEC 5.10).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readMap } from './map-reader.mjs';

const MAP = `# Map

## Pages

The page in the browser. Surface: the views (#map, #plan). Interface: \`ui/api.mjs\`, \`ui/stages.mjs\`.

## Server

The server behind the page, wrapped over
two lines. Contract: HTTP routes, \`ui/routes.mjs\`, for Pages.

- **Serve**: Serves the pages. \`ui/routes.mjs\`

## Runner

Runs the tickets. Other parts reach into its files, so it has none. Contract: files on disk, \`core/files.mjs\` (the state, event log and streams), for Server.

## Health

The checks of a repo. Interface: \`core/index.mjs\`.

- **Checks**: Checks the repo. \`core/index.mjs\`, \`core/a.mjs\`
`;

const TRACKED = ['core/a.mjs', 'core/files.mjs', 'core/index.mjs', 'ui/api.mjs', 'ui/routes.mjs', 'ui/stages.mjs'];

const part = (name) => readMap(MAP, TRACKED).parts.find((one) => one.name === name);

test('an Interface: inside the paragraph of a part names its interface files', () => {
  assert.deepEqual(part('Pages').interfaceFiles, ['ui/api.mjs', 'ui/stages.mjs']);
  assert.deepEqual(part('Health').interfaceFiles, ['core/index.mjs']);
  assert.match(part('Pages').surface ?? '', /the views \(#map, #plan\)/u);
});

test('a Contract: inside the paragraph of a part is a contract with its kind, place and part', () => {
  for (const [name, kind, where, user] of [
    ['Server', 'HTTP routes', 'ui/routes.mjs', 'Pages'],
    ['Runner', 'files on disk', 'core/files.mjs', 'Server'],
  ]) {
    const { contracts } = part(name);
    assert.equal(contracts.length, 1, `the contracts of ${name}: ${JSON.stringify(contracts)}`);
    assert.equal(contracts[0].kind, kind);
    assert.ok(contracts[0].where.includes(where), contracts[0].where);
    assert.equal(contracts[0].for, user);
  }
});

test('a part with no Interface: has no interface file, also when its paragraph names a Contract: path', () => {
  assert.deepEqual(part('Server').interfaceFiles, []);
  assert.deepEqual(part('Runner').interfaceFiles, []);
});

test('the sentences before an inline keyword stay the purpose of the part', () => {
  assert.match(part('Pages').purpose, /^The page in the browser\./u);
  assert.match(part('Server').purpose, /^The server behind the page, wrapped over two lines\./u);
  for (const name of ['Pages', 'Server', 'Runner', 'Health']) {
    assert.doesNotMatch(part(name).purpose, /(?:Surface|Interface|Contract):/u, `the purpose of ${name}`);
  }
});

test('a path in a sentence after an inline Interface: is not an interface file', () => {
  const text = `## Health

The checks. Interface: \`core/index.mjs\`. Inside it, \`core/a.mjs\` does the work.
`;
  assert.deepEqual(readMap(text, TRACKED).parts[0].interfaceFiles, ['core/index.mjs']);
});
