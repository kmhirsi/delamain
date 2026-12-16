// Unit tests of the map-update tickets of a plan (SPEC 5.12): which maps a feature makes stale, the tickets that
// keep them up to date, and the owner dropping one before Create.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { dropMapTicket, MAP_TICKETS, mapTickets, withMapTickets } from './webui-map-tickets.mjs';
import { loadSession } from './webui-plan.mjs';

const tmp = () => mkdtempSync(path.join(tmpdir(), 'map-tickets-'));

function sessionIn(home, session) {
  const dir = path.join(home, '.claude', 'swarm-plan');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, `${session.id}.json`), JSON.stringify(session));
}

const TICKETS = [
  { id: 't1', title: 'Server', body: '', model: 'Tier 2', blockedBy: [], screens: [] },
  { id: 't2', title: 'Client', body: '', model: 'Tier 2', blockedBy: ['t1'], screens: [] },
];

const FULL = {
  places: [{ id: 'plan', name: 'Plan', change: 'extend' }],
  ways: [{ from: 'plan', to: 'board', change: 'new' }],
  components: [
    { name: 'Chips', change: 'new' },
    { name: 'Lens tab', change: 'extend' },
    { name: 'Button', change: 'reused' },
  ],
  assets: [{ path: 'assets/lens.svg', change: 'new' }],
  files: [
    { path: 'src/new.mjs', change: 'new' },
    { path: 'src/old.mjs', change: 'remove' },
    { path: 'src/kept.mjs', change: 'edit' },
  ],
};

