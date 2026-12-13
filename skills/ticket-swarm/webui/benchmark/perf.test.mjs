import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { mergePerf, PERF_FILE, perfOf, savePerf } from './perf.mjs';

const row = (control, kind, more = {}) => ({
  control,
  zone: 'view',
  via: null,
  kind,
  firstMs: null,
  requests: [],
  ...more,
});

const REPORT = {
  scene: 'large',
  at: '2026-12-12T10:00:00.000Z',
  cpu: 1,
  cold: [
    { view: 'map', ready: 135 },
    { view: 'inbox', timedOut: true },
  ],
  clicks: [
    {
      hash: 'feature/250',
      rows: [
        row('button|Pause now', 'no change (request only)', {
          via: 'summary|Pause|0',
          requests: ['POST /action 504ms'],
        }),
        row('button|Start orchestrator', 'WAITS FOR POST', { zone: 'inspector', firstMs: 505 }),
        row('button|Tickets', 'instant', { firstMs: 12 }),
      ],
    },
    {
      hash: 'feature/280',
      rows: [row('select|softhard', 'very slow', { firstMs: 474 }), row('button|Gone', 'not reached')],
    },
  ],
  frames: {
    rows: [{ gesture: 'drag, zoomed in', scale: '370%', paintMs: 58.7, p95: 68.8, over33: 41, frames: 211, max: 93 }],
  },
};

test('perfOf keeps when a view was ready, the presses that did not answer at once, and the frames', () => {
  const perf = perfOf(REPORT, 500);
  assert.deepEqual(perf.views, { map: { readyMs: 135 }, feature: { pressed: 4, instant: 1, unreached: 1 } });
  assert.deepEqual(
    perf.problems.map((p) => [p.view, p.zone, p.label, p.via, p.state, p.ms, p.request]),
    [
      ['feature', 'view', 'Pause now', 'Pause', 'silent', null, 'POST /action 504ms'],
      ['feature', 'inspector', 'Start orchestrator', null, 'waits', 505, null],
      ['feature', 'view', 'softhard', null, 'slow', 474, null],
    ],
  );
  assert.deepEqual(perf.frames, [
    { gesture: 'drag, zoomed in', scale: '370%', paintMs: 58.7, p95: 68.8, over33: 41, frames: 211 },
  ]);
  assert.equal(perf.postMs, 500);
});

test('perfOf keeps the time of every press that was reached', () => {
  const perf = perfOf(REPORT, 500);
  assert.deepEqual(
    perf.presses.map((p) => [p.view, p.label, p.ms, p.state]),
    [
      ['feature', 'Pause now', null, 'silent'],
      ['feature', 'Start orchestrator', 505, 'waits'],
      ['feature', 'Tickets', 12, 'ok'],
      ['feature', 'softhard', 474, 'slow'],
    ],
  );
});

test('a run that skipped a phase keeps what the run before measured of it', () => {
  const before = perfOf(REPORT, 500);
  const next = perfOf({ scene: 'large', at: 'later', cold: [{ view: 'map', ready: 90 }] });
  const merged = mergePerf(before, next);
  assert.equal(merged.at, 'later');
  assert.equal(merged.views.map.readyMs, 90);
  assert.equal(merged.views.feature.pressed, 4);
  assert.equal(merged.problems.length, 3);
  assert.equal(merged.frames.length, 1);
});

test('savePerf keeps each scene beside the others in the file of the repo', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'perf-'));
  try {
    savePerf(root, perfOf(REPORT));
    savePerf(root, perfOf({ ...REPORT, scene: 'demo' }));
    const all = JSON.parse(readFileSync(path.join(root, PERF_FILE), 'utf8'));
    assert.deepEqual(Object.keys(all.loads), ['large', 'demo']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
