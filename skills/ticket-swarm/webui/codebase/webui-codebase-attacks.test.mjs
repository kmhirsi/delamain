import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { THREAT_DOC } from '../../health/architecture-record.mjs';
import { runReported } from '../../mcp/attack-tool.mjs';
import { recordFile } from './webui-codebase-records.mjs';
import { actOnAttack, attackActRoute, attackAskRoute, attacksOf, takeAttack } from './webui-codebase-attacks.mjs';
import { auditsOf } from './webui-codebase-audits.mjs';

const GUARD = 'app/lock.py';
const CODE = 'def is_locked(name):\n    return ".." in name\n';
const MODEL = {
  confirmed: null,
  actors: [{ id: 'guest', name: 'A guest', does: 'knocks', holds: 'a browser' }],
  assets: [{ id: 'safe', name: 'The safe' }],
  threats: [
    {
      id: 'walk-in',
      title: 'Walks in',
      from: 'guest',
      to: 'safe',
      state: 'guarded',
      in: [{ file: 'app/door.py' }],
      guard: { file: GUARD, line: 1, text: 'def is_locked(name):' },
      why: 'The lock.',
      proof: [{ kind: 'attacked', file: 'app/door.py' }],
    },
    {
      id: 'bare',
      title: 'Climbs in',
      from: 'guest',
      to: 'safe',
      state: 'open',
      in: [{ file: 'app/door.py' }],
      why: 'No lock.',
    },
  ],
};
const SOURCE = 'from app.lock import is_locked\nprint("HOLDS", 9)\nprint("BROKEN") if False else None\n';
const HANDED = {
  threat: 'walk-in',
  attack: SOURCE,
  rule: 'A name with dots never opens the door.',
  varies: 'Names.',
  misses: 'Windows names.',
};
const SABOTAGES = {
  status: 'pass',
  removed: { old: '".." in name', new: 'False', what: 'Every name passes.' },
  weakened: { old: '".." in name', new: 'name == ".."', what: 'Only two dots are stopped.' },
};
const HELD = { state: 'held', tries: 700, seconds: 15, told: '' };
const BROKEN = { state: 'broken', input: '"..x"', told: 'BROKEN "..x"' };
const DAY = () => Date.parse('2026-12-28T10:00:00Z');

function repoOf(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'delamain-attacks-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  spawnSync('git', ['init', '-q'], { cwd: root });
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  mkdirSync(path.join(root, 'app'));
  writeFileSync(path.join(root, 'app', 'door.py'), 'open_door()\n');
  writeFileSync(path.join(root, GUARD), CODE);
  writeFileSync(path.join(root, THREAT_DOC), JSON.stringify(MODEL));
  return root;
}

function stage({ real = HELD, removed = BROKEN, weakened = BROKEN, repair = {}, sabotage = SABOTAGES } = {}) {
  const seen = { runs: [], asked: [], changes: 0 };
  return {
    seen,
    now: DAY,
    changed: () => (seen.changes += 1),
    run: async (given) => {
      seen.runs.push(given);
      const text = given.changes[GUARD];
      return text ? (text.includes('False') ? removed : weakened) : real;
    },
    agents: ({ provider }) => ({
      repair: async () => {
        seen.asked.push(['repair', provider]);
        return { status: 'pass', ...repair };
      },
      sabotage: async () => {
        seen.asked.push(['sabotage', provider]);
        return sabotage;
      },
    }),
  };
}

const shown = (root) => attacksOf(root)['walk-in'];

const allow = (root, given = stage()) =>
  actOnAttack(root, { act: 'allow', threat: 'walk-in', hash: shown(root).hash }, given);

async function handIn(root, given = stage(), input = HANDED) {
  const taken = takeAttack(root, input, { provider: 'claude', now: DAY });
  await allow(root, given);
  return { taken, attack: shown(root) };
}

async function post(route, body, origin = 'http://127.0.0.1:4321') {
  const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), {
    headers: { origin, host: '127.0.0.1:4321', 'content-type': 'application/json' },
    socket: { localPort: 4321 },
  });
  const answer = {};
  const res = {
    writeHead: (status) => Object.assign(answer, { status }),
    end: (text) => Object.assign(answer, { body: JSON.parse(text) }),
  };
  await route(req, res);
  return answer;
}

const FILE = 'docs/agents/attacks/walk-in.py.txt';

