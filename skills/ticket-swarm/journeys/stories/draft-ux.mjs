import { ASKS } from '../demo-drafting.mjs';
import { ACCEPTED, LINE, asks, chat, commits, inChat } from '../draft-steps.mjs';

const BOX = 'main .dz-draft';

export default {
  id: 'draft-ux',
  order: 16,
  category: 'repo',
  story: 'Change a journey by talking',
  about:
    'The owner asks for a new step in a story, reads the story with the step on the UX view, discards it, asks again in other words, accepts and commits.',
  scene: 'drafting',
  start: 'design',
  steps: [
    {
      id: 'ux',
      action: 'The owner opens UX',
      settle: 'main .design',
      rest: 1500,
      caption: 'The UX view of a repo whose journeys were not captured yet.',
    },
    chat,
    asks('ask', ASKS.ux[0], {
      settle: `${BOX}[data-state="open"] .dz-draft-steps`,
      caption:
        'The agent drafts the story file. The view shows the story with the new step marked; nothing is written.',
      anchors: { box: BOX, steps: `${BOX} .dz-draft-steps` },
      notes: [
        { on: 'card', text: 'The draft in the chat, with the lines of the story file.' },
        { on: 'box', text: 'The same draft on the view, as the story it makes.' },
        { on: 'steps', text: 'The steps of the story. The new one is marked.' },
      ],
    }),
    {
      id: 'discard',
      action: 'presses Discard on the view',
      trigger: `${BOX} [data-draft="discard"]`,
      go: ({ tap }) => tap(`${BOX} [data-draft="discard"]`),
      settle: `${LINE}:has-text("Discarded")`,
      rest: 1200,
      caption: 'The draft is forgotten: nothing was written. The agent is told at the next message.',
      anchors: { line: `${LINE}:has-text("Discarded")` },
      notes: [{ on: 'line', text: 'What happened to the draft, as one line of the chat.' }],
      on: inChat('discard'),
    },
    asks('again', ASKS.ux[1], {
      action: `asks again: “${ASKS.ux[1]}”`,
      settle: `${BOX}[data-state="open"] .dz-draft-steps`,
      caption: 'A new ask, a new draft: the step now says how the owner clears the search.',
      anchors: { steps: `${BOX} .dz-draft-steps` },
      notes: [{ on: 'steps', text: 'The story with the step in the new words.' }],
    }),
    {
      id: 'accept',
      action: 'presses Accept on the view',
      trigger: `${BOX} [data-draft="accept"]`,
      go: ({ tap }) => tap(`${BOX} [data-draft="accept"]`),
      settle: `${BOX}[data-state="accepted"]`,
      rest: 2000,
      clip: true,
      caption: 'The story file is written. The view offers to capture the journey, and the commit beside the chat.',
      anchors: { capture: `${BOX} [data-act="capture-draft"]`, commit: `${ACCEPTED} [data-draft="commit"]` },
      notes: [
        { on: 'capture', text: 'Walks the story in a browser, so the map can draw it.' },
        { on: 'commit', text: 'Commits the story file on the checked-out branch.' },
      ],
      on: inChat('accept', {
        settle: ACCEPTED,
        caption: 'The story file is written, and the chat offers the commit. The view offers the capture.',
        anchors: { commit: `${ACCEPTED} [data-draft="commit"]` },
        notes: [{ on: 'commit', text: 'Commits the story file on the checked-out branch.' }],
      }),
    },
    commits('find-a-note.mjs'),
  ],
};
