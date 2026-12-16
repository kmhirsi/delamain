import { NEED, alphaOf, contrast, hexOf, parseColor } from '../../../plan/webui-colour.mjs';

export { NEED, alphaOf, contrast, hexOf, parseColor };

export const GROUPS = [
  {
    id: 'states',
    name: 'States',
    tokens: [
      ['grey', 'Blocked or held (dashed border)', 'text'],
      ['text', 'Ready: waits for a slot', 'text'],
      ['blue', 'In progress, live, the selected item', 'text'],
      ['purple', 'In review, PR', 'text'],
      ['green', 'Done, passed', 'text'],
      ['amber', 'Needs you', 'text'],
      ['red', 'Failed, stopped, crashed', 'text'],
    ],
  },
  {
    id: 'models',
    name: 'Models',
    tokens: [
      ['tier-1', 'Tier 1: its label, orb, cell and series', 'text'],
      ['tier-2', 'Tier 2: its label, orb, cell and series', 'text'],
      ['tier-3', 'Tier 3: its label, orb, cell and series', 'text'],
    ],
  },
  {
    id: 'text',
    name: 'Text',
    tokens: [
      ['muted', 'Secondary text', 'text'],
      ['faint', 'A hint, a section label', 'text'],
      ['on-solid', 'Text on a solid state colour: a primary button, a badge', 'text', 'solids'],
    ],
  },
  {
    id: 'brand',
    name: 'Brand',
    tokens: [
      ['brand-tier-1', 'The Tier 1 cell of the mark', 'mark'],
      ['brand-tier-2', 'The Tier 2 cell of the mark', 'mark'],
      ['brand-tier-3', 'The Tier 3 cell of the mark', 'mark'],
    ],
  },
];

export const SURFACES = [
  ['chrome', 'Title bar, activity bar, status bar'],
  ['canvas', 'A view, with a dot grid'],
  ['panel', 'A card, a node, the inspector'],
  ['raised', 'A control, a key cap'],
  ['line', 'A border'],
  ['line-soft', 'A border inside a card'],
];

export const SCHEMES = ['light', 'dark'];
export const BEHIND = {
  surfaces: ['canvas', 'panel', 'raised'],
  solids: ['grey', 'blue', 'purple', 'green', 'amber', 'red'],
};

export function measure(values) {
  return GROUPS.flatMap((group) =>
    group.tokens.map(([token, meaning, need, behind = 'surfaces']) => {
      const row = { token, meaning, need, group: group.id };
      for (const scheme of SCHEMES) {
        let worst = { ratio: null, on: BEHIND[behind][0] };
        for (const on of BEHIND[behind]) {
          const ratio = contrast(values[scheme]?.[token], values[scheme]?.[on]);
          if (ratio === null) {
            worst = { ratio: null, on };
            break;
          }
          if (worst.ratio === null || ratio < worst.ratio) {
            worst = { ratio, on };
          }
        }
        const { ratio, on } = worst;
        row[scheme] = { hex: hexOf(values[scheme]?.[token]), ratio, ok: ratio !== null && ratio >= NEED[need], on };
      }
      return row;
    }),
  );
}

export function auditOf(rows) {
  const checks = rows.flatMap((row) => SCHEMES.map((scheme) => row[scheme]));
  const failed = checks.filter((check) => !check.ok).length;
  if (checks.length === 0) {
    return { text: 'No colour was read', tone: 'amber' };
  }
  return failed === 0
    ? { text: `${rows.length} colours pass in light and dark`, tone: 'green' }
    : { text: `${failed} of ${checks.length} colour checks fail`, tone: 'red' };
}

export const allTokens = () => [
  ...GROUPS.flatMap((group) => group.tokens.map(([token]) => token)),
  ...SURFACES.map(([t]) => t),
];

const scaled = (scale) =>
  Object.values(SCALE)
    .flatMap((list) => list.map(([token]) => token))
    .filter((token) => scale[token]);

export function cssOf(values, scale = {}) {
  const lines = allTokens().map(
    (token) => `  --${token}: light-dark(${hexOf(values.light?.[token])}, ${hexOf(values.dark?.[token])});`,
  );
  const sizes = scaled(scale).map((token) => `  --${token}: ${scale[token]};`);
  return [':root {', '  color-scheme: light dark;', ...lines, ...sizes, '}', ''].join('\n');
}

export function jsonOf(values, scale = {}) {
  const tokens = Object.fromEntries([
    ...allTokens().map((token) => [token, { light: hexOf(values.light?.[token]), dark: hexOf(values.dark?.[token]) }]),
    ...scaled(scale).map((token) => [token, { value: scale[token] }]),
  ]);
  return `${JSON.stringify(tokens, null, 2)}\n`;
}

export const SCALE = {
  radius: [
    ['radius-mark', 'A mark: a key, a swatch, a bar'],
    ['radius-control', 'A control'],
    ['radius-node', 'A node, a row'],
    ['radius-card', 'A card, a lane, a dialog'],
    ['radius-pill', 'A chip, a pill, a switch'],
  ],
  space: [
    ['space-half', 'Inside a small control only'],
    ['space-1', 'Inside a control'],
    ['space-2', 'Inside a control'],
    ['space-3', 'Inside a control, between parts'],
    ['space-4', 'Between parts, around a view'],
    ['space-5', 'Between groups'],
    ['space-6', 'Between sections'],
    ['space-8', 'Between sections'],
  ],
  text: [
    ['text-display', 'One number on a page'],
    ['text-heading', 'An empty state, a hero line'],
    ['text-title', 'A view title'],
    ['text-section', 'A section'],
    ['text-body', 'Body'],
    ['wordmark', 'The wordmark'],
    ['text-small', 'Small, machine'],
    ['text-label', 'A section label, a key'],
  ],
  line: [['bar', 'The accent weight: a left colour bar, a tab underline, a selected edge']],
  shadow: [['shadow-float', 'What floats over the page: a menu, a popover, a dialog, a toast']],
};

export const COMPONENTS = [
  'Buttons',
  'Chips',
  'State marks',
  'Tier badge',
  'Round pips',
  'Orb',
  'Pills',
  'Left colour bar',
  'Toasts',
  'Section label',
  'Banner',
  'Spinner',
  'Dialog',
  'Tabs',
  'Form field',
  'Empty state',
  'Segmented control',
  'Menu',
  'Switch',
  'Stepper',
  'Progress bar',
  'Card',
  'Tooltip',
  'Count badge',
  'Stat tile',
  'Popover',
  'Gate mark',
  'Queue bubble',
  'Stamp',
  'Hive cells',
  'Provider tag',
  'Rendered markdown',
  'Icons',
  'Inbox tray',
  'Repo menu',
  'Usage panel',
  'Provider menu',
];
