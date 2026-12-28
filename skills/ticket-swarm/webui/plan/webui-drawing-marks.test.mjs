import assert from 'node:assert/strict';
import { test } from 'node:test';
import { componentsIn, marksAsk } from './webui-drawing-marks.mjs';

test('componentsIn: each marked component once, with its strongest change', () => {
  const html = `
    <main data-component="Machine row" data-change="new"></main>
    <button data-component='Switch' data-change="same"></button>
    <button class="x > y" data-component="switch" data-change="changed"></button>
    <i data-component=Stepper data-change="moved"></i>
    <b data-component="Cut &amp; paste" data-change="same"></b>`;
  assert.deepEqual(componentsIn(html), [
    { name: 'Machine row', change: 'new' },
    { name: 'Switch', change: 'changed' },
    { name: 'Stepper', change: null },
    { name: 'Cut & paste', change: 'same' },
  ]);
});

test('componentsIn: a comment, a script and a style hold no mark, and a drawing with none names none', () => {
  const html = `<!-- <i data-component="A"> --><style>/* <i data-component="B"> */</style>
    <script>const c = '<i data-component="C">';</script><p>data-component="D"</p>`;
  assert.deepEqual(componentsIn(html), []);
  assert.deepEqual(componentsIn(null), []);
});

test('marksAsk: a component is marked state by state, a screen component by component with the names of the plan', () => {
  const sheet = marksAsk({ component: 'Switch' });
  assert.match(sheet, /data-change="today"/u);
  assert.match(sheet, /color-scheme: light dark/u);
  assert.doesNotMatch(sheet, /data-component/u);
  const components = [
    { name: 'Switch', change: 'extend', note: 'off can still work' },
    { name: 'Banner', change: 'reused' },
  ];
  const screen = marksAsk({ components });
  assert.match(screen, /data-component/u);
  assert.match(screen, /Leave `data-change` out when you cannot tell/u);
  assert.match(screen, /COMPONENTS:\n- Switch \(extend\): off can still work\n- Banner \(used as it is\)$/u);
  assert.doesNotMatch(marksAsk({}), /COMPONENTS:/u);
});
