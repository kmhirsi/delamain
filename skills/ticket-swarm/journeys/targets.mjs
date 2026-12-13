// The targets of the app, and the colour schemes it has. A target is where a person uses the app: a kind of
// device with its screen. The journeys are captured once for each target in each scheme (a variant), and the
// Design view shows one variant at a time. The first target is the reference: what another target does not
// reach of it is shown as missing there.
// Pure: no file and no browser.

/** The kinds of target an app can have. This app is for two of them. */
export const KINDS = [
  { id: 'desktop', name: 'Desktop app' },
  { id: 'web-pc', name: 'PC web' },
  { id: 'web-mobile', name: 'Mobile web' },
  { id: 'mobile', name: 'Mobile app' },
];

/**
 * The targets of this app, each with the screen of its captures: `{ width, height }` in CSS px, with
 * `deviceScaleFactor`, `isMobile` and `hasTouch` for a phone.
 */
export const TARGETS = [
  { id: 'web-pc', viewport: { width: 1280, height: 800 } },
  { id: 'web-mobile', viewport: { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true } },
];

/** The colour schemes of the app; the first is the one a variant has when none is asked. */
export const SCHEMES = ['dark', 'light'];

/** The key of the variant of `target` in `scheme`. */
export const variantOf = (target, scheme) => `${target}-${scheme}`;

/** Every variant of the app, the reference in its first scheme first. */
export const VARIANTS = TARGETS.flatMap((target) =>
  SCHEMES.map((scheme) => ({ key: variantOf(target.id, scheme), target: target.id, scheme })),
);

/**
 * The folder of the journeys of the variant `key`, under the folder of the journeys: the first variant is at its
 * top, where the index page and the interactions report read it.
 */
export const folderOf = (key) => (key === VARIANTS[0].key ? '' : `variants/${key}`);

/**
 * The step `step` of a story as the target `target` does it. A step names what differs on a target under `on`:
 * `on: { 'web-mobile': { trigger, go, settle } }` does it another way there, and
 * `on: { 'web-mobile': { none: 'A phone has no keyboard.' } }` says why the target has no such step. A story names
 * the same under its own `on` when the target has none of it.
 * @param {{ on?: Record<string, object> }} step
 * @param {string} target
 */
export function stepFor(step, target) {
  const { on, ...rest } = step;
  return { ...rest, ...on?.[target] };
}

/**
 * The notes of a step as a target keeps them. A note points at a control by its anchor: the reference target keeps
 * every note, so a pin with no control shows up as stale; another target drops the notes whose control its screen
 * does not show (a phone has no Codebase list), since a pin cannot point at nothing there.
 * @param {{ on: string }[]} notes
 * @param {Record<string, unknown>} anchors the anchors found on the screen, by name
 * @param {string} target
 */
export function notesFor(notes, anchors, target) {
  return target === TARGETS[0].id ? notes : notes.filter((note) => anchors[note.on]);
}
