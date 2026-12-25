import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { SCRIPT } from './stand-in-agent/script.mjs';

export const ASKS = {
  map: ['Give the spare parts their own area', 'Call it Workshop'],
  ui: ['I want a warmer accent', 'Make it softer'],
  ux: ['Add a step where the owner clears the search', 'Add a step where the owner presses Escape to empty the search'],
};

const STORY = 'journeys/stories/find-a-note.mjs';
const SHEET = 'src/theme.css';
const TYPES = "    { id: 'type', action: 'types a word', caption: 'Only the notes that hold the word stay.' },\n";

const FILES = {
  [STORY]: `export default {
  id: 'find-a-note',
  story: 'Find a note',
  about: 'The owner types a word and reads the notes that hold it.',
  steps: [
    { id: 'open', action: 'The owner opens Notes', caption: 'The list of the notes under the search box.' },
${TYPES}  ],
};
`,
  [SHEET]: `:root {
  --accent: #0969da;
  --canvas: #ffffff;
  --ink: #1f2328;
  --gap: 0.5rem;
}

button {
  background: var(--accent);
  color: var(--canvas);
}
`,
};

const SPARE = '- **Spare parts**';
const area = (name) =>
  [
    `## ${name}`,
    '',
    'Small helpers kept for later, apart from what the app keeps. Interface: `src/extra/all.js`. Tier: back.',
    '',
    SPARE,
  ].join('\n');
const mapDraft = (name) => ({
  view: 'codebase',
  title: `Give the spare parts their own area, ${name}`,
  files: [{ path: 'docs/MAP.md', edits: [{ old: SPARE, new: `\n${area(name)}` }] }],
});
const step = (action, caption) => `    { id: 'clear', action: '${action}', caption: '${caption}' },\n`;
const storyDraft = (title, added) => ({
  view: 'design',
  title,
  files: [{ path: STORY, edits: [{ old: TYPES, new: `${TYPES}${added}` }] }],
});
const sheetDraft = (title, edits) => ({ view: 'ui', title, files: [{ path: SHEET, edits }] });

export const DRAFTS = [
  {
    when: ASKS.map[0],
    say: 'Here is the draft: the spare parts leave Store and get an area of their own, Toolbox. Accept it, or tell me what to change.',
    propose: mapDraft('Toolbox'),
  },
  {
    when: ASKS.map[1],
    say: 'Done: the same change, with the area named Workshop.',
    propose: mapDraft('Workshop'),
  },
  {
    when: ASKS.ui[0],
    say: 'Here is the accent as a warm orange. The rows show each value before and after.',
    propose: sheetDraft('A warmer accent', [{ old: '#0969da', new: '#bc4c00' }]),
  },
  {
    when: ASKS.ui[1],
    say: 'Softer: the accent is a muted amber now, and the gap grows a little.',
    propose: sheetDraft('A softer warm accent', [
      { old: '#0969da', new: '#9a6700' },
      { old: '0.5rem', new: '0.75rem' },
    ]),
  },
  {
    when: ASKS.ux[1],
    say: 'Here is the story with a third step: the owner presses Escape, and every note is back.',
    propose: storyDraft(
      'Find a note: Escape empties the search',
      step('presses Escape', 'The search empties and every note is back.'),
    ),
  },
  {
    when: ASKS.ux[0],
    say: 'Here is the story with a third step: the owner clears the search, and every note comes back.',
    propose: storyDraft('Find a note: clear the search', step('clears the search', 'Every note is back.')),
  },
];

export function writeDrafting(root) {
  for (const [file, text] of Object.entries({ ...FILES, [SCRIPT]: `${JSON.stringify(DRAFTS, null, 2)}\n` })) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'ignore', windowsHide: true });
  git('add', '--', ...Object.keys(FILES));
  git('-c', 'user.name=Demo', '-c', 'user.email=demo@example.com', 'commit', '--quiet', '--no-gpg-sign', '-m', 'Theme');
}
