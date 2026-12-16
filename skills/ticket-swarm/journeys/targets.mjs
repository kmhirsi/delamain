export const KINDS = [
  { id: 'desktop', name: 'Desktop app' },
  { id: 'web-pc', name: 'PC web' },
  { id: 'web-mobile', name: 'Mobile web' },
  { id: 'mobile', name: 'Mobile app' },
];

export const TARGETS = [
  { id: 'web-pc', viewport: { width: 1280, height: 800 } },
  { id: 'web-mobile', viewport: { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true } },
];

export const SCHEMES = ['dark', 'light'];

export const variantOf = (target, scheme) => `${target}-${scheme}`;

export const VARIANTS = TARGETS.flatMap((target) =>
  SCHEMES.map((scheme) => ({ key: variantOf(target.id, scheme), target: target.id, scheme })),
);

export const folderOf = (key) => (key === VARIANTS[0].key ? '' : `variants/${key}`);

export function stepFor(step, target) {
  const { on, ...rest } = step;
  return { ...rest, ...on?.[target] };
}

export function notesFor(notes, anchors, target) {
  return target === TARGETS[0].id ? notes : notes.filter((note) => anchors[note.on]);
}
