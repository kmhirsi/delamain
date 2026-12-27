import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeArchitectureRepo } from '../../../../fixtures/architecture-harness.mjs';
import { architectureOf } from '../../../../health/architecture-record.mjs';
import { execFile } from '../../../../health/index.mjs';
import { badgeSpots } from './codebase-badges.mjs';
import { isTests, productWorld } from './codebase-calm.mjs';
import { drawWorld } from './codebase-draw.mjs';
import {
  AREA_TOLERANCE,
  BAR_ROOM,
  LINE_AREA,
  TAG_H,
  TAG_W,
  WIRE_KINDS,
  devName,
  devOwner,
  layoutWorld,
  planFor,
} from './codebase-layout.mjs';

for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_')) {
    Reflect.deleteProperty(process.env, name);
  }
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..', '..', '..', '..', '..');

const EDGE = 1;

const box = (rect) => ({
  x: rect.x ?? rect.left,
  y: rect.y ?? rect.top,
  w: rect.width ?? rect.w,
  h: rect.height ?? rect.h,
});
const pt = (point) => (Array.isArray(point) ? { x: point[0], y: point[1] } : { x: point.x, y: point.y });
const inside = (point, rect, slack = EDGE) => {
  const p = pt(point);
  const r = box(rect);
  return p.x >= r.x - slack && p.x <= r.x + r.w + slack && p.y >= r.y - slack && p.y <= r.y + r.h + slack;
};
const overlap = (a, b) => {
  const r = box(a);
  const s = box(b);
  return r.x < s.x + s.w && s.x < r.x + r.w && r.y < s.y + s.h && s.y < r.y + r.h;
};
const tagName = (tag) => (typeof tag === 'string' ? tag : (tag.name ?? tag.text ?? tag.label));
const filesOf = (world) =>
  world.parts.flatMap((part) => part.areas.flatMap((area) => area.files.map((file) => ({ ...file, part, area }))));
const lastOf = (points) => points[points.length - 1];

function segmentMeets(a, b, rect) {
  const p = pt(a);
  const q = pt(b);
  for (let i = 0; i <= 64; i++) {
    const t = i / 64;
    if (inside({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t }, rect)) {
      return true;
    }
  }
  return false;
}

const PIN_R = 8;
const TITLE_H = 28;

function findingsOf(pin, snapshot) {
  const raw = pin.findings ?? [pin.finding];
  return raw.map((one) => (typeof one === 'string' ? snapshot.findings.find((finding) => finding.id === one) : one));
}

const sizeOf = (part) => box(part.rect).w * box(part.rect).h;

const placesOf = (finding) => [finding.place, ...(finding.places ?? [])].filter(Boolean);

function placeRects(world, place) {
  return [
    ...world.parts.filter((part) => part.name === place).map((part) => part.rect),
    ...world.parts.flatMap((part) => part.areas.filter((area) => area.name === place).map((a) => a.rect)),
    ...filesOf(world)
      .filter((file) => file.path === place)
      .map((file) => file.rect),
  ];
}

function segmentCrosses(a, b, rect) {
  const p = pt(a);
  const q = pt(b);
  const r = box(rect);
  const [x0, x1, y0, y1] = [r.x + EDGE, r.x + r.w - EDGE, r.y + EDGE, r.y + r.h - EDGE];
  if (x0 >= x1 || y0 >= y1) {
    return false;
  }
  const dx = q.x - p.x;
  const dy = q.y - p.y;
  let lo = 0;
  let hi = 1;
  for (const [d, v] of [
    [-dx, p.x - x0],
    [dx, x1 - p.x],
    [-dy, p.y - y0],
    [dy, y1 - p.y],
  ]) {
    if (d === 0) {
      if (v <= 0) {
        return false;
      }
    } else {
      const t = v / d;
      if (d < 0) {
        lo = Math.max(lo, t);
      } else {
        hi = Math.min(hi, t);
      }
    }
  }
  return lo < hi;
}

function titleOf(part) {
  if (part.title) {
    return part.title.rect;
  }
  const r = box(part.rect);
  const onTop = (part.tags ?? []).filter((tag) => {
    const t = box(tag.rect);
    return t.y <= r.y + EDGE && t.y + t.h >= r.y - EDGE;
  });
  const y = Math.max(r.y, ...onTop.map((tag) => box(tag.rect).y + box(tag.rect).h));
  return { x: r.x, y, width: r.w, height: TITLE_H };
}

const SIDES = new Set(['left', 'right', 'top']);

function assertTagsBeside(part) {
  const tags = part.tags ?? [];
  const body = box(part.body);
  for (const tag of tags) {
    const t = box(tag.rect);
    assert.ok(SIDES.has(tag.side), `${tagName(tag)} of ${part.name} has a side`);
    if (tag.side === 'left') {
      assert.ok(body.x - (t.x + t.w) >= BAR_ROOM - EDGE, `${tagName(tag)} of ${part.name} is clear of the body`);
      assert.ok(body.x - t.x <= TAG_W + BAR_ROOM + EDGE, `${tagName(tag)} of ${part.name} is near the body`);
    } else if (tag.side === 'right') {
      assert.ok(t.x - (body.x + body.w) >= BAR_ROOM - EDGE, `${tagName(tag)} of ${part.name} is clear of the body`);
      assert.ok(t.x + t.w - (body.x + body.w) <= TAG_W + BAR_ROOM + EDGE, `${tagName(tag)} of ${part.name} is near`);
    }
    if (tag.side !== 'top') {
      assert.ok(t.y >= body.y - EDGE, `${tagName(tag)} of ${part.name} starts at the height of the body`);
      assert.ok(t.y + t.h <= body.y + body.h + EDGE, `${tagName(tag)} of ${part.name} ends at the height of the body`);
      assert.ok(t.h <= TAG_H + EDGE, `${tagName(tag)} of ${part.name} is no taller than a tag`);
    }
  }
  for (let i = 0; i < tags.length; i++) {
    for (let j = i + 1; j < tags.length; j++) {
      assert.ok(
        !overlap(tags[i].rect, tags[j].rect),
        `the tags ${tagName(tags[i])} and ${tagName(tags[j])} of ${part.name} overlap`,
      );
    }
  }
}

function assertTagsOutOfParts(world) {
  for (const part of world.parts) {
    for (const tag of part.tags ?? []) {
      for (const other of world.parts.filter((one) => one !== part)) {
        assert.ok(!overlap(tag.rect, other.rect), `the tag ${tagName(tag)} of ${part.name} lies over ${other.name}`);
      }
    }
  }
}

function assertEndsOnTag(wire, to) {
  const label = `the through wire ${wire.ends.join(' -> ')}`;
  const tags = to.tags ?? [];
  const end = lastOf(wire.path);
  assert.ok(
    tags.some((tag) => inside(end, tag.rect)),
    `${label} ends on a tag of ${to.name}`,
  );
  for (const tag of tags.filter((one) => !inside(end, one.rect))) {
    for (let i = 1; i < wire.path.length; i++) {
      assert.ok(
        !segmentCrosses(wire.path[i - 1], wire.path[i], tag.rect),
        `${label} runs through the other tag ${tagName(tag)} at segment ${i}`,
      );
    }
  }
}

function assertTagsOnEdge(world) {
  for (const part of world.parts) {
    assertTagsBeside(part);
  }
  assertTagsOutOfParts(world);
  for (const wire of world.wires.filter((one) => one.kind === 'through')) {
    const to = world.parts.find((part) => part.name === wire.ends[1]);
    assert.ok(to, `the through wire ${wire.ends.join(' -> ')} goes to a part`);
    assertEndsOnTag(wire, to);
  }
}

function assertWiresInGaps(world, wires = world.wires) {
  for (const wire of wires) {
    for (const part of [...world.parts, ...world.outside]) {
      if (wire.ends.includes(part.name)) {
        continue;
      }
      for (let i = 1; i < wire.path.length; i++) {
        assert.ok(
          !segmentCrosses(wire.path[i - 1], wire.path[i], part.rect),
          `the wire ${wire.ends.join(' -> ')} crosses ${part.name} at segment ${i}`,
        );
      }
    }
  }
}