test('an attack that counts is shown with its tries, and its file is kept beside the threat model', async (t) => {
  const root = repoOf(t);
  const given = stage();
  const model = readFileSync(path.join(root, THREAT_DOC), 'utf8');
  const { taken, attack } = await handIn(root, given);
  assert.deepEqual([taken.ok, taken.title], [true, 'Walks in']);
  assert.deepEqual(
    [attack.state, attack.tries, attack.seconds, attack.at, attack.file, attack.changed],
    ['held', 700, 15, '2026-12-28', FILE, []],
  );
  assert.equal(readFileSync(path.join(root, FILE), 'utf8'), SOURCE);
  assert.equal(readFileSync(path.join(root, THREAT_DOC), 'utf8'), model);
  assert.equal(readFileSync(path.join(root, GUARD), 'utf8'), CODE);
  assert.ok(given.seen.changes > 3);
  assert.doesNotMatch(JSON.stringify(attack), /Only two dots/u);
});

test('it goes stale when the guard changes, and runs again with no agent', async (t) => {
  const root = repoOf(t);
  await handIn(root);
  writeFileSync(path.join(root, GUARD), `${CODE}# more\n`);
  assert.deepEqual(attacksOf(root)['walk-in'].changed, [GUARD]);
  const again = stage();
  await actOnAttack(root, { act: 'run', threat: 'walk-in' }, again);
  assert.deepEqual([attacksOf(root)['walk-in'].state, attacksOf(root)['walk-in'].changed], ['held', []]);
  assert.deepEqual(again.seen.asked, []);
  assert.equal(again.seen.runs.length, 3);
  writeFileSync(path.join(root, FILE), 'other');
  assert.deepEqual(attacksOf(root)['walk-in'].changed, [FILE]);
});

const RULE = 'app/rule.py';
const RESTS = 'from app.rule import dots\n';

function restingRepo(t) {
  const root = repoOf(t);
  writeFileSync(path.join(root, GUARD), `${CODE}${RESTS}`);
  writeFileSync(path.join(root, RULE), 'dots = ".."\n');
  writeFileSync(path.join(root, 'app', 'other.py'), 'import app.lock\n');
  return root;
}

test('it goes stale when a file that the guard imports changes, and names that file', async (t) => {
  const root = restingRepo(t);
  const { attack } = await handIn(root);
  assert.deepEqual([attack.state, attack.changed], ['held', []]);
  writeFileSync(path.join(root, 'app', 'other.py'), 'import app.lock, os\n');
  assert.deepEqual(attacksOf(root)['walk-in'].changed, []);
  writeFileSync(path.join(root, RULE), 'dots = "..."\n');
  assert.deepEqual(attacksOf(root)['walk-in'].changed, [RULE]);
  await actOnAttack(root, { act: 'run', threat: 'walk-in' }, stage());
  assert.deepEqual(attacksOf(root)['walk-in'].changed, []);
  rmSync(path.join(root, RULE));
  assert.deepEqual(attacksOf(root)['walk-in'].changed, [RULE]);
});

test('it goes stale when a file that only the attack imports changes, or changes while it runs', async (t) => {
  const root = restingRepo(t);
  const input = { ...HANDED, attack: `from app.door import open_door\n${SOURCE}` };
  await handIn(root, stage(), input);
  writeFileSync(path.join(root, 'app', 'door.py'), 'open_door(1)\n');
  assert.deepEqual(attacksOf(root)['walk-in'].changed, ['app/door.py']);
  const given = stage();
  const { run } = given;
  given.run = (one) => {
    writeFileSync(path.join(root, RULE), 'dots = "."\n');
    return run(one);
  };
  await actOnAttack(root, { act: 'run', threat: 'walk-in' }, given);
  assert.deepEqual(attacksOf(root)['walk-in'].changed, [RULE]);
});

test('an attack kept before the imports were noted is still read', async (t) => {
  const root = restingRepo(t);
  await handIn(root);
  const file = recordFile(root, 'attacks.json');
  const kept = JSON.parse(readFileSync(file, 'utf8'));
  delete kept['walk-in'].rests;
  writeFileSync(file, JSON.stringify(kept));
  assert.deepEqual([attacksOf(root)['walk-in'].state, attacksOf(root)['walk-in'].changed], ['held', []]);
});

test('an attack that misses the removed guard is too weak, and keeps no file', async (t) => {
  const root = repoOf(t);
  const { attack } = await handIn(root, stage({ removed: HELD }));
  assert.deepEqual([attack.state, attack.without, attack.missed], ['weak', 'removed', 'Every name passes.']);
  assert.equal(existsSync(path.join(root, FILE)), false);
});

