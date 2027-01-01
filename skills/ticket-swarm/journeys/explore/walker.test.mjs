import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { after, test } from 'node:test';
import { closeBrowser } from '../../fixtures/browser.mjs';
import { VARIANTS } from '../targets.mjs';
import { browserOf, rootsOf, Walker } from './explore.mjs';

const PAGE = `<!doctype html><title>Room</title><h1>Start</h1><button>Share</button><script>
const open = indexedDB.open('drawings', 1);
open.onsuccess = () => { window.held = open.result; };
document.querySelector('button').onclick = () => {
  document.querySelector('h1').textContent = 'Room';
  history.replaceState(null, '', '#room=1');
  addEventListener('beforeunload', (event) => event.preventDefault());
};
</script>`;

let chrome = null;
const SKIP = await (async () => {
  try {
    const { chromium } = await import('playwright-core');
    chrome = await browserOf(chromium);
    return false;
  } catch (error) {
    return `no browser can start: ${error.message.split('\n')[0]}`;
  }
})();

const SLOW = { timeout: 60e3, skip: SKIP };

after(() => closeBrowser(chrome));

void test(
  'a page that asks to stay, with its database open, does not stop the walk',
  {
    timeout: 60e3,
    skip: SKIP,
  },
  async (t) => {
    const server = createServer((_, response) => response.setHeader('content-type', 'text/html').end(PAGE));
    await new Promise((done) => {
      server.listen(0, '127.0.0.1', done);
    });
    t.after(() => server.close());
    const report = { blocked: new Set(), held: 0, errors: new Set() };
    const base = `http://127.0.0.1:${server.address().port}`;
    const walker = new Walker({ browser: chrome, base, report, budget: { controls: 20 } });
    const { context, page } = await walker.open(VARIANTS[0]);
    t.after(() => context.close());
    const start = { route: '/', presses: [] };
    const room = { route: '/', presses: [{ tag: 'button', label: 'Share', nth: 0 }] };

    const entered = await walker.reach(page, room);
    assert.equal(entered.ok, true, `it enters the room: ${JSON.stringify(entered)}`);
    assert.equal(await page.textContent('h1'), 'Room');
    assert.equal((await walker.reach(page, start)).ok, true, 'it leaves the page that asks to stay');
    assert.equal(await page.textContent('h1'), 'Start');

    await page.evaluate(() => {
      indexedDB.deleteDatabase('drawings');
    });
    const again = await Promise.race([
      walker.fresh(page).then(() => 'done'),
      new Promise((done) => {
        setTimeout(() => done('stuck'), 10e3).unref();
      }),
    ]);
    assert.equal(again, 'done', 'a delete that waits behind another one is not waited for');
  },
);

const SLUGGISH = `<!doctype html><h1>Start</h1><button>Open</button><script>
const button = document.querySelector('button');
button.onpointerdown = () => {
  const end = Date.now() + 4000;
  while (Date.now() < end);
};
button.onclick = () => { document.querySelector('h1').textContent = 'Open'; };
</script>`;

const COVERED = `<!doctype html><h1>Start</h1><button>Open</button>
<div style="position:fixed;inset:0"></div>`;

void test('a page that is slow to take a press is not a blocked control, a covered one is', SLOW, async (t) => {
  const { port } = await serve(t, (request, response) =>
    response.setHeader('content-type', 'text/html').end(request.url === '/covered' ? COVERED : SLUGGISH),
  );
  const { walker } = walkerOf(port);
  const { context, page } = await walker.open(VARIANTS[0]);
  t.after(() => context.close());
  const presses = [{ tag: 'button', label: 'Open', nth: 0 }];

  const slow = await walker.reach(page, { route: '/', presses });
  assert.equal(slow.ok, true, `the press lands: ${JSON.stringify(slow)}`);
  assert.equal(await page.textContent('h1'), 'Open');
  assert.equal((await walker.reach(page, { route: '/covered', presses })).lost?.kind, 'blocked');
});

const SAME = `<!doctype html><title>One</title><h1>Loading</h1><script>
setTimeout(() => {
  document.querySelector('h1').textContent = location.pathname === '/about' ? 'About' : 'Home';
}, 900);
</script>`;

