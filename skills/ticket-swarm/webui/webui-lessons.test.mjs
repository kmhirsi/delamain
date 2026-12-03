/* oxlint-disable max-lines, import/max-dependencies -- one test file for the seam; .test.ts files are exempt too */
// The lessons store and the retro: headless Claude with a fake `spawn`, the store, the status steps and the routes.
// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { listLessons, saveLessons, setStatus, verify } from './webui-lessons.mjs';
import { runRetro } from './webui-retro.mjs';
import { startServer } from './webui-server.mjs';

const FIXTURE = path.join(import.meta.dirname, '..', 'fixtures', 'webui');
const COST = 0.4321;

function tempDir(t, prefix) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  t.after(() => {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  return dir;
}

/** A repo root (a copy of the Web UI fixture) and a user home, apart. */
function places(t) {
  const root = tempDir(t, 'webui-lessons-root-');
  cpSync(FIXTURE, root, { recursive: true });
  const home = tempDir(t, 'webui-lessons-home-');
  return { root, home };
}

/** Every file below `dir`, with its text. */
function filesOf(dir) {
  const out = [];
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const file = path.join(d, name);
      if (statSync(file).isDirectory()) {
        walk(file);
      } else {
        out.push({ file, text: readFileSync(file, 'utf8') });
      }
    }
  };
  walk(dir);
  return out;
}

const holds = (dir, marker) => filesOf(dir).some((f) => f.text.includes(marker));

function lesson(id, over = {}) {
  return {
    id,
    title: `Lesson ${id} title-marker-${id}`,
    evidence: `3 of 5 tickets failed round 1 (evidence-${id})`,
    tickets: [201, 202],
    scope: 'repo',
    metric: 'firstPass',
    before: 0.3,
    status: 'new',
    action: { kind: 'prompt', text: `Read the test seam first (action-${id}).` },
    ...over,
  };
}

const statusOf = (lessons, id) => lessons.find((l) => l.id === id)?.status;

/** The insights shape of `webui-insights.mjs`, with these tile values. */
const insightsWith = (values) => ({ tiles: Object.entries(values).map(([id, value]) => ({ id, value })) });

/** A retro answer as headless Claude prints it in stream-json: the last line is the result. */
function resultLines(structured, extra = {}) {
  const result = {
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: structured === null ? 'not json at all' : JSON.stringify(structured),
    total_cost_usd: COST,
    usage: { input_tokens: 12_000, output_tokens: 800 },
    ...(structured === null ? {} : { structured_output: structured }),
    ...extra,
  };
  return [
    { type: 'system', subtype: 'init', session_id: '0a1b2c3d-1111-4222-8333-444455556666' },
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'done' }] } },
    result,
  ]
    .map((value) => `${JSON.stringify(value)}\n`)
    .join('');
}

/**
 * A `spawn` that starts no process. The child prints `output` on its stdout (stream or file descriptor), then exits
 * with `code`. Each call is kept with its stdin.
 */
function fakeSpawn(output, code = 0) {
  const calls = [];
  const spawn = (command, argv, options = {}) => {
    // oxlint-disable-next-line unicorn/prefer-event-target -- a child process is an EventEmitter
    const child = new EventEmitter();
    child.pid = process.pid;
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.stdin = new PassThrough();
    const call = { command, argv, options, stdin: '' };
    child.stdin.on('data', (chunk) => {
      call.stdin += String(chunk);
    });
    child.kill = () => true;
    calls.push(call);
    setImmediate(() => {
      const out = options.stdio?.[1];
      if (typeof out === 'number') {
        writeSync(out, output);
      }
      child.stdout.end(output);
      child.stderr.end();
      setImmediate(() => {
        child.exitCode = code;
        child.emit('exit', code, null);
        child.emit('close', code, null);
      });
    });
    return child;
  };
  return { calls, spawn };
}

