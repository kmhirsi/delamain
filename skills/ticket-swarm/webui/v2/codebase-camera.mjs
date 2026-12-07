// The camera of the Codebase view (SPEC 5.10): a screen point is the world point times `scale`, plus `x` and `y`.
// Pure: no DOM.

/** The least and the most scale of a zoom: 30% and 900%. */
const SCALE = { min: 0.3, max: 9 };
/** The scales at which the second level of detail begins, and over which the third shows. */
const LEVELS = { names: 1.45, text: 2.9 };

/**
 * The camera that shows the whole `world` in the middle of `viewport`, under 30% when the world needs it.
 * @param {{ width: number, height: number }} world
 * @param {{ width: number, height: number }} viewport
 * @returns {{ x: number, y: number, scale: number }}
 */
export function fitCamera(world, viewport) {
  const scale = Math.min(SCALE.max, viewport.width / world.width, viewport.height / world.height);
  return {
    x: (viewport.width - world.width * scale) / 2,
    y: (viewport.height - world.height * scale) / 2,
    scale,
  };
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
