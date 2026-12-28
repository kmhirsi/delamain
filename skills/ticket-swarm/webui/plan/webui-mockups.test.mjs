import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { designMessage, designTurn, proseOf } from './webui-design-turn.mjs';
import {
  componentScreens,
  listMockups,
  mockupErrors,
  mockupFile,
  mockupPicture,
  saveMockup,
  screensFor,
  screensOf,
  undrawnOf,
} from './webui-mockups.mjs';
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

const broken = async () => {
  throw new Error('no browser');
};

test('saveMockup lists a version once its picture is made, also when the picture fails', async () => {
  const home = tmp();
  const seen = [];
  const versions = () => listMockups({ home, id: 's1' }).flatMap((one) => one.versions.map((v) => v.version));
  const watched = async (htmlPath, pngPath) => {
    seen.push([versions(), readFileSync(htmlPath, 'utf8') === GOOD]);
    writeFileSync(pngPath, 'PNG');
  };
  await saveMockup({ home, id: 's1', screen: 'board', html: GOOD, render: watched });
  assert.deepEqual(seen, [[[], true]]);
  assert.deepEqual(versions(), [1]);
  const forms = [
    { id: 'desktop-dark', width: 1440, theme: 'dark', main: true },
    { id: 'phone-dark', width: 390, theme: 'dark' },
  ];
  const saved = await saveMockup({ home, id: 's1', screen: 'board', html: GOOD, render: broken, crop: true, forms });
  assert.deepEqual(versions(), [1, 2]);
  assert.equal(saved.version, 2, 'the drawing is kept: only its picture is missing');
  assert.equal(saved.noPicture, 'no browser');
  assert.deepEqual([saved.cropped, saved.forms], [true, forms], 'what the picture needs later is kept');
});

const until = async (ask) => {
  const found = ask();
  if (!found?.making) {
    return found;
  }
  await new Promise((resolve) => setImmediate(resolve));
  return until(ask);
};

test('mockupPicture makes a missing picture once, one at a time, from the saved drawing', async () => {
  const home = tmp();
  await saveMockup({ home, id: 's1', screen: 'board', html: GOOD, render: broken });
  await saveMockup({ home, id: 's1', screen: 'map', html: GOOD, render: broken });
  let open = 0;
  const drawn = [];
  const slow = async (htmlPath, pngPath, options) => {
    open += 1;
    assert.equal(open, 1, 'one browser at a time');
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(readFileSync(htmlPath, 'utf8'), GOOD);
    writeFileSync(pngPath, 'PNG');
    drawn.push(options);
    open -= 1;
  };
  const ask = (screen) => () => mockupPicture({ home, id: 's1', screen, v: 1, render: slow });
  assert.deepEqual(ask('board')(), { making: true });
  assert.deepEqual(ask('board')(), { making: true });
  assert.deepEqual(ask('map')(), { making: true });
  assert.equal(path.basename((await until(ask('board'))).file), 'v1.png');
  assert.equal(path.basename((await until(ask('map'))).file), 'v1.png');
  assert.deepEqual(drawn, [
    { width: 1440, theme: 'dark', crop: false },
    { width: 1440, theme: 'dark', crop: false },
  ]);
  assert.equal(mockupPicture({ home, id: 's1', screen: 'board', v: 9, render: slow }), null);
  assert.equal(mockupPicture({ home, id: 's1', screen: 'board', v: 1, form: 'phone-dark', render: slow }), null);
});