void test(
  'a route that is missing or shows the page of another route is no start of its own, once the page is steady',
  { timeout: 60e3, skip: SKIP },
  async (t) => {
    const server = createServer((request, response) => {
      response.statusCode = request.url === '/gone' ? 404 : 200;
      response.setHeader('content-type', 'text/html').end(request.url === '/gone' ? 'Not found' : SAME);
    });
    await new Promise((done) => {
      server.listen(0, '127.0.0.1', done);
    });
    t.after(() => server.close());
    const report = { blocked: new Set(), held: 0, errors: new Set() };
    const base = `http://127.0.0.1:${server.address().port}`;
    const walker = new Walker({ browser: chrome, base, report, budget: { controls: 20 } });
    const { context, page } = await walker.open(VARIANTS[0]);
    t.after(() => context.close());
    const roots = await rootsOf({
      walker,
      page,
      routes: ['/about', '/gone', '/ghost', '#/ghost'],
      until: Date.now() + 40e3,
    });
    assert.deepEqual(roots, ['/', '/about']);
  },
);

async function controlsOf(t, html) {
  const server = createServer((_, response) => response.setHeader('content-type', 'text/html').end(html));
  await new Promise((done) => {
    server.listen(0, '127.0.0.1', done);
  });
  t.after(() => server.close());
  const report = { blocked: new Set(), held: 0, errors: new Set() };
  const base = `http://127.0.0.1:${server.address().port}`;
  const walker = new Walker({ browser: chrome, base, report, budget: { controls: 20 } });
  const { context, page } = await walker.open(VARIANTS[0]);
  t.after(() => context.close());
  await walker.reach(page, { route: '/', presses: [] });
  return (await walker.look(page)).controls;
}

void test('the words of a control are apart where the page draws them apart', SLOW, async (t) => {
  const html =
    '<!doctype html><button style="display:flex;text-transform:uppercase"><b>New game</b><small>Campaign</small></button><button>S<b>ave</b></button>';
  const controls = await controlsOf(t, html);
  assert.deepEqual(
    controls.map((one) => one.label),
    ['New game Campaign', 'Save'],
  );
});

void test('a control with no words of its own takes the label inside it', { timeout: 60e3, skip: SKIP }, async (t) => {
  const html = '<!doctype html><ul><li role="tab"><a aria-label="Search"><i>&nbsp;</i></a></li></ul>';
  const controls = await controlsOf(t, html);
  assert.deepEqual(
    controls.map((one) => one.label),
    ['Search'],
  );
});

void test('the first load of an app may take long, and one that never comes does not end the walk', SLOW, async (t) => {
  const seen = [];
  const server = createServer((request, response) => {
    seen.push(request.url);
    if (seen.length === 1) {
      setTimeout(() => response.setHeader('content-type', 'text/html').end('<h1>Start</h1>'), 700);
    }
  });
  await new Promise((done) => {
    server.listen(0, '127.0.0.1', done);
  });
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const report = { blocked: new Set(), held: 0, errors: new Set() };
  const base = `http://127.0.0.1:${server.address().port}`;
  const walker = new Walker({ browser: chrome, base, report, budget: { controls: 20 } });
  assert.equal(await walker.warm(), true);
  assert.equal(await walker.warm(300), false);
});

const QUERIES = `<!doctype html><h1>Loading</h1><p></p><script>
fetch('/api/query', { method: 'POST' })
  .then((answer) => answer.text())
  .then((text) => { document.querySelector('h1').textContent = text; })
  .catch(() => { document.querySelector('h1').textContent = 'No data'; });
fetch('/api/save', { method: 'POST' }).catch(() => { document.querySelector('p').textContent = 'not saved'; });
</script>`;

void test(
  'a path named as one that only reads gets its POST through, a save stays held, and the walk waits for the answer',
  { timeout: 60e3, skip: SKIP },
  async (t) => {
    const asked = [];
    const server = createServer((request, response) => {
      if (request.method !== 'POST') {
        response.setHeader('content-type', 'text/html').end(QUERIES);
        return;
      }
      asked.push(request.url);
      setTimeout(() => response.end('42 users'), 1800);
    });
    await new Promise((done) => {
      server.listen(0, '127.0.0.1', done);
    });
    t.after(() => server.close());
    const report = { blocked: new Set(), held: 0, errors: new Set() };
    const base = `http://127.0.0.1:${server.address().port}`;
    const walker = new Walker({
      browser: chrome,
      base,
      report,
      budget: { controls: 20 },
      reads: ['/api/query'],
    });
    const { context, page } = await walker.open(VARIANTS[0]);
    t.after(() => context.close());
    await page.goto(base);
    await walker.steady(page);
    assert.equal(await page.textContent('h1'), '42 users');
    assert.equal(await page.textContent('p'), 'not saved');
    assert.deepEqual(asked, ['/api/query']);
    assert.equal(report.held, 1);
  },
);

