// The Decisions inbox: runner events from the log, and questions from `swarm.mjs ask`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs, { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { check, format, resolveConfig } from 'prettier';
import { allDecisions, openDecisions, unitOptions, writeAnswer } from './decisions.mjs';
import { fileCache } from '../run-files/file-cache.mjs';
import { loopWhile } from '../loop/loop-while.mjs';

const SWARM = fileURLToPath(new URL('../../swarm.mjs', import.meta.url));

/** A temporary repository with a board config and an empty swarm folder. */
function repo(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'decisions-'));
  const children = [];
  const ends = [];
  t.after(async () => {
    for (const child of children) {
      child.kill();
    }
    await Promise.all(ends);
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  execFileSync('git', ['init', '-q'], { cwd: root });
  const config = path.join(root, 'docs', 'agents', 'board.json');
  mkdirSync(path.dirname(config), { recursive: true });
  writeFileSync(config, JSON.stringify({ repo: 'o/r', swarm: { allow: ['Bash(npm test)'] } }));
  const dir = path.join(root, '.claude', 'swarm');
  mkdirSync(dir, { recursive: true });

  /** Start `swarm.mjs <args>`; `done` resolves with its exit code and output. */
  const run = (...args) => {
    // Headless, whatever session runs the tests: an interactive question has no answer buttons.
    const env = { ...process.env, SWARM_HEADLESS: '1' };
    const child = spawn(process.execPath, [SWARM, ...args], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (c) => {
      out += c;
    });
    child.stderr.on('data', (c) => {
      err += c;
    });
    const done = new Promise((resolve) => {
      child.on('close', (code) => resolve({ code, out, err }));
    });
    const handle = { done, kill: () => child.kill() };
    children.push(handle);
    ends.push(done);
    return handle;
  };
  return { root, dir, config, run };
}

/** The first open decision that `match` accepts, within 10 s. */
async function appears(dir, match) {
  const end = Date.now() + 10e3;
  for await (const _ of loopWhile()) {
    const found = openDecisions(dir, [], new Date()).find((d) => match(d));
    if (found) {
      return found;
    }
    assert.ok(Date.now() < end, 'the decision did not appear within 10 s');
    await sleep(50);
  }
}

const labels = (d) => d.options.map((o) => o.label);
const option = (d, re) => {
  const found = d.options.find((o) => re.test(o.label));
  assert.ok(found, `no option ${re} in ${labels(d).join(', ')}`);
  return found;
};
const actionText = (o) => JSON.stringify(o.action) ?? '';

const LOG = [
  '09:55 START parent #200 base parent/200 slots 2',
  '10:00 #201 round 1 sonnet medium: coder + tester',
  '10:35 #204 STOP exhausted: ladder exhausted',
  '10:45 #202 NEED permission: coder needs permission: npm run seed (add a rule to swarm.allow in board.json, then rerun)',
  '10:55 #203 STOP blocked: coder blocker: the seam names no export',
  '11:00 #205 NEED planned model (board.mjs planned 205 <tier1|tier2|tier3>)',
];

/** The runner decision of ticket `n` for the fixture log. */
function runnerDecision(t, n, lines = LOG) {
  const { dir } = repo(t);
  const found = openDecisions(dir, lines, new Date()).filter((d) => d.ticket === n);
  assert.equal(found.length, 1, `decisions of #${n}`);
  assert.equal(found[0].source, 'runner');
  return found[0];
}

void test('each runner event is one decision with an id, a text and a time', (t) => {
  const { dir } = repo(t);
  const all = openDecisions(dir, LOG, new Date());
  assert.deepEqual(
    all.map((d) => d.ticket).toSorted((a, b) => a - b),
    [202, 203, 204, 205],
  );
  assert.equal(new Set(all.map((d) => d.id)).size, 4);
  for (const d of all) {
    assert.equal(d.source, 'runner');
    assert.ok(d.text, 'text');
    assert.ok(d.since, 'since');
  }
});

void test('a quiet log has no decision', (t) => {
  const { dir } = repo(t);
  assert.deepEqual(openDecisions(dir, LOG.slice(0, 2), new Date()), []);
});

void test('NEED planned model offers each model and runs board.mjs planned', (t) => {
  const d = runnerDecision(t, 205);
  assert.deepEqual(labels(d), ['Tier 1', 'Tier 2', 'Tier 3']);
  for (const tier of ['tier1', 'tier2', 'tier3']) {
    const o = option(d, new RegExp(`^tier ${tier.at(-1)}$`, 'iu'));
    assert.match(actionText(o), /planned/u);
    assert.match(actionText(o), new RegExp(`"${tier}"`, 'u'));
  }
});

void test('NEED permission offers Always allow, with the command, and Deny', (t) => {
  const d = runnerDecision(t, 202);
  assert.match(d.text, /npm run seed/u);
  const allow = option(d, /^always allow$/iu);
  assert.match(actionText(allow), /allow/u);
  assert.match(actionText(allow), /npm run seed/u);
  assert.doesNotMatch(actionText(option(d, /^deny/iu)), /retry|npm run seed/u);
});

void test('STOP exhausted offers Retry, Retry on a model and Hold', (t) => {
  const d = runnerDecision(t, 204);
  assert.match(actionText(option(d, /^retry$/iu)), /retry/u);
  const onModel = d.options.filter((o) => /^retry on tier \d$/iu.test(o.label));
  assert.equal(onModel.length, 3, `no model retry in ${labels(d).join(', ')}`);
  assert.match(actionText(onModel[2]), /retry.*"--model","tier3"/u);
  assert.doesNotMatch(actionText(option(d, /^hold/iu)), /retry/u);
});

void test('STOP blocked shows the reason and offers Edit ticket and Retry', (t) => {
  const d = runnerDecision(t, 203);
  assert.match(d.text, /the seam names no export/u);
  option(d, /^edit ticket/iu);
  assert.match(actionText(option(d, /^retry$/iu)), /retry/u);
});

void test('a later round or retry of the ticket closes its runner decision', (t) => {
  const { dir } = repo(t);
  const lines = [...LOG, '11:10 #204 retry taken', '11:11 #202 round 2 haiku medium: coder'];
  const open = openDecisions(dir, lines, new Date()).map((d) => d.ticket);
  assert.deepEqual(
    open.toSorted((a, b) => a - b),
    [203, 205],
  );
});

void test('an answered runner decision leaves the inbox', (t) => {
  const { dir } = repo(t);
  const d = openDecisions(dir, LOG, new Date()).find((x) => x.ticket === 204);
  assert.ok(d);
  writeAnswer(dir, d.id, option(d, /^hold/iu).label);
  const open = openDecisions(dir, LOG, new Date()).map((x) => x.ticket);
  assert.deepEqual(
    open.toSorted((a, b) => a - b),
    [202, 203, 205],
  );
});

const ASK = ['ask', '--key', 'p200', '--question', 'Which base branch?', '--option', 'main', '--option', 'next'];
const isAsk = (d) => d.source === 'ask';

void test('ask shows as a decision, then prints the answer', { timeout: 30e3 }, async (t) => {
  const { dir, run } = repo(t);
  const asked = run(...ASK, '--default', 'main', '--timeout', '5');
  const d = await appears(dir, isAsk);
  assert.equal(d.key, 'p200');
  assert.equal(d.ticket, null);
  assert.match(d.text, /Which base branch\?/u);
  assert.deepEqual(labels(d), ['main', 'next']);
  assert.ok(d.since);
  assert.ok(existsSync(path.join(dir, 'ask', `${d.id}.json`)), 'request file');

  writeAnswer(dir, d.id, 'next');
  assert.ok(existsSync(path.join(dir, 'ask', `${d.id}.answer.json`)), 'answer file');
  assert.deepEqual(openDecisions(dir, [], new Date()), []);
  const { code, out, err } = await asked.done;
  assert.equal(code, 0, err);
  assert.equal(out.trim(), 'next');
});

void test('ask prints the default after the timeout and leaves the inbox', { timeout: 30e3 }, async (t) => {
  const { dir, run } = repo(t);
  const { code, out, err } = await run(...ASK, '--default', 'next', '--timeout', '0.02').done;
  assert.equal(code, 0, err);
  assert.equal(out.trim(), 'next');
  assert.deepEqual(openDecisions(dir, [], new Date()), []);
});

void test('ask with no default prints the first option after the timeout', { timeout: 30e3 }, async (t) => {
  const { run } = repo(t);
  const { code, out, err } = await run(...ASK, '--timeout', '0.02').done;
  assert.equal(code, 0, err);
  assert.equal(out.trim(), 'main');
});

void test('a question past its timeout is not open', { timeout: 30e3 }, async (t) => {
  const { dir, run } = repo(t);
  run(...ASK, '--default', 'main');
  const d = await appears(dir, isAsk);
  const after = (min) => openDecisions(dir, [], new Date(Date.now() + min * 60e3)).map((x) => x.id);
  // The default timeout is 30 min.
  assert.deepEqual(after(25), [d.id]);
  assert.deepEqual(after(31), []);
});

void test('allow adds the rule to swarm.allow and keeps the old rules', { timeout: 30e3 }, async (t) => {
  const { config, run } = repo(t);
  const { code, err } = await run('allow', 'Bash(npm run seed:*)').done;
  assert.equal(code, 0, err);
  const { swarm } = JSON.parse(readFileSync(config, 'utf8'));
  assert.deepEqual(swarm.allow.toSorted(), ['Bash(npm run seed:*)', 'Bash(npm test)']);
});

const BOARD = fileURLToPath(new URL('../../../../docs/agents/board.json', import.meta.url));

/** A board config's text without its `swarm.allow` list (rules hold no brackets). */
function outsideList(text) {
  const at = text.indexOf('"allow"');
  return text.slice(0, at) + text.slice(text.indexOf(']', at) + 1);
}

/** The repo's prettier settings, for a file at `file`. */
async function options(file) {
  return { ...(await resolveConfig(BOARD)), filepath: file };
}

/** Board configs as the repo writes them: raw JSON, formatted by prettier before the test. */
const SHAPES = {
  'a list on one line': '{"repo":"o/r","swarm":{"allow":["Bash(npm test)"]}}',
  'a list on several lines':
    '{"repo":"o/r","swarm":{"allow":["Bash(npm test)","Bash(npx oxlint:*)","Bash(npm run check:format)",' +
    '"Bash(npm run health)","Bash(npm run webui:build)","Bash(npm run lint:fix)","Bash(npm run build:all)"]}}',
  'an empty list': '{"repo":"o/r","swarm":{"allow":[]}}',
  'no list': '{"repo":"o/r","swarm":{"maxParallel":2}}',
  'no swarm section': '{"repo":"o/r"}',
};

for (const [shape, raw] of Object.entries(SHAPES)) {
  void test(`allow keeps the board config prettier-formatted for ${shape}`, { timeout: 30e3 }, async (t) => {
    const { config, run } = repo(t);
    const before = await format(raw, await options(config));
    writeFileSync(config, before);
    assert.equal(await check(before, await options(config)), true, 'precondition: formatted before allow');

    const { code, err } = await run('allow', 'Bash(npm run seed:*)').done;
    assert.equal(code, 0, err);
    const after = readFileSync(config, 'utf8');
    assert.equal(await check(after, await options(config)), true, after);
    assert.ok(JSON.parse(after).swarm.allow.includes('Bash(npm run seed:*)'));
  });
}

for (const shape of ['a list on one line', 'a list on several lines', 'an empty list']) {
  void test(`allow keeps the old rules and the text outside the list for ${shape}`, { timeout: 30e3 }, async (t) => {
    const { config, run } = repo(t);
    const before = await format(SHAPES[shape], await options(config));
    writeFileSync(config, before);

    const { code, err } = await run('allow', 'Bash(npm run seed:*)').done;
    assert.equal(code, 0, err);
    const after = readFileSync(config, 'utf8');
    const oldRules = JSON.parse(before).swarm.allow;
    assert.deepEqual(JSON.parse(after).swarm.allow.toSorted(), [...oldRules, 'Bash(npm run seed:*)'].toSorted());
    // The text before the list and after its closing bracket must not change.
    assert.equal(outsideList(after), outsideList(before));
  });
}

void test('a one-line list that would pass the width becomes one rule per line', { timeout: 30e3 }, async (t) => {
  const { config, run } = repo(t);
  const before = await format('{"repo":"o/r","swarm":{"allow":["Bash(npm test)"]}}', await options(config));
  writeFileSync(config, before);
  // Long enough that the one-line list, at the rule's indent, would pass 120 columns.
  const rule = 'Bash(npm run seed:* -- --reset-fixtures-for-every-board-column-and-lane-and-every-swim-lane:*)';

  const { code, err } = await run('allow', rule).done;
  assert.equal(code, 0, err);
  const after = readFileSync(config, 'utf8');
  assert.equal(await check(after, await options(config)), true, after);
  const ruleLines = after.split('\n').filter((line) => /^\s*"Bash\(.*\)",?$/u.test(line));
  assert.equal(ruleLines.length, 2, after);
});

void test('unitOptions offers each unit name and default, each running a command for the ticket', () => {
  const offered = unitOptions({ ticket: 209, units: ['ui', 'light'] });
  assert.deepEqual(offered.map((o) => o.label).toSorted(), ['default', 'light', 'ui']);
  for (const o of offered) {
    assert.ok(o.action.run?.length > 0, `${o.label} runs nothing`);
    assert.match(actionText(o), /209/u);
  }
  for (const name of ['ui', 'light']) {
    assert.match(actionText(offered.find((o) => o.label === name)), new RegExp(String.raw`\b${name}\b`, 'u'));
  }
});

void test('NEED unit is one open decision with the units of the run pipeline copy and default', (t) => {
  const { dir } = repo(t);
  // A run keeps its copy of the pipeline file in its state: the units come from there.
  const pipeline = { profiles: { ui: { remove: ['tester'] }, light: { remove: ['tester'] } } };
  writeFileSync(path.join(dir, 'p200.json'), JSON.stringify({ key: 'p200', tickets: {}, pipeline }));
  const lines = [LOG[0], '10:00 #206 NEED unit nope'];
  const open = openDecisions(dir, lines, new Date());
  assert.equal(open.length, 1);
  assert.equal(open[0].ticket, 206);
  assert.equal(open[0].source, 'runner');
  assert.match(open[0].text, /nope/u);
  assert.deepEqual(labels(open[0]).toSorted(), ['default', 'light', 'ui']);
  assert.match(actionText(option(open[0], /^ui$/u)), /206/u);
});

/** The instant the fixture decisions are read at. */
const NOW = new Date(2026, 11, 9, 12, 0);
const minutesAgo = (min) => new Date(NOW.getTime() - min * 60e3).toISOString();

/** Writes the ask request `<id>.json` of ticket `n`, asked `min` minutes before NOW. */
function askRequest(dir, id, n, min) {
  mkdirSync(path.join(dir, 'ask'), { recursive: true });
  const request = {
    text: `question ${id}`,
    ticket: n,
    options: ['Yes', 'No'],
    since: minutesAgo(min),
    timeoutMin: 120,
  };
  writeFileSync(path.join(dir, 'ask', `${id}.json`), JSON.stringify(request));
}

void test('allDecisions: a decision in two logs shows once; answered and closed ones are left out', (t) => {
  const { dir } = repo(t);
  writeFileSync(path.join(dir, 'p200.log'), LOG.join('\n'));
  writeFileSync(path.join(dir, 'p201.log'), LOG.join('\n'));
  askRequest(dir, 'q1', 7, 30);
  askRequest(dir, 'q2', 8, 20);
  askRequest(dir, 'q3', 9, 15);
  const answeredRunner = openDecisions(dir, LOG, NOW).find((d) => d.ticket === 202);
  assert.ok(answeredRunner, 'the runner decision of #202');
  writeFileSync(path.join(dir, 'ask', `${answeredRunner.id}.answer.json`), JSON.stringify({ label: 'Retry' }));
  writeFileSync(path.join(dir, 'ask', 'q2.answer.json'), JSON.stringify({ label: 'Yes' }));

  const found = allDecisions(dir, NOW, new Set([203]));

  // 202 is answered, 203 is closed, q2 is answered; the rest come oldest first.
  assert.deepEqual(
    found.map((d) => d.ticket),
    [204, 205, 7, 9],
  );
  assert.equal(new Set(found.map((d) => d.id)).size, found.length);
});

void test('allDecisions reads each file in ask/ at most once, whatever the number of logs', (t) => {
  const { dir } = repo(t);
  for (const name of ['p200', 'p201', 'p202']) {
    writeFileSync(path.join(dir, `${name}.log`), LOG.join('\n'));
  }
  const ask = path.join(dir, 'ask');
  askRequest(dir, 'q1', 7, 30);
  askRequest(dir, 'q3', 9, 15);

  const readCounts = new Map();
  const askListings = [];
  const realReadFile = fs.readFileSync;
  const realReadDir = fs.readdirSync;
  t.mock.method(fs, 'readFileSync', (file, ...rest) => {
    if (path.dirname(String(file)) === ask) {
      readCounts.set(String(file), (readCounts.get(String(file)) ?? 0) + 1);
    }
    return realReadFile(file, ...rest);
  });
  t.mock.method(fs, 'readdirSync', (dirPath, ...rest) => {
    if (path.resolve(String(dirPath)) === path.resolve(ask)) {
      askListings.push(String(dirPath));
    }
    return realReadDir(dirPath, ...rest);
  });
  let found;
  try {
    syncBuiltinESMExports();
    found = allDecisions(dir, NOW, new Set());
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }

  assert.ok(
    found.some((d) => d.id === 'q1'),
    'q1 is open',
  );
  assert.ok(
    found.some((d) => d.id === 'q3'),
    'q3 is open',
  );
  assert.equal(readCounts.get(path.join(ask, 'q1.json')), 1);
  assert.equal(readCounts.get(path.join(ask, 'q3.json')), 1);
  for (const [file, count] of readCounts) {
    assert.equal(count, 1, `${file} read ${count} times`);
  }
  assert.ok(askListings.length <= 1, `ask/ listed ${askListings.length} times`);
});

void test('allDecisions with a cache reads an unchanged log or ask file once, and a changed one again', (t) => {
  const { dir } = repo(t);
  const log = path.join(dir, 'p200.log');
  writeFileSync(log, LOG.join('\n'));
  askRequest(dir, 'q1', 7, 30);
  const cache = fileCache();
  const first = allDecisions(dir, NOW, new Set(), cache);
  assert.ok(first.some((d) => d.id === 'q1'));
  assert.ok(first.some((d) => d.ticket === 202));

  const read = [];
  for (const name of ['readFileSync', 'openSync']) {
    const real = fs[name];
    t.mock.method(fs, name, (file, ...rest) => {
      const p = path.resolve(String(file));
      if (p === path.resolve(log) || path.dirname(p) === path.resolve(dir, 'ask')) {
        read.push(path.basename(p));
      }
      return real(file, ...rest);
    });
  }
  let second;
  try {
    syncBuiltinESMExports();
    second = allDecisions(dir, NOW, new Set(), cache);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
  assert.deepEqual(read, [], 'unchanged files were read again');
  assert.deepEqual(second, first);

  writeFileSync(log, [...LOG, '11:10 #206 NEED planned model (board.mjs planned 206 <tier1|tier2|tier3>)'].join('\n'));
  askRequest(dir, 'q1', 19, 30);
  const third = allDecisions(dir, NOW, new Set(), cache);
  assert.ok(
    third.some((d) => d.ticket === 206),
    'the new log line shows',
  );
  assert.equal(third.find((d) => d.id === 'q1')?.ticket, 19, 'the changed ask file shows');

  rmSync(path.join(dir, 'ask', 'q1.json'));
  assert.ok(!allDecisions(dir, NOW, new Set(), cache).some((d) => d.id === 'q1'), 'a deleted ask file still shows');
});
