import assert from 'node:assert/strict';
import test from 'node:test';
import {
  chatRoute,
  crewAngles,
  crewRadius,
  crewReach,
  crewShown,
  crewSpots,
  doingOf,
  familiesOf,
  foldAt,
  labelRooms,
  lapAt,
  ORBIT,
  orbitAngles,
  memberHalo,
  orbitPlan,
  orbitRails,
  orbitSpots,
  parentOf,
  peekAt,
  swingAt,
  tailOf,
  windowBeside,
  ROW,
  WINDOW,
} from './orbit-model.mjs';

const screen = { w: 1600, h: 1000 };
const centre = (spot) => ({ x: spot.x + ORBIT.orb / 2, y: spot.y + ORBIT.orb / 2 });

const fromOrb = (spot) => Math.hypot(spot.x - 10, spot.y - 10);
const about = (a, b, slack = 1e-9) => Math.abs(a - b) < slack;
const turns = (angles) => angles.map((a, i) => (angles[(i + 1) % angles.length] - a + 4 * Math.PI) % (2 * Math.PI));

const lookOfTest = (ticket) => (ticket.state === 'need' ? 'needs' : 'progress');

test('parentOf reads the parent from a run key', () => {
  assert.equal(parentOf('p12'), 12);
  assert.equal(parentOf('p12-catchup'), 12);
  assert.equal(parentOf('x12'), null);
  assert.equal(parentOf(undefined), null);
});

test('the orbit puts every orchestrator on a ring around the agent orb, facing the screen', () => {
  const pet = { x: 1500, y: 880 };
  const spots = orbitSpots(pet, 2, screen);
  assert.equal(spots.length, 2);
  const c = { x: pet.x + 32, y: pet.y + 32 };
  for (const spot of spots) {
    const at = centre(spot);
    assert.ok(about(Math.hypot(at.x - c.x, at.y - c.y), ORBIT.r), 'an orb is off its ring');
    assert.ok(at.x < c.x + 20, 'a corner orb sends its orbit toward the middle');
    assert.equal(spot.ring, 0);
  }
});

test('an orbit that fills its ring starts a wider one, and shows them all', () => {
  const spots = orbitSpots({ x: 700, y: 500 }, 12, screen);
  assert.equal(spots.length, 12);
  assert.ok(spots.some((s) => s.ring === 1));
  assert.ok(spots.filter((s) => s.ring === 0).length <= 5);
});

test('no orbit spot leaves the screen, at any point of the sweep', () => {
  for (const seconds of [0, 10, 20, 30]) {
    for (const spot of orbitSpots({ x: 8, y: 48 }, 9, screen, seconds)) {
      assert.ok(spot.x >= 8 && spot.x <= screen.w - ORBIT.orb - 8);
      assert.ok(spot.y >= 48 && spot.y <= screen.h - ORBIT.orb - 8);
    }
  }
});

test('the crew shares a small ring round its orchestrator evenly, the first one on top', () => {
  const [one] = crewSpots(1);
  assert.ok(about(one.x, 10) && about(one.y, -26));
  const [top, bottom] = crewSpots(2);
  assert.ok(about(top.x, bottom.x) && about(bottom.y - top.y, 2 * ORBIT.crew), 'two agents sit on opposite sides');
  for (const n of [2, 3, 5, 9, 12]) {
    for (const gap of turns(crewAngles(n))) {
      assert.ok(about(gap, (2 * Math.PI) / n), `${n} agents are not evenly spaced`);
    }
    for (const spot of crewSpots(n)) {
      assert.ok(about(fromOrb(spot), crewRadius(n)), 'an agent is off its ring');
    }
  }
});

test('a large crew gets a wider ring, so no two agents overlap', () => {
  assert.equal(crewRadius(1), ORBIT.crew);
  assert.equal(crewRadius(9), ORBIT.crew);
  for (const n of [10, 12, 16]) {
    const spots = crewSpots(n);
    const apart = Math.hypot(spots[1].x - spots[0].x, spots[1].y - spots[0].y);
    assert.ok(apart >= ORBIT.mini, `${n} agents overlap: ${apart}`);
  }
});

