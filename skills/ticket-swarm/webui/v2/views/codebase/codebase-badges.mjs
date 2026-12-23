const NARROW = /[ iljtfrI.,:;'|()[\]]/u;
const WIDE = /[mwMW@]/u;
const CAPITAL = /[A-Z0-9]/u;
const SMALL = 22;
const NAME_PX = 15;
const HEIGHT = 1.12;
const GAP = 0.4;
const ICON = 1.35;
const NUMBER = 0.72;
export const ICON_ROOM = 1.2;

function charWidth(char) {
  if (NARROW.test(char)) {
    return 0.31;
  }
  if (WIDE.test(char)) {
    return 0.88;
  }
  return CAPITAL.test(char) ? 0.65 : 0.56;
}

export const textWidth = (value, size) =>
  [...String(value ?? '')].reduce((sum, char) => sum + charWidth(char), 0) * size;

export const nameSizeAt = (size, scale) => Math.min(size, Math.max(Math.min(size, SMALL), NAME_PX / scale));

export function badgesOf(part, broken) {
  if (part.stray) {
    return [{ id: 'stray', says: 'Files that no area of the map holds. Update the map to place them.' }];
  }
  if (part.idle) {
    return [{ id: 'by-hand', says: 'No code names these files: a person or an agent starts them' }];
  }
  const out = [];
  if (broken > 0) {
    const what = broken === 1 ? '1 import that a rule forbids' : `${broken} imports that a rule forbids`;
    out.push({ id: 'ban', n: broken, says: `${part.name} has ${what}` });
  }
  if (part.faceless) {
    out.push({ id: 'no-face', says: `${part.name} has no interface, and other parts reach into its files` });
  }
  return out;
}

export function badgeSpots(part, scale) {
  const size = nameSizeAt(part.title.size, scale);
  const height = size * HEIGHT;
  const y = part.title.base - size * 0.36 - height / 2;
  let x = part.rect.x + (part.title.icon ? size * ICON_ROOM : 0) + textWidth(part.title.text, size) + size * GAP;
  return (part.badges ?? []).map((badge) => {
    const width = height * ICON + (badge.n === undefined ? 0 : textWidth(badge.n, height * NUMBER));
    const rect = { x, y, width, height };
    x += width + size * GAP * 0.5;
    return Object.assign({ rect }, badge);
  });
}
