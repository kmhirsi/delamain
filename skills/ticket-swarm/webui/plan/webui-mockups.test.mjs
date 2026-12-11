// Mockups of a plan session (SPEC 5.12): the outside-resource check, the version store, the designer turn and the routes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { designTurn } from './webui-design-turn.mjs';
import { listMockups, mockupErrors, saveMockup, screensOf } from './webui-mockups.mjs';
import { startServer } from '../server/webui-server.mjs';

const GOOD =
  '<!doctype html><style>body{color:red;background:url(data:image/png;base64,AAAA)}</style><img src="data:image/png;base64,AAAA"><script>1+1</script>';
const tmp = () => mkdtempSync(path.join(tmpdir(), 'mockups-'));
const render = async (htmlPath, pngPath) => {
  writeFileSync(pngPath, 'PNG');
};

test('mockupErrors finds each kind of outside resource', () => {
  const bad = [
    '<img src="https://x.test/a.png">',
    '<img src="/a.png">',
    '<script src="app.js"></script>',
    '<link rel="stylesheet" href="a.css">',
    '<style>body{background:url(https://x.test/a.png)}</style>',
    '<style>body{background:url("a.png")}</style>',
    '<style>@import "a.css";</style>',
    '<style>@import url(a.css);</style>',
    '<img srcset="a.png 1x">',
  ];
  for (const html of bad) {
    assert.ok(mockupErrors(html).length > 0, html);
  }
});

test('mockupErrors passes inline CSS, inline scripts and data: images', () => {
  assert.deepEqual(mockupErrors(GOOD), []);
});

test('saveMockup writes versions in turn and listMockups lists them', async () => {
  const home = tmp();
  const a = await saveMockup({ home, id: 's1', screen: 'board', html: GOOD, render });
  const b = await saveMockup({ home, id: 's1', screen: 'board', html: `${GOOD}<p>2</p>`, render });
  assert.equal(a.version, 1);
  assert.equal(b.version, 2);
  assert.equal(readFileSync(a.html, 'utf8'), GOOD);
  assert.ok(existsSync(a.png));
  assert.match(path.basename(b.html), /^v2\.html$/u);
  assert.match(path.basename(b.png), /^v2\.png$/u);
  const list = listMockups({ home, id: 's1' });
  assert.equal(list.length, 1);
  assert.equal(list[0].screen, 'board');
  assert.deepEqual(
    list[0].versions.map((v) => v.version),
    [1, 2],
  );
});

test('saveMockup refuses HTML that loads an outside resource', async () => {
  const home = tmp();
  await assert.rejects(
    saveMockup({ home, id: 's1', screen: 'board', html: '<img src="http://x.test/a.png">', render }),
  );
  assert.deepEqual(listMockups({ home, id: 's1' }), []);
});

const line = (v) => `${JSON.stringify(v)}\n`;
const stream = (html, cost) =>
  [
    line({ type: 'system', subtype: 'init', session_id: 'd1' }),
    line({
      type: 'assistant',
      session_id: 'd1',
      message: { role: 'assistant', content: [{ type: 'text', text: `Here.\n\`\`\`html\n${html}\n\`\`\`` }] },
    }),
    line({
      type: 'result',
      subtype: 'success',
      is_error: false,
      session_id: 'd1',
      result: `\`\`\`html\n${html}\n\`\`\``,
      total_cost_usd: cost,
    }),
  ].join('');

function fakeClaude(streams) {
  const queue = [...streams];
  return (command, argv) => {
    const child = new EventEmitter();
    child.pid = process.pid;
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.stdin = new PassThrough();
    child.kill = () => true;
    const out = Array.isArray(argv) ? (queue.shift() ?? '') : '';
    setImmediate(() => {
      child.stdout.end(out);
      child.stderr.end();
      setImmediate(() => {
        child.exitCode = 0;
        child.emit('exit', 0, null);
        child.emit('close', 0, null);
      });
    });
    return child;
  };
}

const input = { screen: 'board', ask: 'a calmer board', spec: [], decisions: [], shot: null, css: 'body{}' };

