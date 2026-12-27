import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { MAP, STORIES, makeArchitectureRepo } from '../../fixtures/architecture-harness.mjs';
import { THREAT_DOC } from '../../health/architecture-record.mjs';
import { draftOf, partChanges, storyChanges } from './webui-codebase-draft.mjs';

for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_')) {
    Reflect.deleteProperty(process.env, name);
  }
}

const REVISED_STORIES = STORIES.replace('The score shows.', 'The score is shown.')
  .replace(
    '2. The save is written. `saves/store.mjs`',
    '2. The save is written. `saves/store.mjs`\n3. The list shows it.',
  )
  .replace(/### Share a save[\s\S]*/u, '### Export a save\n\nThe player exports a save.\n');

const REVISED_MAP = MAP.replace(
  '- **Export command**: Writes a save as a file.',
  '- **Export command**: Writes a save as a JSON file.',
).replace(/## Rendering[\s\S]*?(?=\n## |$)/u, '## Tools\n\nScripts.\n\n- **Stray**: A script. `tools/stray.mjs`\n');

const TRACKED = ['webui/play.mjs', 'webui/hud.mjs', 'cli/export.mjs', 'saves/index.mjs', 'tools/stray.mjs'];

void test('a story draft marks each story and step new, changed or the same, and lists the removed', () => {
  const { stories, removed } = storyChanges(STORIES, REVISED_STORIES);
  assert.deepEqual(stories['play-a-level'], { mark: 'changed', steps: ['same', 'same', 'changed'], dropped: 0 });
  assert.deepEqual(stories['save-a-game'], { mark: 'changed', steps: ['same', 'same', 'new'], dropped: 0 });
  assert.deepEqual(stories['export-a-save'], { mark: 'new', steps: [], dropped: 0 });
  assert.deepEqual(removed, [
    {
      id: 'share-a-save',
      name: 'Share a save',
      surface: 'In the Web UI',
      text: 'The player sends a save to a friend.',
      steps: 0,
    },
  ]);
});

void test('a first story draft marks every story new, and a story that loses steps counts them', () => {
  const first = storyChanges(null, STORIES);
  assert.deepEqual(
    Object.values(first.stories).map((story) => story.mark),
    ['new', 'new', 'new'],
  );
  assert.deepEqual(first.removed, []);
  const shorter = storyChanges(STORIES, STORIES.replace('2. The save is written. `saves/store.mjs`\n', ''));
  assert.deepEqual(shorter.stories['save-a-game'], { mark: 'changed', steps: ['same'], dropped: 1 });
  assert.equal(storyChanges(STORIES, STORIES).stories['play-a-level'].mark, 'same');
});

void test('a map draft marks each part and area new, changed or the same, and lists the removed parts', () => {
  const { parts, areas, removed } = partChanges(MAP, REVISED_MAP, TRACKED);
  assert.equal(parts['Web UI'], 'same');
  assert.equal(parts['Command line'], 'changed');
  assert.equal(parts.Tools, 'new');
  assert.equal(areas['Command line\nExport command'], 'changed');
  assert.equal(areas['Web UI\nPlay screen'], 'same');
  assert.equal(areas['Tools\nStray'], 'new');
  assert.deepEqual(removed, [{ name: 'Rendering', purpose: 'Draws the level on the canvas.' }]);
});

void test('a part that keeps its areas under a new name is renamed, not new and removed', () => {
  const renamed = MAP.replace('## Rendering', '## Canvas');
  const { parts, areas, removed, renamed: names } = partChanges(MAP, renamed, TRACKED);
  assert.equal(parts.Canvas, 'renamed');
  assert.deepEqual(names, { Canvas: 'Rendering' });
  assert.deepEqual(removed, []);
  assert.deepEqual([...new Set(Object.values(areas))], ['same']);
  assert.deepEqual(partChanges(MAP, REVISED_MAP, TRACKED).renamed, {});
});

void test('the draft is the snapshot of the repo with the drafted doc, and the repo is not changed', async (t) => {
  const repo = makeArchitectureRepo();
  t.after(() => repo.cleanup());
  const answer = await draftOf(repo.root, { file: 'docs/STORIES.md', before: STORIES, after: REVISED_STORIES });
  const names = new Set(answer.stories.map((story) => story.name));
  assert.ok(names.has('Export a save'));
  assert.ok(!names.has('Share a save'));
  assert.equal(answer.changes.file, 'docs/STORIES.md');
  assert.equal(answer.changes.stories['export-a-save'].mark, 'new');
  assert.ok(answer.lenses);
  assert.equal(execFileSync('git', ['status', '--porcelain'], { cwd: repo.root, encoding: 'utf8' }), '');
});

void test('a map draft shows the drafted parts, even before the map doc is committed', async (t) => {
  const repo = makeArchitectureRepo({ map: false });
  t.after(() => repo.cleanup());
  const answer = await draftOf(repo.root, { file: 'docs/MAP.md', before: null, after: MAP });
  assert.ok(answer.parts.some((part) => part.name === 'Web UI'));
  assert.equal(answer.changes.parts['Web UI'], 'new');
  assert.deepEqual(answer.changes.removed, []);
});

void test('a draft of the threat model is read against the files on disk, and marks what is new', async (t) => {
  const repo = makeArchitectureRepo();
  t.after(() => repo.cleanup());
  const one = {
    id: 'steal',
    title: 'A page reads a save',
    from: 'site',
    to: 'saves',
    state: 'open',
    in: [{ file: 'webui/play.mjs', line: 1 }],
    why: 'Nothing checks who asks.',
  };
  const model = {
    confirmed: null,
    actors: [{ id: 'site', name: 'A website' }],
    assets: [{ id: 'saves', name: 'Your saves' }],
    threats: [one],
  };
  const answer = await draftOf(repo.root, { file: THREAT_DOC, before: null, after: JSON.stringify(model) });
  assert.equal(answer.threatModel.state, 'draft');
  assert.deepEqual(answer.threatModel.problems, []);
  assert.deepEqual(answer.changes.threats, { steal: 'new' });
  assert.ok(answer.parts.some((part) => part.name === 'Web UI'));
  assert.equal(existsSync(join(repo.root, THREAT_DOC)), false);
});

void test('an area that keeps its words and files under a new name is renamed, not new', () => {
  const after = MAP.replace('- **Export command**:', '- **Export**:');
  const { parts, areas, renamedAreas } = partChanges(MAP, after, TRACKED);
  assert.equal(parts['Command line'], 'changed');
  assert.equal(areas['Command line\nExport'], 'renamed');
  assert.deepEqual(renamedAreas, { 'Command line\nExport': 'Export command' });
  const rewritten = MAP.replace(
    '- **Export command**: Writes a save as a file.',
    '- **Export**: Writes a save as JSON.',
  );
  const other = partChanges(MAP, rewritten, TRACKED);
  assert.equal(other.areas['Command line\nExport'], 'new');
  assert.deepEqual(other.renamedAreas, {});
});