test('an orchestrator with no crew keeps its label close, and its crew ring fades in as it grows', () => {
  assert.equal(crewReach(0), ORBIT.bare);
  assert.equal(crewReach(1), ORBIT.crew);
  assert.equal(crewReach(12), crewRadius(12));
  assert.equal(crewShown(ORBIT.bare), 0, 'a ring with no reach is drawn');
  assert.equal(crewShown(ORBIT.crew), 1);
  assert.equal(crewShown(crewRadius(16)), 1, 'a wide ring is drawn past full');
  assert.equal(crewShown(0), 0, 'a ring below its rest is drawn');
  const mid = crewShown((ORBIT.bare + ORBIT.crew) / 2);
  assert.ok(about(mid, 0.5), `half the way out is not half shown: ${mid}`);
});

test('orchestrators share a whole ring evenly, whatever their count', () => {
  const pet = { x: 700, y: 500 };
  for (const n of [2, 3, 4, 5]) {
    const plan = orbitPlan(pet, n, screen);
    assert.equal(plan.length, 1);
    assert.ok(plan[0].whole);
    for (const seconds of [0, 13, 61]) {
      for (const gap of turns(orbitAngles(plan, seconds).map((at) => at.a))) {
        assert.ok(about(gap, (2 * Math.PI) / n), `${n} orchestrators are not evenly spaced`);
      }
    }
  }
});

test('where the screen cuts the ring, the orbs share the part in view and none is pushed off its track', () => {
  for (const pet of [
    { x: 1500, y: 880 },
    { x: 1520, y: 56 },
    { x: 16, y: 500 },
  ]) {
    const c = { x: pet.x + 32, y: pet.y + 32 };
    for (const n of [1, 2, 3, 5, 8]) {
      const plan = orbitPlan(pet, n, screen);
      for (const ring of plan) {
        assert.ok(!ring.whole);
        assert.ok(ring.count === 1 || ring.gap * ring.r >= ORBIT.arc - 1e-9, 'orbs on a ring crowd each other');
      }
      for (let seconds = 0; seconds < 40; seconds += 2.5) {
        for (const spot of orbitSpots(pet, n, screen, seconds)) {
          const at = centre(spot);
          const r = ORBIT.r + ORBIT.ring * spot.ring;
          assert.ok(
            about(Math.hypot(at.x - c.x, at.y - c.y), r, 1e-6),
            `an orb is pushed off its track: ${n} at ${seconds}`,
          );
        }
      }
    }
  }
});

test('an orchestrator keeps its crew and its label on the screen, wherever the agent orb sits', () => {
  const reach = ORBIT.crew + ORBIT.mini / 2;
  for (const pet of [
    { x: 1504, y: 880 },
    { x: 1504, y: 56 },
    { x: 8, y: 880 },
    { x: 8, y: 400 },
    { x: 700, y: 880 },
  ]) {
    for (const n of [1, 3, 8]) {
      for (const seconds of [0, 5, 10, 20, 30]) {
        for (const spot of orbitSpots(pet, n, screen, seconds)) {
          const at = centre(spot);
          assert.ok(at.x - reach >= 8 - 1e-6 && at.x + reach <= screen.w - 8 + 1e-6, `a crew leaves the side: ${at.x}`);
          assert.ok(at.y - reach >= 48 - 1e-6, `a crew covers the top bar: ${at.y}`);
          assert.ok(at.y + reach + 26 <= screen.h - 8 + 1e-6, `a label leaves the bottom: ${at.y}`);
        }
      }
    }
  }
});

test('an orb moves by fractions of a pixel, never in whole steps', () => {
  const xs = [0, 0.05, 0.1, 0.15].map((seconds) => orbitSpots({ x: 700, y: 500 }, 1, screen, seconds)[0].x);
  assert.equal(new Set(xs).size, 4);
  assert.ok(xs.some((x) => !Number.isInteger(x)));
});

