import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { formsLine, formsOf, sizesOf, targetsOf, targetsPrompt, twoThemes } from './webui-forms.mjs';

const values = (list) => list.map((value) => ({ value }));
function repo({ devices = [], os = [], css = '' } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'forms-'));
  const swarm = path.join(root, '.claude', 'swarm');
  mkdirSync(swarm, { recursive: true });
  writeFileSync(
    path.join(swarm, 'passport.json'),
    JSON.stringify({
      value: {
        targets: [
          { id: 'devices', values: values(devices) },
          { id: 'os', values: values(os) },
        ],
      },
    }),
  );
  if (css) {
    mkdirSync(path.join(root, 'src'));
    writeFileSync(path.join(root, 'src', 'app.css'), css);
  }
  return root;
}

test('targetsOf reads the devices and systems from the repo passport', () => {
  const root = repo({ devices: ['Browser'], os: ['Linux', 'Windows'] });
  assert.deepEqual(targetsOf(root), { devices: ['Browser'], os: ['Linux', 'Windows'] });
  assert.deepEqual(targetsOf(mkdtempSync(path.join(tmpdir(), 'forms-'))), { devices: [], os: [] });
});

test('sizesOf draws a phone for phone devices and a desktop otherwise', () => {
  assert.deepEqual(sizesOf(['Browser']), ['desktop', 'phone']);
  assert.deepEqual(sizesOf(['iPhone']), ['phone']);
  assert.deepEqual(sizesOf(['Terminal']), ['desktop']);
  assert.deepEqual(sizesOf([]), ['desktop']);
});

test('twoThemes finds light and dark in the given CSS or in the repo styles', () => {
  assert.equal(twoThemes({ css: 'a { color: light-dark(#000, #fff) }' }), true);
  assert.equal(twoThemes({ css: 'a { color: red }' }), false);
  assert.equal(twoThemes({ root: repo({ css: '@media (prefers-color-scheme: light) {}' }) }), true);
  assert.equal(twoThemes({ root: repo({ css: 'a { color: red }' }) }), false);
});

test('formsOf gives each size in each theme, the screen as drawn first', () => {
  const root = repo({ devices: ['Browser'], css: '[data-theme="light"] {}' });
  const { forms } = formsOf({ root, screen: { width: 1440, theme: 'dark' } });
  assert.deepEqual(
    forms.map((f) => [f.id, f.width, Boolean(f.main)]),
    [
      ['desktop-dark', 1440, true],
      ['desktop-light', 1440, false],
      ['phone-dark', 390, false],
      ['phone-light', 390, false],
    ],
  );
  assert.equal(forms[2].label, 'Phone, dark');
});

test('formsOf keeps a narrow light screen as the main phone form', () => {
  const root = repo({ devices: ['Browser'], css: '.dark {}' });
  const { forms } = formsOf({ root, screen: { width: 390, theme: 'light' } });
  assert.deepEqual(forms[0], { id: 'phone-light', label: 'Phone, light', width: 390, theme: 'light', main: true });
  assert.equal(forms.find((f) => f.id === 'desktop-light').width, 1440);
});

test('formsOf gives a component its themes only, and one form without a second theme', () => {
  const both = formsOf({ root: repo({ devices: ['Browser'], css: '.dark {}' }), component: true });
  assert.deepEqual(
    both.forms.map((f) => f.label),
    ['Dark', 'Light'],
  );
  const one = formsOf({ root: repo({ devices: ['Terminal'] }), screen: { width: 1200 } });
  assert.deepEqual(
    one.forms.map((f) => [f.id, f.width, Boolean(f.main)]),
    [['desktop-dark', 1200, true]],
  );
});

test('formsLine tells the designer where the app runs and which forms it is drawn in', () => {
  const line = formsLine({
    devices: ['Browser', 'Terminal'],
    os: ['Linux', 'Windows', 'macOS'],
    forms: [
      { label: 'Desktop, dark', width: 1440 },
      { label: 'Phone, dark', width: 390 },
    ],
  });
  assert.match(line, /THE APP RUNS ON: Browser and Terminal, on Linux, Windows and macOS\./u);
  assert.match(line, /Desktop, dark \(1440 wide\); Phone, dark \(390 wide\)/u);
  assert.match(line, /system font stack/u);
  assert.equal(formsLine({ devices: [], os: [], forms: [{ label: 'Dark', width: 960 }] }), '');
});

test('targetsPrompt turns the passport targets into spec requirements', () => {
  const prompt = targetsPrompt(
    repo({ devices: ['Browser'], os: ['Linux'], css: 'a { color: light-dark(red, blue) }' }),
  );
  assert.match(prompt, /^TARGETS \(from the repo passport\):/u);
  assert.match(prompt, /- Used on: Browser\n- Operating systems: Linux\n- Themes: light and dark/u);
  assert.match(prompt, /in both themes/u);
  assert.equal(targetsPrompt(repo()), '');
});
