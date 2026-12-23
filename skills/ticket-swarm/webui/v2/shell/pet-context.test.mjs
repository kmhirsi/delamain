import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { onSeen, petSees, seenFrom, seenOf } from './pet-context.mjs';

describe('what a page shows the agent', () => {
  it('keeps each thing the page names, with a detail made from its size', () => {
    const seen = seenFrom({
      title: 'Inbox: 3 waiting',
      items: [
        { id: 'waiting', icon: 'need', label: 'What waits for you', lines: ['One', 'Two', '', 'Two'] },
        { id: 'files', label: 'The ticket', files: ['docs/a.md', 'docs/a.md', null] },
        { id: 'picked', label: 'The selected card', detail: 'Ticket 12', lines: ['Ticket 12'], off: true },
        null,
      ],
    });
    assert.equal(seen.title, 'Inbox: 3 waiting');
    assert.deepEqual(
      seen.items.map((item) => [item.id, item.icon, item.detail, item.off]),
      [
        ['waiting', 'need', '2 lines', false],
        ['files', 'file', '1 file', false],
        ['picked', 'eye', 'Ticket 12', true],
      ],
    );
    assert.deepEqual(seen.items[0].lines, ['One', 'Two']);
    assert.deepEqual(seen.items[1].files, ['docs/a.md']);
  });

  it('keeps a thing that is empty now, so the chat can say that nothing goes with it', () => {
    const [item] = seenFrom({ items: [{ id: 'part', label: 'The selected part' }] }).items;
    assert.deepEqual([item.detail, item.lines, item.files], ['Nothing now', [], []]);
  });

  it('turns plain lines and files into two things', () => {
    const seen = seenFrom({ title: 'Home', lines: ['A', null, 'B'], files: ['x.mjs'] });
    assert.deepEqual(
      seen.items.map((item) => [item.id, item.label, item.detail]),
      [
        ['shown', 'What the page shows', '2 lines'],
        ['files', 'Files of the page', '1 file'],
      ],
    );
    assert.deepEqual(seenFrom({ title: 'Guide' }).items, []);
  });

  it('tells its listeners only when what a page shows has changed', () => {
    const told = [];
    const off = onSeen((view) => told.push(view));
    petSees('test-view', { title: 'One', lines: ['A'] });
    petSees('test-view', { title: 'One', lines: ['A'] });
    petSees('test-view', { title: 'Two', lines: ['A'] });
    off();
    petSees('test-view', { title: 'Three' });
    assert.deepEqual(told, ['test-view', 'test-view']);
    assert.equal(seenOf('test-view').title, 'Three');
    assert.equal(seenOf('no-such-view'), null);
  });
});
