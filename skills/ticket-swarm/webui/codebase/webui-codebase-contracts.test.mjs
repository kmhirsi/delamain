import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readMap } from '../../health/index.mjs';
import { newContracts, withContracts } from './webui-codebase-contracts.mjs';

const MAP = `# Map

## Screens

What the player sees.
Surface: the game page

- **Board**: The board. \`ui/board.mjs\`

## Worker

Computes in the background.
- **Loop**: The loop. \`worker/loop.mjs\`
`;

const link = (over) => ({ part: 'Worker', kind: 'messages', where: 'worker/loop.mjs', for: 'Screens', ...over });
const isFile = (file) => ['worker/loop.mjs', 'ui/board.mjs'].includes(file);

test('only a real link between two parts of the map is kept, once', () => {
  const given = [
    link(),
    link(),
    link({ where: 'worker/gone.mjs' }),
    link({ part: 'Nowhere' }),
    link({ for: 'Worker' }),
    link({ kind: 'magic' }),
    null,
  ];
  assert.deepEqual(newContracts(MAP, given, isFile), [link()]);
  assert.deepEqual(newContracts(MAP, undefined, isFile), []);
  assert.deepEqual(newContracts(null, [link()], isFile), []);
});

test('a contract goes under the part that offers it, and is read back from there', () => {
  const both = [link(), link({ part: 'Screens', where: 'ui/board.mjs', for: 'Worker' })];
  const map = withContracts(MAP, both);
  const [screens, worker] = readMap(map, ['ui/board.mjs', 'worker/loop.mjs']).parts;
  assert.deepEqual(worker.contracts, [{ kind: 'messages', where: 'worker/loop.mjs', for: 'Screens' }]);
  assert.deepEqual(screens.contracts, [{ kind: 'messages', where: 'ui/board.mjs', for: 'Worker' }]);
  assert.equal(screens.purpose, 'What the player sees.');
  assert.deepEqual(screens.areas[0].files, ['ui/board.mjs']);
  assert.deepEqual(newContracts(map, both, isFile), []);
  assert.equal(withContracts(MAP.replaceAll('\n', '\r\n'), [link()]).split('\r\n').length, MAP.split('\n').length + 1);
});
