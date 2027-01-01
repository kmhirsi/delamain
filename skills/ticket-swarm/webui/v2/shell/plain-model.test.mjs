import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { boxesOf, factsOf, fitting, placeName, whereWords } from './plain-model.mjs';

const AREA = { top: 60, bottom: 876, right: 1440 };
const ORB = { left: 1344, right: 1408, top: 780 };

const text = (given) => factsOf(given).map((fact) => fact.text);

describe('the windows of the plain chats', () => {
  it('stands alone at the right, above the orb', () => {
    assert.deepEqual(boxesOf(1, { ...AREA, orb: ORB }), [{ x: 944, y: 60, w: 480, h: 708 }]);
  });

  it('takes the full height when the orb is elsewhere, or when too little is left above it', () => {
    assert.equal(boxesOf(1, { ...AREA, orb: { left: 100, right: 164, top: 780 } })[0].h, 804);
    assert.equal(boxesOf(1, { ...AREA, orb: { ...ORB, top: 200 } })[0].h, 804);
  });

  it('puts two side by side, and neither covers the other', () => {
    const [a, b] = boxesOf(2, AREA);
    assert.equal(a.x + a.w + 12, b.x);
    assert.equal(b.x + b.w, 1424);
  });

  it('shows two only where two fit', () => {
    assert.equal(fitting(AREA), 2);
    assert.equal(fitting({ right: 700 }), 1);
    assert.equal(fitting({ right: 320 }), 1);
    assert.equal(fitting({ right: 4000 }), 2);
  });
});

describe('the words of a plain chat', () => {
  it('names the repo and the branch that is checked out', () => {
    assert.equal(whereWords(placeName({ root: 'C:\\repos\\notes', head: { current: 'main' } })), 'notes, main');
    assert.equal(whereWords(placeName({ root: '/repos/notes/', head: null })), 'notes');
  });

  it('names the rules file only when the repo has one', () => {
    assert.ok(text({ branch: 'main', rules: 'CLAUDE.md' }).includes('CLAUDE.md, your skills and your own settings'));
    assert.ok(text({ branch: null, rules: null }).includes('Your skills and your own settings'));
  });
});