test('families group the agents under their orchestrator, with the stuck ones amber and the questions', () => {
  const model = {
    features: [
      {
        n: 12,
        title: 'Auth',
        tickets: [
          { n: 31, title: 'Login', state: 'need' },
          { n: 32, title: 'Logout' },
        ],
      },
    ],
    hive: {
      orchestrators: [
        { parent: 12, state: 'turn', model: 'opus', costUsd: 1.2 },
        { parent: 14, state: 'idle', model: 'sonnet' },
      ],
      agents: [
        { key: 'p12', ticket: 31, role: 'coder', model: 'sonnet' },
        { key: 'p12-catchup', ticket: 32, role: 'tester', model: 'haiku' },
        { key: 'p14', ticket: 40, role: 'reviewer' },
      ],
    },
    inbox: [
      { id: 'b', key: 'p12', popup: true, at: '2', answers: [{ label: 'Yes' }] },
      { id: 'a', key: 'p12', popup: true, at: '1', answers: [{ label: 'No' }] },
      { id: 'c', key: 'p12', popup: true, at: '0', answers: [] },
      { id: 'd', key: 'p12', at: '0', answers: [{ label: 'Retry' }] },
    ],
  };
  const [twelve, fourteen] = familiesOf(model, lookOfTest);
  assert.equal(twelve.title, 'Auth');
  assert.deepEqual(
    twelve.crew.map((c) => [c.role, c.title, c.state, c.amber]),
    [
      ['coder', 'Login', 'needs', true],
      ['tester', 'Logout', 'progress', false],
    ],
  );
  assert.equal(twelve.amber, true);
  assert.deepEqual(
    twelve.asks.map((a) => a.id),
    ['a', 'b'],
  );
  assert.deepEqual(
    fourteen.crew.map((c) => [c.role, c.state, c.amber]),
    [['reviewer', null, false]],
  );
  assert.equal(fourteen.title, null);
  assert.deepEqual(familiesOf({}), []);
});

test('a window opens beside its orchestrator orb, and its tail points at the orb', () => {
  const orb = { x: 300, y: 400 };
  const box = windowBeside(orb, WINDOW, screen);
  assert.equal(box.x, orb.x + ORBIT.orb + 10);
  assert.deepEqual(tailOf(box, orb), { side: 'left', y: Math.min(box.h - 20, Math.max(20, orb.y + 20 - box.y)) });
  const right = { x: 1500, y: 400 };
  const left = windowBeside(right, WINDOW, screen);
  assert.equal(left.x + left.w, right.x - 10);
  assert.equal(tailOf(left, right).side, 'right');
});

test('a window that would cover the pet opens on the free side of it', () => {
  const orb = { x: 700, y: 500 };
  const pet = { x: 760, y: 500 };
  const plain = windowBeside(orb, WINDOW, screen);
  assert.ok(plain.x < pet.x && plain.x + plain.w > pet.x, 'the plain place covers the pet');
  const moved = windowBeside(orb, WINDOW, screen, pet);
  assert.ok(moved.x >= pet.x + 64 || moved.x + moved.w <= pet.x, `beside the pet: ${moved.x}`);
  assert.equal(moved.y, plain.y);
});

test('a peek card sits beside the orb and stays above the status bar', () => {
  assert.deepEqual(peekAt({ x: 100, y: 300 }, { w: 260, h: 200 }, screen), { x: 152, y: 280 });
  const near = peekAt({ x: 1500, y: 960 }, { w: 260, h: 200 }, screen);
  assert.equal(near.x, 1500 - 12 - 260);
  assert.equal(near.y, screen.h - 200 - 32);
});

test('doingOf says what an agent is busy with in plain words', () => {
  assert.equal(doingOf({ tool: { name: 'Edit', target: 'src/a.ts' } }), 'Using Edit on src/a.ts');
  assert.equal(doingOf({ tool: { name: 'Bash' } }), 'Using Bash');
  assert.equal(doingOf({}), 'Thinking');
  assert.equal(doingOf({ lockWait: { name: 'browser' } }), 'Waiting in the browser queue');
  assert.equal(doingOf({ lockWait: { name: 'tests' } }), 'Waiting in the test queue');
});

test('an orchestrator chat link opens its window and leaves the page it was on', () => {
  assert.deepEqual(chatRoute('#feature/12?tab=orch'), { parent: 12, hash: '#feature/12' });
  assert.deepEqual(chatRoute('#feature/12?sel=3&tab=orch'), { parent: 12, hash: '#feature/12?sel=3' });
  assert.deepEqual(chatRoute('#map?chat=7'), { parent: 7, hash: '#map' });
  assert.equal(chatRoute('#feature/12?sel=3'), null);
  assert.equal(chatRoute('#plan'), null);
});

