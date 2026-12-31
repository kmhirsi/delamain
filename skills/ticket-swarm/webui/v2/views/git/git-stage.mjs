import { h } from '../../shell/dom.mjs';
import { glideCamera, levelOf, rectCamera, zoomAt } from '../codebase/codebase-camera.mjs';
import { changedWorld, changesOn } from '../codebase/codebase-changes.mjs';
import { drawWorld } from '../codebase/codebase-draw.mjs';
import { paintWorld, tipAt } from '../codebase/codebase-paint.mjs';
import { STATE } from './git-parts.mjs';
import { mapModel } from './git-model.mjs';
import { D, S, files, phone, place } from './git-state.mjs';
import { mapKey, worldOf } from './git-world.mjs';
import { placeMarks } from './git-place.mjs';

const NEAR = 2;
const ROOM = 356;
const STEP_MS = 6000;
const canvas = h('canvas', { class: 'g-map', 'aria-hidden': 'true' });
export const M = { cam: null, items: [], rects: new Map(), world: null, key: null, size: '', pick: '', frame: 0 };

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const viewport = () => ({
  width: canvas.parentElement?.clientWidth ?? 0,
  height: canvas.parentElement?.clientHeight ?? 0,
});
const insets = () =>
  phone()
    ? { top: 52, bottom: 88, left: 0, right: 0 }
    : { top: 44, bottom: 10, left: S.drawer && S.tab === 'changes' ? ROOM : 12, right: 12 };

function boundsOf(world, names = null) {
  const rects = world.parts.filter((part) => !names || names.has(part.name)).map((part) => part.rect);
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y)) - world.nameSize * (names ? 1.6 : 2.6);
  return {
    x,
    y,
    width: Math.max(...rects.map((r) => r.x + r.width)) - x,
    height: Math.max(...rects.map((r) => r.y + r.height)) - y,
  };
}

function fitTo(rect) {
  const v = viewport();
  const i = insets();
  const { x, y, scale } = rectCamera(rect, {
    width: Math.max(80, v.width - i.left - i.right),
    height: Math.max(80, v.height - i.top - i.bottom),
  });
  if (scale <= NEAR) {
    return { x: x + i.left, y: y + i.top, scale };
  }
  const middle = (at, size, room, from) => from + room / 2 - (at + size / 2) * NEAR;
  return {
    scale: NEAR,
    x: middle(rect.x, rect.width, v.width - i.left - i.right, i.left),
    y: middle(rect.y, rect.height, v.height - i.top - i.bottom, i.top),
  };
}

const countIn = (part, at) => part.areas.flatMap((area) => area.files).filter((x) => at.has(x.path)).length;
const partsWith = (model) => {
  const at = new Set(model.files.map((x) => x.path));
  return M.world.parts
    .map((part) => [part.name, countIn(part, at)])
    .filter(([, n]) => n > 0)
    .toSorted((a, b) => b[1] - a[1]);
};

function clearOfCard({ scale: first }) {
  const b = boundsOf(M.world);
  const i = insets();
  const card = canvas.closest('.g-mp')?.querySelector('.g-cc');
  const at = (scale) => ({ scale, x: i.left + 14 - b.x * scale, y: i.top + 6 - b.y * scale });
  const covered = (cam) =>
    M.world.parts.some(
      ({ rect }) =>
        (rect.x + rect.width) * cam.scale + cam.x > card.offsetLeft - 12 &&
        (rect.y + rect.height) * cam.scale + cam.y > card.offsetTop - 8,
    );
  if (!card) {
    return at(first);
  }
  const tries = Array.from({ length: 15 }, (_, n) => at(first * 0.98 ** n));
  return tries.find((cam) => !covered(cam)) ?? tries.at(-1);
}

function homeCam(model) {
  const parts = partsWith(model);
  if (phone()) {
    const name = S.part ?? parts[0]?.[0];
    return fitTo(boundsOf(M.world, name ? new Set([name]) : null));
  }
  const whole = fitTo(boundsOf(M.world));
  if (model.mode === 'changes' || parts.length === 0) {
    return clearOfCard(whole);
  }
  const b = boundsOf(M.world, new Set(parts.map(([name]) => name)));
  const scale = Math.max(whole.scale, Math.min(fitTo(b).scale * 0.92, 0.56));
  if (scale <= whole.scale * 1.02) {
    return clearOfCard(whole);
  }
  const v = viewport();
  const i = insets();
  return {
    scale,
    x: i.left + (v.width - i.left - i.right) / 2 - (b.x + b.width / 2) * scale,
    y: i.top + Math.max(6, (v.height - i.top - i.bottom - b.height * scale) / 2) - b.y * scale,
  };
}

