// The world layout of the Codebase lens (#230): a pure function from an architecture snapshot to the rectangles,
// wires, story paths and pins of the world, on the shared fixture repo and, for a smoke case, on this repo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAP, makeArchitectureRepo } from '../../fixtures/architecture-harness.mjs';
import { architectureOf } from '../../health/architecture.mjs';
import { execFile } from '../../health/index.mjs';
import { layoutPage } from '../webui-codebase-layout-page.mjs';
import { AREA_TOLERANCE, LINE_AREA, devName, devOwner, layoutWorld } from './codebase-layout.mjs';

for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_')) {
    Reflect.deleteProperty(process.env, name);
  }
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..', '..', '..');
const PAGE = path.join(HERE, '..', 'webui-codebase-layout-page.mjs');

/** The slack of a point on an edge, in world units. */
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

/** Whether the segment a-b meets the rectangle (sampled finely, enough for the slack of the tests). */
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

/** The radius of a pin on the page, in world units. */
const PIN_R = 8;
/** The height of the band at the top of a part that holds its name, when the world gives no title rect. */
const TITLE_H = 28;

/** The findings of a pin: one pin may stand for all the findings at its place. */
function findingsOf(pin, snapshot) {
  const raw = pin.findings ?? [pin.finding];
  return raw.map((one) => (typeof one === 'string' ? snapshot.findings.find((finding) => finding.id === one) : one));
}

/** The area of the rect of a part. */
const sizeOf = (part) => box(part.rect).w * box(part.rect).h;

/** The places a finding names: its main place first. */
const placesOf = (finding) => [finding.place, ...(finding.places ?? [])].filter(Boolean);

/** The rects of the part, area or file named `place`. */
function placeRects(world, place) {
  return [
    ...world.parts.filter((part) => part.name === place).map((part) => part.rect),
    ...world.parts.flatMap((part) => part.areas.filter((area) => area.name === place).map((a) => a.rect)),
    ...filesOf(world)
      .filter((file) => file.path === place)
      .map((file) => file.rect),
  ];
}

/** Whether the segment a-b passes through the inside of the rectangle shrunk by `EDGE` (Liang-Barsky). */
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

/** The band of a part that holds its name: its `title` rect, or the top of the part below any tag on its top edge. */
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

/** The least share of a pill on each side of the edge it sits on (SPEC 5.10 draws it half outside). */
const HALF_SLACK = 0.25;

/** Which edge of its part a tag straddles, or null: the edge line cuts the tag rect within the span of the edge. */
function edgeOf(tag, part) {
  const t = box(tag.rect);
  const r = box(part.rect);
  const acrossX = (x) => t.x + t.w * HALF_SLACK <= x && t.x + t.w * (1 - HALF_SLACK) >= x;
  const acrossY = (y) => t.y + t.h * HALF_SLACK <= y && t.y + t.h * (1 - HALF_SLACK) >= y;
  const inY = t.y + t.h / 2 >= r.y - EDGE && t.y + t.h / 2 <= r.y + r.h + EDGE;
  const inX = t.x + t.w / 2 >= r.x - EDGE && t.x + t.w / 2 <= r.x + r.w + EDGE;
  if (inY && acrossX(r.x)) return 'left';
  if (inY && acrossX(r.x + r.w)) return 'right';
  if (inX && acrossY(r.y)) return 'top';
  if (inX && acrossY(r.y + r.h)) return 'bottom';
  return null;
}

/** Every tag straddles an edge of its part, so none is stacked outward on another, and no two tags cover each other. */
function assertTagsStraddle(part) {
  const tags = part.tags ?? [];
  const off = tags.filter((tag) => !edgeOf(tag, part)).map(tagName);
  assert.deepEqual(off, [], `${off.length} of ${tags.length} tags of ${part.name} are off its edges`);
  for (let i = 0; i < tags.length; i++) {
    for (let j = i + 1; j < tags.length; j++) {
      assert.ok(
        !overlap(tags[i].rect, tags[j].rect),
        `the tags ${tagName(tags[i])} and ${tagName(tags[j])} of ${part.name} overlap`,
      );
    }
  }
}

/** The wire ends on a tag of its target and runs through no other tag of that part on the way. */
function assertEndsOnTag(wire, to) {
  const label = `the through wire ${wire.from} -> ${wire.to}`;
  const tags = to.tags ?? [];
  const end = lastOf(wire.path);
  assert.ok(
    tags.some((tag) => inside(end, tag.rect)),
    `${label} ends on a tag of ${wire.to}`,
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
    assertTagsStraddle(part);
  }
  for (const wire of world.wires.filter((one) => one.kind === 'through')) {
    const to = world.parts.find((part) => part.name === wire.to);
    assert.ok(to, `the through wire ${wire.from} -> ${wire.to} goes to a part`);
    assertEndsOnTag(wire, to);
  }
}

