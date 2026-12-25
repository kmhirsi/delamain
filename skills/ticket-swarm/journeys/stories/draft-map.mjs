import { ASKS } from '../demo-drafting.mjs';
import { ACCEPTED, LINE, OPEN, asks, chat, commits } from '../draft-steps.mjs';

const BOX = 'main .cb-draft';
const PHONE = { none: 'On a phone the map has no box beside it: the draft is read and accepted in the chat.' };

export default {
  id: 'draft-map',
  order: 14,
  category: 'repo',
  story: 'Change the map by talking',
  about:
    'The owner asks for a change to the architecture map, sees it drawn on the map, replies to change it, accepts and commits, all from the chat.',
  scene: 'drafting',
  start: 'codebase',
  on: { 'web-mobile': PHONE },
  steps: [
    {
      id: 'map',
      action: 'The owner opens Architecture',
      settle: 'main canvas',
      rest: 2000,
      caption: 'The map of the repo, as docs/MAP.md says it.',
    },
    chat,
    asks('ask', ASKS.map[0], {
      settle: `${OPEN} >> nth=0`,
      caption:
        'The agent answers with a draft. The chat shows what changes in docs/MAP.md, and the map is drawn as the draft says. Nothing is written.',
      anchors: { box: BOX, facts: `${OPEN} .talk-draft-facts`, accept: `${OPEN} [data-draft="accept"]` },
      notes: [
        { on: 'card', text: 'The draft in the chat: the file, its lines, and what they mean for the map.' },
        { on: 'facts', text: 'What the change is, in the words of the view: parts and areas.' },
        {
          on: 'box',
          text: 'The same draft on the map. The new and changed parts are marked, and the map moves to them.',
        },
        { on: 'accept', text: 'Accept writes the file. Discard forgets the draft.' },
      ],
    }),
    asks('revise', ASKS.map[1], {
      action: `replies: “${ASKS.map[1]}”`,
      settle: `${OPEN}:has-text("Workshop")`,
      caption: 'A reply changes the draft. The newer one takes the place of the older, in the chat and on the map.',
      anchors: { old: `${LINE}:has-text("Replaced")`, box: BOX },
      notes: [
        { on: 'old', text: 'The older draft, as one line.' },
        { on: 'box', text: 'The map shows the newer draft.' },
      ],
    }),
    {
      id: 'accept',
      action: 'presses Accept',
      trigger: `${OPEN} [data-draft="accept"]`,
      go: ({ tap }) => tap(`${OPEN} [data-draft="accept"]`),
      settle: ACCEPTED,
      rest: 2200,
      clip: true,
      caption: 'docs/MAP.md is written and the map keeps the change. The chat and the map offer the commit.',
      anchors: { message: `${ACCEPTED} .talk-draft-message`, commit: `${ACCEPTED} [data-draft="commit"]` },
      notes: [
        { on: 'message', text: 'The message of the commit. It can be changed.' },
        { on: 'commit', text: 'Commits this file only, on the checked-out branch.' },
      ],
    },
    commits('MAP.md'),
  ],
};
