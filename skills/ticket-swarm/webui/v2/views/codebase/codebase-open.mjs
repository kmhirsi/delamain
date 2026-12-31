const DOT = 2.5;

export function openFileItems(world, marks, pulsed = null) {
  if (marks.size === 0 && !pulsed) {
    return [];
  }
  const files = world.parts.flatMap((part) => (part.areas ?? []).flatMap((area) => area.files ?? []));
  return files.flatMap(({ path, rect }) => {
    const mark = marks.get(path);
    if (!rect || !(mark || path === pulsed)) {
      return [];
    }
    const flags = [
      mark?.at ? 'at' : null,
      mark?.agents > 0 ? 'agent' : null,
      mark?.dirty ? 'dirty' : null,
      path === pulsed ? 'pulsed' : null,
    ].filter(Boolean);
    const dot = { x: rect.x + rect.width - DOT, y: rect.y - DOT, width: DOT * 2, height: DOT * 2 };
    const items = [{ kind: 'rect', cls: ['cb-open', ...flags].join(' '), rect, radius: 2 }];
    if (mark?.dirty) {
      items.push({ kind: 'rect', cls: 'cb-unsaved', rect: dot, radius: DOT });
    }
    return items;
  });
}
