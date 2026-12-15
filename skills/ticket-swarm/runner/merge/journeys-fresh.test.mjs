import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { freshnessOf, readStamp } from './journeys-fresh.mjs';

const V2 = 'skills/ticket-swarm/webui/v2/';
const stamp = {
  version: 1,
  commit: 'c2',
  at: '2026-12-01T10:00:00.000Z',
  places: { map: [`${V2}views/map/`], plan: [`${V2}views/plan/`], command: [`${V2}shell/`] },
  stories: {
    'plan-a-feature': { commit: 'c2', at: '2026-12-01T10:00:00.000Z', places: ['map', 'plan'] },
    'run-a-command': { commit: 'c1', at: '2026-11-30T10:00:00.000Z', places: ['command', 'map'] },
  },
};

/** A log entry as `git log --format=%x01%H%x02%s --name-only` prints it, with the subject `Commit <sha>`. */
const entry = (sha, ...files) => `\u0001${sha}\u0002Commit ${sha}\n\n${files.join('\n')}\n`;

/** A git that knows HEAD and the logs from each commit to it; anything else throws, as git does. */
function fakeGit(logs, calls = []) {
  return (...args) => {
    calls.push(args.join(' '));
    if (args[0] === 'rev-parse') return 'h9\n';
    const range = args.at(-1);
    if (args[0] === 'log' && Object.hasOwn(logs, range)) return logs[range];
    throw new Error(`fatal: bad revision '${range}'`);
  };
}

test('a capture with no stamp says so', () => {
  assert.deepEqual(freshnessOf(null, fakeGit({})), {
    stamp: null,
    head: 'h9',
    at: null,
    commitsSince: null,
    places: [],
    stale: [],
  });
});

test('each place counts the commits since the capture of its stories that changed its code', () => {
  const calls = [];
  const git = fakeGit(
    {
      'c2..h9': entry('h9', `${V2}views/plan/plan.mjs`, 'README.md') + entry('h8', 'docs/SPEC.md'),
      'c1..h9':
        entry('h9', `${V2}views/plan/plan.mjs`, 'README.md') +
        entry('h8', 'docs/SPEC.md') +
        entry('c2', `${V2}shell/shell.css`, `${V2}shell/router.mjs`),
    },
    calls,
  );
  const fresh = freshnessOf(stamp, git);
  assert.deepEqual(fresh.stamp, { commit: 'c2', at: stamp.at });
  assert.equal(fresh.head, 'h9');
  assert.equal(fresh.at, stamp.at);
  assert.equal(fresh.commitsSince, 2);
  assert.deepEqual(fresh.places, [
    {
      id: 'command',
      files: [`${V2}shell/router.mjs`, `${V2}shell/shell.css`],
      commits: 1,
      log: [{ sha: 'c2', subject: 'Commit c2' }],
      folders: [`${V2}shell/`],
      stories: ['run-a-command'],
    },
    {
      id: 'plan',
      files: [`${V2}views/plan/plan.mjs`],
      commits: 1,
      log: [{ sha: 'h9', subject: 'Commit h9' }],
      folders: [`${V2}views/plan/`],
      stories: ['plan-a-feature'],
    },
    { id: 'map', files: [], commits: 0, log: [], folders: [`${V2}views/map/`], stories: [] },
  ]);
  assert.deepEqual(fresh.stale, ['plan-a-feature', 'run-a-command']);
  assert.equal(calls.filter((call) => call.startsWith('log')).length, 2, 'one log per commit of the stamp');
});

test('a place git cannot tell about has no count, and makes no story stale', () => {
  const fresh = freshnessOf(stamp, fakeGit({ 'c2..h9': '' }));
  assert.equal(fresh.commitsSince, 0);
  const byId = Object.fromEntries(fresh.places.map((place) => [place.id, place]));
  assert.equal(byId.command.commits, null, 'only run-a-command goes through it, of a commit git does not have');
  assert.equal(byId.map.commits, 0);
  assert.deepEqual(fresh.stale, []);
});

/** A git out of any repository. */
const noGit = () => {
  throw new Error('not a git repository');
};

test('with no HEAD nothing is counted', () => {
  const fresh = freshnessOf(stamp, noGit);
  assert.equal(fresh.head, null);
  assert.equal(fresh.commitsSince, null);
  assert.ok(fresh.places.every((place) => place.commits === null));
});

test('the stamp is read from .claude/journeys/capture.json, and anything else is none', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'fresh-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.equal(readStamp(root), null);
  mkdirSync(path.join(root, '.claude', 'journeys'), { recursive: true });
  const file = path.join(root, '.claude', 'journeys', 'capture.json');
  writeFileSync(file, '{"version":2}');
  assert.equal(readStamp(root), null);
  writeFileSync(file, JSON.stringify(stamp));
  assert.deepEqual(readStamp(root), stamp);
});
