import { plural } from './design-fresh.mjs';
import { signOf } from '../contract/contract-box.mjs';
import { markedIds, overlaidMap } from './design-impact.mjs';

const SAME = { edit: 'modify', change: 'modify', replace: 'modify', add: 'new' };
const LOST = {
  'not on the map': 'Not on the map',
  'the map has no such way': 'The map has no such way',
  'an end is not on the map': 'One of its ends is not on the map',
};
const STATE_TONES = { respected: 'green', missing: 'red', off: 'amber', extra: 'amber' };
const STATE_WORDS = { missing: 'missing', off: 'not as agreed', extra: 'not agreed' };

const list = (value) => (Array.isArray(value) ? value : []);

export function appliesTo(on, variant) {
  const tokens = list(on);
  return (
    tokens.length === 0 ||
    tokens.some((token) => token === variant || variant.startsWith(`${token}-`) || variant.endsWith(`-${token}`))
  );
}

export function variantsOf({ kinds, schemes, maps }) {
  return kinds
    .filter((kind) => kind.target)
    .flatMap((kind) =>
      schemes.map((scheme) => ({
        key: `${kind.id}-${scheme}`,
        target: kind.name,
        name: `${kind.name}, ${scheme}`,
      })),
    )
    .filter(({ key }) => maps[key]);
}

export function onWords(data, on) {
  const words = list(on).map((token) => {
    const kind = data.kinds.find(({ id }) => token === id || token.startsWith(`${id}-`));
    const scheme = kind ? token.slice(kind.id.length + 1) : `the ${token} scheme`;
    return [kind?.name, scheme].filter(Boolean).join(', ');
  });
  return words.length > 0 ? `Only on ${words.join(' and ')}` : null;
}

function changeOf({ change }, id, known) {
  const own = SAME[change] ?? change;
  return own === 'new' && known.has(id) ? 'extend' : own;
}

function givenOn(map, items, screens) {
  const known = new Set(map.places.map(({ id }) => id));
  const of = (kind) => items.filter((one) => one.kind === kind);
  return {
    places: of('place').map((one) => ({
      item: one,
      id: one.at[0],
      name: one.name,
      note: one.note,
      change: changeOf(one, one.at[0], known),
    })),
    ways: of('way').map((one) => ({
      item: one,
      from: one.at[0],
      to: one.at[1],
      label: one.say,
      change: SAME[one.change] ?? one.change,
    })),
    screens: list(screens).map(({ id, title, name, place, ok }) => ({ id: title ?? name ?? id, place, ok })),
  };
}

function markOf(item, data) {
  const [sign, tone, word] = signOf(SAME[item.change] ?? item.change);
  const { key, state, note, say } = item;
  return {
    key,
    state,
    sign,
    word,
    change: SAME[item.change] ?? item.change,
    tone: STATE_TONES[state] ?? tone,
    says: STATE_WORDS[state] ?? null,
    note: note || say,
    label: say,
    only: onWords(data, item.on),
  };
}

function lostOn({ data, items }, { key }) {
  const here = items.filter((one) => appliesTo(one.on, key));
  return new Set(overlaidMap(data.maps[key], givenOn(data.maps[key], here)).outside.map((one) => one.item));
}

export function reachWords(reach, variant) {
  const here = reach.find((one) => one.key === variant);
  const others = reach.filter((one) => one.key !== variant && one.lost > 0);
  const alike = ({ target, lost }) => reach.every((one) => one.target !== target || one.lost === lost);
  const names = new Set(others.map((one) => `${alike(one) ? one.target : one.name} (${one.lost})`));
  const lines = [
    here?.lost > 0 ? `${plural(here.lost, 'change')} not on ${here.name}.` : null,
    names.size > 0 ? `${here?.lost > 0 ? 'Also not' : 'Not'} on ${[...names].join(', ')}.` : null,
  ].filter(Boolean);
  if (lines.length > 0) {
    return { lost: true, text: lines.join(' ') };
  }
  return reach.length > 1 ? { lost: false, text: `Every change is on all ${reach.length} screens.` } : null;
}

const together = (...words) => words.filter(Boolean).join('. ') || null;

export function contractOn({ data, variant, impact, items }) {
  const here = items.filter((one) => appliesTo(one.on, variant));
  const screens = impact?.screens;
  const { map, marks, outside } = overlaidMap(data.maps[variant], givenOn(data.maps[variant], here, screens));
  const whys = new Map(outside.map(({ item, why }) => [item, LOST[why] ?? `The map cannot show it: ${why}`]));
  const lost = new Map(variantsOf(data).map((one) => [one, lostOn({ data, items }, one)]));
  const elsewhere = new Map(
    [...whys.keys()].map((item) => [
      item,
      [...lost]
        .filter(([{ key }, own]) => key !== variant && appliesTo(item.on, key) && !own.has(item))
        .map(([{ name }]) => name),
    ]),
  );
  const whyOf = (item) => {
    const only = onWords(data, item.on);
    if (!here.includes(item)) {
      return only;
    }
    const others = elsewhere.get(item);
    return whys.has(item)
      ? together(whys.get(item), others.length > 0 ? `It is on ${others.join(' and ')}` : null, only)
      : null;
  };
  const sayOf = (item) =>
    here.includes(item) && !whys.has(item) ? together(item.say, onWords(data, item.on)) : item.say;
  const drawn = here.filter((one) => !whys.has(one));
  const byKey = (kind, idOf) =>
    new Map(drawn.filter((one) => one.kind === kind).map((one) => [idOf(one), markOf(one, data)]));
  return {
    map,
    places: byKey('place', ({ at }) => at[0]),
    ways: byKey('way', ({ at }) => at.join('>')),
    screens: marks.screens,
    ids: markedIds(map, marks),
    reach: reachWords(
      [...lost].map(([one, own]) =>
        Object.assign({}, one, { lost: [...own].filter(({ state }) => state !== 'respected').length }),
      ),
      variant,
    ),
    items: items.map((one) => Object.assign({}, one, { say: sayOf(one), why: together(one.why, whyOf(one)) })),
  };
}

const signOfState = ({ state, says }) => (state === 'respected' ? '✓' : says ? '!' : null);

export const wayWords = (mark) => [signOfState(mark), mark.sign, mark.label].filter(Boolean).join(' ');