const GOOD = {
  lessons: [
    lesson('r1', { scope: 'repo', status: undefined }),
    lesson('a1', { scope: 'all', metric: 'wasted', before: 12, status: undefined }),
  ],
};

async function outcomeOf(run) {
  try {
    return await run();
  } catch (error) {
    return { error };
  }
}

// --- the store ---

void test('a saved lesson lists back with its fields, as New', (t) => {
  const { root, home } = places(t);
  saveLessons({ root, home, lessons: [lesson('s1')] });
  const listed = listLessons({ root, home });
  const got = listed.find((l) => l.id === 's1');
  assert.ok(got, 'the lesson lists back');
  assert.equal(got.title, lesson('s1').title);
  assert.equal(got.evidence, lesson('s1').evidence);
  assert.deepEqual(got.tickets, [201, 202]);
  assert.equal(got.scope, 'repo');
  assert.equal(got.metric, 'firstPass');
  assert.equal(got.before, 0.3);
  assert.equal(got.status, 'new');
});

void test('a lesson for all repos goes under the Claude folder of the user; a repo lesson goes to the repo', (t) => {
  const { root, home } = places(t);
  const repo = lesson('rp', { scope: 'repo' });
  const all = lesson('al', { scope: 'all' });
  saveLessons({ root, home, lessons: [repo, all] });

  const claudeHome = path.join(home, '.claude');
  assert.ok(holds(claudeHome, 'title-marker-al'), 'the all-repos lesson is under <home>/.claude');
  assert.ok(!holds(home, 'title-marker-rp'), 'the repo lesson is not in the home folder');
  assert.ok(holds(root, 'title-marker-rp'), 'the repo lesson is in the repo');
  assert.ok(!holds(root, 'title-marker-al'), 'the all-repos lesson is not in the repo');

  const stored = listLessons({ root, home });
  const ids = stored.map((l) => l.id).toSorted((a, b) => a.localeCompare(b));
  assert.deepEqual(ids, ['al', 'rp']);
});

void test('a lesson for all repos is seen from another repo; a repo lesson is not', (t) => {
  const { root, home } = places(t);
  const other = tempDir(t, 'webui-lessons-other-');
  cpSync(FIXTURE, other, { recursive: true });
  saveLessons({ root, home, lessons: [lesson('rp', { scope: 'repo' }), lesson('al', { scope: 'all' })] });
  const seen = listLessons({ root: other, home });
  const ids = seen.map((l) => l.id);
  assert.deepEqual(ids, ['al']);
});

void test('a lesson goes New, then Applied, then Verified when its number improves', (t) => {
  const { root, home } = places(t);
  saveLessons({
    root,
    home,
    lessons: [
      lesson('up', { metric: 'firstPass', before: 0.3 }),
      lesson('down', { metric: 'wasted', before: 12, scope: 'all' }),
      lesson('worse', { metric: 'firstPass', before: 0.3 }),
      lesson('fresh', { metric: 'firstPass', before: 0.3 }),
    ],
  });
  for (const id of ['up', 'down', 'worse']) {
    setStatus({ root, home, id, status: 'applied' });
  }
  let listed = listLessons({ root, home });
  assert.equal(statusOf(listed, 'up'), 'applied');
  assert.equal(statusOf(listed, 'fresh'), 'new');

  verify({ root, home, insights: insightsWith({ firstPass: 0.8, wasted: 2 }) });
  listed = listLessons({ root, home });
  assert.equal(statusOf(listed, 'up'), 'verified', 'a higher first-pass rate is better');
  assert.equal(statusOf(listed, 'down'), 'verified', 'less wasted spend is better');
  assert.equal(statusOf(listed, 'fresh'), 'new', 'a lesson that is not applied is not verified');
});