function assertPins(world, snapshot) {
  const withPlace = snapshot.findings.filter((finding) => placesOf(finding).length > 0).length;
  assert.ok(world.pins.length <= withPlace, `${world.pins.length} pins for ${withPlace} findings with a place`);
  for (let i = 0; i < world.pins.length; i++) {
    for (let j = i + 1; j < world.pins.length; j++) {
      const [a, b] = [pt(world.pins[i].point), pt(world.pins[j].point)];
      assert.ok(
        Math.hypot(a.x - b.x, a.y - b.y) >= 2 * PIN_R - EDGE,
        `pins ${world.pins[i].n} and ${world.pins[j].n} overlap`,
      );
    }
  }
  for (const pin of world.pins) {
    const p = pt(pin.point);
    const disc = { x: p.x - PIN_R, y: p.y - PIN_R, width: 2 * PIN_R, height: 2 * PIN_R };
    for (const part of world.parts) {
      assert.ok(!overlap(disc, titleOf(part)), `pin ${pin.n} covers the name of ${part.name}`);
    }
  }
  const at = new Map();
  for (const pin of world.pins) {
    const key = `${Math.round(pt(pin.point).x)},${Math.round(pt(pin.point).y)}`;
    assert.ok(!at.has(key), `pins ${at.get(key)} and ${pin.n} share a place`);
    at.set(key, pin.n);
  }
}

const MAP_READ = (world) => world.parts.some((part) => part.name !== 'Not on the map');
const NO_MAP = 'this repo has no part but Not on the map: its docs/MAP.md is not read';

let repoSnapshot;
async function thisRepo() {
  if (!repoSnapshot) {
    const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO, encoding: 'utf8' }).trim();
    repoSnapshot = await architectureOf(REPO, { exec: execFile, sha });
  }
  return structuredClone(repoSnapshot);
}

const roomy = (snapshot) => ({
  ...snapshot,
  files: snapshot.files.map((file) => ({ ...file, lines: (file.lines || 1) * 400 })),
});

let fixture;
async function fixtureSnapshot() {
  if (!fixture) {
    const repo = makeArchitectureRepo();
    try {
      fixture = await architectureOf(repo.root, { exec: execFile });
    } finally {
      repo.cleanup();
    }
  }
  return structuredClone(fixture);
}

async function withNamedStep() {
  const snapshot = await fixtureSnapshot();
  snapshot.stories.push({
    id: 'step-the-world',
    name: 'Step the world',
    text: 'The world moves one frame.',
    surface: 'In the Web UI',
    part: 'Web UI',
    hasPath: true,
    steps: [
      {
        n: 1,
        text: 'The player plays.',
        file: 'webui/play.mjs',
        frame: null,
        part: 'Web UI',
        name: null,
        reach: 'first',
        broken: false,
      },
      {
        n: 2,
        text: 'The world steps.',
        file: 'physics/index.mjs',
        frame: null,
        part: 'Physics',
        name: 'step',
        reach: 'interface',
        broken: false,
      },
    ],
  });
  return snapshot;
}

function assertNoOverlaps(world) {
  for (let i = 0; i < world.parts.length; i++) {
    for (let j = i + 1; j < world.parts.length; j++) {
      const [a, b] = [world.parts[i], world.parts[j]];
      assert.ok(!overlap(a.rect, b.rect), `${a.name} and ${b.name} overlap`);
    }
  }
}

test('the world has the user, the story tags and each part of the snapshot', async () => {
  const snapshot = await fixtureSnapshot();
  const world = layoutWorld(snapshot);
  assert.ok(world.width > 0 && world.height > 0);
  assert.ok(box(world.user).w > 0 && box(world.user).h > 0, 'the user has a rectangle');
  const mapped = snapshot.parts.map((part) => part.name).filter((name) => name !== 'Not on the map');
  for (const name of mapped) {
    assert.ok(
      world.parts.some((part) => part.name === name),
      `${name} is in the world`,
    );
  }
  for (const story of snapshot.stories) {
    assert.ok(
      world.stories.some((one) => one.id === story.id && box(one.rect).w > 0),
      `story ${story.id} has a tag`,
    );
  }
});

test('no two parts overlap, and each part holds its areas and each area its files', async () => {
  const world = layoutWorld(await fixtureSnapshot());
  assertNoOverlaps(world);
  for (const part of world.parts) {
    for (const area of part.areas) {
      assert.ok(overlap(area.rect, part.rect), `${part.name}/${area.name} lies in its part`);
      for (const corner of [
        { x: box(area.rect).x, y: box(area.rect).y },
        { x: box(area.rect).x + box(area.rect).w, y: box(area.rect).y + box(area.rect).h },
      ]) {
        assert.ok(inside(corner, part.rect), `${part.name}/${area.name} is inside ${part.name}`);
      }
      for (const file of area.files) {
        const r = box(file.rect);
        assert.ok(inside({ x: r.x, y: r.y }, area.rect), `${file.path} is inside ${area.name}`);
        assert.ok(inside({ x: r.x + r.w, y: r.y + r.h }, area.rect), `${file.path} is inside ${area.name}`);
      }
      for (let i = 0; i < area.files.length; i++) {
        for (let j = i + 1; j < area.files.length; j++) {
          assert.ok(
            !overlap(area.files[i].rect, area.files[j].rect),
            `${area.files[i].path} and ${area.files[j].path} overlap`,
          );
        }
      }
    }
  }
});

test(`each file's area follows its lines within ${AREA_TOLERANCE * 100}%`, async () => {
  const snapshot = await fixtureSnapshot();
  const lines = new Map(snapshot.files.map((file) => [file.path, file.lines]));
  const world = layoutWorld(snapshot);
  const sized = filesOf(world).filter((file) => lines.get(file.path) > 0);
  assert.ok(sized.length >= 10, 'the files of the fixture are laid out');
  for (const file of sized) {
    const area = box(file.rect).w * box(file.rect).h;
    const expected = lines.get(file.path) * LINE_AREA;
    assert.ok(
      Math.abs(area - expected) <= expected * AREA_TOLERANCE,
      `${file.path}: area ${area.toFixed(2)}, ${lines.get(file.path)} lines want ${expected}`,
    );
  }
});

test('each wire carries a kind and ends on its name tag, or on its file for a use around an interface', async () => {
  const snapshot = await fixtureSnapshot();
  const world = layoutWorld(snapshot);
  const kinds = new Set([...WIRE_KINDS, 'outside']);
  for (const wire of world.wires) {
    assert.ok(kinds.has(wire.kind), `wire ${wire.ends.join(' -> ')} has kind ${wire.kind}`);
    assert.ok(wire.path.length >= 2, `wire ${wire.ends.join(' -> ')} has a path`);
  }
  const files = filesOf(world);
  for (const use of snapshot.uses) {
    const target = world.parts.find((part) => part.name === use.part);
    const file = files.find((one) => one.path === use.file);
    const tags = (target.tags ?? []).filter((tag) => use.names.includes(tagName(tag)));
    const wires = world.wires.filter(
      (wire) =>
        (wire.from === use.user || use.userFiles.includes(wire.from)) &&
        [use.part, use.file, ...use.names].includes(wire.to),
    );
    assert.ok(wires.length > 0, `a wire for ${use.user} -> ${use.part} (${use.file})`);
    const ends = wires.map((wire) => lastOf(wire.path));
    if (use.around) {
      assert.ok(
        wires.some((wire) => wire.kind === 'around'),
        `${use.user} -> ${use.file} is around`,
      );
      assert.ok(
        ends.some((end) => inside(end, file.rect)),
        `${use.user} -> ${use.file} ends on the file`,
      );
    } else if (use.noInterface) {
      assert.ok(
        wires.some((wire) => wire.kind === 'no-interface' || wire.kind === 'forbidden'),
        `${use.user} -> ${use.part} has no interface`,
      );
      assert.ok(
        ends.some((end) => inside(end, target.rect)),
        `${use.user} -> ${use.part} ends on its part`,
      );
    } else {
      assert.ok(tags.length > 0, `${use.part} has a tag for ${use.names.join(', ')}`);
      assert.ok(
        ends.some((end) => tags.some((tag) => inside(end, tag.rect))),
        `${use.user} -> ${use.part} ends on the tag of ${use.names.join(', ')}`,
      );
    }
  }
});