function drawItems(model, map) {
  const marked = changesOn(M.world, {
    files: model.files.map((x) => ({ path: x.path, added: x.add, removed: x.del })),
  });
  const seen = Object.assign({}, changedWorld(M.world, marked), { fold: null });
  M.items = drawWorld(seen, map, { changes: marked, calm: true, numbered: false, logos: true });
  M.rects = new Map(
    M.world.parts.flatMap((part) => part.areas.flatMap((area) => area.files.map((x) => [x.path, x.rect]))),
  );
  for (const x of model.files) {
    const rect = M.rects.get(x.path);
    if (rect) {
      const dim = Boolean(S.only && S.only !== x.state);
      const { paint } = STATE[x.state];
      M.items.push(
        { kind: 'rect', cls: `gp-fill ${paint}`.trim(), rect, radius: 1, dim },
        { kind: 'rect', cls: `gp-line ${paint}`.trim(), rect, radius: 1, dim },
      );
    }
  }
  const on = M.rects.get(S.box);
  if (on) {
    const rect = { x: on.x - 2, y: on.y - 2, width: on.width + 4, height: on.height + 4 };
    M.items.push({ kind: 'rect', cls: 'gp-focus', rect, radius: 2 });
  }
}

let agentStep = 0;

function apply() {
  canvas.dataset.level = levelOf(M.cam.scale);
  paintWorld(canvas, M.items, M.cam);
  placeMarks({ root: canvas.closest('.g-mp'), M, viewport: viewport(), agentStep });
}

let queued = 0;
function later() {
  queued ||= requestAnimationFrame(() => {
    queued = 0;
    if (canvas.isConnected && M.cam) {
      apply();
    }
  });
}

function glide(to, ms = 520) {
  cancelAnimationFrame(M.frame);
  const from = M.cam;
  if (calm() || !from) {
    M.cam = to;
    apply();
    return;
  }
  const v = viewport();
  const start = performance.now();
  const step = (now) => {
    const t = Math.min(1, (now - start) / ms);
    M.cam = glideCamera(from, to, v, t);
    if (canvas.isConnected) {
      apply();
    }
    if (t < 1) {
      M.frame = requestAnimationFrame(step);
    }
  };
  M.frame = requestAnimationFrame(step);
}

const wide = (root, selector) => root.querySelector(selector)?.offsetWidth ?? 0;

function seeFile(path) {
  const r = M.rects.get(path);
  if (!r) {
    return;
  }
  const v = viewport();
  if (phone()) {
    const scale = Math.max(M.cam.scale, 0.5);
    glide({
      scale,
      x: v.width / 2 - (r.x + r.width / 2) * scale,
      y: v.height * 0.2 - (r.y + r.height / 2) * scale,
    });
    return;
  }
  const i = insets();
  const root = canvas.closest('.g-mp');
  const box = wide(root, '.g-fb') || 580;
  const card = wide(root, '.g-cc');
  const scale = Math.max(M.cam.scale, 0.34);
  const x = r.x * M.cam.scale + M.cam.x;
  const y = r.y * M.cam.scale + M.cam.y;
  const end = x + r.width * M.cam.scale + 46 + box;
  const beside = end < v.width - card - 20 || x - 46 - box > i.left;
  const inside = x > i.left && y > i.top && y + r.height * M.cam.scale < v.height - 10;
  if (inside && beside && scale === M.cam.scale) {
    return;
  }
  const room = v.width - card - box - 90 - r.width * scale;
  const wanted = Math.max(i.left + 90, Math.min(room, i.left + 0.2 * v.width));
  glide({
    scale,
    x: wanted - r.x * scale,
    y: Math.max(i.top + 40, Math.min(v.height * 0.4, y)) - r.y * scale,
  });
}

const pickOf = ({ mode }) => ({ commit: S.commit, stash: S.stash, compare: JSON.stringify(S.cmp) })[mode] ?? '';

export function seatMap(root, model, drawn) {
  const slot = root.querySelector('.g-mp-slot');
  if (!slot || !drawn) {
    M.key = null;
    return;
  }
  slot.append(canvas);
  M.world = drawn.world;
  drawItems(model, drawn.map);
  const v = viewport();
  if (v.width === 0 || v.height === 0) {
    return;
  }
  const pick = model.waits ? M.pick : pickOf(model);
  const key = `${mapKey()}|${model.mode}|${phone() ? 'p' : 'd'}`;
  const size = `${v.width}x${v.height}|${S.drawer}`;
  if (key !== M.key || size !== M.size || !M.cam) {
    cancelAnimationFrame(M.frame);
    Object.assign(M, { key, size, pick, cam: homeCam(model) });
  } else if (M.pick !== pick) {
    M.pick = pick;
    glide(homeCam(model));
  }
  apply();
  if (S.look) {
    const path = S.look;
    S.look = null;
    seeFile(path);
  }
}

