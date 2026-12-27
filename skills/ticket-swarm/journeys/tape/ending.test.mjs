import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { endingOf, modelAt, respected, withEnding } from './ending.mjs';
import { drawingFor } from './frames.mjs';
import { bodyOf, decodeTape } from './pack.mjs';
import { startTape } from './play.mjs';

const RUN = path.join(import.meta.dirname, 'samples', 'remote-run.tape');
const STAGED = JSON.parse(readFileSync(path.join(endingOf(RUN), 'ending.json'), 'utf8'));
const NOW = Date.parse('2026-01-02T03:04:05.000Z');
const PR = { n: 9, url: 'https://github.com/example/notes/pull/9' };

const model = {
  features: [
    {
      n: 7,
      title: 'Dark theme',
      done: 1,
      total: 2,
      costUsd: 3,
      tickets: [
        { n: 8, state: 'done', round: 2 },
        { n: 10, state: 'running', round: 1, step: 'gates' },
      ],
    },
  ],
  shipped: [{ n: 1 }],
  inbox: [{ id: 'flaky' }],
  hive: { agents: [{ ticket: 10 }] },
  status: { live: 1 },
  webui: { orchestrators: [{ parent: 7 }] },
  runs: [{ key: 'p7' }],
  run: { live: true },
};
const staged = { feature: 7, pr: PR, head: 'abc', checks: ['linux', 'mac'] };

test('a landing has every ticket done, no agent left, and the checks that passed by then', () => {
  const landing = { step: 'ci', state: 'run', minutes: 5, passed: 1 };
  const { features, inbox, hive, run } = modelAt(model, staged, { landing }, NOW);
  const [feature] = features;
  assert.deepEqual([feature.done, feature.total], [2, 2]);
  assert.ok(feature.tickets.every(({ state, step }) => state === 'done' && step === null));
  assert.deepEqual(
    feature.landing.checks.map(({ bucket }) => bucket),
    ['pass', 'pending'],
  );
  assert.equal(feature.landing.since, '2026-01-02T02:59:05.000Z');
  assert.deepEqual([hive.agents, run, inbox], [[], null, model.inbox]);
});

test('a complete review waits in the inbox, and a merge moves the feature to Shipped', () => {
  const landing = { step: 'ready', state: 'done', minutes: 1, passed: 2 };
  const ready = modelAt(model, staged, { landing }, NOW);
  assert.deepEqual([ready.inbox[0].kind, ready.inbox[0].key], ['pr', 'p7']);
  const merged = modelAt(model, staged, { merged: true }, NOW);
  assert.deepEqual(merged.features, []);
  const [{ n, total, rounds, pr }] = merged.shipped;
  assert.deepEqual({ n, total, rounds, state: pr.state }, { n: 7, total: 2, rounds: 3, state: 'MERGED' });
});

test('the contract of the ending has everything that was agreed, and the pictures of what was built', () => {
  const contract = {
    screens: [{ id: 'home' }, { id: 'mark' }],
    verdict: { state: 'running', counts: { agreed: 2, respected: 1, waiting: 1 }, items: { a: {}, b: {} }, extra: [1] },
  };
  const { screens, verdict } = respected(contract, { home: '/home.png' });
  assert.deepEqual(
    screens.map(({ built }) => built),
    ['/home.png', null],
  );
  assert.deepEqual(verdict.counts, { agreed: 2, respected: 2, waiting: 0 });
  assert.deepEqual(verdict.extra, []);
});

test('the staged demo proves only things that the contract names, and shows only files that are there', () => {
  const tape = decodeTape(readFileSync(RUN));
  const played = withEnding({ ...tape, body: (hash) => bodyOf(tape.bodies[hash]) }, endingOf(RUN));
  const agreed = Object.keys(tape.run.contract.verdict.items);
  const proved = STAGED.scenarios.flatMap(({ proves = [] }) => proves);
  assert.deepEqual(
    proved.filter((key) => !agreed.includes(key)),
    [],
  );
  const last = played.scenes.at(-1);
  const shown = STAGED.scenarios.flatMap(({ before, after }) => [...before.files, ...after.files]);
  for (const file of [...shown.map((name) => `/proof/p482/pr-1/${name}`), ...Object.values(STAGED.screens)]) {
    assert.ok(played.body(last.answers[file].body).length > 0, file);
  }
});

test('the ending is in the demo only, and the demo says that it is staged', async (t) => {
  const [recorded, demo] = await Promise.all([startTape(RUN), startTape(RUN, { demo: true })]);
  t.after(() => Promise.all([recorded.close(), demo.close()]));
  assert.equal(recorded.scenes.at(-1), STAGED.after);
  assert.equal(demo.scenes.at(-1), 'merged');
  assert.match(STAGED.chapters[0].says, /^Staged from here/u);
  assert.equal(endingOf('other.tape'), null);
});

const drawn = (name, screen, v) => [`/plan/${name}?id=1&screen=${screen}&v=${v}`, `${name} ${screen} ${v}`];

test('a drawing of the contract is the newest one that the plan drew', () => {
  const scenes = [
    {
      answers: Object.fromEntries([
        drawn('mockup.png', 'home', 2),
        drawn('mockup.png', 'home', 1),
        drawn('mockup', 'home', 1),
      ]),
    },
  ];
  assert.equal(drawingFor(scenes, '/contract/file?parent=7&name=home.png'), 'mockup.png home 2');
  assert.equal(drawingFor(scenes, '/contract/file?parent=7&name=home.html'), 'mockup home 1');
  assert.equal(drawingFor(scenes, '/contract/file?parent=7&name=other.png'), null);
  assert.equal(drawingFor(scenes, '/plan?id=1'), null);
});