test('a use named by a rule finding is a forbidden wire', async () => {
  const snapshot = await fixtureSnapshot();
  const use = snapshot.uses.find((one) => one.user === 'Command line' && one.part === 'Web UI');
  snapshot.findings.push({
    id: 'rule:no-top-use',
    lens: 'structure',
    severity: 'error',
    text: 'Command line may not use Web UI.',
    files: [use.file, ...use.userFiles],
    parts: ['Command line', 'Web UI'],
  });
  const world = layoutWorld(snapshot);
  assert.ok(
    world.wires.some(
      (wire) =>
        wire.kind === 'forbidden' &&
        [use.user, ...use.userFiles].includes(wire.from) &&
        [use.part, use.file, ...use.names].includes(wire.to),
    ),
    'Command line uses webui/hud.mjs of Web UI against a rule',
  );
});

test('a story path visits its steps in order and passes the interface tag of a step reached through a name', async () => {
  const snapshot = await withNamedStep();
  const world = layoutWorld(snapshot);
  const files = filesOf(world);
  for (const story of snapshot.stories.filter((one) => one.steps.length > 0)) {
    const drawn = world.storyPaths[story.id];
    assert.ok(drawn, `story ${story.id} has a path`);
    assert.equal(drawn.marks.length, story.steps.length, `story ${story.id} has a mark for each step`);
    let before = -1;
    story.steps.forEach((step, at) => {
      const mark = drawn.marks[at].point ?? drawn.marks[at];
      const file = files.find((one) => one.path === step.file);
      assert.ok(inside(mark, file.rect), `step ${step.n} of ${story.id} is marked on ${step.file}`);
      const reached = drawn.path.findIndex((p, i) => i >= before && Math.hypot(p.x - mark.x, p.y - mark.y) <= EDGE);
      assert.ok(reached >= 0, `the path of ${story.id} reaches step ${step.n} after step ${step.n - 1}`);
      if (step.reach === 'interface' && step.name) {
        const tag = world.parts.find((part) => part.name === step.part).tags.find((one) => tagName(one) === step.name);
        assert.ok(tag, `${step.part} has the tag ${step.name}`);
        const between = drawn.path.slice(Math.max(0, before), reached + 1);
        assert.ok(
          between.some((point, i) => i > 0 && segmentMeets(between[i - 1], point, tag.rect)),
          `the path of ${story.id} passes the tag ${step.name} on its way to step ${step.n}`,
        );
      }
      before = reached;
    });
  }
});

test('a leg of a story path is flat and upright, and runs through no part but those of its ends', async () => {
  const world = layoutWorld(await withNamedStep());
  const legs = Object.values(world.storyPaths).flatMap((story) => story.marks);
  assert.ok(legs.some((mark) => mark.leg.length > 2));
  for (const mark of legs) {
    const ends = [mark.leg[0], mark.through, mark.point].filter(Boolean);
    const others = world.parts.filter((part) => !ends.some((end) => inside(end, part.rect)));
    for (const [at, b] of mark.leg.slice(1).entries()) {
      const a = mark.leg[at];
      assert.ok(a.x === b.x || a.y === b.y, `step ${mark.n} has a slanted segment`);
      for (const part of others) {
        const { x, y, width, height } = part.rect;
        const into =
          Math.max(a.x, b.x) > x &&
          Math.min(a.x, b.x) < x + width &&
          Math.max(a.y, b.y) > y &&
          Math.min(a.y, b.y) < y + height;
        assert.ok(!into, `step ${mark.n} runs through ${part.name}`);
      }
    }
  }
});

test('each pin lies inside a place of each of its findings', async () => {
  const snapshot = roomy(await fixtureSnapshot());
  const world = layoutWorld(snapshot);
  const placed = snapshot.findings.filter((finding) => finding.place);
  assert.ok(placed.length > 0);
  assert.ok(world.pins.length > 0, 'the findings with a place get pins');
  for (const pin of world.pins) {
    for (const finding of findingsOf(pin, snapshot)) {
      const rects = placesOf(finding).flatMap((place) => placeRects(world, place));
      assert.ok(rects.length > 0, `a place of ${finding.id} is in the world`);
      assert.ok(
        rects.some((rect) => inside(pin.point, rect)),
        `the pin of ${finding.id} is inside one of ${placesOf(finding).join(', ')}`,
      );
    }
  }
});

test('the same snapshot gives the same world twice', async () => {
  const snapshot = await withNamedStep();
  const first = layoutWorld(structuredClone(snapshot));
  const second = layoutWorld(structuredClone(snapshot));
  assert.deepEqual(first, second);
  assert.deepEqual(JSON.parse(JSON.stringify(first)), first, 'the world is plain data');
});

test('smoke: the snapshot of this repo lays out with no overlap, the same twice', async () => {
  const snapshot = await thisRepo();
  const world = layoutWorld(structuredClone(snapshot));
  assert.ok(world.parts.length > 0);
  assert.ok(filesOf(world).length > 10, 'the files of this repo are laid out');
  assertNoOverlaps(world);
  for (const part of world.parts) {
    const r = box(part.rect);
    assert.ok(r.x >= -EDGE && r.y >= -EDGE, `${part.name} is in the world`);
    assert.ok(r.x + r.w <= world.width + EDGE && r.y + r.h <= world.height + EDGE, `${part.name} is in the world`);
  }
  assert.deepEqual(layoutWorld(structuredClone(snapshot)), world);
});

test('interface tags sit on the part edge and each through wire ends on one (fixture and this repo)', async () => {
  const fixtureWorld = layoutWorld(await fixtureSnapshot());
  assert.ok(
    fixtureWorld.parts.some((part) => (part.tags ?? []).length > 0),
    'a part of the fixture has interface tags',
  );
  assert.ok(
    fixtureWorld.wires.some((wire) => wire.kind === 'through'),
    'the fixture has a wire through an interface',
  );
  assertTagsOnEdge(fixtureWorld);
  assertTagsOnEdge(layoutWorld(await thisRepo()));
});

test('no wire crosses a part that is not its end (fixture and this repo)', async () => {
  const fixtureWorld = layoutWorld(await fixtureSnapshot());
  assert.ok(fixtureWorld.wires.length > 0, 'the fixture has wires');
  assertWiresInGaps(fixtureWorld);
  assertWiresInGaps(layoutWorld(await thisRepo()));
});

test('no wire between the parts of the product crosses a part that is not its end (this repo)', async () => {
  const world = layoutWorld(await thisRepo());
  const product = productWorld(world);
  assert.ok(product.wires.length > 0, 'this repo has wires between its parts');
  assertWiresInGaps(product);
});

test('findings at one place share one pin with the lowest number', async () => {
  const snapshot = roomy(await fixtureSnapshot());
  const first = snapshot.findings.find((finding) => finding.place);
  const extra = [1, 2, 3].map((k) => ({
    id: `extra-${k}`,
    lens: 'structure',
    severity: 'warning',
    text: `Extra finding ${k}.`,
    place: first.place,
    parts: first.parts ?? [],
    files: first.files ?? [],
  }));
  snapshot.findings.push(...extra);
  const world = layoutWorld(snapshot);
  const numbers = snapshot.findings.map((finding, at) => [finding, at + 1]);
  const atPlace = numbers.filter(([finding]) => finding.place === first.place);
  const pins = world.pins.filter((pin) => findingsOf(pin, snapshot).some((finding) => finding.place === first.place));
  assert.equal(pins.length, 1, `the ${atPlace.length} findings at ${first.place} share one pin`);
  const ids = new Set(findingsOf(pins[0], snapshot).map((finding) => finding.id));
  const lowest = findingsOf(pins[0], snapshot)[0];
  assert.equal(lowest.id, first.id, 'the pin shows the first finding at the place');
  assert.ok(ids.has(first.id));
  assertPins(world, snapshot);
});

test('pins never overlap, never cover a part name and are no more than the findings with a place (fixture and this repo)', async () => {
  const shared = roomy(await fixtureSnapshot());
  assertPins(layoutWorld(shared), shared);
  const repo = await thisRepo();
  assertPins(layoutWorld(repo), repo);
});

