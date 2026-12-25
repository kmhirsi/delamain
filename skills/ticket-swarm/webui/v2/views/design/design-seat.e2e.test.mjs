import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { closeBrowser, launchBrowser } from '../../../../fixtures/browser.mjs';
import { places as dirs } from '../../../../fixtures/plan-session.mjs';
import { startServer } from '../../../server/webui-server.mjs';
import { MAP } from './design-map.fixture.mjs';

const SEAT = '#feature/12?lens=story';
const IMPACT = {
  story: { text: '', stories: [] },
  places: [
    { id: 'plan', change: 'extend', note: 'A box for the idea.' },
    { id: 'phones', change: 'new', name: 'Phones', note: 'Pairs a phone.' },
    { id: 'nowhere', change: 'modify', name: 'Nowhere' },
  ],
  ways: [{ from: 'plan', to: 'phones', change: 'new', label: 'Opens the phones' }],
  screens: [{ id: 'phones', title: 'Phones page', place: 'phones' }],
};

let browser;
before(async () => {
  browser = await launchBrowser();
});
after(async () => {
  await closeBrowser(browser);
});

function capture(root) {
  const dir = path.join(root, '.claude', 'journeys');
  const map = {
    ...MAP,
    places: MAP.places.map((one) => Object.assign(structuredClone(one), { controls: 0, gaps: [], spots: [] })),
  };
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>Journeys</title>');
  writeFileSync(
    path.join(dir, 'map.json'),
    JSON.stringify({
      kinds: [{ id: 'web-pc', name: 'PC web', target: true }],
      schemes: ['dark', 'light'],
      maps: { 'web-pc-dark': map, 'web-pc-light': map },
    }),
  );
  return dir;
}

