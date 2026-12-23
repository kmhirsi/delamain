import { test } from 'node:test';
import assert from 'node:assert/strict';
import { badgeSpots, badgesOf, nameSizeAt, textWidth } from './codebase-badges.mjs';
import { MARKS } from './codebase-marks.mjs';

const part = (extra = {}) => ({
  name: 'Saves',
  rect: { x: 100, y: 50, width: 300, height: 120 },
  title: { text: 'Saves', size: 22, base: 72, icon: null, rect: { x: 100, y: 50, width: 300, height: 34 } },
  ...extra,
});

const ids = (badges) => badges.map((badge) => badge.id);

test('a part with nothing wrong has no badge', () => {
  assert.deepEqual(badgesOf(part(), 0), []);
});

test('imports that a rule forbids are one ban badge with their number, and it says them', () => {
  const [one] = badgesOf(part(), 1);
  assert.deepEqual([one.id, one.n], ['ban', 1]);
  assert.match(one.says, /Saves/u);
  assert.match(one.says, /1 import that/u);
  const [many] = badgesOf(part(), 7);
  assert.equal(many.n, 7);
  assert.match(many.says, /7 imports that/u);
});

test('a part with no interface that others reach into has the no-face badge, after the ban', () => {
  assert.deepEqual(ids(badgesOf(part({ faceless: true }), 0)), ['no-face']);
  assert.deepEqual(ids(badgesOf(part({ faceless: true }), 2)), ['ban', 'no-face']);
  assert.equal(badgesOf(part({ faceless: true }), 0)[0].n, undefined);
});

test('files on no area of the map are one stray badge, and nothing else', () => {
  assert.deepEqual(ids(badgesOf(part({ stray: true, faceless: true }), 3)), ['stray']);
});

test('each badge is a mark of the set', () => {
  for (const badge of [...badgesOf(part({ faceless: true }), 2), ...badgesOf(part({ stray: true }), 0)]) {
    assert.ok(MARKS[badge.id], `${badge.id} is a mark`);
  }
});

test('the badges sit in the title row after the name, side by side, and never over each other', () => {
  const shown = part({ badges: badgesOf(part({ faceless: true }), 12) });
  const spots = badgeSpots(shown, 1);
  assert.deepEqual(ids(spots), ['ban', 'no-face']);
  const title = shown.title.rect;
  for (const spot of spots) {
    assert.ok(spot.rect.x >= shown.rect.x + textWidth('Saves', shown.title.size), 'after the name');
    assert.ok(spot.rect.y >= title.y && spot.rect.y + spot.rect.height <= title.y + title.height, 'in the title row');
    assert.ok(spot.rect.width > 0 && spot.rect.height > 0);
  }
  assert.ok(spots[0].rect.x + spots[0].rect.width <= spots[1].rect.x, 'no overlap');
  assert.ok(spots[0].rect.width > spots[1].rect.width, 'the number widens the ban badge');
});

test('an icon before the name moves the badges to the right, and no badge gives no spot', () => {
  const badges = badgesOf(part({ faceless: true }), 0);
  const plain = badgeSpots(part({ badges }), 1)[0].rect.x;
  const iconed = badgeSpots(part({ badges, title: { ...part().title, icon: 'asset' } }), 1)[0].rect.x;
  assert.ok(iconed > plain);
  assert.deepEqual(badgeSpots(part(), 1), []);
});

test('the name never grows past the size of its part, and a map small on screen keeps it as large as it can', () => {
  for (const size of [22, 60]) {
    for (const scale of [0.05, 0.1, 0.5, 1, 3]) {
      assert.ok(nameSizeAt(size, scale) <= size, `${size} at ${scale}`);
    }
    assert.ok(nameSizeAt(size, 0.05) >= nameSizeAt(size, 0.5), 'larger when smaller on screen');
    assert.ok(nameSizeAt(size, 0.5) >= nameSizeAt(size, 3), 'never larger when closer');
  }
  assert.equal(nameSizeAt(60, 0.01), 60);
});

test('the badges grow with the name when the map is small on screen', () => {
  const shown = part({ badges: badgesOf(part({ faceless: true }), 0) });
  const far = badgeSpots(shown, 0.1)[0].rect;
  const near = badgeSpots(shown, 3)[0].rect;
  assert.ok(far.height >= near.height);
  assert.ok(far.x >= near.x);
});

test('a wider text takes more room, and no text takes none', () => {
  assert.equal(textWidth('', 20), 0);
  assert.ok(textWidth('Command line', 20) > textWidth('Pages', 20));
  assert.ok(textWidth('Pages', 40) > textWidth('Pages', 20));
});