test('Not on the map is never the largest part of this repo', async () => {
  const world = layoutWorld(await thisRepo());
  assert.ok(MAP_READ(world), NO_MAP);
  const stray = world.parts.find((part) => part.name === 'Not on the map');
  if (!stray) {
    return;
  }
  const others = world.parts.filter((part) => part !== stray);
  assert.ok(others.length > 0);
  assert.ok(
    others.some((part) => sizeOf(part) > sizeOf(stray)),
    `Not on the map (${sizeOf(stray).toFixed(0)}) is the largest box on the map`,
  );
});

const file = (path_, lines, part, area) => ({ path: path_, lines, part, area });
function tiered() {
  const unused = Array.from({ length: 12 }, (_, at) => ({ name: `spare${at}`, file: 'back/api.mjs', used: false }));
  return {
    parts: [
      { name: 'Pages', tier: 'front', surface: 'the views' },
      { name: 'Tool', tier: 'front', surface: 'app tool' },
      { name: 'Server', tier: 'middle' },
      { name: 'Store', tier: 'back' },
      { name: 'Fakes', tier: 'support' },
    ],
    files: [
      file('pages/view.mjs', 30000, 'Pages', 'Views'),
      file('pages/shell.mjs', 2500, 'Pages', 'Shell'),
      file('tool/cli.mjs', 120, 'Tool', 'CLI'),
      file('server/routes.mjs', 3000, 'Server', 'Routes'),
      file('back/api.mjs', 200, 'Store', 'API'),
      file('back/lib.mjs', 150, 'Store', 'API'),
      file('fakes/fake.mjs', 600, 'Fakes', 'Fakes'),
    ],
    interfaces: [
      {
        part: 'Store',
        hasInterface: true,
        files: ['back/api.mjs', 'back/lib.mjs'],
        names: [
          { name: 'read', file: 'back/lib.mjs', used: false },
          { name: 'read', file: 'back/api.mjs', used: true },
          { name: 'write', file: 'back/api.mjs', used: true },
          ...unused,
        ],
        reliedOnBy: ['Server', 'Tool'],
      },
      { part: 'Server', hasInterface: false, reached: ['server/routes.mjs'] },
    ],
    uses: [
      { user: 'Pages', part: 'Server', file: 'server/routes.mjs', names: ['routes'], uses: 3, noInterface: true },
      { user: 'Server', part: 'Store', file: 'back/api.mjs', names: ['read', 'write'], uses: 9 },
      { user: 'Tool', part: 'Store', file: 'back/api.mjs', names: ['read'], uses: 1 },
    ],
    stories: [
      { id: 'see', name: 'See the views', surface: 'The app', steps: [{ n: 1, file: 'pages/view.mjs' }] },
      { id: 'move', name: 'Move around', surface: 'The app', steps: [{ n: 1, file: 'pages/shell.mjs' }] },
      { id: 'tool', name: 'Run the tool', surface: 'The tool', steps: [{ n: 1, file: 'tool/cli.mjs' }] },
    ],
    outside: [
      { name: 'Database', purpose: 'the store of the runs.', users: [{ part: 'Store', files: ['back/api.mjs'] }] },
    ],
    findings: [],
  };
}

const partOf = (world, name) => world.parts.find((part) => part.name === name);

test('the tiers are columns from the user inward, with what is outside last and the support under them', () => {
  const world = layoutWorld(tiered());
  assert.deepEqual(
    world.tiers.map((tier) => tier.name),
    ['front', 'middle', 'back', 'outside'],
  );
  const [pages, server, store, fakes] = ['Pages', 'Server', 'Store', 'Fakes'].map((name) => partOf(world, name));
  const [database] = world.outside;
  assert.ok(world.user.x + world.user.width < pages.rect.x, 'the user is before the front');
  assert.ok(pages.rect.x + pages.rect.width < server.rect.x, 'the front is before the middle');
  assert.ok(server.rect.x + server.rect.width < store.rect.x, 'the middle is before the back');
  assert.ok(store.rect.x + store.rect.width < database.rect.x, 'the back is before what is outside');
  for (const part of [pages, server, store, database]) {
    assert.ok(part.rect.y + part.rect.height < fakes.rect.y, `${part.name} is over the support row`);
  }
  world.tiers.forEach((tier, at) => {
    assert.ok(tier.right > tier.left, `${tier.name} has a width`);
    assert.ok(tier.left > world.user.x + world.user.width, `${tier.name} is after the user`);
    assert.ok(at === 0 || tier.left > world.tiers[at - 1].right, `${tier.name} is after the tier before`);
  });
  assert.equal(database.name, 'Database');
  assert.ok(!world.parts.some((part) => part.name === 'Database'), 'a system outside is no part');
});

test('the parts of a column are one under another, and each column begins at the same top', () => {
  const world = layoutWorld(tiered());
  const columns = Map.groupBy(
    world.parts.filter((part) => part.column >= 0),
    (part) => part.column,
  );
  assert.ok(columns.size >= 3);
  const tops = [...columns.values()].map((list) => Math.min(...list.map((part) => part.rect.y)));
  for (const top of tops) {
    assert.ok(Math.abs(top - tops[0]) < 1e-6, `every column begins at ${tops[0]}, one at ${top}`);
  }
  for (const list of columns.values()) {
    const sorted = list.toSorted((a, b) => a.rect.y - b.rect.y);
    sorted.slice(1).forEach((part, at) => {
      assert.ok(part.rect.y >= sorted[at].rect.y + sorted[at].rect.height, `${part.name} is under ${sorted[at].name}`);
    });
  }
});

const columnsOf = (one, names) => new Set(names.map((name) => partOf(one, name).column)).size;

test('a front of more than eight parts takes more than one column, and each name keeps its lower edge', () => {
  const small = tiered();
  const pages = Array.from({ length: 15 }, (_, at) => `Page ${at}`);
  const world = layoutWorld({
    ...small,
    parts: [...pages.map((name) => ({ name, tier: 'front', surface: name })), ...small.parts],
    files: [
      ...pages.flatMap((name) => [0, 1, 2].map((n) => file(`${name}/${n}.mjs`, 40000, name, 'All'))),
      ...small.files,
    ],
  });
  assert.ok(columnsOf(world, pages) > 1, 'the front has more than one column');
  assert.equal(columnsOf(layoutWorld(small), ['Pages', 'Tool']), 1);
  assert.ok(world.parts[0].title.size > 54, `names of ${world.parts[0].title.size} are large`);
  for (const { name, title, body } of world.parts.filter((part) => part.column >= 0)) {
    assert.ok(title.base + title.size * 0.25 <= body.y, `${name} is clear of its files`);
    assert.ok(title.base - title.size * 0.75 >= title.rect.y, `${name} is inside its row`);
    assert.ok(title.rect.y - world.caption.y >= title.size * 0.75, `the caption of the column is clear of ${name}`);
  }
});

function wideFront() {
  const small = tiered();
  const pages = Array.from({ length: 12 }, (_, at) => `Page ${at}`);
  return {
    pages,
    snapshot: {
      ...small,
      parts: [...pages.map((name) => ({ name, tier: 'front', surface: name })), ...small.parts],
      files: [
        ...pages.flatMap((name) => [0, 1, 2].map((n) => file(`${name}/${n}.mjs`, 4000, name, 'All'))),
        ...small.files,
      ],
      stories: [
        ...pages.flatMap((name) =>
          ['See', 'Change'].map((act) => ({
            id: `${act} ${name}`,
            name: `${act} ${name}`,
            surface: 'The app',
            steps: [{ n: 1, file: `${name}/0.mjs` }],
          })),
        ),
        ...small.stories,
      ],
    },
  };
}

const flatItems = (items) =>
  items.flatMap((item) => (item.kind === 'group' ? [item, ...flatItems(item.items)] : [item]));