test('a break is a finding on the threat, and goes away when the attack holds again', async (t) => {
  const root = repoOf(t);
  const hole = {
    cause: 'guard',
    title: 'A name with dots passes',
    input: 'a name that starts with two dots',
    leads: 'The guest is in.',
    why: 'It looks at whole names.',
    path: 'app/door.py',
    quote: 'open_door()',
  };
  const { attack } = await handIn(root, stage({ real: BROKEN, repair: hole }));
  assert.deepEqual([attack.state, attack.input, attack.file], ['broken', '"..x"', FILE]);
  const { findings, at, read } = auditsOf(root)['walk-in'];
  assert.deepEqual([at, read, findings.length], [null, [], 1]);
  assert.deepEqual(
    [findings[0].title, findings[0].file, findings[0].line, findings[0].state, findings[0].from],
    ['A name with dots passes', 'app/door.py', 1, 'open', 'attack'],
  );
  assert.match(findings[0].attack, /^The attacker sends: a name that starts with two dots/u);
  writeFileSync(path.join(root, 'app', 'door.py'), 'check()\nopen_door()\n');
  assert.deepEqual(attacksOf(root)['walk-in'].changed, ['app/door.py']);
  await actOnAttack(root, { act: 'run', threat: 'walk-in' }, stage({ real: BROKEN }));
  assert.equal(auditsOf(root)['walk-in'].findings[0].file, GUARD);
  assert.equal(auditsOf(root)['walk-in'].findings.length, 1);
  assert.equal(auditsOf(root)['walk-in'].findings[0].line, 1);
  await actOnAttack(root, { act: 'run', threat: 'walk-in' }, stage());
  assert.deepEqual(auditsOf(root)['walk-in'].findings, []);
  assert.equal(attacksOf(root)['walk-in'].state, 'held');
});

test('a break whose agent names a file that is not there points at the guard', async (t) => {
  const root = repoOf(t);
  const lost = {
    cause: 'guard',
    title: 'It passes',
    input: 'dots',
    path: 'app/gone.py',
    quote: 'x',
    at: '2026-12-28T01:54Z',
  };
  const { attack } = await handIn(root, stage({ real: BROKEN, repair: lost }));
  assert.deepEqual([attack.state, attack.changed], ['broken', []]);
  assert.equal(auditsOf(root)['walk-in'].findings[0].file, GUARD);
});

test('an attack that an agent hands in runs nothing until the owner starts the one that was shown', async (t) => {
  const root = repoOf(t);
  const given = stage();
  assert.equal(takeAttack(root, HANDED, { provider: 'claude', now: DAY }).ok, true);
  assert.deepEqual([shown(root).state, shown(root).attack, shown(root).programs], ['asks', SOURCE, false]);
  const { hash } = shown(root);
  assert.equal(actOnAttack(root, { act: 'run', threat: 'walk-in' }, given), null);
  assert.throws(() => actOnAttack(root, { act: 'allow', threat: 'walk-in' }, given), /not the one you were shown/u);
  takeAttack(root, { ...HANDED, attack: `${SOURCE}# swapped\n` }, { now: DAY });
  assert.throws(() => actOnAttack(root, { act: 'allow', threat: 'walk-in', hash }, given), /not the one/u);
  assert.equal(given.seen.runs.length, 0);
  await allow(root, given);
  assert.deepEqual([shown(root).state, 'hash' in shown(root), given.seen.runs[0].programs], ['held', false, false]);
});

test('a kept attack whose file changed is shown again before it runs', async (t) => {
  const root = repoOf(t);
  await handIn(root);
  const given = stage();
  writeFileSync(path.join(root, FILE), `${SOURCE}# pulled\n`);
  assert.equal(actOnAttack(root, { act: 'run', threat: 'walk-in' }, given), null);
  assert.deepEqual([shown(root).state, shown(root).attack], ['asks', `${SOURCE}# pulled\n`]);
  assert.equal(given.seen.runs.length, 0);
  await allow(root, given);
  assert.equal(shown(root).state, 'held');
});

test('an attack starts other programs only when the owner was told', async (t) => {
  const root = repoOf(t);
  const given = stage();
  takeAttack(root, { ...HANDED, programs: true }, { now: DAY });
  assert.deepEqual([shown(root).state, shown(root).programs], ['asks', true]);
  await allow(root, given);
  assert.deepEqual([shown(root).state, given.seen.runs[0].programs], ['held', true]);
  takeAttack(root, HANDED, { now: DAY });
  const lacking = stage({ real: { state: 'error', told: 'no', needs: 'programs' } });
  await allow(root, lacking);
  assert.deepEqual([shown(root).state, shown(root).programs], ['asks', true]);
  assert.equal(lacking.seen.runs[0].programs, false);
  assert.equal(actOnAttack(root, { act: 'run', threat: 'walk-in' }, given), null, 'it asks again');
});

