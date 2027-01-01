import { layoutWorld } from '../codebase/codebase-layout.mjs';
import { dir } from './git-parts.mjs';
import { D, S, isMain } from './git-state.mjs';

const WORLDS = 4;
const worlds = new Map();

export const mapKey = () => (isMain() ? 'main' : S.place);
export const mapNow = () => D.maps.get(mapKey()) ?? null;

export function withFresh(map, files) {
  const known = new Set(map.files.map((one) => one.path));
  const byDir = new Map(map.files.map((one) => [dir(one.path), one]));
  const near = (folder) => byDir.get(folder) ?? (folder ? near(dir(folder)) : null);
  const more = files
    .filter((x) => x.state === 'added' && !x.path.endsWith('/') && !known.has(x.path))
    .flatMap((x) => {
      const friend = near(dir(x.path));
      return friend ? [{ path: x.path, lines: Math.max(1, x.add), part: friend.part, area: friend.area }] : [];
    });
  return more.length > 0 ? { ...map, files: [...map.files, ...more] } : map;
}

const noOutside = (world) => ({
  ...world,
  outside: [],
  user: null,
  data: [],
  shelf: null,
  pins: [],
  stories: [],
  captions: [],
  fold: null,
  tiers: world.tiers.filter((tier) => tier.name !== 'outside'),
});

export function worldOf(files) {
  const held = mapNow();
  if (!held?.map || held.map.files.length === 0) {
    return null;
  }
  const map = withFresh(held.map, files);
  const fresh = map.files.slice(held.map.files.length).map((one) => `${one.path}:${one.lines}`);
  const key = `${mapKey()}\n${held.sha}\n${fresh.join('\n')}`;
  const found = worlds.get(key) ?? { map: { ...map, outside: [], data: [] }, world: noOutside(layoutWorld(map)) };
  worlds.delete(key);
  worlds.set(key, found);
  while (worlds.size > WORLDS) {
    worlds.delete(worlds.keys().next().value);
  }
  return found;
}