test('the user reaches each part of a front of many columns, and the lines cross no part', () => {
  const { pages, snapshot } = wideFront();
  const world = layoutWorld(snapshot);
  assert.ok(columnsOf(world, pages) > 1, 'the front has more than one column');
  assert.deepEqual(
    world.storyWires.map((wire) => wire.id).toSorted(),
    snapshot.stories.map((one) => one.id).toSorted(),
  );
  const lines = flatItems(drawWorld(world, snapshot, { calm: true, numbered: false })).filter(
    (item) => item.cls === 'cb-user-wire l1',
  );
  assert.equal(lines.length, pages.length + 2, 'at rest one line of the user for each front part');
  const boxes = [...world.parts, ...world.outside].map((part) => part.rect);
  for (const points of [...world.storyWires.map((wire) => wire.path), ...lines.map((item) => item.points)]) {
    for (let at = 1; at < points.length; at += 1) {
      const [a, b] = [points[at - 1], points[at]];
      assert.ok(a.x === b.x || a.y === b.y, 'no slanted segment');
      assert.ok(!boxes.some((one) => segmentCrosses(a, b, one)), `${JSON.stringify([a, b])} crosses a part`);
    }
  }
  for (const wire of world.storyWires) {
    const { body } = partOf(world, wire.to);
    const end = lastOf(wire.path);
    assert.ok(Math.abs(end.x - body.x) <= BAR_ROOM && end.y > body.y && end.y < body.y + body.height, wire.id);
  }
});

const upTo = (count) => Array.from({ length: count }, (_, at) => `n${at}`);

test('in a small repo every name that a part uses counts in the order of the parts', () => {
  const tiers = ['front', 'middle', 'middle', 'middle', 'back', 'back', 'back'];
  const lines = [3500, 8000, 500, 8000, 2000, 500, 500];
  const offers = [5, 2, 1, 3, 4, 4, 1];
  const uses = ['0-2-1', '0-4-3', '0-5-4', '1-2-1', '1-6-1', '2-3-2', '4-5-3', '4-6-1', '5-6-1', '6-2-1', '6-3-2'];
  const plan = planFor({
    parts: tiers.map((tier, at) => ({ name: `P${at}`, tier })),
    files: lines.map((count, at) => file(`P${at}.mjs`, count, `P${at}`, 'All')),
    interfaces: offers.map((count, at) => ({
      part: `P${at}`,
      hasInterface: true,
      files: [`P${at}.mjs`],
      names: upTo(count).map((name) => ({ name, file: `P${at}.mjs`, used: true })),
    })),
    uses: uses
      .map((use) => use.split('-').map(Number))
      .map(([user, part, count]) => ({
        user: `P${user}`,
        part: `P${part}`,
        file: `P${part}.mjs`,
        names: upTo(count),
        uses: count,
      })),
  });
  assert.deepEqual(plan.groups, [
    ['P1', 'P2', 'P3'],
    ['P5', 'P4', 'P6'],
  ]);
});

test('the data of a repo is a shelf of boxes under the map, side by side, and a repo with none has no shelf', () => {
  const bare = layoutWorld(tiered());
  assert.deepEqual(bare.data, []);
  assert.equal(bare.shelf, null);
  assert.equal(bare.height, bare.mapHeight);
  const kinds = ['Agent instructions', 'Config', 'Images and fonts'].map((kind) => ({ kind, files: [], readers: [] }));
  const world = layoutWorld({ ...tiered(), data: kinds });
  assert.deepEqual(
    world.data.map((sheet) => sheet.name),
    kinds.map((one) => one.kind),
  );
  assert.equal(world.mapHeight, bare.mapHeight);
  for (const [at, sheet] of world.data.entries()) {
    assert.ok(sheet.data, 'a sheet of the shelf is data');
    assert.ok(sheet.rect.y > world.mapHeight, `${sheet.name} is under the map`);
    assert.ok(sheet.rect.y + sheet.rect.height <= world.height, `${sheet.name} is inside the world`);
    assert.ok(sheet.rect.x + sheet.rect.width <= world.width, `${sheet.name} is inside the width`);
    const before = world.data[at - 1];
    assert.ok(!before || before.rect.x + before.rect.width < sheet.rect.x, `${sheet.name} is after the one before`);
  }
  assert.ok(world.shelf.y > world.mapHeight && world.shelf.y < world.data[0].rect.y, 'the caption is between them');
  assert.deepEqual(layoutWorld({ ...tiered(), data: kinds }), world);
});

test('a part reaches a system outside by one wire that ends on the left edge of its sheet', () => {
  const world = layoutWorld(tiered());
  const [database] = world.outside;
  const wires = world.wires.filter((wire) => wire.kind === 'outside');
  assert.equal(wires.length, 1);
  assert.deepEqual([wires[0].from, wires[0].to], ['Store', 'Database']);
  const end = lastOf(wires[0].path);
  assert.ok(Math.abs(end.x - database.rect.x) <= EDGE, 'on the left edge');
  assert.ok(end.y > database.rect.y && end.y < database.rect.y + database.rect.height);
});

test('a name has one tag, those in use first, and the unused ones are one tag when they would stretch the part', () => {
  const store = partOf(layoutWorld(tiered()), 'Store');
  assert.deepEqual(
    store.tags.map((tag) => tag.name),
    ['read', 'write', '+12 unused'],
  );
  assert.equal(store.tags[0].used, true, 'a name that a second interface file exports again is used when one is');
  assert.equal(store.tags[2].more.length, 12);
  const wide = tiered();
  wide.files.find((one) => one.path === 'back/api.mjs').lines = 9000;
  assert.equal(partOf(layoutWorld(wide), 'Store').tags.length, 14);
});

test('a part with few lines is narrower than its column', () => {
  const world = layoutWorld(tiered());
  const [pages, tool] = [partOf(world, 'Pages'), partOf(world, 'Tool')];
  assert.equal(pages.column, tool.column);
  assert.ok(tool.rect.width < pages.rect.width, `${tool.rect.width} < ${pages.rect.width}`);
});

test('the wire of each story runs on the grid into the left edge of its part, each at a place of its own', () => {
  const world = layoutWorld(tiered());
  assert.equal(world.storyWires.length, 3);
  const ends = new Set();
  for (const wire of world.storyWires) {
    const part = partOf(world, wire.to);
    for (let at = 1; at < wire.path.length; at += 1) {
      const [a, b] = [wire.path[at - 1], wire.path[at]];
      assert.ok(a.x === b.x || a.y === b.y, `the wire of ${wire.id} has no slanted segment`);
    }
    const end = lastOf(wire.path);
    assert.ok(Math.abs(end.x - part.rect.x) <= EDGE, 'it ends on the left edge');
    assert.ok(end.y > part.rect.y && end.y < part.rect.y + part.rect.height);
    ends.add(`${wire.to} ${Math.round(end.y)}`);
  }
  assert.equal(ends.size, 3);
});

test('the wires of one part to another share one lane, and two pairs never share one', () => {
  const world = layoutWorld(tiered());
  const lanes = new Map();
  for (const wire of world.wires.filter((one) => one.kind !== 'outside')) {
    const pair = `${wire.from}>${wire.to}`;
    const lane = wire.path.find((p, at) => at > 0 && p.x === wire.path[at - 1].x)?.x;
    lanes.set(pair, new Set([...(lanes.get(pair) ?? []), lane]));
  }
  assert.equal(lanes.get('Server>Store').size, 1, 'read and write of Server leave on one line');
  const all = [...lanes.values()].map((set) => [...set][0]);
  assert.equal(new Set(all).size, all.length, 'each pair has its own lane');
});

test('the tests of a part are a part of their own under the line, with the support', () => {
  const snapshot = tiered();
  snapshot.files.push(
    { ...file('server/routes.test.mjs', 4000, 'Server', 'Routes'), dev: true },
    { ...file('back/api.test.mjs', 900, 'Store', 'API'), dev: true },
  );
  const world = layoutWorld(snapshot);
  const [server, store, fakes] = ['Server', 'Store', 'Fakes'].map((name) => partOf(world, name));
  const [serverTests, storeTests] = ['Server', 'Store'].map((name) => partOf(world, devName(name)));
  assert.equal(devOwner(serverTests.name), 'Server');
  assert.equal(devOwner('Server'), null);
  assert.ok(serverTests.dev && serverTests.support && serverTests.of === 'Server');
  assert.deepEqual(
    serverTests.areas.flatMap((area) => area.files.map((one) => one.path)),
    ['server/routes.test.mjs'],
  );
  assert.deepEqual(
    server.areas.flatMap((area) => area.files.map((one) => one.path)),
    ['server/routes.mjs'],
  );
  assert.equal(server.lines, 3000);
  assert.ok(world.divide, 'the world has the line');
  for (const part of [server, store, ...world.outside]) {
    assert.ok(part.rect.y + part.rect.height < world.divide.y, `${part.name} is over the line`);
  }
  for (const part of [fakes, serverTests, storeTests]) {
    assert.ok(part.rect.y > world.divide.y, `${part.name} is under the line`);
  }
  assertNoOverlaps(world);
  assert.equal(
    layoutWorld(tiered()).parts.some((part) => part.dev),
    false,
  );
});

