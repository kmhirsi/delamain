// The story `Read the rules of the interface` of docs/STORIES.md, on the demo repo (`../demo.mjs`, scene `tour`).
// The view shows no data of a run: every step is a press on the page itself.
// The shape of a step is in `idea-to-merge.mjs`.
const rail = (id) => `.ui-rail a[href="#ui/${id}"]`;
const theme = (name) => `[aria-label="Theme of the app"] button[data-theme="${name}"]`;
const named = (label) => `.ui-assets [aria-label="${label}"], .ui-assets button:has-text("${label}")`;

/** A step that goes to the section `id` by the rail. */
const to = (id, name, caption, extra = {}) => ({
  id,
  action: `picks ${name}`,
  trigger: rail(id),
  go: ({ tap }) => tap(rail(id)),
  settle: `#ui-${id}`,
  caption,
  ...extra,
});

/** A step that presses the control of the Assets with the name `label`. */
const asset = (id, label, caption) => ({
  id,
  action: `presses ${label}`,
  trigger: named(label),
  go: async ({ show, tap }) => {
    await show(named(label));
    await tap(named(label));
  },
  caption,
});

export default {
  id: 'ui',
  order: 12,
  category: 'repo',
  story: 'Read the rules of the interface',
  about: 'The brand and the rules of the UI: the mark, the colours, the type, the components, the words and the files.',
  scene: 'tour',
  start: 'ui',
  steps: [
    {
      id: 'rules',
      action: 'The owner opens the UI rules',
      caption: 'The rules of the interface, with the mark first.',
      anchors: {
        audit: '.ui-head .chip',
        theme: '[aria-label="Theme of the app"]',
        rail: '.ui-rail',
        mark: '.ui-mark-big',
      },
      notes: [
        { on: 'audit', text: 'Each colour is measured on the canvas of both themes.' },
        { on: 'theme', text: 'The theme of the whole app.' },
        { on: 'rail', text: 'The sections: identity, foundations, expression, files.' },
        { on: 'mark', text: 'The mark with its construction.' },
      ],
    },
    to('lockups', 'Wordmark and lockups', 'The wordmark, and which lockup goes where.'),
    to('colour', 'Colour', 'Each colour with its one meaning, its values and its contrast.', {
      clip: true,
      anchors: { states: '.ui-colours' },
      notes: [{ on: 'states', text: 'The values are read from the stylesheet of the app.' }],
    }),
    to('type', 'Type', 'Two faces of the system, and every size in use.'),
    to('space', 'Space and shape', 'The grid of 4 px and the three radii.'),
    to('components', 'Components', 'The parts of the app, drawn by the app itself.', {
      clip: true,
      anchors: { samples: '.ui-samples' },
      notes: [{ on: 'samples', text: 'Each one with what it means and where it goes.' }],
    }),
    to('motion', 'Motion and sound', 'What moves, and when.'),
    to('words', 'Words', 'How the app speaks, and what each shape means.'),
    to('assets', 'Assets', 'The mark, the lockups and the tokens as files.'),
    asset('copy-mark', 'Copy the mark as SVG', 'The mark goes to the clipboard.'),
    asset('get-mark', 'Download the mark', 'Or as a file.'),
    asset('copy-dark', 'Copy the dark lockup', 'The lockup for a dark place.'),
    asset('get-dark', 'Download the dark lockup', 'As a file.'),
    asset('copy-light', 'Copy the light lockup', 'The lockup for a light place.'),
    asset('get-light', 'Download the light lockup', 'As a file.'),
    asset('copy-css', 'Copy the tokens as CSS', 'The colours as a rule of CSS.'),
    asset('copy-json', 'Copy the tokens as JSON', 'Or as JSON, for another tool.'),
    to('mark', 'Mark', 'Back at the mark.'),
    {
      id: 'light',
      action: 'picks Light',
      trigger: theme('light'),
      go: ({ tap }) => tap(theme('light')),
      settle: ':root[data-theme="light"]',
      clip: true,
      caption: 'The whole app in the light theme.',
    },
    {
      id: 'dark',
      action: 'picks Dark',
      trigger: theme('dark'),
      go: ({ tap }) => tap(theme('dark')),
      settle: ':root[data-theme="dark"]',
      caption: 'And in the dark one.',
    },
    {
      id: 'system',
      action: 'picks System',
      trigger: theme('system'),
      go: ({ tap }) => tap(theme('system')),
      settle: ':root:not([data-theme])',
      caption: 'Back to the theme of the system.',
    },
  ],
};