export function toPart(name) {
  if (M.world?.parts.some((part) => part.name === name)) {
    glide(fitTo(boundsOf(M.world, new Set([name]))));
  }
}

export function zoomMap(how) {
  if (!M.cam || !M.world) {
    return;
  }
  if (how === 'fit') {
    S.part = null;
    glide(homeCam(mapModel()));
    return;
  }
  const v = viewport();
  glide(zoomAt(M.cam, { x: v.width / 2, y: v.height / 2 }, how === 'in' ? 1.5 : 1 / 1.5), 240);
}

export function panMap(dx, dy) {
  if (M.cam) {
    M.cam = Object.assign({}, M.cam, { x: M.cam.x + dx, y: M.cam.y + dy });
    later();
  }
}

export const filesOfPart = (name) =>
  (M.world?.parts.find((part) => part.name === name)?.areas ?? []).flatMap((area) => area.files.map((x) => x.path));

const OVER = '.g-fb, .g-cc, .g-dw, .g-zoom, .g-mp-top, .g-mk, .g-pt';
export const inMap = (event) => Boolean(event.target.closest?.('.g-mp')) && !event.target.closest(OVER);
const local = (event) => {
  const r = canvas.getBoundingClientRect();
  return { x: event.clientX - r.left, y: event.clientY - r.top };
};
const farOf = ([a, b]) => Math.hypot(a.x - b.x, a.y - b.y);
const fingers = new Map();
let grab = null;

export function mapDown(event) {
  if (!M.cam || !inMap(event) || event.button) {
    return;
  }
  fingers.set(event.pointerId, local(event));
  cancelAnimationFrame(M.frame);
  const pair = [...fingers.values()];
  grab = { at: local(event), cam: M.cam, moved: false, pair: null };
  if (pair.length === 2) {
    const [a, b] = pair;
    grab.pair = { far: farOf(pair) || 1, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, cam: M.cam };
  }
}

function showTip(event) {
  const tip = canvas.closest('.g-mp')?.querySelector('.g-mp-tip');
  if (!tip || !M.cam) {
    return;
  }
  const at = local(event);
  const said = inMap(event) ? tipAt(M.items, M.cam, at) : '';
  tip.hidden = !said;
  if (said) {
    const v = viewport();
    tip.textContent = said;
    tip.style.transform = `translate(${Math.min(at.x + 14, v.width - 330)}px, ${Math.min(at.y + 16, v.height - 70)}px)`;
  }
}

export function mapMove(event) {
  if (!grab || !fingers.has(event.pointerId)) {
    showTip(event);
    return;
  }
  fingers.set(event.pointerId, local(event));
  if (grab.pair && fingers.size === 2) {
    M.cam = zoomAt(grab.pair.cam, grab.pair.mid, farOf([...fingers.values()]) / grab.pair.far);
    later();
    return;
  }
  const at = local(event);
  const [dx, dy] = [at.x - grab.at.x, at.y - grab.at.y];
  if (grab.moved || Math.hypot(dx, dy) >= 5) {
    grab.moved = true;
    M.cam = Object.assign({}, grab.cam, { x: grab.cam.x + dx, y: grab.cam.y + dy });
    later();
  }
}

export function mapUp(event) {
  if (!fingers.delete(event.pointerId) || fingers.size > 0) {
    return null;
  }
  const held = grab;
  grab = null;
  if (!held || held.moved || held.pair || event.type === 'pointercancel') {
    return null;
  }
  const at = local(event);
  const [x, y] = [(at.x - M.cam.x) / M.cam.scale, (at.y - M.cam.y) / M.cam.scale];
  const inside = (r) => r && x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height;
  return { path: mapModel().files.find((one) => inside(M.rects.get(one.path)))?.path ?? null };
}

export function mapWheel(event) {
  if (!M.cam || !inMap(event)) {
    return;
  }
  event.preventDefault();
  cancelAnimationFrame(M.frame);
  M.cam = zoomAt(M.cam, local(event), Math.exp(-event.deltaY * 0.0015));
  later();
}

export const worldFor = (model) => (model.waits && !M.world ? worldOf([]) : worldOf(model.files));

export function agentWalk() {
  return setInterval(() => {
    const moving = canvas.isConnected && S.tab === 'changes' && place()?.agent?.state === 'working';
    if (moving && !calm() && files().length > 1 && M.cam && D.view) {
      agentStep += 1;
      later();
    }
  }, STEP_MS);
}