const withMail = (operations = []) => {
  const snapshot = tiered();
  snapshot.outside.push({
    name: 'Mail',
    purpose: 'sends the mails.',
    users: [{ part: 'Pages', files: ['pages/view.mjs'] }],
    operations,
  });
  return snapshot;
};

test('every system outside is in the last column, whichever part reaches it', () => {
  const world = layoutWorld(withMail());
  const [mail, database] = ['Mail', 'Database'].map((name) => world.outside.find((one) => one.name === name));
  assert.equal(world.outside.length, 2);
  assert.equal(world.tiers.at(-1).name, 'outside');
  assert.equal(mail.rect.x, database.rect.x, 'both are in one column');
  assert.equal(mail.column, database.column);
  const right = Math.max(
    ...world.parts.filter((part) => part.column >= 0).map((part) => part.rect.x + part.rect.width),
  );
  assert.ok(mail.rect.x > right, 'Mail is after every part');
  assert.ok(mail.rect.y + mail.rect.height < database.rect.y || database.rect.y + database.rect.height < mail.rect.y);
  assert.ok(!('roof' in world), 'no line over the columns');
  assertNoOverlaps({ parts: [...world.parts, ...world.outside] });
  assertWiresInGaps(world);
});

test('the pins of a system outside are all on its left edge, in a grid inside its sheet', () => {
  const operations = Array.from({ length: 12 }, (_, at) => ({
    name: `mail send ${at}`,
    kind: 'change',
    files: ['pages/view.mjs'],
  }));
  const world = layoutWorld(withMail(operations));
  const mail = world.outside.find((one) => one.name === 'Mail');
  assert.ok(mail.tags.length >= 12);
  assert.ok(mail.tags.every((tag) => tag.side === 'left'));
  for (const tag of mail.tags) {
    assert.ok(inside({ x: tag.rect.x, y: tag.rect.y }, mail.rect), `${tag.name} starts inside the sheet`);
    assert.ok(
      inside({ x: tag.rect.x + tag.rect.width, y: tag.rect.y + tag.rect.height }, mail.rect),
      `${tag.name} ends inside the sheet`,
    );
  }
  for (const wire of world.wires.filter((one) => one.ends[1] === 'Mail')) {
    assert.ok(
      mail.tags.some((tag) => inside(lastOf(wire.path), tag.rect)),
      'a wire of Mail ends on a pin',
    );
  }
});

test('Not on the map is in the last column of the parts, and the systems outside come after it', () => {
  const snapshot = tiered();
  snapshot.files.push(file('tools/stray.mjs', 80, 'Not on the map', 'Not on the map'));
  const world = layoutWorld(snapshot);
  const stray = partOf(world, 'Not on the map');
  const columns = world.parts.filter((part) => part.column >= 0).map((part) => part.column);
  assert.equal(stray.column, Math.max(...columns));
  assert.equal(stray.column, partOf(world, 'Store').column);
  assert.ok(world.outside.every((system) => system.rect.x > stray.rect.x + stray.rect.width));
  assert.deepEqual(
    stray.badges.map((badge) => badge.id),
    ['stray'],
  );
});

test('the user is at the middle of the front column', () => {
  const world = layoutWorld(tiered());
  const [pages, tool] = ['Pages', 'Tool'].map((name) => partOf(world, name));
  const front = (pages.rect.y + tool.rect.y + tool.rect.height) / 2;
  assert.ok(Math.abs(world.user.y + world.user.height / 2 - front) < 1, 'the middles are the same');
});

const close = (a, b) => Math.abs(a - b) < 1e-6;

function assertTitleAndBody(world) {
  for (const part of world.parts.filter((one) => one.areas.length > 0)) {
    const [r, title, body] = [box(part.rect), box(part.title.rect), box(part.body)];
    assert.ok(close(title.x, r.x) && close(title.y, r.y) && close(title.w, r.w), `${part.name}: the title is the top`);
    assert.ok(title.h > 0 && close(body.y, title.y + title.h), `${part.name}: the body is under the title`);
    assert.ok(close(body.y + body.h, r.y + r.h), `${part.name}: the body ends with the part`);
    assert.ok(body.x >= r.x - 1e-6 && body.x + body.w <= r.x + r.w + 1e-6, `${part.name}: the body is in the part`);
    for (const area of part.areas) {
      const a = box(area.rect);
      assert.ok(a.x >= body.x - EDGE && a.x + a.w <= body.x + body.w + EDGE, `${area.name} is across the body`);
      assert.ok(a.y >= body.y - EDGE && a.y + a.h <= body.y + body.h + EDGE, `${area.name} is down the body`);
    }
    const held = part.areas.reduce((sum, area) => sum + box(area.rect).w * box(area.rect).h, 0);
    assert.ok(
      Math.abs(held - body.w * body.h) <= body.w * body.h * 1e-6 + 1e-6,
      `${part.name}: the areas fill the body`,
    );
  }
}

test('a part is its title row on top of a body of files, in the fixture and in this repo', async () => {
  assertTitleAndBody(layoutWorld(await fixtureSnapshot()));
  assertTitleAndBody(layoutWorld(await thisRepo()));
});

function assertStrips(world) {
  const strips = world.parts.flatMap((part) => part.areas.filter((area) => area.strip > 0));
  for (const area of world.parts.flatMap((part) => part.areas)) {
    const a = box(area.rect);
    assert.ok(area.strip >= 0 && area.strip < a.h, `${area.name} has a strip inside it`);
    const files = area.files.reduce((sum, one) => sum + box(one.rect).w * box(one.rect).h, 0);
    if (area.strip > 0) {
      assert.ok(
        Math.abs(files - a.w * (a.h - area.strip)) <= a.w * a.h * 1e-6 + 1e-6,
        `${area.name}: files fill the rest`,
      );
    } else {
      assert.ok(files <= a.w * a.h + 1e-6, `${area.name}: files lie in the area`);
    }
    for (const one of area.files) {
      assert.ok(box(one.rect).y >= a.y + area.strip - 1e-6, `${one.path} is under the strip of ${area.name}`);
    }
  }
  return strips;
}

test('an area with room has a strip for its name over its files, which fill the rest exactly', async () => {
  const strips = assertStrips(layoutWorld(tiered()));
  assert.ok(strips.length > 0, 'the areas of Pages have room for their names');
  assertStrips(layoutWorld(await fixtureSnapshot()));
  assertStrips(layoutWorld(await thisRepo()));
});

test('the names of an interface do not stretch the part: tags are a column of their own, squeezed to the body', () => {
  const [few, many] = [tiered(), tiered()];
  many.interfaces[0].names.push(
    ...Array.from({ length: 40 }, (_, at) => ({ name: `more${at}`, file: 'back/api.mjs', used: true })),
  );
  const [small, big] = [few, many].map((snapshot) => partOf(layoutWorld(snapshot), 'Store'));
  assert.ok(big.tags.length > small.tags.length);
  for (const key of ['x', 'y', 'width', 'height']) {
    assert.ok(close(big.rect[key], small.rect[key]), `${key} of the part does not follow its names`);
    assert.ok(close(big.body[key], small.body[key]), `${key} of the body does not follow its names`);
  }
  assertTagsBeside(big);
  assert.ok(
    big.tags.every((tag) => tag.rect.height < TAG_H),
    'tags that do not fit are squeezed',
  );
  assert.ok(small.tags.every((tag) => tag.rect.height <= TAG_H + EDGE));
  const bigger = tiered();
  bigger.files.find((one) => one.path === 'back/api.mjs').lines = 9000;
  const wide = partOf(layoutWorld(bigger), 'Store');
  assert.ok(
    wide.tags.every((tag) => close(tag.rect.height, TAG_H)),
    'tags of a part with room are at full size',
  );
  assertTagsBeside(wide);
});