test('a designer turn returns the HTML, the answer and the cost', async () => {
  const root = tmp();
  const spawn = fakeClaude([stream(GOOD, 0.05)]);
  const out = await designTurn({ root, spawn, cfg: {}, provider: 'claude' }, null, input);
  assert.ok(out.html.includes('<style>'));
  assert.deepEqual(mockupErrors(out.html), []);
  assert.ok(Math.abs(out.cost - 0.05) < 1e-9);
  assert.equal(typeof out.answer, 'string');
});

test('a designer turn whose HTML loads an outside resource redraws once, then fails', async () => {
  const root = tmp();
  const bad = '<img src="https://x.test/a.png">';
  const spawn = fakeClaude([stream(bad, 0.05), stream(GOOD, 0.05)]);
  const first = await designTurn({ root, spawn, cfg: {}, provider: 'claude' }, null, input);
  const errors = mockupErrors(first.html);
  assert.ok(errors.length > 0);
  const redraw = await designTurn({ root, spawn, cfg: {}, provider: 'claude' }, null, { ...input, errors });
  assert.deepEqual(mockupErrors(redraw.html), []);
  const failing = fakeClaude([stream(bad, 0.05), stream(bad, 0.05)]);
  const a = await designTurn({ root, spawn: failing, cfg: {}, provider: 'claude' }, null, input);
  const b = await designTurn({ root, spawn: failing, cfg: {}, provider: 'claude' }, null, {
    ...input,
    errors: mockupErrors(a.html),
  });
  assert.ok(mockupErrors(b.html).length > 0);
});

test('GET /plan/mockup sends the CSP header; unknown screen or version is 404', async (t) => {
  const home = tmp();
  const root = tmp();
  const saved = await saveMockup({ home, id: 's1', screen: 'board', html: GOOD, render });
  assert.equal(saved.version, 1);
  const server = await startServer({ root, port: 0, home, spawn: fakeClaude([]) });
  t.after(() => server.close());
  await server.loaded?.();
  const url = server.url.replace(/\/$/u, '');
  const ok = await fetch(`${url}/plan/mockup?id=s1&screen=board&v=1`);
  assert.equal(ok.status, 200);
  assert.equal(
    ok.headers.get('content-security-policy'),
    "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:",
  );
  assert.equal(await ok.text(), GOOD);
  const png = await fetch(`${url}/plan/mockup.png?id=s1&screen=board&v=1`);
  assert.equal(png.status, 200);
  assert.equal((await fetch(`${url}/plan/mockup?id=s1&screen=nope&v=1`)).status, 404);
  assert.equal((await fetch(`${url}/plan/mockup?id=s1&screen=board&v=9`)).status, 404);
});

const SCREENS = JSON.stringify([
  { id: 'map', title: 'Map', view: 'map', width: 1440, fixture: 'f/map', exists: true },
  { id: 'phone', title: 'Map on a phone', view: 'map', width: 390, theme: 'light', fixture: 'f/map', exists: false },
]);
const decision = (over) => ({ id: 'screens', question: 'Screens', status: 'settled', answer: SCREENS, ...over });

test('screensOf returns the screens of a settled Screens decision, theme dark unless light', () => {
  const screens = screensOf([{ id: 'other', question: 'Other', status: 'settled', answer: 'x' }, decision()]);
  assert.equal(screens.length, 2);
  assert.deepEqual(screens[0], {
    id: 'map',
    title: 'Map',
    view: 'map',
    width: 1440,
    theme: 'dark',
    fixture: 'f/map',
    exists: true,
  });
  assert.equal(screens[1].theme, 'light');
  assert.equal(screens[1].exists, false);
});

test('screensOf is empty without a settled Screens decision or without a screen', () => {
  assert.deepEqual(screensOf([]), []);
  assert.deepEqual(screensOf([{ id: 'a', question: 'A', status: 'settled', answer: 'x' }]), []);
  assert.deepEqual(screensOf([decision({ status: 'asking', answer: null })]), []);
  assert.deepEqual(screensOf([decision({ answer: '[]' })]), []);
});
