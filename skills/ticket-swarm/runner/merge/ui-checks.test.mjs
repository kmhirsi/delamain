// The runner's checks of the UI check (SPEC 5.13): `judgeChecks` decides present, absent and layout checks from probe.json.
// Probe keys are `<check id>.a` and `<check id>.b` (see probeSelectors in webui/server/webui-probe.mjs); each value is `{ boxes, overflow }`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { judgeChecks } from './ui-checks.mjs';

const SEL = { role: 'button' };

/** A probe box; `name` is given only when the probe names the element. */
function box(x, y, width, height, name) {
  return name === undefined ? { x, y, width, height } : { name, x, y, width, height };
}

/** A probe entry for one selector: the boxes and, per box, whether it overflows. */
function entry(boxes, overflow) {
  return { boxes, overflow: overflow ?? boxes.map(() => false) };
}

function one(check, probe) {
  const [result] = judgeChecks([check], probe);
  return result;
}

test('present passes when the selector matches an element', () => {
  const r = one({ id: 'bell', kind: 'present', text: 'A bell', a: SEL }, { 'bell.a': entry([box(0, 0, 10, 10)]) });
  assert.equal(r.state, 'pass');
  assert.equal(r.judge, 'DOM');
});

test('present fails when the selector matches nothing', () => {
  const r = one({ id: 'bell', kind: 'present', text: 'A bell', a: SEL }, { 'bell.a': entry([]) });
  assert.equal(r.state, 'fail');
  assert.equal(r.judge, 'DOM');
  assert.match(r.found, /0|none|nothing|no element/i);
});

test('absent passes when the selector matches nothing', () => {
  const r = one({ id: 'spinner', kind: 'absent', text: 'No spinner', a: SEL }, { 'spinner.a': entry([]) });
  assert.equal(r.state, 'pass');
  assert.equal(r.judge, 'DOM');
});

test('absent fails and says how many elements it found', () => {
  const r = one(
    { id: 'spinner', kind: 'absent', text: 'No spinner', a: SEL },
    { 'spinner.a': entry([box(0, 0, 10, 10), box(20, 0, 10, 10)]) },
  );
  assert.equal(r.state, 'fail');
  assert.match(r.found, /^Found 2/);
});

test('same-row passes when the boxes share one row, 1 px apart in y', () => {
  const r = one(
    { id: 'row', kind: 'layout', relation: 'same-row', text: 'One row', a: SEL },
    { 'row.a': entry([box(0, 10, 50, 20), box(60, 11, 50, 20)]) },
  );
  assert.equal(r.state, 'pass');
  assert.equal(r.judge, 'DOM boxes');
});

test('same-row fails when the boxes are more than 2 px apart in y', () => {
  const r = one(
    { id: 'row', kind: 'layout', relation: 'same-row', text: 'One row', a: SEL },
    { 'row.a': entry([box(0, 10, 50, 20), box(60, 13, 50, 20)]) },
  );
  assert.equal(r.state, 'fail');
  assert.equal(r.judge, 'DOM boxes');
  assert.match(r.found, /^Found 2 rows/);
});

test('same-row fail names the wrapped element and the row it wraps under', () => {
  const r = one(
    { id: 'answers', kind: 'layout', relation: 'same-row', text: 'Answers on one row', a: SEL },
    {
      'answers.a': entry([box(0, 0, 80, 20, 'Rerun'), box(0, 40, 160, 20, 'Open the ticket again')]),
    },
  );
  assert.equal(r.state, 'fail');
  assert.match(r.found, /Found 2 rows/);
  assert.match(r.found, /"Open the ticket again"/);
  assert.match(r.found, /"Rerun"/);
});

test('above passes when the bottom of each a box is over the top of each b box, touching included', () => {
  const r = one(
    { id: 'order', kind: 'layout', relation: 'above', text: 'Title above body', a: SEL, b: SEL },
    { 'order.a': entry([box(0, 0, 50, 20)]), 'order.b': entry([box(0, 20, 50, 10)]) },
  );
  assert.equal(r.state, 'pass');
  assert.equal(r.judge, 'DOM boxes');
});

test('above fails and names both elements when a b box is above an a box', () => {
  const r = one(
    { id: 'order', kind: 'layout', relation: 'above', text: 'Title above body', a: SEL, b: SEL },
    {
      'order.a': entry([box(0, 20, 50, 20, 'Title')]),
      'order.b': entry([box(0, 0, 50, 10, 'Body')]),
    },
  );
  assert.equal(r.state, 'fail');
  assert.match(r.found, /"Title"/);
  assert.match(r.found, /"Body"/);
});

test('inside passes when each a box lies within a b box', () => {
  const r = one(
    { id: 'in', kind: 'layout', relation: 'inside', text: 'Badge in card', a: SEL, b: SEL },
    { 'in.a': entry([box(2, 2, 5, 5)]), 'in.b': entry([box(0, 0, 20, 20)]) },
  );
  assert.equal(r.state, 'pass');
  assert.equal(r.judge, 'DOM boxes');
});