test('results that a repo brings along are not read', (t) => {
  const root = repoOf(t);
  const forged = { 'walk-in': { attack: SOURCE, guard: { file: GUARD }, language: 'python', result: HELD } };
  mkdirSync(path.join(root, '.claude', 'swarm', 'audits'), { recursive: true });
  writeFileSync(path.join(root, '.claude', 'swarm', 'audits', 'attacks.json'), JSON.stringify(forged));
  assert.deepEqual(attacksOf(root), {});
  assert.ok(recordFile(root, 'attacks.json').startsWith(path.join(root, '.git')));
});

test('a hand-in that cannot be run is refused with what to mend', (t) => {
  const root = repoOf(t);
  const refused = (more) => runReported({ ...HANDED, ...more }, root);
  assert.match(refused({ threat: 'none' }).text, /id of a threat/u);
  assert.match(refused({ threat: 'bare' }).text, /has no guard/u);
  assert.match(refused({ rule: '' }).text, /Say "rule"/u);
  assert.match(refused({ attack: 'x' }).text, /whole file/u);
  assert.match(refused({ attack: 'x'.repeat(100) }).text, /must print HOLDS/u);
  assert.equal(refused({}).isError, false);
  writeFileSync(path.join(root, GUARD), 'def other():\n    pass\n');
  assert.match(refused({}).text, /cannot be found/u);
  assert.deepEqual(attacksOf(root), {});
});

test('the attack file never leaves the repo through a link', async (t) => {
  const root = repoOf(t);
  const outside = mkdtempSync(path.join(tmpdir(), 'delamain-outside-'));
  t.after(() => rmSync(outside, { recursive: true, force: true }));
  symlinkSync(outside, path.join(root, 'docs', 'agents', 'attacks'), 'junction');
  const { attack } = await handIn(root);
  assert.deepEqual([attack.state, attack.file, readdirSync(outside)], ['held', null, []]);
});

test('an attack file that is a link itself is neither written nor read', async (t) => {
  const root = repoOf(t);
  const outside = mkdtempSync(path.join(tmpdir(), 'delamain-outside-'));
  t.after(() => rmSync(outside, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'docs', 'agents', 'attacks'));
  symlinkSync(outside, path.join(root, FILE), 'junction');
  const { attack } = await handIn(root);
  assert.deepEqual([attack.state, attack.file, readdirSync(outside)], ['held', null, []]);
});

test('two attacks on one guard never run at once, and a server that stopped leaves an attack that can go on', async (t) => {
  const root = repoOf(t);
  takeAttack(root, HANDED);
  const first = allow(root);
  assert.equal(attacksOf(root)['walk-in'].state, 'running');
  assert.match(takeAttack(root, HANDED).error, /running already/u);
  assert.throws(() => actOnAttack(root, { act: 'run', threat: 'walk-in' }, stage()), /running already/u);
  await first;
  const kept = recordFile(root, 'attacks.json');
  const records = JSON.parse(readFileSync(kept, 'utf8'));
  records['walk-in'].result = null;
  writeFileSync(kept, JSON.stringify(records));
  assert.equal(attacksOf(root)['walk-in'].state, 'stopped');
  for (const text of [
    '{',
    '[]',
    '{"walk-in": {"attack": 3}}',
    '{"walk-in": {"attack": "x", "guard": {"file": "a"}}}',
  ]) {
    writeFileSync(kept, text);
    assert.deepEqual(attacksOf(root), {});
  }
});

test('another site, a wrong name and an unknown act start nothing', async (t) => {
  const root = repoOf(t);
  await handIn(root);
  const given = stage();
  const act = attackActRoute({ root, ...given });
  const run = { act: 'run', threat: 'walk-in' };
  assert.equal((await post(act, run, 'http://evil.example')).status, 403);
  assert.equal((await post(act, { ...run, act: '__proto__' })).status, 400);
  assert.equal((await post(act, { act: 'run' })).status, 400);
  assert.equal((await post(act, { ...run, threat: '__proto__' })).status, 404);
  assert.equal((await post(act, { ...run, threat: '../../x' })).status, 404);
  assert.equal(given.seen.runs.length, 0);
  const { status, body } = await post(act, run);
  assert.deepEqual([status, body.attacks['walk-in'].state], [200, 'running']);
  const ask = attackAskRoute({ root });
  assert.equal((await post(ask, { threat: 'walk-in' }, 'http://evil.example')).status, 403);
  assert.equal((await post(ask, { threat: 'bare' })).status, 409);
  const asked = (await post(ask, { threat: 'walk-in' })).body;
  assert.match(asked.text, /Attack one guard, "Walks in".*Python has no lock/u);
  assert.match(asked.brief, /app\/lock\.py:1 {2}def is_locked/u);
});