test('the orbs sweep along their ring and never leave the screen, at any point of the sweep', () => {
  for (const pet of [
    { x: 1500, y: 880 },
    { x: 700, y: 500 },
  ]) {
    const at = (swing) => orbitSpots(pet, 3, screen, swing);
    const c = { x: pet.x + 32, y: pet.y + 32 };
    for (const swing of [-1, -0.5, 0, 0.5, 1]) {
      for (const spot of at(swing)) {
        const mid = centre(spot);
        const r = ORBIT.r + ORBIT.ring * spot.ring;
        assert.ok(about(Math.hypot(mid.x - c.x, mid.y - c.y), r, 1e-6), 'an orb leaves its track');
      }
    }
    assert.notDeepEqual(at(-1), at(1));
  }
});

test('the swing runs from -1 to 1 and back, and the lap turns once round', () => {
  assert.equal(swingAt(0), 0);
  assert.ok(swingAt(10) > 0.99 && swingAt(30) < -0.99);
  assert.equal(lapAt(0), 0);
  assert.ok(lapAt(15) > 3 && lapAt(15) < 3.3);
  assert.ok(lapAt(1000) < 2 * Math.PI);
});

const railEnds = (d) => {
  const points = d.split(' A ').map((part) => {
    const [x, y] = part.split(' ').slice(-2).map(Number);
    return { x, y };
  });
  return [points[0], points.at(-1)];
};

test('a ring that fits on the screen has a closed rail, drawn on the ring', () => {
  const rings = orbitPlan({ x: 700, y: 500 }, 12, screen);
  const rails = orbitRails(rings);
  assert.equal(rails.length, rings.length);
  for (const [i, { r, c }] of rings.entries()) {
    const [from, to] = railEnds(rails[i]);
    assert.deepEqual(from, to);
    assert.ok(about(Math.hypot(from.x - c.x, from.y - c.y), r, 0.1));
  }
  assert.deepEqual(orbitRails([]), []);
});

test('a ring the screen cuts has a rail only where its orbs go, and a little beyond', () => {
  const pet = { x: 1500, y: 880 };
  const rings = orbitPlan(pet, 5, screen);
  const rails = orbitRails(rings);
  for (const [i, { r, c, mid, count, gap, whole }] of rings.entries()) {
    assert.equal(whole, false);
    const [from, to] = railEnds(rails[i]);
    const span = (count * gap) / 2;
    for (const end of [from, to]) {
      assert.ok(about(Math.hypot(end.x - c.x, end.y - c.y), r, 0.1));
      const off = Math.abs(Math.atan2(end.y - c.y, end.x - c.x) - mid);
      const turn = Math.min(off, 2 * Math.PI - off);
      assert.ok(turn > span && turn < span + 40 / r);
      assert.ok(end.x > 0 && end.x < screen.w && end.y > 0 && end.y < screen.h);
    }
  }
});

test('one halo says what an orchestrator needs: a question first, then a dead run, a stuck ticket, an open chat', () => {
  assert.equal(memberHalo({ state: 'turn' }), null);
  assert.equal(memberHalo({ state: 'turn' }, { open: true }), 'open');
  assert.equal(memberHalo({ state: 'turn', amber: true }, { open: true }), 'stuck');
  assert.equal(memberHalo({ state: 'dead', amber: true }, { open: true }), 'dead');
  assert.equal(memberHalo({ state: 'dead', amber: true }, { asks: 1, open: true }), 'call');
  assert.equal(memberHalo({ state: 'stopped' }), 'stopped');
  assert.equal(memberHalo({ state: 'stopped' }, { open: true }), 'open');
});

const sides = (pet) => {
  const seen = new Set();
  for (let seconds = 0; seconds < 80; seconds += 1) {
    const at = centre(orbitSpots(pet, 1, screen, seconds)[0]);
    seen.add(`${at.x > pet.x + 32 ? 'right' : 'left'} ${at.y > pet.y + 32 ? 'under' : 'over'}`);
  }
  return seen.size;
};

test('the orbs go all the way round when the ring fits, and stay on the part in view when it does not', () => {
  assert.equal(sides({ x: 700, y: 500 }), 4);
  assert.ok(sides({ x: 1500, y: 880 }) < 4);
});

