import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { closeBrowser, launchBrowser } from '../fixtures/browser.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STORIES = ['answer', 'question', 'deny', 'allow-tray', 'codebase', 'lanes'];
const THEMES = ['dark', 'light'];

export function gapsOf(journey) {
  const story = journey?.id ?? journey?.story ?? '?';
  const gaps = [];
  for (const step of journey?.steps ?? []) {
    if (step.failed) {
      gaps.push({ story, step: step.id, kind: 'failed', why: String(step.failed) });
    } else if (step.diverged) {
      gaps.push({ story, step: step.id, kind: 'diverged', why: step.diverged.why ?? JSON.stringify(step.diverged) });
    } else if (step.unreached) {
      gaps.push({
        story,
        step: step.id,
        kind: 'unreached',
        why: step.behind ? `not reached after step ${step.behind}` : 'not reached',
      });
    }
  }
  return gaps;
}

test('gapsOf names each kind of gap with its reason', () => {
  const journey = {
    id: 'demo',
    steps: [
      { id: 'a', shot: 'a.png' },
      { id: 'b', failed: 'timeout' },
      { id: 'c', diverged: { why: '.x is hidden' } },
      { id: 'd', unreached: true, behind: 'c' },
      { id: 'e', none: 'no tray on a phone' },
    ],
  };
  assert.deepEqual(
    gapsOf(journey).map(({ story, step, kind }) => [story, step, kind]),
    [
      ['demo', 'b', 'failed'],
      ['demo', 'c', 'diverged'],
      ['demo', 'd', 'unreached'],
    ],
  );
  const [failed, diverged, unreached] = gapsOf(journey);
  assert.match(failed.why, /timeout/);
  assert.match(diverged.why, /\.x is hidden/);
  assert.match(unreached.why, /c/);
});

test('gapsOf finds nothing on a step with none and on a clean walk', () => {
  assert.deepEqual(gapsOf({ id: 'demo', steps: [{ id: 'e', none: 'why' }] }), []);
  assert.deepEqual(
    gapsOf({
      id: 'demo',
      steps: [
        { id: 'a', shot: 'a.png' },
        { id: 'b', shot: 'b.png' },
      ],
    }),
    [],
  );
  assert.deepEqual(gapsOf({ id: 'demo', steps: [] }), []);
});

const HAS_PLAYWRIGHT = (() => {
  try {
    createRequire(import.meta.url).resolve('playwright-core');
    return true;
  } catch {
    return false;
  }
})();

async function skipReason() {
  if (!HAS_PLAYWRIGHT) {
    return 'playwright-core not installed';
  }
  let chrome = null;
  try {
    chrome = await launchBrowser();
    return false;
  } catch (error) {
    return `no browser can start: ${error.message.split('\n')[0]}`;
  } finally {
    await closeBrowser(chrome);
  }
}

test(
  'the six stories walk to their end on Mobile web, in dark and light',
  { timeout: 600e3, skip: await skipReason() },
  async (t) => {
    const out = mkdtempSync(path.join(tmpdir(), 'phone-walk-'));
    t.after(() => rmSync(out, { recursive: true, force: true }));
    const here = path.join(HERE, '..', '..', '..', '.claude', 'journeys');
    const before = existsSync(here);
    const run = spawnSync(
      process.execPath,
      [path.join(HERE, 'capture.mjs'), ...STORIES, '--target', 'web-mobile', '--out', out],
      { encoding: 'utf8', windowsHide: true, timeout: 580e3 },
    );
    assert.equal(
      run.status,
      0,
      `capture ended with ${run.status}: ${run.stderr.slice(-1500)}\nits output ended:\n${run.stdout.slice(-3500)}`,
    );

    const stories = Object.fromEntries(
      await Promise.all(
        STORIES.map(async (name) => [
          name,
          (await import(pathToFileURL(path.join(HERE, 'stories', `${name}.mjs`)).href)).default,
        ]),
      ),
    );
    const problems = [];
    for (const theme of THEMES) {
      for (const name of STORIES) {
        const where = `${theme} / ${name}`;
        const file = path.join(out, 'variants', `web-mobile-${theme}`, name, 'journey.json');
        if (!existsSync(file)) {
          problems.push(`${where}: no journey.json`);
          continue;
        }
        const journey = JSON.parse(readFileSync(file, 'utf8'));
        const story = stories[name];
        if ((journey.steps?.length ?? 0) < story.steps.length) {
          problems.push(`${where}: ${journey.steps?.length ?? 0} steps, the story has ${story.steps.length}`);
        }
        for (const gap of gapsOf({ ...journey, id: name })) {
          problems.push(`${theme} / ${gap.story} / step ${gap.step}: ${gap.kind}, ${gap.why}`);
        }
      }
    }
    assert.deepEqual(problems, [], `gaps on Mobile web:\n${problems.join('\n')}`);
    assert.equal(existsSync(here), before, 'the walk wrote nothing in .claude/journeys');
  },
);