void test('mapTickets gives one ticket per stale map, each blocked by every feature ticket', () => {
  const got = mapTickets(FULL, TICKETS);
  assert.deepEqual(
    got.map((t) => [t.id, t.model]),
    [
      ['map-design', 'Tier 2'],
      ['map-ui', 'Tier 2'],
      ['map-code', 'Tier 1'],
    ],
  );
  for (const t of got) {
    assert.deepEqual(t.blockedBy, ['t1', 't2']);
    assert.deepEqual(t.screens, []);
    assert.equal(t.map, true);
    assert.equal(t.dropped, false);
    assert.match(t.body, /## Acceptance/);
  }
  assert.deepEqual(MAP_TICKETS, ['map-design', 'map-ui', 'map-code']);
});

void test('mapTickets names each change in the acceptance lines', () => {
  const [design, ui, code] = mapTickets(FULL, TICKETS);
  assert.equal(design.title, 'Recapture the Design map');
  assert.match(design.body, /- \[ \] The Design map shows place Plan \(extend\)/);
  assert.match(design.body, /- \[ \] The Design map shows the way plan to board \(new\)/);
  assert.match(design.body, /`npm run journeys:check` passes/);

  assert.equal(ui.title, 'Update the UI view');
  assert.match(ui.body, /- \[ \] The UI view draws the Chips component/);
  assert.match(ui.body, /- \[ \] The UI view draws the new states of the Lens tab component/);
  assert.doesNotMatch(ui.body, /Button/);
  assert.match(ui.body, /- \[ \] The Assets of the UI view list assets\/lens.svg/);
  assert.match(ui.body, /is a token of the stylesheet/);

  assert.equal(code.title, 'Refresh the Codebase map (docs/MAP.md)');
  assert.match(code.body, /- \[ \] docs\/MAP.md names src\/new.mjs/);
  assert.match(code.body, /- \[ \] docs\/MAP.md no longer names src\/old.mjs/);
  assert.doesNotMatch(code.body, /kept.mjs/);
});

void test('mapTickets gives only the maps the feature makes stale', () => {
  assert.deepEqual(
    mapTickets({ places: [], ways: [{ from: 'a', to: 'b', change: 'remove' }] }, TICKETS).map((t) => t.id),
    ['map-design'],
  );
  assert.deepEqual(
    mapTickets({ components: [{ name: 'Button', change: 'reused' }] }, TICKETS).map((t) => t.id),
    [],
  );
  assert.deepEqual(
    mapTickets({ assets: [{ path: 'logo.svg', change: 'remove' }] }, TICKETS).map((t) => t.id),
    ['map-ui'],
  );
  const removed = mapTickets({ assets: [{ path: 'logo.svg', change: 'remove' }] }, TICKETS)[0];
  assert.match(removed.body, /no longer list logo.svg/);
  assert.deepEqual(
    mapTickets({ files: [{ path: 'a.mjs', change: 'edit' }] }, TICKETS).map((t) => t.id),
    [],
  );
});

void test('mapTickets gives none with no impact or no feature ticket', () => {
  assert.deepEqual(mapTickets(undefined, TICKETS), []);
  assert.deepEqual(mapTickets(FULL, []), []);
  assert.deepEqual(mapTickets(FULL, undefined), []);
  // A map ticket already in the list is not a feature ticket, and blocks nothing.
  assert.deepEqual(mapTickets(FULL, [{ id: 'map-ui' }]), []);
  assert.deepEqual(mapTickets(FULL, [...TICKETS, { id: 'map-code' }])[0].blockedBy, ['t1', 't2']);
});

void test('mapTickets marks the dropped ones', () => {
  const got = mapTickets(FULL, TICKETS, ['map-ui']);
  assert.deepEqual(
    got.map((t) => [t.id, t.dropped]),
    [
      ['map-design', false],
      ['map-ui', true],
      ['map-code', false],
    ],
  );
});

void test('withMapTickets adds the kept map tickets after the feature tickets', () => {
  const draft = { parent: { title: 'Lenses', body: '' }, tickets: TICKETS };
  const got = withMapTickets(draft, { impact: FULL, mapDropped: ['map-design'] });
  assert.deepEqual(
    got.tickets.map((t) => t.id),
    ['t1', 't2', 'map-ui', 'map-code'],
  );
  assert.equal(got.parent, draft.parent);
  for (const t of got.tickets.slice(2)) {
    assert.equal('dropped' in t, false);
    assert.deepEqual(t.blockedBy, ['t1', 't2']);
  }
  // The draft itself is left as it was.
  assert.equal(draft.tickets.length, 2);
});

void test('withMapTickets keeps the draft with no impact, no draft, or a map ticket already in it', () => {
  const draft = { tickets: TICKETS };
  assert.deepEqual(withMapTickets(draft, {}).tickets, TICKETS);
  assert.equal(withMapTickets(undefined, { impact: FULL }), undefined);
  const own = { id: 'map-code', title: 'Own', body: '', model: 'Tier 3', blockedBy: [], screens: [] };
  const got = withMapTickets({ tickets: [...TICKETS, own] }, { impact: FULL });
  assert.deepEqual(
    got.tickets.map((t) => [t.id, t.title]),
    [
      ['t1', 'Server'],
      ['t2', 'Client'],
      ['map-code', 'Own'],
      ['map-design', 'Recapture the Design map'],
      ['map-ui', 'Update the UI view'],
    ],
  );
});

void test('dropMapTicket drops a map ticket and keeps it again', () => {
  const home = tmp();
  sessionIn(home, { id: 's1', impact: FULL, draft: { tickets: TICKETS } });
  dropMapTicket({ home, id: 's1', ticket: 'map-ui' });
  dropMapTicket({ home, id: 's1', ticket: 'map-code' });
  dropMapTicket({ home, id: 's1', ticket: 'map-ui' });
  assert.deepEqual(loadSession({ home, id: 's1' }).mapDropped, ['map-code', 'map-ui']);
  const saved = loadSession({ home, id: 's1' });
  assert.deepEqual(
    withMapTickets(saved.draft, saved).tickets.map((t) => t.id),
    ['t1', 't2', 'map-design'],
  );
  dropMapTicket({ home, id: 's1', ticket: 'map-ui', drop: false });
  assert.deepEqual(loadSession({ home, id: 's1' }).mapDropped, ['map-code']);
  dropMapTicket({ home, id: 's1', ticket: 'map-design', drop: false });
  assert.deepEqual(loadSession({ home, id: 's1' }).mapDropped, ['map-code']);
});

void test('dropMapTicket refuses an unknown ticket, an unknown session and a published plan', () => {
  const home = tmp();
  sessionIn(home, { id: 's1', impact: FULL, draft: { tickets: TICKETS }, published: { parent: 12 } });
  assert.throws(() => dropMapTicket({ home, id: 's1', ticket: 't1' }), { status: 400 });
  assert.throws(() => dropMapTicket({ home, id: 'none', ticket: 'map-ui' }), { status: 404 });
  assert.throws(() => dropMapTicket({ home, id: 's1', ticket: 'map-ui' }), { status: 409 });
  assert.equal(loadSession({ home, id: 's1' }).mapDropped, undefined);
});

const COLOURS = [
  { kind: 'new', name: '--glow', value: '#ffaa00', screens: ['Map'] },
  { kind: 'redrawn', name: '--blue', value: '#ff0000', app: '#4493f8', screens: ['Map'] },
  { kind: 'raw', name: '#abcdef', value: '#abcdef', screens: ['Map', 'Board'] },
];

void test('colours the approved mockups add are enough for the UI view ticket, which lists each one', () => {
  const lean = {
    files: [{ path: 'src/kept.mjs', change: 'edit' }],
    components: [{ name: 'Button', change: 'reused' }],
  };
  assert.deepEqual(mapTickets(lean, TICKETS), []);
  const [ui] = mapTickets(lean, TICKETS, [], COLOURS);
  assert.equal(ui.id, 'map-ui');
  assert.match(ui.body, /The stylesheet has the token --glow: #ffaa00 in dark, with a light value \(Map\)/u);
  assert.match(ui.body, /The token --blue is #ff0000 in dark as the mockups draw it, or they use #4493f8 \(Map\)/u);
  assert.match(ui.body, /#abcdef is a token of the stylesheet, or an existing token replaces it \(Map, Board\)/u);
  assert.doesNotMatch(ui.body, /Each colour the approved mockups add/u);
});

void test('the UI view ticket lists at most 16 colours and counts the rest', () => {
  const many = Array.from({ length: 20 }, (_, i) => ({
    kind: 'raw',
    name: `#0000${String(i).padStart(2, '0')}`,
    value: `#0000${String(i).padStart(2, '0')}`,
    screens: ['Map'],
  }));
  const [ui] = mapTickets({ components: [] }, TICKETS, [], many);
  assert.equal((ui.body.match(/is a token of the stylesheet, or an existing/gu) ?? []).length, 16);
  assert.match(ui.body, /The 4 other colours the approved mockups add are tokens too/u);
});

void test('withMapTickets passes the colours on, so Create adds the UI view ticket for colours alone', () => {
  const draft = { title: 'F', body: '', tickets: TICKETS };
  const session = { impact: { components: [] }, mapDropped: [] };
  assert.deepEqual(
    withMapTickets(draft, session).tickets.map((t) => t.id),
    ['t1', 't2'],
  );
  assert.deepEqual(
    withMapTickets(draft, session, COLOURS).tickets.map((t) => t.id),
    ['t1', 't2', 'map-ui'],
  );
});
