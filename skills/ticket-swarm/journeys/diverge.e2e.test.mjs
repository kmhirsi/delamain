import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { closeBrowser, launchBrowser } from '../fixtures/browser.mjs';
import { divergenceOf, divergenceWords, probeOf } from './diverge.mjs';

const PAGE = `<!doctype html><style>
@media (max-width: 899px) { .findings { display: none; } #bell { display: none; } }
.over { position: fixed; right: 0; bottom: 0; width: 200px; height: 100px; }
#under { position: fixed; right: 20px; bottom: 20px; }
</style>
<div class="findings"><button class="finding">Open</button></div>
<button id="bell">Bell</button>
<button id="ok">Fine</button>
<button id="off" disabled>Off</button>
<button id="under">Under</button>
<div class="over"></div>`;

let chrome = null;
const SKIP = await (async () => {
  try {
    chrome = await launchBrowser();
    return false;
  } catch (error) {
    return `no browser can start: ${error.message.split('\n')[0]}`;
  }
})();
after(() => closeBrowser(chrome));

async function pageAt(t, width) {
  const page = await chrome.newPage({ viewport: { width, height: 700 } });
  t.after(() => page.close());
  await page.setContent(PAGE);
  return page;
}

void test('a control that shows is fine; one that is not in the page is missing', { skip: SKIP }, async (t) => {
  const page = await pageAt(t, 1200);
  assert.equal((await probeOf(page, '#ok')).kind, 'ok');
  assert.equal((await probeOf(page, '#absent')).kind, 'missing');
  assert.equal((await probeOf(page, 'button:has-text("Fine")')).kind, 'ok', 'a selector of the walk, not only CSS');
});

void test('a control hidden at the width of a phone names the rule and the breakpoint', { skip: SKIP }, async (t) => {
  const page = await pageAt(t, 390);
  const found = await probeOf(page, '.finding');
  assert.deepEqual(
    { kind: found.kind, by: found.by, media: found.media },
    { kind: 'hidden', by: '.findings', media: '(max-width: 899px)' },
  );
  assert.equal(divergenceWords(found), '.finding is in the page and hidden by .findings at (max-width: 899px).');
  assert.equal((await probeOf(page, '#bell')).by, '#bell');
});

void test('a disabled or a covered control is blocked, and says by what', { skip: SKIP }, async (t) => {
  const page = await pageAt(t, 1200);
  assert.deepEqual(await probeOf(page, '#off'), { selector: '#off', kind: 'blocked', by: 'disabled' });
  const covered = await probeOf(page, '#under');
  assert.equal(covered.kind, 'blocked');
  assert.equal(covered.by, 'div.over');
});

void test('the trigger of a step is looked at first, then what it waits for', { skip: SKIP }, async (t) => {
  const page = await pageAt(t, 390);
  assert.equal((await divergenceOf(page, { trigger: '.finding', settle: '#absent' })).kind, 'hidden');
  assert.equal((await divergenceOf(page, { settle: '#absent' })).kind, 'missing');
  assert.equal(await divergenceOf(page, { trigger: '#ok' }), null);
  assert.equal(await divergenceOf(page, {}), null);
});
