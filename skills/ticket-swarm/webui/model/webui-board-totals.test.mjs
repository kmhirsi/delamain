// The Insights totals of rounds and cost over the fake board stay the same across an archive.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { historyPath } from '../../../update-gh-board/board.mjs';
import { T0, archiveOf, boardRoot, fakeGh } from '../../fixtures/fake-board.mjs';
import { boardTotals, readFeatures } from './webui-github.mjs';

const dir = mkdtempSync(path.join(tmpdir(), 'board-totals-'));
after(() => rmSync(dir, { recursive: true, force: true }));

/** The rounds and cost totals the Insights view reads of the repo `root` over the fake board. */
async function insightsTotals(root, fake) {
  const output = async (_file, args) => (args[0] === 'pr' ? '[]' : fake.exec(args));
  const boards = await readFeatures(root, { output, git: async () => '', base: 'main', now: () => T0 });
  return boardTotals(boards);
}

void test('Insights shows the same rounds and cost totals before and after an archive', async () => {
  const before = await insightsTotals(boardRoot(dir), fakeGh());
  assert.ok(before.rounds > 0 && before.cost > 0, 'the fake board has rounds and cost');

  const root = boardRoot(dir);
  const fake = fakeGh();
  archiveOf(fake, historyPath(root));
  assert.ok(!fake.board.has(301) && !fake.board.has(302), 'the archive moved the finished children');
  const afterArchive = await insightsTotals(root, fake);
  assert.deepEqual(afterArchive, before);
});
