import { knownPlace } from './codebase-focus.mjs';

const SCALE = { min: 0.3, max: 9 };
const LEVELS = { names: 1.45, text: 2.9 };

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
  const part = world.parts.find((one) => one.name === focus.part);
  const { rect } = focus.area ? part.areas.find((one) => one.name === focus.area) : part;
  const room = focus.area ? ROOM.area : ROOM.part;
  const scale = Math.min(SCALE.max, (viewport.width * room) / rect.width, (viewport.height * room) / rect.height);
  return {
    x: viewport.width / 2 - (rect.x + rect.width / 2) * scale,
    y: viewport.height / 2 - (rect.y + rect.height / 2) * scale,
    scale,
  };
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
