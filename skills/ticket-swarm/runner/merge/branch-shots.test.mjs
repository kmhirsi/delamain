import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { captureBranch, dropShots, shotsDir } from './branch-shots.mjs';

const V2 = 'skills/ticket-swarm/webui/v2/';
const HEAD = 'f00dfeed1234';
const story = (places) => ({ commit: 'c1', at: '2026-12-01T10:00:00.000Z', places });
const STAMP = {
  version: 1,
  commit: 'c1',
  at: '2026-12-01T10:00:00.000Z',
  places: { map: [`${V2}views/map/`], plan: [`${V2}views/plan/`] },
  stories: { plan: story(['map', 'plan']), read: story(['map']) },
};

function setup(t, { files = [`${V2}views/plan/plan.mjs`], cfg = {}, ...over } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'branch-shots-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, '.claude', 'journeys'), { recursive: true });
  writeFileSync(path.join(root, '.claude', 'journeys', 'map.json'), '{}');
  const walks = [];
  const seen = [];
  const deps = {
    git: (_root, ...args) => (args[0] === 'log' ? `\u0001${HEAD}\n\n${files.join('\n')}\n` : `${HEAD}\n`),
    readStamp: () => STAMP,
    branchStamp: () => null,
    walk: async ({ stories }) => {
      walks.push(stories);
      return 0;
    },
    ...over,
  };
  const run = () =>
    captureBranch(
      { cfg: { root, swarm: {}, ...cfg }, parent: 7, head: HEAD },
      { seen: (s) => seen.push(s.state) },
      deps,
    );
  return { root, walks, seen, run };
}

test('only the stories that the branch changed are walked, and the landing sees both ends', async (t) => {
  const { walks, seen, run } = setup(t);

  assert.deepEqual(await run(), { shots: 'done' });
  assert.deepEqual(walks, [['plan']]);
  assert.deepEqual(seen, ['run', 'done']);
});

test('a branch that changed no story walks none and says nothing', async (t) => {
  const { walks, seen, run } = setup(t, { files: ['README.md'] });

  assert.deepEqual(await run(), { shots: 'none' });
  assert.deepEqual([walks, seen], [[], []]);
});

test('screens that were walked on this head are kept', async (t) => {
  const own = { ...STAMP, stories: { plan: { ...story(['map', 'plan']), commit: HEAD } } };
  const git = (_root, ...args) => {
    if (args[0] !== 'log') {
      return `${HEAD}\n`;
    }
    return args.some((arg) => String(arg).startsWith(HEAD)) ? '' : `\u0001${HEAD}\n\n${V2}views/plan/plan.mjs\n`;
  };
  const { walks, seen, run } = setup(t, { branchStamp: () => own, git });

  assert.deepEqual(await run(), { shots: 'done' });
  assert.deepEqual([walks, seen], [[], ['done']]);
});

test('a walk that fails or cannot start does not stop the landing', async (t) => {
  const failed = setup(t, { walk: async () => 1 });
  const broken = setup(t, {
    readStamp: () => {
      throw new Error('no stamp');
    },
  });

  assert.deepEqual(await failed.run(), { shots: 'failed' });
  assert.deepEqual(failed.seen, ['run', 'failed']);
  assert.deepEqual(await broken.run(), { shots: 'failed' });
});

test('a repo that switched the re-capture off has no screens of a branch', async (t) => {
  const { walks, run } = setup(t, { cfg: { swarm: { recapture: false } } });

  assert.deepEqual(await run(), { shots: 'off' });
  assert.deepEqual(walks, []);
});

test('the screens of one feature are dropped without those of another', (t) => {
  const { root } = setup(t);
  for (const n of [7, 8]) {
    mkdirSync(shotsDir(root, n), { recursive: true });
  }
  dropShots(root, 7);
  dropShots(root, 7);

  assert.deepEqual([existsSync(shotsDir(root, 7)), existsSync(shotsDir(root, 8))], [false, true]);
});