test('inside fails and names the box that sticks out', () => {
  const r = one(
    { id: 'in', kind: 'layout', relation: 'inside', text: 'Badge in card', a: SEL, b: SEL },
    {
      'in.a': entry([box(18, 18, 5, 5, 'Badge')]),
      'in.b': entry([box(0, 0, 20, 20, 'Card')]),
    },
  );
  assert.equal(r.state, 'fail');
  assert.match(r.found, /"Badge"/);
  assert.match(r.found, /"Card"/);
});

test('no-overflow passes when no a box overflows', () => {
  const r = one(
    { id: 'fits', kind: 'layout', relation: 'no-overflow', text: 'Buttons fit', a: SEL },
    { 'fits.a': entry([box(0, 0, 10, 10), box(20, 0, 10, 10)], [false, false]) },
  );
  assert.equal(r.state, 'pass');
  assert.equal(r.judge, 'DOM boxes');
});

test('no-overflow fails and names the box that overflows', () => {
  const r = one(
    { id: 'fits', kind: 'layout', relation: 'no-overflow', text: 'Buttons fit', a: SEL },
    { 'fits.a': entry([box(0, 0, 10, 10, 'Rerun'), box(20, 0, 10, 10, 'Save')], [false, true]) },
  );
  assert.equal(r.state, 'fail');
  assert.match(r.found, /overflow/i);
  assert.match(r.found, /"Save"/);
});

test('no-overlap passes when boxes only touch', () => {
  const r = one(
    { id: 'apart', kind: 'layout', relation: 'no-overlap', text: 'Labels apart', a: SEL, b: SEL },
    { 'apart.a': entry([box(0, 0, 10, 10)]), 'apart.b': entry([box(10, 0, 10, 10)]) },
  );
  assert.equal(r.state, 'pass');
  assert.equal(r.judge, 'DOM boxes');
});

test('no-overlap fails and names the boxes that overlap', () => {
  const r = one(
    { id: 'apart', kind: 'layout', relation: 'no-overlap', text: 'Labels apart', a: SEL, b: SEL },
    {
      'apart.a': entry([box(0, 0, 10, 10, 'Label')]),
      'apart.b': entry([box(5, 5, 10, 10, 'Tooltip')]),
    },
  );
  assert.equal(r.state, 'fail');
  assert.match(r.found, /overlap/i);
  assert.match(r.found, /"Label"/);
  assert.match(r.found, /"Tooltip"/);
});

test('min-size passes when each a box is at least the given size', () => {
  const r = one(
    {
      id: 'big',
      kind: 'layout',
      relation: 'min-size',
      text: 'Targets 20 by 10',
      a: SEL,
      min: { width: 20, height: 10 },
    },
    { 'big.a': entry([box(0, 0, 20, 10), box(30, 0, 40, 30)]) },
  );
  assert.equal(r.state, 'pass');
  assert.equal(r.judge, 'DOM boxes');
});

test('min-size fails and names the box that is too small', () => {
  const r = one(
    {
      id: 'big',
      kind: 'layout',
      relation: 'min-size',
      text: 'Targets 20 by 10',
      a: SEL,
      min: { width: 20, height: 10 },
    },
    { 'big.a': entry([box(0, 0, 19, 10, 'Dismiss')]) },
  );
  assert.equal(r.state, 'fail');
  assert.match(r.found, /"Dismiss"/);
});

test('a layout check on a selector that matches nothing fails and says so', () => {
  const r = one({ id: 'row', kind: 'layout', relation: 'same-row', text: 'One row', a: SEL }, { 'row.a': entry([]) });
  assert.equal(r.state, 'fail');
  assert.match(r.found, /nothing|no element/i);
});

test('a waived check is waived, without judging or probe entries', () => {
  const r = one(
    {
      id: 'tones',
      kind: 'layout',
      relation: 'same-row',
      text: 'Tones',
      a: SEL,
      waived: { reason: 'The tones change in #214', at: '2026-12-10T09:00:00Z' },
    },
    {},
  );
  assert.equal(r.state, 'waived');
});

test('a look check is look, without probe entries', () => {
  const r = one({ id: 'look', kind: 'look', text: 'Same tones as the mockup' }, {});
  assert.equal(r.state, 'look');
});

test('the result keeps the order of the checks', () => {
  const results = judgeChecks(
    [
      { id: 'look', kind: 'look', text: 'Order' },
      { id: 'bell', kind: 'present', text: 'A bell', a: SEL },
      { id: 'spinner', kind: 'absent', text: 'No spinner', a: SEL },
      { id: 'old', kind: 'present', text: 'Waived', a: SEL, waived: { reason: 'x', at: '2026-12-10T09:00:00Z' } },
    ],
    {
      'bell.a': entry([box(0, 0, 10, 10)]),
      'spinner.a': entry([]),
    },
  );
  assert.deepEqual(
    results.map((r) => [r.id, r.state]),
    [
      ['look', 'look'],
      ['bell', 'pass'],
      ['spinner', 'pass'],
      ['old', 'waived'],
    ],
  );
});
