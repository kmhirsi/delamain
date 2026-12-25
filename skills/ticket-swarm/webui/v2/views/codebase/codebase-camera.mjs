import { knownPlace, placeRect } from './codebase-focus.mjs';

const SCALE = { min: 0.3, max: 9 };
const LEVELS = { names: 1.05, text: 2.9 };

export function fitCamera(world, viewport) {
  const high = viewport.height - (viewport.bottom ?? 0);
  const scale = Math.min(SCALE.max, viewport.width / world.width, high / world.height);
  return {
    x: (viewport.width - world.width * scale) / 2,
    y: (high - world.height * scale) / 2,
    scale,
  };
}

export function rectCamera(rect, viewport) {
  const { x, y, scale } = fitCamera(rect, viewport);
  return { x: x - rect.x * scale, y: y - rect.y * scale, scale };
}

const ROOM = { part: 0.8, area: 0.94 };

export function focusCamera(world, place, viewport) {
  const focus = knownPlace(world, place);
  if (!focus) {
    return fitCamera(world, viewport);
  }
  const rect = placeRect(world, focus);
  const room = focus.area ? ROOM.area : ROOM.part;
  const scale = Math.min(SCALE.max, (viewport.width * room) / rect.width, (viewport.height * room) / rect.height);
  return {
    x: viewport.width / 2 - (rect.x + rect.width / 2) * scale,
    y: viewport.height / 2 - (rect.y + rect.height / 2) * scale,
    scale,
  };
}

const MARKS = { room: 0.72, most: 1.25 };

export function marksCamera(world, changes, viewport) {
  const rects = [];
  for (const part of world.parts) {
    const mark = changes?.parts?.[part.name];
    if (['new', 'changed', 'renamed'].includes(mark)) {
      rects.push(part.rect);
    }
    const inside = (part.areas ?? []).some((area) =>
      ['new', 'changed', 'renamed'].includes(changes?.areas?.[`${part.name}\n${area.name}`]),
    );
    if (inside) {
      rects.push(part.rect);
    }
  }
  if (rects.length === 0) {
    return fitCamera(world, viewport);
  }
  const left = Math.min(...rects.map((r) => r.x));
  const top = Math.min(...rects.map((r) => r.y));
  const wide = Math.max(...rects.map((r) => r.x + r.width)) - left;
  const high = Math.max(...rects.map((r) => r.y + r.height)) - top;
  const tall = viewport.height - (viewport.bottom ?? 0);
  const whole = fitCamera(world, viewport).scale;
  const close = Math.min(MARKS.most, (viewport.width * MARKS.room) / wide, (tall * MARKS.room) / high);
  const scale = Math.max(whole, close);
  return { x: viewport.width / 2 - (left + wide / 2) * scale, y: tall / 2 - (top + high / 2) * scale, scale };
}

const TIER = { side: 26, top: 70, least: 0.42, most: 0.7 };

export function tierCamera(world, name, viewport) {
  const tier = world.tiers.find((one) => one.name === name);
  if (!tier) {
    return fitCamera(world, viewport);
  }
  const inTier = ({ rect }) => rect.x >= tier.left - 1 && rect.x <= tier.right;
  const boxes = [...world.parts.filter((part) => part.column >= 0), ...(world.outside ?? [])].filter(inTier);
  const top = Math.min(...boxes.map(({ rect }) => rect.y));
  const wide = tier.right - tier.left + 2 * TIER.side;
  const scale = Math.min(TIER.most, Math.max(TIER.least, viewport.width / wide));
  const slack = Math.max(0, viewport.width - wide * scale) / 2;
  return { x: slack + (TIER.side - tier.left) * scale, y: TIER.top - top * scale, scale };
}

export function glideCamera(from, to, viewport, t) {
  if (t >= 1) {
    return to;
  }
  const eased = t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2;
  const scale = from.scale * (to.scale / from.scale) ** eased;
  const middle = (side, axis) => {
    const half = viewport[side] / 2;
    const [a, b] = [(half - from[axis]) / from.scale, (half - to[axis]) / to.scale];
    return half - (a + (b - a) * eased) * scale;
  };
  return { x: middle('width', 'x'), y: middle('height', 'y'), scale };
}

export function zoomAt(camera, point, factor) {
  const least = Math.min(SCALE.min, camera.scale);
  const scale = Math.min(SCALE.max, Math.max(least, camera.scale * factor));
  const ratio = scale / camera.scale;
  return { x: point.x - (point.x - camera.x) * ratio, y: point.y - (point.y - camera.y) * ratio, scale };
}

export function levelOf(scale) {
  if (scale < LEVELS.names) {
    return 1;
  }
  return scale > LEVELS.text ? 3 : 2;
}
