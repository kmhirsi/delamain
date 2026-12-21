import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { RUN_GAP, gapsOf, runsOf, variantGaps } from './webui-journeys-variants.mjs';

const KEYS = ['web-pc-dark', 'web-pc-light', 'web-mobile-dark', 'web-mobile-light'];
const MIN = 60 * 1000;
const T0 = Date.parse('2026-12-19T10:00:00Z');

const story = (id, ats, places = {}) => ({
  id,
  name: `Story ${id}`,
  variants: Object.fromEntries(KEYS.map((key, i) => [key, { at: ats[i], places: places[key] ?? ['home'] }])),
});

void test('runsOf joins captures a few minutes apart and splits a day apart, newest first', () => {
  const runs = runsOf([
    { key: 'a', at: T0 },
    { key: 'b', at: T0 + 3 * MIN },
    { key: 'c', at: T0 - 6 * 24 * 60 * MIN },
  ]);
  assert.equal(runs.length, 2);
  assert.deepEqual(runs[0].variants, ['a', 'b']);
  assert.deepEqual(runs[1].variants, ['c']);
  assert.ok(RUN_GAP > 3 * MIN);
});

void test('a story captured together in every variant has no gap', () => {
  assert.deepEqual(gapsOf([story('home', [T0, T0 + MIN, T0 + 2 * MIN, T0 + 3 * MIN])]), []);
});

void test('a variant captured on another day is a fix, listing the runs', () => {
  const [gap] = gapsOf([story('steer', [T0, T0 - 6 * 24 * 60 * MIN, T0 - 6 * 24 * 60 * MIN, T0 - 6 * 24 * 60 * MIN])]);
  assert.equal(gap.story, 'steer');
  assert.equal(gap.fix, true);
  assert.deepEqual(gap.runs[0].variants, ['web-pc-dark']);
  assert.equal(gap.runs[1].variants.length, 3);
});

void test('a story with no folder in some variants is a fix naming them', () => {
  const [gap] = gapsOf([story('orbit', [T0, null, null, null])]);
  assert.equal(gap.fix, true);
  assert.deepEqual(gap.missing, ['web-pc-light', 'web-mobile-dark', 'web-mobile-light']);
  assert.deepEqual(gap.runs, []);
});

void test('a variant nobody captured is not a gap of each story', () => {
  const present = ['web-pc-dark', 'web-pc-light'];
  assert.deepEqual(gapsOf([story('home', [T0, T0 + MIN, null, null])], present), []);
});

void test('the same date with other places in the two schemes of a target is reported, with no fix', () => {
  const [gap] = gapsOf([
    story('steer', [T0, T0, T0, T0], {
      'web-pc-dark': ['feature', 'orchestrator'],
      'web-pc-light': ['feature', 'orch-chat'],
    }),
  ]);
  assert.equal(gap.fix, false);
  assert.equal(gap.paths.length, 1);
  assert.equal(gap.paths[0].target, 'web-pc');
  assert.equal(gap.paths[0].sequences.length, 2);
});

void test('variantGaps reads the folders of a capture and finds the story that is not in every variant', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'variants-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const folders = { 'web-pc-dark': '', 'web-pc-light': 'variants/web-pc-light' };
  const steps = [{ state: 'walked', place: 'home' }];
  const maps = Object.fromEntries(
    Object.keys(folders).map((key) => [
      key,
      {
        stories: [
          { id: 'home', story: 'Home', steps },
          { id: 'orbit', story: 'Orbit', steps },
        ],
      },
    ]),
  );
  writeFileSync(path.join(dir, 'map.json'), JSON.stringify({ maps }));
  for (const [key, folder] of Object.entries(folders)) {
    for (const id of key === 'web-pc-dark' ? ['home', 'orbit'] : ['home']) {
      mkdirSync(path.join(dir, folder, id), { recursive: true });
      writeFileSync(path.join(dir, folder, id, 'journey.json'), '{}');
    }
  }
  const found = variantGaps(dir);
  assert.deepEqual(found.redo, ['orbit']);
  assert.deepEqual(found.gaps[0].missing, ['web-pc-light']);
  const old = new Date(Date.now() - 6 * 24 * 60 * 60 * 1000);
  utimesSync(path.join(dir, 'variants/web-pc-light/home/journey.json'), old, old);
  assert.deepEqual(variantGaps(dir).redo.toSorted(), ['home', 'orbit']);
  assert.equal(variantGaps(path.join(dir, 'none')), null);
});

const failing = (retried) => {
  const one = story('agents-settings', [T0, T0, T0, T0]);
  for (const key of ['web-pc-dark', 'web-pc-light']) {
    one.variants[key].failed = [{ id: 'agent', why: 'Element is not attached to the DOM' }];
    one.variants[key].retried = retried;
  }
  return one;
};

void test('a step that failed in a capture made without a second try is one to capture again', () => {
  const [gap] = gapsOf([failing(false)]);
  assert.equal(gap.fix, true);
  assert.equal(gap.ask, false);
  assert.deepEqual(gap.failed, [
    {
      step: 'agent',
      why: 'Element is not attached to the DOM',
      variants: ['web-pc-dark', 'web-pc-light'],
      retried: false,
    },
  ]);
});

void test('a step that failed again after the second try needs a change, not another capture', () => {
  const [gap] = gapsOf([failing(true)]);
  assert.equal(gap.fix, false);
  assert.equal(gap.ask, true);
  assert.equal(gap.failed[0].retried, true);
});

void test('other paths are not reported on top of a failed step, and they ask for a change', () => {
  const one = failing(true);
  one.variants['web-pc-light'].places = ['feature'];
  assert.deepEqual(gapsOf([one])[0].paths, []);
  const [gap] = gapsOf([story('steer', [T0, T0, T0, T0], { 'web-pc-dark': ['a'], 'web-pc-light': ['b'] })]);
  assert.equal(gap.ask, true);
  assert.equal(gap.fix, false);
});
