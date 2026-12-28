import { h } from '../../shell/dom.mjs';
import { CHAR_W } from './codebase-layout.mjs';

const STORY_WORDS = {
  changed: ['Changed', 'amber'],
  new: ['New', 'green'],
  removed: ['Removed', 'red'],
};

const STEP_WORDS = {
  changed: ['Words changed', 'amber'],
  new: ['New step', 'green'],
};

const PART_WORDS = { new: 'New part', changed: 'Changed part', renamed: 'Renamed part' };
const AREA_WORDS = { new: 'New area', changed: 'Changed area', renamed: 'Renamed area' };
const STROKES = { new: 'new', changed: 'edit', renamed: 'edit' };
const SIZES = { part: { size: 12, height: 17 }, area: { size: 7, height: 10 } };

const chip = ([word, tone]) => h('span', { class: 'chip', ...(tone ? { 'data-tone': tone } : {}) }, word);

export const storyChip = (mark) => (STORY_WORDS[mark] ? chip(STORY_WORDS[mark]) : null);

export const stepChip = (mark) => (STEP_WORDS[mark] ? chip(STEP_WORDS[mark]) : null);

export function draftCounts(changes) {
  const marks = Object.values(changes.parts ?? changes.stories ?? changes.threats ?? {}).map((one) => one.mark ?? one);
  const count = (mark) => marks.filter((one) => one === mark).length;
  return {
    new: count('new'),
    changed: count('changed'),
    renamed: count('renamed'),
    removed: changes.removed?.length ?? 0,
    same: count('same'),
  };
}

export function countChips(changes) {
  const counts = draftCounts(changes);
  return [
    ['new', 'green'],
    ['changed', 'amber'],
    ['renamed', 'amber'],
    ['removed', 'red'],
    ['same', null],
  ]
    .filter(([mark]) => counts[mark] > 0)
    .map(([mark, tone]) => chip([mark === 'same' ? `${counts.same} the same` : `${counts[mark]} ${mark}`, tone]));
}

function tag(r, word, mark, kind) {
  const { size, height } = SIZES[kind];
  const width = word.length * size * CHAR_W + 8;
  const y = r.y - height + 1;
  const big = kind === 'part' ? ' big' : '';
  return [
    { kind: 'rect', cls: `cb-impact-tag ${STROKES[mark]}`, rect: { x: r.x, y, width, height }, radius: 3 },
    {
      kind: 'text',
      cls: `cb-impact-tag-n${big}`,
      x: r.x + width / 2,
      y: y + height - (kind === 'part' ? 4.5 : 2.5),
      value: word,
    },
  ];
}

function marked(r, mark, kind, says) {
  const word = (kind === 'part' ? PART_WORDS : AREA_WORDS)[mark];
  return {
    kind: 'group',
    items: [
      { kind: 'tip', value: says },
      { kind: 'rect', cls: `cb-impact ${STROKES[mark]}`, rect: r, radius: kind === 'part' ? 4 : 1 },
      ...tag(r, word, mark, kind),
    ],
  };
}

export function draftItems(world, changes) {
  if (!changes?.parts) {
    return [];
  }
  const items = [];
  for (const part of world.parts) {
    const mark = changes.parts[part.name];
    if (PART_WORDS[mark]) {
      const was = changes.renamed?.[part.name];
      const names = was ? `${was}, now ${part.name}` : part.name;
      items.push(marked(part.rect, mark, 'part', `${PART_WORDS[mark]} in the draft: ${names}`));
    }
    if (mark === 'new') {
      continue;
    }
    for (const area of part.areas) {
      const key = `${part.name}\n${area.name}`;
      const one = changes.areas?.[key];
      if (AREA_WORDS[one]) {
        const old = changes.renamedAreas?.[key];
        const names = old ? `${old}, now ${area.name}` : area.name;
        items.push(marked(area.rect, one, 'area', `${AREA_WORDS[one]} in the draft: ${part.name} › ${names}`));
      }
    }
  }
  return items;
}