function assertWiresInGaps(world) {
  for (const wire of world.wires) {
    for (const part of world.parts) {
      if (part.name === wire.from || part.name === wire.to) {
        continue;
      }
      for (let i = 1; i < wire.path.length; i++) {
        assert.ok(
          !segmentCrosses(wire.path[i - 1], wire.path[i], part.rect),
          `the wire ${wire.from} -> ${wire.to} crosses ${part.name} at segment ${i}`,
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

/** The map of this repo is read: the world has a part other than Not on the map. */
const MAP_READ = (world) => world.parts.some((part) => part.name !== 'Not on the map');
const NO_MAP = 'this repo has no part but Not on the map: its docs/MAP.md is not read';

/** This repo at the checked-out commit, so its docs/MAP.md (after #253) is read and not the one of main. */
let repoSnapshot;
async function thisRepo() {
  if (!repoSnapshot) {
    const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO, encoding: 'utf8' }).trim();
    repoSnapshot = await architectureOf(REPO, { exec: execFile, sha });
  }
  return structuredClone(repoSnapshot);
}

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

/** The fixture with one more story whose second step is reached through the interface name `step` of Physics. */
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
  const kinds = new Set(['through', 'around', 'no-interface', 'forbidden']);
  for (const wire of world.wires) {
    assert.ok(kinds.has(wire.kind), `wire ${wire.from} -> ${wire.to} has kind ${wire.kind}`);
    assert.ok(wire.path.length >= 2, `wire ${wire.from} -> ${wire.to} has a path`);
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
      // The step is a point of the path, after the one before: a later leg may run over an earlier mark.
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
  const snapshot = await fixtureSnapshot();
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

test('the page command writes a page of this repo with an SVG in both themes', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'codebase-layout-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const out = path.join(dir, 'layout.html');
  execFileSync(process.execPath, [PAGE, '--out', out], { cwd: REPO, stdio: 'pipe', timeout: 50e3 });
  const html = readFileSync(out, 'utf8');
  assert.match(html, /<html/i);
  assert.match(html, /<svg/i);
  assert.match(html, /dark/i, 'the page has the dark theme');
  assert.match(html, /light/i, 'the page has the light theme');
  assert.ok(html.includes('skills/ticket-swarm/'), 'the page shows the files of this repo');
});

test('this repo fitted to 1440x900 shows each part name at 12 px or more, the world between 4:3 and 2:1', async () => {
  const snapshot = await thisRepo();
  const world = layoutWorld(snapshot);
  assert.ok(MAP_READ(world), NO_MAP);
  const css = layoutPage(world, snapshot).match(/\.part-name\s*\{[^}]*font-size:\s*([\d.]+)px/);
  const namePx = css ? Number(css[1]) : 15;
  const scale = Math.min(1440 / world.width, 900 / world.height);
  assert.ok(
    namePx * scale >= 12,
    `a part name is ${(namePx * scale).toFixed(1)} px on screen (world ${world.width}x${world.height})`,
  );
  const aspect = world.width / world.height;
  assert.ok(aspect >= 4 / 3 - 1e-9 && aspect <= 2 + 1e-9, `the world is ${aspect.toFixed(2)}:1`);
});

/** The window of the ticket. */
const WINDOW = { width: 1440, height: 900 };

/** A headless browser: the one at CHROME_PATH, or the installed Chrome. */
async function launch() {
  const { chromium } = await import('playwright-core');
  const executablePath = process.env.CHROME_PATH;
  return chromium.launch({ headless: true, ...(executablePath ? { executablePath } : { channel: 'chrome' }) });
}

/**
 * Run in the page: for each name its largest size on screen among the texts that read it and are wholly in the window
 * with nothing over them, and how many shapes of the map reach out of the window.
 */
function seenOnScreen(names) {
  const { innerWidth, innerHeight } = window;
  const within = (r) => r.left >= -1 && r.top >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1;
  const sizeSeen = (el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (r.height === 0 || !within(r) || !hit?.closest('svg')) {
      return 0;
    }
    return (parseFloat(getComputedStyle(el).fontSize) * r.height) / el.getBBox().height;
  };
  const texts = [...document.querySelectorAll('svg text')];
  const shapes = [...document.querySelectorAll('svg rect')];
  return {
    sizes: names.map((name) => [name, Math.max(0, ...texts.filter((el) => el.textContent === name).map(sizeSeen))]),
    shapes: shapes.length,
    cut: shapes.filter((el) => !within(el.getBoundingClientRect())).length,
  };
}

test('the page of this repo in a 1440x900 window shows the whole map, each part name at 12 px or more', async (t) => {
  const snapshot = await thisRepo();
  const world = layoutWorld(snapshot);
  assert.ok(MAP_READ(world), NO_MAP);
  const browser = await launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: WINDOW });
  await page.setContent(layoutPage(world, snapshot));
  const seen = await page.evaluate(
    seenOnScreen,
    world.parts.map((part) => part.name),
  );
  assert.ok(seen.shapes >= world.parts.length, 'the map is drawn');
  assert.equal(seen.cut, 0, `${seen.cut} of ${seen.shapes} shapes of the map are cut off by the window`);
  const small = seen.sizes.filter(([, px]) => px < 12 - 0.05).map(([name, px]) => `${name}: ${px.toFixed(1)} px`);
  assert.deepEqual(small, [], 'each part name is in the window, uncovered, at 12 px or more (0 px: not seen)');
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

test('findings at one place share one pin with the lowest number', async () => {
  const snapshot = await fixtureSnapshot();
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
  const shared = await fixtureSnapshot();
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

/** Files per area of the files a grown fixture gains. */
const AREA_FILES = 8;

/**
 * The snapshot of the fixture repo grown to `count` files or more of `lines` lines each, shared out over its parts in
 * new areas of the map.
 */
async function grownSnapshot(count, lines) {
  const repo = makeArchitectureRepo();
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
  const git = (...args) => execFileSync('git', args, { cwd: repo.root, stdio: 'pipe', env });
  const write = (file, text) => {
    mkdirSync(path.dirname(path.join(repo.root, file)), { recursive: true });
    writeFileSync(path.join(repo.root, file), text);
  };
  try {
    const [intro, ...sections] = MAP.split(/(?=^## )/m);
    const dirs = ['webui', 'cli', 'saves', 'rendering', 'physics', 'helpers'];
    assert.equal(sections.length, dirs.length, 'one folder for each part of the fixture map');
    const areas = sections.map(() => []);
    for (let i = 0; i < count; i++) {
      const p = i % dirs.length;
      const n = Math.floor(i / dirs.length / AREA_FILES);
      // The globs of the fixture map already hold these two folders, so their new files carry their own prefix.
      const file = `${dirs[p]}-more/${n}/file-${i}.mjs`;
      areas[p][n] = `- **Extra ${dirs[p]} ${n}**: More of the part. \`${dirs[p]}-more/${n}/\`\n`;
      write(file, Array.from({ length: lines }, (_, line) => `export const v${line} = ${line};\n`).join(''));
    }
    write('docs/MAP.md', intro + sections.map((text, p) => `${text.trimEnd()}\n${areas[p].join('')}\n`).join(''));
    git('add', '-A');
    git('commit', '-q', '--no-verify', '-m', 'The game grows');
    return await architectureOf(repo.root, { exec: execFile });
  } finally {
    repo.cleanup();
  }
}

/** The page of the snapshot in the window of the ticket shows the whole map, each part name at 12 px or more. */
async function assertNamesReadable(t, snapshot) {
  const world = layoutWorld(structuredClone(snapshot));
  const browser = await launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: WINDOW });
  await page.setContent(layoutPage(world, snapshot));
  const seen = await page.evaluate(
    seenOnScreen,
    world.parts.map((part) => part.name),
  );
  assert.equal(seen.cut, 0, `${seen.cut} of ${seen.shapes} shapes of the map are cut off by the window`);
  const small = seen.sizes.filter(([, px]) => px < 12 - 0.05).map(([name, px]) => `${name}: ${px.toFixed(1)} px`);
  assert.deepEqual(small, [], 'each part name is in the window, uncovered, at 12 px or more (0 px: not seen)');
}

test('this repo with 25% more files shows each part name at 12 px or more at 1440x900', async (t) => {
  const snapshot = await thisRepo();
  assert.ok(MAP_READ(layoutWorld(structuredClone(snapshot))), NO_MAP);
  // Every fourth file once more, in the same part and area.
  const more = snapshot.files
    .filter((_, i) => i % 4 === 0)
    .map((file) => Object.assign(structuredClone(file), { path: file.path.replace(/(\.[^./]*)?$/, '-more$1') }));
  snapshot.files.push(...more);
  await assertNamesReadable(t, snapshot);
});

test('the fixture repo grown past this one by 25% shows each part name at 12 px or more at 1440x900', async (t) => {
  const own = filesOf(layoutWorld(await thisRepo()));
  const count = Math.ceil(own.length * 1.25);
  const lines = Math.ceil(own.reduce((sum, file) => sum + file.lines, 0) / own.length);
  const snapshot = await grownSnapshot(count, lines);
  assert.ok(filesOf(layoutWorld(structuredClone(snapshot))).length >= count, 'the extra files are laid out');
  await assertNamesReadable(t, snapshot);
});

// Tiers, what is outside the repo, bundles and tags (SPEC 5.10), on a snapshot written by hand.

const file = (path_, lines, part, area) => ({ path: path_, lines, part, area });
/** A product of a front, a middle, a back and a support part, with a system outside the repo. */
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
  for (const tier of world.tiers.slice(1)) {
    assert.ok(tier.x < tier.left, `the line of ${tier.name} is before its column`);
  }
  assert.equal(database.name, 'Database');
  assert.ok(!world.parts.some((part) => part.name === 'Database'), 'a system outside is no part');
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
  // With room for each, each unused name has its tag.
  const roomy = tiered();
  roomy.files.find((one) => one.path === 'back/api.mjs').lines = 9000;
  assert.equal(partOf(layoutWorld(roomy), 'Store').tags.length, 14);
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

test('a system that the front reaches is over the columns, one of the back is beside them', () => {
  const snapshot = tiered();
  snapshot.outside.push({
    name: 'Mail',
    purpose: 'sends the mails.',
    users: [{ part: 'Pages', files: ['pages/view.mjs'] }],
  });
  const world = layoutWorld(snapshot);
  const [mail, database] = ['Mail', 'Database'].map((name) => world.outside.find((one) => one.name === name));
  const [pages, server, store] = ['Pages', 'Server', 'Store'].map((name) => partOf(world, name));
  assert.ok(world.roof, 'the world has the line under the systems over the columns');
  assert.ok(mail.rect.y + mail.rect.height < world.roof.y, 'Mail is over the line');
  for (const part of [pages, server, store, database]) {
    assert.ok(part.rect.y > world.roof.y, `${part.name} is under the line`);
  }
  assert.ok(world.user.y > world.roof.y, 'the user is beside the front');
  assert.ok(mail.rect.x < store.rect.x + store.rect.width, 'Mail is over a column of the parts');
  assert.ok(store.rect.x + store.rect.width < database.rect.x, 'Database is right of the back');
  assertNoOverlaps(world);
  assert.equal(layoutWorld(tiered()).roof, null);
});

test('a system over the columns with many pins has half of them on each edge', () => {
  const snapshot = tiered();
  const operations = Array.from({ length: 12 }, (_, at) => ({
    name: `mail send ${at}`,
    kind: 'change',
    files: ['pages/view.mjs'],
  }));
  snapshot.outside.push({
    name: 'Mail',
    purpose: 'sends the mails.',
    users: [{ part: 'Pages', files: ['pages/view.mjs'] }],
    operations,
  });
  const world = layoutWorld(snapshot);
  const mail = world.outside.find((one) => one.name === 'Mail');
  assert.deepEqual(
    mail.tags.map((tag) => tag.side),
    [...Array(6).fill('left'), ...Array(6).fill('right')],
  );
  assert.equal(mail.tags[0].rect.y, mail.tags[6].rect.y, 'the two halves begin at the same height');
  assert.ok(mail.tags[5].rect.y + mail.tags[5].rect.height <= mail.rect.y + mail.rect.height);
  assert.ok(world.caption.y > world.roof.y, 'the captions of the tiers are under the line');
  assertNoOverlaps(world);
});

test('the parts of a low column are spread over the height of the highest', () => {
  const world = layoutWorld(tiered());
  const [pages, tool, server] = ['Pages', 'Tool', 'Server'].map((name) => partOf(world, name));
  const [top, bottom] = [pages.rect.y, tool.rect.y + tool.rect.height];
  const middle = server.rect.y + server.rect.height / 2;
  assert.ok(
    Math.abs(middle - (top + bottom) / 2) < 1,
    'the one part of the middle is at the middle of the front column',
  );
});

test('the user is at the middle of the front column', () => {
  const world = layoutWorld(tiered());
  const [pages, tool] = ['Pages', 'Tool'].map((name) => partOf(world, name));
  const front = (pages.rect.y + tool.rect.y + tool.rect.height) / 2;
  assert.ok(Math.abs(world.user.y + world.user.height / 2 - front) < 1, 'the middles are the same');
});
