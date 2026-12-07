// The world layout of the Codebase lens (#230): a pure function from an architecture snapshot to the rectangles,
// wires, story paths and pins of the world, on the shared fixture repo and, for a smoke case, on this repo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeArchitectureRepo } from '../../fixtures/architecture-harness.mjs';
import { architectureOf } from '../../health/architecture.mjs';
import { execFile } from '../../health/index.mjs';
import { AREA_TOLERANCE, LINE_AREA, layoutWorld } from './codebase-layout.mjs';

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

/** The index of the segment of `points` nearest to `point`. */
function segmentAt(points, point) {
  const p = pt(point);
  let best = 0;
  let bestDistance = Infinity;
  for (let i = 0; i < points.length - 1; i++) {
    const a = pt(points[i]);
    const b = pt(points[i + 1]);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = dx * dx + dy * dy;
    const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len));
    const d = Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
    if (d < bestDistance - 1e-9) {
      bestDistance = d;
      best = i;
    }
  }
  return { at: best, distance: bestDistance };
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
      const { at: segment, distance } = segmentAt(drawn.path, mark);
      assert.ok(distance <= EDGE, `the path of ${story.id} passes step ${step.n}`);
      assert.ok(segment >= before, `the path of ${story.id} reaches step ${step.n} after step ${step.n - 1}`);
      if (step.reach === 'interface' && step.name) {
        const tag = world.parts.find((part) => part.name === step.part).tags.find((one) => tagName(one) === step.name);
        assert.ok(tag, `${step.part} has the tag ${step.name}`);
        const between = drawn.path.slice(Math.max(0, before), segment + 2);
        assert.ok(
          between.some((point, i) => i > 0 && segmentMeets(between[i - 1], point, tag.rect)),
          `the path of ${story.id} passes the tag ${step.name} on its way to step ${step.n}`,
        );
      }
      before = segment;
    });
  }
});

test('each finding with a place gets a pin inside its part, area or file', async () => {
  const snapshot = await fixtureSnapshot();
  const world = layoutWorld(snapshot);
  const placed = snapshot.findings.filter((finding) => finding.place);
  assert.ok(placed.length > 0);
  for (const finding of placed) {
    const pin = world.pins.find(
      (one) => one.finding === finding.id || one.finding?.id === finding.id || one.finding === finding,
    );
    assert.ok(pin, `finding ${finding.id} has a pin`);
    const rects = [
      ...world.parts.filter((part) => part.name === finding.place).map((part) => part.rect),
      ...world.parts.flatMap((part) => part.areas.filter((area) => area.name === finding.place).map((a) => a.rect)),
      ...filesOf(world)
        .filter((file) => file.path === finding.place)
        .map((file) => file.rect),
    ];
    assert.ok(rects.length > 0, `the place ${finding.place} is in the world`);
    assert.ok(
      rects.some((rect) => inside(pin.point, rect)),
      `the pin of ${finding.id} is inside ${finding.place}`,
    );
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
  const snapshot = await architectureOf(REPO, { exec: execFile });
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