function rulesOf(pairs, extra = {}) {
  const snapshot = tiered();
  snapshot.files.push(file('server/jobs.mjs', 400, 'Server', 'Routes'));
  const use = snapshot.uses[1];
  use.userFiles = ['server/routes.mjs', 'server/jobs.mjs'];
  snapshot.findings.push({
    id: 'rule:no-server-store',
    lens: 'structure',
    severity: 'error',
    text: 'Server may not use Store.',
    files: ['server/routes.mjs', 'server/jobs.mjs', 'back/api.mjs'],
    parts: ['Server', 'Store'],
    ...(pairs ? { pairs } : {}),
    ...extra,
  });
  return snapshot;
}

const between = (world, kind) =>
  world.wires.filter((wire) => wire.ends[0] === 'Server' && wire.ends[1] === 'Store' && wire.kind === kind);

const sumOnce = (wires) =>
  [...new Map(wires.map((wire) => [wire.id, wire.uses]))].reduce((sum, [, uses]) => sum + uses, 0);

test('a finding with pairs forbids only those file pairs, and a use with some forbidden user files splits in two', () => {
  const world = layoutWorld(rulesOf([['server/routes.mjs', 'back/api.mjs']]));
  const [bad, good] = [between(world, 'forbidden'), between(world, 'through')];
  assert.ok(bad.length > 0 && good.length > 0, 'one use is both forbidden and allowed');
  assert.ok(bad.every((wire) => wire.userFiles.join() === 'server/routes.mjs'));
  assert.ok(good.every((wire) => wire.userFiles.join() === 'server/jobs.mjs'));
  assert.equal(new Set(bad.map((wire) => wire.id)).size, 1);
  assert.equal(new Set(good.map((wire) => wire.id)).size, 1);
  assert.notEqual(bad[0].id, good[0].id);
  assert.equal(sumOnce([...bad, ...good]), 9, 'the uses of the use are kept, each counted once per id');
  assert.ok(sumOnce(bad) >= 1 && sumOnce(good) >= 1);
  const server = partOf(world, 'Server');
  assert.deepEqual(
    server.badges.filter((badge) => badge.id === 'ban').map((badge) => badge.n),
    [1],
  );
});

test('files that merely both occur in a finding with pairs stay allowed', () => {
  const world = layoutWorld(rulesOf([['server/jobs.mjs', 'server/routes.mjs']]));
  assert.deepEqual(between(world, 'forbidden'), []);
  assert.ok(between(world, 'through').length > 0);
  assert.equal(partOf(world, 'Server').badges.filter((badge) => badge.id === 'ban').length, 0);
});

test('a finding with no pairs falls back to its files, and every pair of them is forbidden', () => {
  const world = layoutWorld(rulesOf(null));
  assert.ok(between(world, 'forbidden').length > 0);
  assert.deepEqual(between(world, 'through'), []);
  assert.equal(sumOnce(between(world, 'forbidden')), 9);
  assert.deepEqual(
    partOf(world, 'Server')
      .badges.filter((badge) => badge.id === 'ban')
      .map((badge) => badge.n),
    [2],
    'one pair for each user file',
  );
});

test('a finding that is not a rule forbids nothing', () => {
  const snapshot = rulesOf([['server/routes.mjs', 'back/api.mjs']]);
  snapshot.findings.at(-1).id = 'around:Server->Store';
  const world = layoutWorld(snapshot);
  assert.deepEqual(between(world, 'forbidden'), []);
});

test('a badge sits in the title row of its part, after the name', () => {
  const world = layoutWorld(rulesOf([['server/routes.mjs', 'back/api.mjs']]));
  const server = partOf(world, 'Server');
  assert.deepEqual(
    server.badges.map((badge) => badge.id),
    ['ban', 'no-face'],
  );
  const spots = badgeSpots(server, 1);
  assert.equal(spots.length, 2);
  for (const spot of spots) {
    const [t, r] = [box(server.title.rect), box(spot.rect)];
    assert.ok(r.y >= t.y - EDGE && r.y + r.h <= t.y + t.h + EDGE, `${spot.id} is in the title row`);
    assert.ok(
      r.x >= server.rect.x && r.x + r.w <= server.rect.x + server.rect.width + EDGE,
      `${spot.id} is in the part`,
    );
  }
  assert.ok(!overlap(spots[0].rect, spots[1].rect));
  for (const part of world.parts.filter((one) => one !== server && one.badges.length > 0)) {
    assert.ok(part.badges.every((badge) => ['stray', 'no-face', 'ban'].includes(badge.id)));
  }
  assert.deepEqual(partOf(world, 'Pages').badges, []);
});

test('each wire carries one id for a use, the names of its two boxes, and its lanes', () => {
  const world = layoutWorld(tiered());
  const names = new Set([...world.parts, ...world.outside].map((box_) => box_.name));
  for (const wire of world.wires) {
    assert.equal(typeof wire.id, 'number');
    assert.equal(wire.ends.length, 2);
    assert.ok(
      wire.ends.every((end) => names.has(end)),
      `${wire.ends.join(' -> ')} are boxes`,
    );
    assert.ok('near' in wire.lanes && 'y' in wire.lanes && 'out' in wire.lanes && 'in' in wire.lanes);
    assert.equal(wire.lanes.near, wire.near);
  }
  const serverStore = world.wires.filter((wire) => wire.ends.join() === 'Server,Store');
  assert.equal(serverStore.length, 2, 'one wire for each name of the use');
  assert.equal(new Set(serverStore.map((wire) => wire.id)).size, 1, 'both come from one use');
  assert.equal(sumOnce(serverStore), 9, 'the uses of a use are counted once');
  const ids = world.wires.map((wire) => wire.id);
  assert.ok(
    ids.every((id, at) => at === 0 || id >= ids[at - 1]),
    'the ids follow the uses',
  );
});

const assetUse = (user, path_, from) => ({
  user,
  part: 'Assets',
  file: path_,
  names: [],
  uses: 2,
  userFiles: [from],
  noInterface: true,
});

function withAssets(users) {
  const snapshot = tiered();
  snapshot.parts.push({ name: 'Assets', tier: 'assets' });
  snapshot.files.push(
    file('assets/logo.svg', 600, 'Assets', 'Icons'),
    file('assets/font.woff', 300, 'Assets', 'Icons'),
    file('assets/seed.json', 500, 'Assets', 'Seeds'),
  );
  snapshot.uses.push(
    assetUse('Pages', 'assets/logo.svg', 'pages/view.mjs'),
    assetUse('Pages', 'assets/font.woff', 'pages/shell.mjs'),
  );
  if (users === 'two') {
    snapshot.uses.push(assetUse('Store', 'assets/seed.json', 'back/api.mjs'));
  } else {
    snapshot.uses.push(assetUse('Pages', 'assets/seed.json', 'pages/view.mjs'));
  }
  return snapshot;
}

const traysOf = (world) => world.parts.filter((part) => part.asset);

test('an asset part with one tier of users is one tray, under the part that uses it most, named as the part', () => {
  const world = layoutWorld(withAssets('one'));
  const [tray, ...more] = traysOf(world);
  assert.equal(more.length, 0);
  assert.equal(tray.name, 'Assets');
  assert.equal(tray.of, 'Assets');
  assert.equal(tray.beside, 'Pages');
  assert.equal(tray.tier, 'assets');
  const pages = partOf(world, 'Pages');
  assert.equal(tray.column, pages.column);
  assert.ok(tray.rect.y >= pages.rect.y + pages.rect.height, 'under the part');
  assert.ok(close(tray.rect.x, pages.rect.x));
  assert.equal(tray.title.icon, 'asset');
  assertNoOverlaps(world);
});

test('an asset part used from two tiers is one tray for each, each under the part that uses its areas most', () => {
  const world = layoutWorld(withAssets('two'));
  const trays = traysOf(world);
  assert.deepEqual(trays.map((tray) => tray.name).toSorted(), ['Assets · Pages', 'Assets · Store']);
  for (const tray of trays) {
    const owner = partOf(world, tray.beside);
    assert.equal(tray.of, 'Assets');
    assert.equal(tray.name, `Assets · ${tray.beside}`);
    assert.equal(tray.column, owner.column, `${tray.name} is in the column of ${tray.beside}`);
    assert.ok(tray.rect.y >= owner.rect.y + owner.rect.height);
    assert.equal(tray.title.text, 'Assets', 'the title is the name of the part');
  }
  const held = trays.flatMap((tray) => tray.areas.map((area) => area.name)).toSorted();
  assert.deepEqual(held, ['Icons', 'Seeds'], 'each area is in one tray');
  assert.equal(
    trays.reduce((sum, tray) => sum + tray.lines, 0),
    1400,
    'the lines of the asset part are shared out',
  );
  assertNoOverlaps(world);
  assertTitleAndBody(world);
  assertWiresInGaps(world);
});

