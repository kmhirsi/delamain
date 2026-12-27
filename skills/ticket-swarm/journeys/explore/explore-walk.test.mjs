import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { closeBrowser } from '../../fixtures/browser.mjs';
import { browserOf, explore, Walker } from './explore.mjs';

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

async function walked(t, port, { routes = [], ...more } = {}) {
  const out = mkdtempSync(path.join(tmpdir(), 'walk-'));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  const { walker, report } = walkerOf(port, more);
  const deadline = Date.now() + 45e3;
  const found = await explore({ walker, out, routes, budget: walker.budget, deadline, say() {} });
  return { ...found, report, headings: found.states.map((one) => one.heading) };
}

const html = (response, body) => response.setHeader('content-type', 'text/html').end(`<!doctype html>${body}`);

const KEEP = `<h1>Start</h1><button onclick="fetch('/restart')">Restart</button>
<a href="/items/3/delete">Trash</a><button onclick="document.querySelector('h1').textContent = 'More'">More</button>`;

void test('on an app that already ran nothing is pressed or opened whose words could change data', SLOW, async (t) => {
  const asked = [];
  const answer = (request, response) => {
    asked.push(request.url);
    html(response, request.url === '/' ? KEEP : `<h1>${request.url}</h1>`);
  };
  const kept = await walked(t, (await serve(t, answer)).port, { running: true, routes: ['/items', '/log_out'] });
  assert.deepEqual(kept.headings, ['Start', 'More', '/items']);
  assert.deepEqual([...new Set(asked)].filter((one) => !one.includes('favicon')).toSorted(), ['/', '/items']);
  assert.deepEqual([...kept.skipped.keys()].toSorted(), ['/log_out', 'Restart', 'Trash']);
});

void test('a page that opens as another one the second time gets no ways of the first', SLOW, async (t) => {
  let loads = 0;
  const { port } = await serve(t, (request, response) => {
    loads += request.url === '/' ? 1 : 0;
    const first = loads <= 3;
    html(
      response,
      first
        ? "<h1>Welcome</h1><button onclick=\"document.querySelector('h1').textContent = 'Tour'\">Tour</button><button>Later</button>"
        : "<h1>Inbox</h1><button onclick=\"document.querySelector('h1').textContent = 'Letter'\">Read</button>",
    );
  });
  const found = await walked(t, port);
  assert.deepEqual(found.headings, ['Welcome', 'Tour']);
  assert.equal(found.skipped.get('Later'), 'the way back to its page led elsewhere');
});