async function open(t, name, { captured = true } = {}) {
  const { root, home } = dirs(t, name);
  const dir = captured ? capture(root) : null;
  const server = await startServer({
    root,
    port: 0,
    home,
    exec: async () => ({ code: 0, out: '' }),
    journeysOwn: true,
  });
  t.after(() => server.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  t.after(() => page.close());
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${server.url}${SEAT}`);
  await page.evaluate(async (impact) => {
    const { setExtras } = await import('/v2/shell/seat.mjs');
    const { contractItems } = await import('/v2/views/contract/contract-items.mjs');
    const { render } = await import('/v2/views/design/design.mjs');
    const el = document.createElement('div');
    el.id = 'host';
    el.className = 'ct-host';
    Object.assign(el.style, { position: 'fixed', inset: '0', zIndex: '99', background: 'black' });
    document.body.append(el);
    const picked = [];
    const helds = {};
    const extras = { n: 0, state: null };
    const show = () => {
      if (!location.hash.startsWith('#feature/')) {
        el.remove();
        return null;
      }
      document.body.append(el);
      helds[location.hash.split('?')[0]] ??= { at: null };
      const items = contractItems(impact).story.map((one) => Object.assign(one, { state: extras.state }));
      setExtras('design', {
        key: `${location.hash.split('?')[0]} ${extras.state}`,
        impact,
        items,
        held: helds[location.hash.split('?')[0]],
        title: 'UX',
        lead: 'As a reader',
        top: () => [],
        foot: () => [],
        onPick: (one) => picked.push(one?.key ?? null),
      });
      return render(el, null, { redraw: show });
    };
    globalThis.seat = { picked, show, extras };
    addEventListener('hashchange', () => void show());
    await show();
  }, IMPACT);
  return { page, errors, server, dir, host: page.locator('#host') };
}

const hashOf = (page) => page.evaluate(() => location.hash);
const cameraOf = (page) => page.locator('#host .dz-world').evaluate((el) => el.style.transform);
const boxOf = (host, selector) => host.locator(selector).boundingBox();
const apart = (a, b) => a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;

test('a seated map shows the contract, picks from both sides, and stays in its host', async (t) => {
  const { page, errors, host } = await open(t, 'design-seat');
  await host.locator('.dz-place[data-id="phones"][data-ghost]').waitFor();
  assert.deepEqual(
    await host
      .locator('.dz-place[data-agreed]')
      .evaluateAll((all) => all.map((one) => [one.dataset.id, one.dataset.tone])),
    [
      ['plan', 'blue'],
      ['phones', 'green'],
    ],
  );
  assert.match(await host.locator('.dz-place[data-id="phones"] .dz-bubble').innerText(), /Mockup: Phones page/u);
  assert.match(await host.locator('.ct-list [data-key="place:nowhere"]').innerText(), /Not on the map/u);
  assert.equal(await host.locator('.dz-draft').count(), 0);

  const opened = await cameraOf(page);
  await host.locator('.ct-list [data-key="place:phones"]').click();
  assert.notEqual(await cameraOf(page), opened);
  assert.equal(await hashOf(page), SEAT);
  assert.equal(await host.locator('.dz-place[data-picked]').getAttribute('data-id'), 'phones');

  await host.locator('.dz-place[data-id="plan"]').press('Enter');
  await host.locator('.dz-side h2').waitFor();
  assert.equal(await hashOf(page), `${SEAT}&place=plan`);
  await host.locator('.ct-list [data-key="place:plan"][aria-pressed="true"]').waitFor();
  assert.deepEqual(await page.evaluate(() => globalThis.seat.picked), ['place:phones', 'place:plan']);
  assert.equal(apart(await boxOf(host, '.dz-side'), await boxOf(host, '.ct-box')), true);

  await host.locator('.dz-side .kit-head a').click();
  await host.locator('.dz-side').waitFor({ state: 'hidden' });
  assert.equal(await host.locator('.ct-list [aria-pressed="true"]').count(), 0);

  await host.locator('.kit-pick > summary').click();
  await host.locator('.kit-list details[data-category="build"] > summary').click();
  await host.locator('.dz-story').first().click();
  await host.locator('.dz-dock').waitFor();
  await host.getByRole('button', { name: 'Next step (Right)' }).click();
  await page.waitForFunction(() => location.hash.includes('step='));
  assert.equal(await hashOf(page), `${SEAT}&walk=loop&step=idea`);
  const [side, dock, box] = await Promise.all(['.dz-side', '.dz-dock', '.ct-box'].map((one) => boxOf(host, one)));
  assert.equal(apart(side, box), true);
  assert.equal(apart(dock, box), true);
  assert.deepEqual(errors, []);
});

test('the switch gives the plain map with no place moved, and a new state only recolours the marks', async (t) => {
  const { page, errors, host } = await open(t, 'design-switch');
  const placeAt = () => host.locator('.dz-place[data-id="ticket"]').getAttribute('style');
  await host.locator('.ct-box').waitFor();
  const at = await placeAt();
  await page.evaluate(() => {
    document.querySelector('#host .dz-stage').dataset.mine = '';
    globalThis.seat.extras.state = 'missing';
    return globalThis.seat.show();
  });
  assert.equal(await host.locator('.dz-place[data-agreed][data-tone="red"]').count(), 2);
  assert.equal(await host.locator('.dz-stage[data-mine]').count(), 1);
  const agreed = host.getByRole('switch', { name: 'Contract' });
  await agreed.press('Space');
  assert.equal(await host.locator(':is(.ct-box, [data-agreed], [data-ghost], .dz-change)').count(), 0);
  assert.equal(await placeAt(), at);
  await page.keyboard.press('Space');
  assert.equal(await host.locator('.dz-place[data-agreed]').count(), 2);
  assert.deepEqual(errors, []);
});

test('nothing of a host is left in the view alone or in another host', async (t) => {
  const { page, errors, host } = await open(t, 'design-leak');
  await host.locator('.ct-list [data-key="place:phones"]').click();
  const held = await cameraOf(page);
  await page.evaluate(() => {
    location.hash = '#design';
  });
  await page.locator('#view .dz-place').first().waitFor();
  assert.equal(
    await page.locator('#view :is(.ct-box, [data-agreed], [data-ghost], [data-picked], .dz-change)').count(),
    0,
  );
  assert.equal(await page.locator('#view .dz-place').count(), MAP.places.length);
  assert.equal(await page.getByRole('switch', { name: 'Contract' }).count(), 0);
  assert.equal(await page.locator('#view .dz-draft').count(), 1);
  await page.evaluate(() => {
    location.hash = '#feature/13?lens=story';
  });
  await host.locator('.dz-place[data-ghost]').waitFor();
  assert.equal(await host.locator('[data-picked], [aria-pressed="true"][data-key]').count(), 0);
  assert.notEqual(await cameraOf(page), held);
  assert.deepEqual(errors, []);
});

test('with no capture the seated page offers one and still lists what was agreed', async (t) => {
  const { errors, host } = await open(t, 'design-none', { captured: false });
  await host.getByRole('button', { name: 'Capture the screens' }).waitFor();
  assert.equal(await host.locator('.ct-list [data-key]').count(), 4);
  assert.equal(apart(await boxOf(host, '.dz-empty'), await boxOf(host, '.ct-box')), true);
  await host.locator('.ct-list [data-key="place:plan"]').click();
  assert.equal(await host.locator('.dz-draft').count(), 0);
  assert.deepEqual(errors, []);
});

test('a read of the map that failed is tried again on the next render', async (t) => {
  const { page, errors, host, dir } = await open(t, 'design-again');
  await host.locator('.ct-box').waitFor();
  await page.route('**/journeys/map.json**', (route) => route.fulfill({ status: 500, body: '{}' }));
  rmSync(path.join(dir, 'index.html'));
  writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>Again</title>');
  await page.evaluate(() => globalThis.seat.show());
  await host.locator('.dz-empty').waitFor();
  assert.equal(await host.locator('.ct-box').count(), 1);
  await page.unroute('**/journeys/map.json**');
  await page.evaluate(() => globalThis.seat.show());
  await host.locator('.dz-place[data-ghost]').waitFor();
  assert.equal(await host.locator('.dz-empty').count(), 0);
  assert.deepEqual(errors, []);
});