void test('an applied lesson whose number does not improve stays Applied', (t) => {
  const { root, home } = places(t);
  saveLessons({
    root,
    home,
    lessons: [lesson('worse', { metric: 'firstPass', before: 0.5 }), lesson('more', { metric: 'wasted', before: 3 })],
  });
  setStatus({ root, home, id: 'worse', status: 'applied' });
  setStatus({ root, home, id: 'more', status: 'applied' });
  verify({ root, home, insights: insightsWith({ firstPass: 0.2, wasted: 9 }) });
  const listed = listLessons({ root, home });
  assert.equal(statusOf(listed, 'worse'), 'applied');
  assert.equal(statusOf(listed, 'more'), 'applied');
});

void test('a dismissed lesson does not come back when the retro gives it again', (t) => {
  const { root, home } = places(t);
  saveLessons({ root, home, lessons: [lesson('d1'), lesson('d2', { scope: 'all' })] });
  setStatus({ root, home, id: 'd1', status: 'dismissed' });
  setStatus({ root, home, id: 'd2', status: 'dismissed' });
  saveLessons({ root, home, lessons: [lesson('d1'), lesson('d2', { scope: 'all' })] });
  const listed = listLessons({ root, home });
  for (const id of ['d1', 'd2']) {
    const same = listed.filter((l) => l.id === id);
    assert.ok(
      same.every((l) => l.status === 'dismissed'),
      `${id} is not New again: ${JSON.stringify(same)}`,
    );
  }
});

// --- the retro ---

void test('the retro runs headless Claude with a result schema and stores the lessons it returns', async (t) => {
  const { root, home } = places(t);
  const claude = fakeSpawn(resultLines(GOOD));
  await runRetro({ root, home, range: '7d', spawn: claude.spawn });

  assert.equal(claude.calls.length, 1, 'one Claude run');
  const [{ argv }] = claude.calls;
  assert.ok(argv.includes('-p'), `headless: ${argv.join(' ')}`);
  assert.ok(argv.includes('--json-schema'), 'a result schema');
  const schema = JSON.parse(argv[argv.indexOf('--json-schema') + 1]);
  assert.equal(typeof schema, 'object');

  const listed = listLessons({ root, home });
  const titles = listed.map((l) => l.title).filter((title) => /title-marker-(?:r1|a1)/u.test(title));
  assert.equal(titles.length, 2, 'both lessons are stored');
  assert.ok(
    listed.every((l) => l.status === 'new'),
    'a new lesson is New',
  );
  assert.ok(holds(path.join(home, '.claude'), 'title-marker-a1'), 'the all-repos lesson is in the home');
  assert.ok(holds(root, 'title-marker-r1'), 'the repo lesson is in the repo');
});

void test('a bad retro result is an error and stores nothing', async (t) => {
  const bad = [
    resultLines(null),
    resultLines({ nope: 1 }),
    resultLines({ lessons: [{ title: 42 }] }),
    resultLines(GOOD, { is_error: true, subtype: 'error_during_execution' }),
    '',
  ];
  for (const output of bad) {
    const { root, home } = places(t);
    const claude = fakeSpawn(output);
    const got = await outcomeOf(async () => runRetro({ root, home, range: '7d', spawn: claude.spawn }));
    assert.ok(got && got.error, `an error for ${output.slice(-120)}`);
    assert.deepEqual(listLessons({ root, home }), [], 'nothing is stored');
  }
  const { root, home } = places(t);
  const failing = fakeSpawn('Claude crashed', 1);
  const got = await outcomeOf(async () => runRetro({ root, home, range: '7d', spawn: failing.spawn }));
  assert.ok(got && got.error, 'a failed Claude run is an error');
  assert.deepEqual(listLessons({ root, home }), []);
});

// --- the routes ---

/** An `exec` that runs nothing. */
const exec = async () => {
  await sleep(0);
  return { code: 0, out: '' };
};

