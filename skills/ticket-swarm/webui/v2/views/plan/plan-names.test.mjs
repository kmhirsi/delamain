import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FakeEl } from '../agents/agent-test-dom.mjs';

const { linkNames, namesIn } = await import('./plan-names.mjs');

const NAMES = ['Machine row', 'Switch', 'State marks'];
const found = (text) =>
  namesIn(text, NAMES)
    .filter((one) => one.name)
    .map(({ name, said }) => [name, said]);

test('a component is found by its name, and a name of several words also in small letters and in the plural', () => {
  assert.deepEqual(found('It changes Machine row, Switch and State marks.'), [
    ['Machine row', 'Machine row'],
    ['Switch', 'Switch'],
    ['State marks', 'State marks'],
  ]);
  assert.deepEqual(found('Both machine rows hold it.'), [['Machine row', 'machine rows']]);
  assert.equal(
    namesIn('The Switch, then more.', NAMES)
      .map((one) => one.said ?? one)
      .join(''),
    'The Switch, then more.',
  );
});

test('a common word is no component: the verb, small letters, a part of a word, a path', () => {
  assert.deepEqual(found('Switch the PC on, then switch it off.'), []);
  assert.deepEqual(found('Done. Switch to the cloud.'), []);
  assert.deepEqual(found('Switches and views/Switch.mjs and Switch-like'), []);
  assert.deepEqual(found('Switch has a new state.'), [['Switch', 'Switch']]);
});

const el = (tag, props, ...kids) => {
  const one = new FakeEl(tag);
  for (const [key, value] of Object.entries(props)) {
    one.setAttribute(key, value);
  }
  one.append(...kids);
  return one;
};

test('the chat links the changed components of the plan, in what is said and not in a link or a button', () => {
  const say = el('div', { class: 'talk-say' }, el('p', {}, 'See ', el('strong', {}, 'Switch'), ' and Toasts.'));
  const link = el('a', { href: '#x' }, 'the Switch');
  say.append(link);
  const chat = el('aside', {}, el('ol', { class: 'pf-turns' }, el('li', {}, say)));
  linkNames(chat, {
    impact: {
      components: [
        { name: 'Switch', change: 'extend' },
        { name: 'Toasts', change: 'reused' },
      ],
    },
  });

  const names = chat.querySelectorAll('.uc-name');
  assert.deepEqual(
    names.map((one) => [one.dataset.uc, one.textContent]),
    [['Switch', 'Switch']],
  );
  assert.equal(say.textContent, 'See Switch and Toasts.the Switch');
});