async function serve(t, answer, host = '127.0.0.1') {
  const server = createServer(answer);
  await new Promise((done) => {
    server.listen(0, host, done);
  });
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return { server, port: server.address().port };
}

function walkerOf(port, more = {}) {
  const report = { blocked: new Set(), held: 0, sockets: new Set(), errors: new Set() };
  const base = `http://127.0.0.1:${port}`;
  const budget = { controls: 20, states: 20, perRoot: 20, danger: 5 };
  return { report, base, walker: new Walker({ browser: chrome, base, report, budget, ...more }) };
}

const html = (response, body) => response.setHeader('content-type', 'text/html').end(`<!doctype html>${body}`);

void test('a redirect does not take the walk to another computer', SLOW, async (t) => {
  const other = Object.values(networkInterfaces())
    .flat()
    .find((one) => one.family === 'IPv4' && !one.internal)?.address;
  const asked = [];
  const far = await serve(t, (request, response) => html(response, asked.push(request.url)), '0.0.0.0');
  const { port } = await serve(t, (request, response) => {
    if (request.url === '/name') {
      response.writeHead(302, { location: 'http://elsewhere.example/' }).end();
    } else if (request.url === '/number') {
      response.writeHead(302, { location: `http://${other}:${far.port}/` }).end();
    } else {
      html(response, '<h1>Start</h1>');
    }
  });
  const { walker, report } = walkerOf(port);
  const { context, page } = await walker.open(VARIANTS[0]);
  t.after(() => context.close());
  assert.equal((await walker.reach(page, { route: '/name', presses: [] })).ok, false);
  if (other) {
    assert.equal((await walker.reach(page, { route: '/number', presses: [] })).ok, false);
  }
  assert.deepEqual(asked, []);
  assert.deepEqual([...report.blocked], ['elsewhere.example', ...(other ? [other] : [])]);
  assert.equal((await walker.reach(page, { route: '/', presses: [] })).ok, true);
});

const SOCKETS = `<h1>Start</h1><script>
for (const url of ['ws://' + location.host + '/save', 'ws://' + location.host + '/read', 'ws://elsewhere.example/']) {
  const socket = new WebSocket(url);
  socket.onopen = () => socket.send('write');
}
</script>`;

async function talk(t, running) {
  const said = [];
  const { server, port } = await serve(t, (_, response) => html(response, SOCKETS));
  server.on('upgrade', (request, socket) => {
    const key = createHash('sha1')
      .update(`${request.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');
    socket.on('error', () => {});
    socket.on('data', (data) => data[0] === 0x81 && said.push(request.url));
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${key}\r\n\r\n`,
    );
  });
  const { walker, base, report } = walkerOf(port, { running, reads: ['/read'] });
  const { context, page } = await walker.open(VARIANTS[0]);
  t.after(() => context.close());
  await page.goto(base);
  await page.waitForTimeout(1500);
  return { said: said.toSorted(), report };
}

void test(
  'what a page sends over a web socket to an app that already ran is held, but for a path that only reads',
  SLOW,
  async (t) => {
    const { said, report } = await talk(t, true);
    assert.deepEqual(said, ['/read']);
    assert.deepEqual([...report.sockets], ['/save']);
    assert.equal(report.held, 1);
    assert.deepEqual([...report.blocked], ['elsewhere.example']);
  },
);

void test('the app the walk started itself keeps its web sockets, and none goes to another host', SLOW, async (t) => {
  const { said, report } = await talk(t, false);
  assert.deepEqual(said, ['/read', '/save']);
  assert.equal(report.held, 0);
  assert.deepEqual([...report.blocked], ['elsewhere.example']);
});

void test(
  'a route found late is walked after the others, and pages that differ far down are two pages',
  SLOW,
  async (t) => {
    const long = 'word '.repeat(2000);
    const { port } = await serve(t, (request, response) => {
      response.statusCode = request.url === '/gone' ? 404 : 200;
      html(response, `<title>Notes</title><p>${long}</p><p>${request.url}</p>`);
    });
    const { walker } = walkerOf(port);
    const { context, page } = await walker.open(VARIANTS[0]);
    t.after(() => context.close());
    const routes = ['/one', '/two'];
    assert.deepEqual(await rootsOf({ walker, page, routes, until: Date.now() + 40e3 }), ['/', '/one', '/two']);
    assert.deepEqual(await rootsOf({ walker, page, routes, until: 0 }), ['/', '/one', '/two']);
  },
);