test('mockupPicture says why a picture failed, and tries again the next time', async () => {
  const home = tmp();
  await saveMockup({ home, id: 's1', screen: 'board', html: GOOD, render: broken });
  const ask = (draw) => () => mockupPicture({ home, id: 's1', screen: 'board', v: 1, render: draw });
  assert.deepEqual(await until(ask(broken)), { error: 'no browser' });
  assert.equal(path.basename((await until(ask(render))).file), 'v1.png');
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

test('proseOf keeps the words of an answer and drops the HTML it draws', () => {
  assert.equal(
    proseOf('Drew B1: chips in one line.\n```html\n<!doctype html><html></html>\n```\nIt adds no colour.'),
    'Drew B1: chips in one line.\n\nIt adds no colour.',
  );
  assert.equal(proseOf('Here.\n<!doctype html><html><body></body></html>'), 'Here.');
  assert.equal(proseOf('Cut off.\n```html\n<!doctype html><html>'), 'Cut off.');
  assert.equal(proseOf(null), '');
});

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

test('componentScreens: one mockup target per new or extended component, none for a reused one', () => {
  const impact = {
    components: [
      { name: 'Lens tab', change: 'new', note: 'a tab per lens' },
      { name: 'Chips', change: 'extend' },
      { name: 'Buttons', change: 'reused' },
      { name: 'Lens  tab', change: 'new' },
      { name: '', change: 'new' },
    ],
  };
  const parts = componentScreens(impact);
  assert.deepEqual(
    parts.map((p) => [p.id, p.title, p.component, p.exists, p.view]),
    [
      ['component-lens-tab', 'Lens tab component', 'Lens tab', false, 'ui'],
      ['component-chips', 'Chips component', 'Chips', true, 'ui'],
    ],
  );
  assert.equal(parts[0].note, 'a tab per lens');
  assert.deepEqual(componentScreens(null), []);
});

test('screensFor puts the component mockups after the screens; components: false leaves them out', () => {
  const session = {
    decisions: [decision()],
    addedScreens: [{ id: 'extra', title: 'Extra' }],
    impact: { components: [{ name: 'Chips', change: 'extend' }] },
  };
  assert.deepEqual(
    screensFor(session).map((s) => s.id),
    ['map', 'phone', 'extra', 'component-chips'],
  );
  assert.deepEqual(
    screensFor(session, { components: false }).map((s) => s.id),
    ['map', 'phone', 'extra'],
  );
  const taken = { ...session, addedScreens: [{ id: 'component-chips', title: 'Mine' }] };
  assert.deepEqual(
    screensFor(taken)
      .filter((s) => s.id === 'component-chips')
      .map((s) => s.title),
    ['Mine'],
  );
});

test('undrawnOf: the screens and component mockups with no version, so Draw starts no turn for a drawn one', async () => {
  const home = tmp();
  const session = {
    id: 's1',
    decisions: [decision()],
    impact: {
      components: [
        { name: 'Chips', change: 'extend' },
        { name: 'Buttons', change: 'reused' },
      ],
    },
  };
  assert.deepEqual(
    undrawnOf({ home, session }).map((s) => s.id),
    ['map', 'phone', 'component-chips'],
  );
  await saveMockup({ home, id: 's1', screen: 'map', html: GOOD, render });
  await saveMockup({ home, id: 's1', screen: 'phone', html: GOOD, render });
  assert.deepEqual(
    undrawnOf({ home, session }).map((s) => s.id),
    ['component-chips'],
  );
  await saveMockup({ home, id: 's1', screen: 'component-chips', html: GOOD, render });
  assert.deepEqual(undrawnOf({ home, session }), []);
});

test('designMessage asks for a screen, or for a component alone in its states and variants', () => {
  const screen = designMessage({ screen: { id: 'map', title: 'Map', view: 'map', width: 1440 } });
  assert.match(screen, /^Draw one mockup of this screen/u);
  assert.match(screen, /SCREEN:\n.*"title": "Map"/su);
  const [part] = componentScreens({ components: [{ name: 'Lens tab', change: 'new', note: 'a tab per lens' }] });
  const drawn = designMessage({ screen: part });
  assert.match(drawn, /^Draw one mockup of the Lens tab component alone/u);
  assert.match(drawn, /each of its states and variants/u);
  assert.match(drawn, /It is new\./u);
  assert.match(drawn, /COMPONENT:\n.*"name": "Lens tab".*"change": "new".*"note": "a tab per lens"/su);
  assert.doesNotMatch(drawn, /SCREEN:/u);
  const [extended] = componentScreens({ components: [{ name: 'Chips', change: 'extend' }] });
  assert.match(designMessage({ screen: extended }), /draw it as it is today, then the new states/u);
});

test('designMessage gives each state its own titled figure, and names the forms it is drawn in', () => {
  const [part] = componentScreens({ components: [{ name: 'Chips', change: 'new' }] });
  assert.match(designMessage({ screen: part }), /its own `<figure>`.*No two figures on the sheet share a title/su);
  const forms = {
    devices: ['Browser'],
    os: ['Linux', 'Windows'],
    forms: [
      { id: 'desktop-dark', label: 'Desktop, dark', width: 1440, theme: 'dark', main: true },
      { id: 'phone-light', label: 'Phone, light', width: 390, theme: 'light' },
    ],
  };
  const message = designMessage({ screen: { id: 'map', title: 'Map', width: 1440 }, ask: 'Make it calmer', forms });
  assert.match(message, /THE APP RUNS ON: Browser, on Linux and Windows./u);
  assert.match(message, /Desktop, dark \(1440 wide\); Phone, light \(390 wide\)/u);
  assert.ok(message.indexOf('THE APP RUNS ON') < message.indexOf('Make it calmer'), 'the forms come before the ask');
  assert.doesNotMatch(designMessage({ screen: { id: 'map', title: 'Map' } }), /THE APP RUNS ON/u);
});

test('saveMockup draws each extra form beside the main one, and mockupFile serves it', async () => {
  const home = tmp();
  const seen = [];
  const drawEach = async (htmlPath, pngPath, opts) => {
    seen.push([path.basename(pngPath), opts.width, opts.theme]);
    if (opts.width === 390 && opts.theme === 'light') {
      throw new Error('no browser');
    }
    writeFileSync(pngPath, 'PNG');
  };
  const forms = [
    { id: 'desktop-dark', width: 1440, theme: 'dark', main: true },
    { id: 'desktop-light', width: 1440, theme: 'light' },
    { id: 'phone-dark', width: 390, theme: 'dark' },
    { id: 'phone-light', width: 390, theme: 'light' },
  ];
  const saved = await saveMockup({ home, id: 's1', screen: 'board', html: GOOD, render: drawEach, forms });
  assert.deepEqual(seen.map(([name]) => name).toSorted(), [
    'v1.desktop-light.png',
    'v1.phone-dark.png',
    'v1.phone-light.png',
    'v1.png',
  ]);
  assert.deepEqual(
    saved.forms.map((f) => f.id),
    ['desktop-dark', 'desktop-light', 'phone-dark'],
    'a form that failed to draw is left out',
  );
  assert.equal(
    path.basename(mockupFile({ home, id: 's1', screen: 'board', v: 1, kind: 'png', form: 'phone-dark' })),
    'v1.phone-dark.png',
  );
  assert.equal(mockupFile({ home, id: 's1', screen: 'board', v: 1, kind: 'png', form: 'phone-light' }), null);
  assert.equal(mockupFile({ home, id: 's1', screen: 'board', v: 1, kind: 'png', form: '../x' }), saved.png);
  const one = await saveMockup({ home, id: 's1', screen: 'board', html: GOOD, render, forms: forms.slice(0, 1) });
  assert.equal(one.forms, undefined);
});
