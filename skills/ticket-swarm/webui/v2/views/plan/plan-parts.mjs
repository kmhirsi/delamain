import { contractItems, sentence } from '../contract/contract-items.mjs';
import { sameName } from '../ui/ui-seat.mjs';
import { defaultShown } from './plan-takes.mjs';

const list = (value) => (Array.isArray(value) ? value : []);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const MOVES = new Set(['new', 'changed']);
const SHEET_MARKS = new Set(['same', 'new', 'changed', 'removed', 'today']);

const mockupOf = (session, id) => list(session.mockups).find((m) => m.screen === id) ?? { versions: [] };

export const shippedOf = (mockup) => Number(mockup?.approved) || defaultShown(mockup);

function marksOf(session, screen) {
  const mockup = mockupOf(session, screen.id);
  const v = shippedOf(mockup);
  return v > 0 ? (list(mockup.versions).find((one) => one.version === v)?.uses ?? null) : undefined;
}

export function screenUses(session, screen) {
  return marksOf(session, screen) ?? null;
}

export function marksKnown(session) {
  const drawn = list(session.screens)
    .filter(({ component }) => !component)
    .map((screen) => marksOf(session, screen))
    .filter((uses) => uses !== undefined);
  return { drawn: drawn.length, marked: drawn.filter(Boolean).length };
}

function usersOf(session, name) {
  return list(session.screens).flatMap((screen) => {
    const found = screen.component ? null : list(marksOf(session, screen)).find((one) => sameName(one.name, name));
    return found ? [{ id: screen.id, title: screen.title, change: found.change }] : [];
  });
}

const partOf = (session, one, more = {}) => {
  const drawing = list(session.screens).find(({ component }) => component && sameName(component, one.name)) ?? null;
  return {
    name: one.name,
    change: one.change,
    note: one.note ?? '',
    say: sentence(one.note),
    drawing,
    on: usersOf(session, one.name),
    odd: null,
    ...more,
  };
};

const moved = (part) => part.on.filter(({ change }) => MOVES.has(change));

export function partsIn(session) {
  const agreed = contractItems(session.impact, { screens: list(session.screens) }).ui.filter(
    ({ kind }) => kind === 'component',
  );
  const known = (name) => agreed.some((one) => sameName(one.name, name));
  const extra = new Map();
  for (const screen of list(session.screens).filter(({ component }) => !component)) {
    for (const { name } of list(marksOf(session, screen))) {
      const key = name.toLowerCase();
      if (!known(name) && !extra.has(key)) {
        extra.set(key, { name, change: null });
      }
    }
  }
  const parts = [
    ...agreed.map((one) => partOf(session, one)),
    ...[...extra.values()].map((one) => partOf(session, one)),
  ];
  const changed = [];
  const same = [];
  for (const part of parts) {
    const drawn = moved(part);
    if (['new', 'extend'].includes(part.change)) {
      changed.push(part);
    } else if (drawn.length > 0) {
      const said = part.change ? 'The plan says it stays as it is' : 'The plan does not name it';
      const where = drawn.map(({ title }) => title).join(', ');
      changed.push({
        ...part,
        change: drawn[0].change === 'new' ? 'new' : 'extend',
        odd: `${said}, but a drawing changes it: ${where}.`,
      });
    } else {
      same.push(part);
    }
  }
  return { changed, same };
}

export function markOfFigure({ said, words, heading, tag }, fresh = false) {
  const change = String(said ?? '').toLowerCase();
  if (SHEET_MARKS.has(change)) {
    return change;
  }
  if (fresh) {
    return 'new';
  }
  if (tag || /^new\b/iu.test(heading ?? '') || list(words).some((word) => /^new$/iu.test(word))) {
    return 'new';
  }
  return /^today\b/iu.test(heading ?? '') ? 'same' : null;
}

const plainTitle = (one) => (one.state || one.title).toLowerCase().replace(/,?\s*today$/u, '');

export function sidesOf(states) {
  const before = states.filter(({ change }) => change === 'today');
  const paired = new Set();
  const pairs = [];
  const same = [];
  const loose = [];
  for (const one of states) {
    const was =
      one.change === 'changed' ? before.find((b) => !paired.has(b) && plainTitle(b) === plainTitle(one)) : null;
    if (was) {
      paired.add(was);
    }
    if (one.change === 'new' || one.change === 'changed') {
      pairs.push({ ...one, today: was ?? null, next: one });
    } else if (one.change === 'removed') {
      pairs.push({ ...one, today: one, next: null });
    } else if (one.change === 'same') {
      same.push(one);
    } else if (one.change === null) {
      loose.push(one);
    }
  }
  const alone = before.filter((one) => !paired.has(one));
  return { pairs, same: [...same, ...alone], loose };
}

const key = ({ full, title }) => (full ?? title).toLowerCase();

const proposed = ({ states }) => states.filter(({ change }) => change !== 'today');

export function versionSides(was, now) {
  const older = new Map(proposed(was).map((one) => [key(one), one]));
  const alike = was.style === now.style;
  const pairs = [];
  const same = [];
  for (const one of proposed(now)) {
    const before = older.get(key(one)) ?? null;
    older.delete(key(one));
    if (before && alike && before.markup === one.markup) {
      same.push(one);
    } else {
      pairs.push({ ...one, change: before ? 'changed' : 'new', today: before, next: one });
    }
  }
  for (const one of older.values()) {
    pairs.push({ ...one, change: 'removed', today: one, next: null });
  }
  return {
    pairs,
    same,
    loose: [],
    restyled: !alike,
  };
}

export function countWords({ pairs, same, loose }) {
  const of = (change) => pairs.filter((one) => one.change === change).length;
  return [
    [of('new'), 'new'],
    [of('changed'), 'changed'],
    [of('removed'), 'removed'],
    [same.length, 'as today'],
    [loose.length, 'not marked'],
  ]
    .filter(([n]) => n > 0)
    .map(([n, word]) => `${n} ${word}`)
    .join(' · ');
}

export function whereWords(part, { drawn, marked }) {
  if (marked === 0) {
    return null;
  }
  const silent = drawn - marked;
  const older = silent > 0 ? `${plural(silent, 'older drawing')} ${silent === 1 ? 'does' : 'do'} not say.` : '';
  if (part.on.length === 0) {
    return { lead: silent > 0 ? 'On no marked drawing.' : 'On no drawn screen.', older };
  }
  return { lead: `On ${plural(part.on.length, 'screen')}:`, older };
}