test('a use of an asset ends on its tray, and a reader of a data file reaches it by a read wire', () => {
  const snapshot = withAssets('two');
  snapshot.data = [
    { kind: 'Images', files: [{ path: 'assets/logo.svg', readers: ['pages/shell.mjs', 'back/lib.mjs'] }] },
  ];
  const world = layoutWorld(snapshot);
  const beside = (name) => traysOf(world).find((tray) => tray.beside === name);
  const used = world.wires.filter((wire) => wire.to === 'Assets' && wire.kind === 'no-interface');
  assert.ok(used.some((wire) => wire.ends.join() === `Pages,${beside('Pages').name}`));
  assert.ok(used.some((wire) => wire.ends.join() === `Store,${beside('Store').name}`));
  const reads = world.wires.filter((wire) => wire.kind === 'read');
  assert.ok(reads.length >= 1);
  for (const wire of reads) {
    assert.equal(wire.to, 'Assets');
    assert.ok(wire.ends[1].startsWith('Assets'));
    assert.ok(wire.uses >= 1 && wire.userFiles.length >= 1);
    assert.ok(WIRE_KINDS.includes(wire.kind));
  }
  assert.ok(reads.some((wire) => wire.userFiles.includes('pages/shell.mjs')));
  assertWiresInGaps(world);
});

test('an asset part reached by nothing is one tray beside the last part of the last column', () => {
  const snapshot = tiered();
  snapshot.parts.push({ name: 'Assets', tier: 'assets' });
  snapshot.files.push(file('assets/logo.svg', 600, 'Assets', 'Icons'));
  const world = layoutWorld(snapshot);
  const [tray] = traysOf(world);
  assert.equal(traysOf(world).length, 1);
  assert.equal(tray.name, 'Assets');
  assert.ok(world.parts.some((part) => part.name === tray.beside && !part.asset));
});

function withTests() {
  const snapshot = tiered();
  snapshot.files.push(
    { ...file('server/routes.test.mjs', 4000, 'Server', 'Routes'), dev: true },
    { ...file('back/api.test.mjs', 900, 'Store', 'API'), dev: true },
  );
  return snapshot;
}

test('under the line: the support parts first, then the closed Tests box, then the tests of each part', () => {
  const world = layoutWorld(withTests());
  const [fakes, serverTests, storeTests] = [
    partOf(world, 'Fakes'),
    ...['Server', 'Store'].map((n) => partOf(world, devName(n))),
  ];
  assert.ok(world.divide && world.fold);
  const fold = box(world.fold.rect);
  assert.ok(fold.y > world.divide.y, 'the Tests box is under the line');
  assert.equal(world.fold.files, 2);
  assert.equal(world.fold.lines, serverTests.lines + storeTests.lines);
  assert.equal(world.fold.lines, 4900);
  assert.ok(world.fold.head > 0 && world.fold.size > 0);
  assert.ok(fakes.rect.y < serverTests.rect.y && fakes.rect.y < storeTests.rect.y, 'the support is before the tests');
  for (const tests of [serverTests, storeTests]) {
    assert.ok(tests.rect.y >= fold.y + fold.h - EDGE, `${tests.name} is under the Tests box`);
    assert.ok(tests.rect.y > fakes.rect.y + fakes.rect.height - EDGE, `${tests.name} is under the support`);
  }
  for (const part of world.parts) {
    assert.ok(!overlap(world.fold.rect, part.rect), `the Tests box does not cover ${part.name}`);
  }
  assert.ok(world.fold.rect.x + world.fold.rect.width <= world.width);
  assert.equal(layoutWorld(tiered()).fold, null, 'a repo with no tests has no Tests box');
});

test('the product alone keeps the support parts and the Tests box, and drops the tests, their wires and the data', () => {
  const snapshot = withTests();
  snapshot.data = [{ kind: 'Config', files: [] }];
  const world = layoutWorld(snapshot);
  const product = productWorld(world);
  const tests = world.parts.filter(isTests).map((part) => part.name);
  assert.deepEqual(tests.toSorted(), [devName('Server'), devName('Store')].toSorted());
  assert.ok(
    product.parts.some((part) => part.name === 'Fakes'),
    'the support part stays',
  );
  assert.ok(product.parts.every((part) => !tests.includes(part.name)));
  assert.ok(product.wires.every((wire) => wire.ends.every((end) => !tests.includes(end))));
  assert.deepEqual([product.data, product.shelf], [[], null]);
  assert.equal(product.fold, world.fold);
  assert.ok(product.height < world.height);
  const fold = box(world.fold.rect);
  assert.ok(product.height >= fold.y + fold.h, 'the map holds the Tests box');
  const [low] = product.parts.toSorted((a, b) => b.rect.y + b.rect.height - a.rect.y - a.rect.height);
  assert.ok(product.height >= low.rect.y + low.rect.height);
});

test('a support part that holds only dev files is for the developers, and one with files that run is not', () => {
  const snapshot = tiered();
  assert.equal(partOf(layoutWorld(snapshot), 'Fakes').dev, false);
  snapshot.files.find((one) => one.path === 'fakes/fake.mjs').dev = true;
  const world = layoutWorld(snapshot);
  const fakes = partOf(world, 'Fakes');
  assert.equal(fakes.dev, true);
  assert.equal(isTests(fakes), true);
  assert.equal(fakes.support, true);
  assert.ok(productWorld(world).parts.every((part) => part.name !== 'Fakes'));
  snapshot.files.push(file('fakes/helper.mjs', 40, 'Fakes', 'Fakes'));
  assert.equal(partOf(layoutWorld(snapshot), 'Fakes').dev, false);
});

test('the pin of a part is on its files, not beside a narrow part, and the data is clear of its caption', () => {
  const snapshot = tiered();
  snapshot.findings.push({ id: 'relies:Tool', severity: 'warning', text: 'Tool relies on many.', place: 'Tool' });
  snapshot.data = [{ kind: 'Config', files: [], readers: [] }];
  const world = layoutWorld(snapshot);
  const tool = partOf(world, 'Tool');
  const [pin] = world.pins;
  assert.ok(inside(pin.point, tool.body), 'the pin is on the files of Tool');
  assert.ok(world.data[0].rect.y - world.shelf.y >= world.nameSize, 'the caption has a line of its own');
});

test('the assets that no code names are a tray of their own that says so', () => {
  const snapshot = tiered();
  snapshot.parts.push({ name: 'Skills', tier: 'assets' });
  snapshot.files.push(file('skills/used.md', 90, 'Skills', 'Used'), file('skills/idle.md', 60, 'Skills', 'Idle'));
  snapshot.data = [
    { kind: 'Agent instructions', files: [{ path: 'skills/used.md', readers: ['server/routes.mjs'] }], readers: [] },
  ];
  const world = layoutWorld(snapshot);
  const [used, idle] = ['Skills · Server', 'Skills · no code'].map((name) => partOf(world, name));
  assert.deepEqual([used.idle, used.badges], [false, []]);
  assert.deepEqual(
    [idle.idle, idle.badges.map((badge) => badge.id), idle.areas.map((area) => area.name)],
    [true, ['by-hand'], ['Idle']],
  );
});

test('the places found before give the same world as a search, and places that do not fit are searched again', async () => {
  const snapshot = await fixtureSnapshot();
  const searched = layoutWorld(snapshot);
  const plan = planFor(snapshot);
  assert.deepEqual(layoutWorld({ ...snapshot, plan }), searched);
  assert.equal(planFor(snapshot, plan), plan, 'places that fit are kept');
  const wrong = [null, {}, { ...plan, front: plan.front.slice(1) }, { ...plan, front: plan.front.map(() => 'Gone') }];
  for (const one of wrong) {
    assert.deepEqual(planFor(snapshot, one), plan);
    assert.deepEqual(layoutWorld({ ...snapshot, plan: one }), searched);
  }
});
