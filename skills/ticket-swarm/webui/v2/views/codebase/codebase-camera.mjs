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