test('the fold button sits on the edge of the pet and stays on the screen', () => {
  assert.deepEqual(foldAt({ x: 700, y: 500 }, screen), { x: 685, y: 555 });
  assert.equal(foldAt({ x: 0, y: 980 }, screen).x, 8);
  assert.equal(foldAt({ x: 0, y: 980 }, screen).y, screen.h - ORBIT.fold - 8);
});

test('the crew turns round its orchestrator, a lap keeps the ring', () => {
  const still = crewSpots(3);
  const turned = crewSpots(3, Math.PI / 2);
  assert.notDeepEqual(still, turned);
  for (const [i, spot] of crewSpots(3, 2 * Math.PI).entries()) {
    assert.ok(about(spot.x, still[i].x) && about(spot.y, still[i].y));
  }
  for (const spot of turned) {
    assert.ok(about(fromOrb(spot), ORBIT.crew));
  }
});

const LONG = 136;
const SCOPE = 98;

function boxesAt(spots, size, rows) {
  const labels = spots.map(({ x, y }) => ({ x, y, top: 42, rows }));
  return labelRooms(labels, size).flatMap(({ hidden, rows: rooms }, i) =>
    hidden
      ? []
      : rooms.map(({ room, slide }, k) => ({
          i,
          left: labels[i].x + ORBIT.orb / 2 + slide - room / 2,
          right: labels[i].x + ORBIT.orb / 2 + slide + room / 2,
          top: labels[i].y + 42 + k * ROW,
          hits: spots.some(
            (o, j) =>
              j !== i &&
              room > 0 &&
              Math.abs(labels[i].y + 42 + k * ROW + ROW / 2 - centre(o).y) < (ROW + ORBIT.orb) / 2 &&
              Math.abs(labels[i].x + slide - o.x) < (room + ORBIT.orb) / 2,
          ),
          room,
        })),
  );
}

const PLACES = [
  {
    size: screen,
    pets: [
      [1512, 795],
      [1520, 56],
      [16, 500],
      [8, 48],
      [700, 500],
      [8, 920],
    ],
  },
  {
    size: { w: 390, h: 844 },
    pets: [
      [300, 720],
      [8, 400],
      [160, 300],
      [318, 48],
    ],
  },
].flatMap(({ size, pets }) => pets.map(([x, y]) => ({ size, pet: { x, y } })));

test('no two labels of the ring touch, none lies on an orb, and none leaves the screen, at any point of the sweep', () => {
  for (const { size, pet } of PLACES) {
    for (const n of [2, 5, 7, 10]) {
      for (let seconds = 0; seconds < 80; seconds += 0.5) {
        const boxes = boxesAt(orbitSpots(pet, n, size, seconds), size, [SCOPE, LONG]);
        const where = `${n} orbs at ${pet.x},${pet.y} of ${size.w}, second ${seconds}`;
        for (const [k, a] of boxes.entries()) {
          assert.ok(a.left >= 7.5 && a.right <= size.w - 7.5, `a label leaves the screen: ${where}`);
          assert.ok(!a.hits, `a label lies on another orb: ${where}`);
          for (const b of boxes.slice(k + 1).filter(({ i }) => i !== a.i)) {
            const apart = a.right < b.left || b.right < a.left || Math.abs(a.top - b.top) >= ROW;
            assert.ok(apart, `two labels touch: ${where}`);
          }
        }
      }
    }
  }
});

test('in the corner of a wide screen every label shows, and what a plan asks is never cut', () => {
  for (const n of [2, 5, 7]) {
    for (let seconds = 0; seconds < 80; seconds += 0.5) {
      const boxes = boxesAt(orbitSpots({ x: 1512, y: 795 }, n, screen, seconds), screen, [SCOPE, LONG]);
      assert.equal(boxes.length, 2 * n);
      const cut = boxes.filter(({ top, room }, k) => k % 2 === 0 && top && room < SCOPE);
      assert.deepEqual(cut, [], `${n} orbs, second ${seconds}`);
    }
  }
});

test('a label with room keeps its whole width', () => {
  const [one] = labelRooms([{ x: 500, y: 500, top: 42, rows: [SCOPE, LONG] }], screen);
  assert.deepEqual(one, {
    hidden: false,
    rows: [
      { room: SCOPE, slide: 0 },
      { room: LONG, slide: 0 },
    ],
  });
});
