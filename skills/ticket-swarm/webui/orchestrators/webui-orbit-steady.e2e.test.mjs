import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { startServer } from '../server/webui-server.mjs';
import { closeBrowser, launchBrowser } from '../../fixtures/browser.mjs';
import { removeLater } from '../../fixtures/remove-later.mjs';

const FIXTURE = path.join(import.meta.dirname, '../..', 'fixtures', 'webui');
const BLANK = '/orbit-blank';

let chrome = null;
const HAS_PLAYWRIGHT = (() => {
  try {
    createRequire(import.meta.url).resolve('playwright-core');
    return true;
  } catch {
    return false;
  }
})();

const SKIP = HAS_PLAYWRIGHT
  ? await (chrome = launchBrowser()).then(
      () => false,
      (error) => `no browser can start: ${error.message.split('\n')[0]}`,
    )
  : 'playwright-core not installed';

after(async () => {
  const browser = await chrome?.catch(() => null);
  await closeBrowser(browser);
});

const exec = async () => {
  await sleep(0);
  return { code: 0, out: '' };
};

async function serve(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'orbit-steady-'));
  t.after(() => removeLater(root));
  cpSync(FIXTURE, root, { recursive: true });
  const home = mkdtempSync(path.join(tmpdir(), 'orbit-steady-home-'));
  t.after(() => removeLater(home));
  const server = await startServer({ root, port: 0, exec, spawn: () => null, kill: () => {}, home });
  t.after(() => server.close());
  await server.loaded();
  return server.url.replace(/\/$/u, '');
}

function modelOf({ cost, agents }) {
  return {
    features: [
      {
        n: 7,
        title: 'Six stories walk to the end',
        tickets: agents.map((a) => ({ n: a.ticket, title: `Ticket ${a.ticket}`, state: 'progress' })),
      },
    ],
    hive: {
      orchestrators: [{ parent: 7, state: 'turn', model: 'opus', costUsd: cost, lastAction: `spent ${cost}` }],
      agents: agents.map((a) => ({ key: `p7-${a.ticket}-${a.role}`, effort: 'high', ...a })),
    },
    inbox: [],
  };
}

const CREW = [
  { ticket: 11, role: 'coder', model: 'sonnet' },
  { ticket: 12, role: 'tester', model: 'haiku' },
];

test(
  'an update that changes nothing the orbs show leaves their elements and canvases alone',
  { timeout: 60e3, skip: SKIP },
  async (t) => {
    const url = await serve(t);
    const browser = await chrome;
    const context = await browser.newContext({ viewport: { width: 1000, height: 700 } });
    t.after(() => context.close());
    await context.route(`${url}${BLANK}`, (route) =>
      route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }),
    );
    const page = await context.newPage();
    page.setDefaultTimeout(8e3);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`${url}${BLANK}`);
    const result = await page.evaluate(
      async ({ first, same, more, fewer }) => {
        const orbit = await import('/v2/shell/orbit.mjs');
        const ring = document.querySelector('.orbit-ring');
        const faces = () => [...ring.querySelectorAll('.orbit-disc canvas, .orbit-mini canvas')];
        const nodes = () => [...ring.querySelectorAll('.orbit-member, .orbit-orb, .orbit-mini')];
        orbit.orbitAt({ x: 500, y: 300 }, true);
        orbit.orbitUpdate(first, {});
        const before = [...nodes(), ...faces()];
        const changes = [];
        const watch = new MutationObserver((records) => changes.push(...records));
        watch.observe(ring, { childList: true, subtree: true });
        orbit.orbitUpdate(same, {});
        orbit.orbitUpdate(same, {});
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
        const quiet = watch.takeRecords().concat(changes).length;
        const kept = before.every((el) => el.isConnected);
        orbit.orbitUpdate(more, {});
        const added =
          nodes().length - before.filter((el) => el.matches('.orbit-member, .orbit-orb, .orbit-mini')).length;
        const stayed = before.every((el) => el.isConnected);
        orbit.orbitUpdate(fewer, {});
        const left = ring.querySelectorAll('.orbit-mini').length;
        const stillThere = before
          .filter((el) => !el.closest('.orbit-mini[data-key="p7-12-tester"]'))
          .every((el) => el.isConnected);
        watch.disconnect();
        return { quiet, kept, added, stayed, left, stillThere };
      },
      {
        first: modelOf({ cost: 1, agents: CREW }),
        same: modelOf({ cost: 2, agents: CREW.map((a) => ({ ...a, lastAction: 'busy' })) }),
        more: modelOf({ cost: 3, agents: [...CREW, { ticket: 13, role: 'reviewer', model: 'opus' }] }),
        fewer: modelOf({ cost: 4, agents: [CREW[0]] }),
      },
    );
    assert.deepEqual(errors, []);
    assert.equal(result.quiet, 0, 'an update that changed nothing shown rebuilt the orbs');
    assert.ok(result.kept, 'an orb or a canvas was replaced by an update that changed nothing shown');
    assert.equal(result.added, 1, 'a new agent did not add exactly one mini orb');
    assert.ok(result.stayed, 'a new agent replaced the orbs that were already there');
    assert.equal(result.left, 1, 'an agent that left kept its mini orb');
    assert.ok(result.stillThere, 'an agent that left replaced the orbs that stayed');
  },
);