async function webui(t, output = resultLines(GOOD)) {
  const { root, home } = places(t);
  const claude = fakeSpawn(output);
  const server = await startServer({ root, port: 0, exec, spawn: claude.spawn, home });
  t.after(() => server.close());
  await server.loaded?.();
  const url = server.url.replace(/\/$/u, '');
  const headers = { origin: url, 'content-type': 'application/json' };
  const post = async (route, body) => {
    const response = await fetch(`${url}${route}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10e3),
    });
    const text = await response.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    return { status: response.status, body: json, text };
  };
  return { root, home, url, calls: claude.calls, post };
}

void test('POST /retro runs the retro, stores the lessons, and shows what it read and its cost', async (t) => {
  const server = await webui(t);
  const r = await server.post('/retro', { range: '7d' });
  assert.equal(r.status, 200, r.text);
  assert.equal(server.calls.length, 1, 'one Claude run');
  assert.ok(r.text.includes(String(COST)), `the cost shows: ${r.text}`);
  assert.match(r.text, /read/iu, 'the card says what the retro read');
  const stored = listLessons({ root: server.root, home: server.home });
  const titles = stored.map((l) => l.title).join(' ');
  assert.match(titles, /title-marker-r1/u);
  assert.match(titles, /title-marker-a1/u);
});

void test('POST /retro with a bad result answers an error and stores nothing', async (t) => {
  const server = await webui(t, resultLines({ nope: 1 }));
  const r = await server.post('/retro', { range: '7d' });
  assert.ok(r.status >= 400 || r.body?.error, `an error: ${r.status} ${r.text}`);
  assert.deepEqual(listLessons({ root: server.root, home: server.home }), []);
});

void test('POST /lesson Apply shows the change first, and writes it only when confirmed', async (t) => {
  const server = await webui(t);
  const { root, home } = server;
  saveLessons({ root, home, lessons: [lesson('ap')] });
  const before = filesOf(root).filter((f) => !f.text.includes('title-marker-ap'));

  const preview = await server.post('/lesson', { id: 'ap', status: 'applied', preview: true });
  assert.equal(preview.status, 200, preview.text);
  assert.ok(preview.text.includes('action-ap'), `the preview shows the change: ${preview.text}`);
  assert.equal(statusOf(listLessons({ root, home }), 'ap'), 'new', 'a preview applies nothing');
  const after = filesOf(root).filter((f) => !f.text.includes('title-marker-ap'));
  assert.deepEqual(after, before, 'a preview writes no file');

  const applied = await server.post('/lesson', { id: 'ap', status: 'applied' });
  assert.equal(applied.status, 200, applied.text);
  assert.equal(statusOf(listLessons({ root, home }), 'ap'), 'applied');
});

void test('POST /lesson Dismiss dismisses the lesson for good', async (t) => {
  const server = await webui(t);
  const { root, home } = server;
  saveLessons({ root, home, lessons: [lesson('dm')] });
  const r = await server.post('/lesson', { id: 'dm', status: 'dismissed' });
  assert.equal(r.status, 200, r.text);
  assert.equal(statusOf(listLessons({ root, home }), 'dm') ?? 'dismissed', 'dismissed');
  saveLessons({ root, home, lessons: [lesson('dm')] });
  assert.equal(statusOf(listLessons({ root, home }), 'dm') ?? 'dismissed', 'dismissed');
});

void test('POST /lesson refuses an unknown lesson', async (t) => {
  const server = await webui(t);
  const r = await server.post('/lesson', { id: 'no-such-lesson', status: 'dismissed' });
  assert.ok(r.status >= 400, `${r.status} ${r.text}`);
});

void test('the Claude folder of the user is made when it does not exist', (t) => {
  const { root } = places(t);
  const home = path.join(tempDir(t, 'webui-lessons-new-'), 'user');
  mkdirSync(home);
  saveLessons({ root, home, lessons: [lesson('mk', { scope: 'all' })] });
  const listed = listLessons({ root, home });
  assert.deepEqual(
    listed.map((l) => l.id),
    ['mk'],
  );
});
