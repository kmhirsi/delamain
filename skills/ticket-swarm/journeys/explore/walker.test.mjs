import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { after, test } from 'node:test';
import { closeBrowser, launchBrowser } from '../../fixtures/browser.mjs';
import { VARIANTS } from '../targets.mjs';
import { rootsOf, Walker } from './explore.mjs';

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
    createRequire(import.meta.url).resolve('playwright-core');
    chrome = await launchBrowser();
    return false;
  } catch (error) {
    return `no browser can start: ${error.message.split('\n')[0]}`;
  }
})();

const SLOW = { timeout: 60e3, skip: SKIP };

after(() => closeBrowser(chrome));

async function enter(walker, page, walk, tries = 4) {
  const got = await walker.reach(page, walk);
  return got.lost?.kind === 'blocked' && tries > 1 ? enter(walker, page, walk, tries - 1) : got;
}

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

    const entered = await enter(walker, page, room);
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

void test('a control with no words of its own takes the label inside it', { timeout: 60e3, skip: SKIP }, async (t) => {
  const html = '<!doctype html><ul><li role="tab"><a aria-label="Search"><i>&nbsp;</i></a></li></ul>';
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
  const { controls } = await walker.look(page);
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
