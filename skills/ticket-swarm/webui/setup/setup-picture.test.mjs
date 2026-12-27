import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { removeLater } from '../../fixtures/remove-later.mjs';
import { keptDrafts } from '../codebase/webui-codebase-kept.mjs';
import { keepPicture, pictureOf } from './setup-picture.mjs';

const today = async () => 'today';

void test('the picture of a draft is drawn once, again when the draft changes, and after a failure', async (t) => {
  const root = path.resolve(mkdtempSync(path.join(tmpdir(), 'setup-picture-')));
  t.after(() => removeLater(root));
  const key = `${root}\nfirst`;
  const drafts = keptDrafts('map');
  const asked = [];
  const draw = async (_, { after }) => {
    asked.push(after);
    assert.notEqual(after, 'broken');
    return `picture of ${after}`;
  };
  assert.equal(await pictureOf(root, { draw, today }), 'today');
  drafts.set(key, { before: null, after: 'one' });
  assert.deepEqual(await Promise.all([pictureOf(root, { draw }), pictureOf(root, { draw })]), [
    'picture of one',
    'picture of one',
  ]);
  assert.deepEqual(asked, ['one']);
  drafts.set(key, { before: null, after: 'two' });
  keepPicture(root, 'two', 'drawn by the run');
  assert.equal(await pictureOf(root, { draw }), 'drawn by the run');
  drafts.set(key, { before: null, after: 'broken' });
  await assert.rejects(pictureOf(root, { draw }));
  await assert.rejects(pictureOf(root, { draw }));
  assert.deepEqual(asked, ['one', 'broken', 'broken']);
});
