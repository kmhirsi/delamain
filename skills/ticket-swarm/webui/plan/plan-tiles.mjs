export const TILES = [
  ['code', 'Architecture', 'almost always: a feature is a change in code'],
  ['story', 'Journeys', 'when an option changes a journey of the user, a place or a way of the app'],
  ['mocks', 'Mocks', 'when an option changes what a screen shows'],
  ['ui', 'UI contract', 'when an option adds a component, a variant or a colour'],
  ['spec', 'Spec', 'when the answer reshapes the sections of the spec'],
  ['tickets', 'Tickets', 'when the answer splits, merges or reorders the tickets'],
];

export const TILE_IDS = TILES.map(([id]) => id);

const TEXT_MAX = 200;

export function tilesOf(raw) {
  if (!Array.isArray(raw)) {
    return [];
  }
  const seen = new Set();
  return raw.flatMap((one) => {
    const tile = typeof one === 'string' ? one : one?.tile;
    if (!TILE_IDS.includes(tile) || seen.has(tile)) {
      return [];
    }
    seen.add(tile);
    const why = typeof one?.why === 'string' ? one.why.trim().slice(0, TEXT_MAX) : '';
    return [{ tile, why }];
  });
}

export const tileRule = () => TILES.map(([id, name, when]) => `"${id}" (${name}) ${when}`).join('; ');
