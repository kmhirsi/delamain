// The camera of the Codebase view (SPEC 5.10): a screen point is the world point times `scale`, plus `x` and `y`.
// Pure: no DOM.
import { knownPlace } from './codebase-focus.mjs';

/** The least and the most scale of a zoom: 30% and 900%. */
const SCALE = { min: 0.3, max: 9 };
/** The scales at which the second level of detail begins, and over which the third shows. */
const LEVELS = { names: 1.45, text: 2.9 };

/**
 * The camera that shows the whole `world` in the middle of `viewport`, under 30% when the world needs it.
 * @param {{ width: number, height: number }} world
 * @param {{ width: number, height: number, bottom?: number }} viewport `bottom`: the room of what covers its bottom
 * @returns {{ x: number, y: number, scale: number }}
 */
export function fitCamera(world, viewport) {
  // The bar of controls at the bottom of the viewport covers nothing of the world.
  const high = viewport.height - (viewport.bottom ?? 0);
  const scale = Math.min(SCALE.max, viewport.width / world.width, high / world.height);
  return {
    x: (viewport.width - world.width * scale) / 2,
    y: (high - world.height * scale) / 2,
    scale,
  };
}

/** The share of the viewport that a part and an area in focus fill. */
const ROOM = { part: 0.8, area: 0.94 };

/**
 * The camera of a place: the part with room around it, the area filling the viewport; the whole world with no place
 * or one that the world does not have.
 * @param {ReturnType<typeof import('./codebase-layout.mjs').layoutWorld>} world
 * @param {string | { part: string, area?: string | null } | null} place
 * @param {{ width: number, height: number }} viewport
 * @returns {{ x: number, y: number, scale: number }}
 */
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

/**
 * The camera at the share `t` (0 to 1) of a glide from `from` to `to`, eased at both ends.
 * @param {{ x: number, y: number, scale: number }} from
 * @param {{ x: number, y: number, scale: number }} to
 * @param {{ width: number, height: number }} viewport
 * @param {number} t
 */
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

/**
 * `camera` scaled by `factor`; the world point under the screen point `point` stays there.
 * @param {{ x: number, y: number, scale: number }} camera
 * @param {{ x: number, y: number }} point
 * @param {number} factor
 * @returns {{ x: number, y: number, scale: number }}
 */
export function zoomAt(camera, point, factor) {
  // A fit under 30% stays as the least scale, so a zoom out never zooms in.
  const least = Math.min(SCALE.min, camera.scale);
  const scale = Math.min(SCALE.max, Math.max(least, camera.scale * factor));
  const ratio = scale / camera.scale;
  return { x: point.x - (point.x - camera.x) * ratio, y: point.y - (point.y - camera.y) * ratio, scale };
}

/** The level of detail of `scale`: 1 under 145%, 2 from 145% to 290%, 3 over 290%. */
export function levelOf(scale) {
  if (scale < LEVELS.names) {
    return 1;
  }
  return scale > LEVELS.text ? 3 : 2;
}
