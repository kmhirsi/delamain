import { ASKS } from '../demo-drafting.mjs';
import { ACCEPTED, LINE, asks, chat, commits, inChat } from '../draft-steps.mjs';

const BOX = 'main .ui-draft';

export default {
  id: 'draft-ui',
  order: 15,
  category: 'repo',
  story: 'Change the look by talking',
  about:
    'The owner asks for another accent, reads each token before and after on the UI view, replies to soften it, accepts on the view and commits.',
  scene: 'drafting',
  start: 'ui',
  steps: [
    {
      id: 'spec',
      action: 'The owner opens UI',
      settle: 'main .ui-spec .ui-main',
      rest: 1500,
      caption: 'The design spec of the repo, read from its stylesheets.',
    },
    chat,
    asks('ask', ASKS.ui[0], {
      settle: `${BOX}:not([hidden]) .ui-draft-tokens`,
      caption:
        'The agent drafts the change to the stylesheet. The view shows each token before and after; nothing is written.',
      anchors: { box: BOX, tokens: `${BOX} .ui-draft-tokens` },
      notes: [
        { on: 'card', text: 'The draft in the chat, with the lines of the stylesheet.' },
        { on: 'box', text: 'The same draft at the top of the view.' },
        { on: 'tokens', text: 'Each token the draft changes: the value now, and the value after.' },
      ],
    }),
    asks('revise', ASKS.ui[1], {
      action: `replies: “${ASKS.ui[1]}”`,
      settle: `${BOX} .ui-draft-tokens li >> nth=1`,
      caption: 'A reply changes the draft: a softer accent, and a second token.',
      anchors: { old: `${LINE}:has-text("Replaced")`, tokens: `${BOX} .ui-draft-tokens` },
      notes: [
        { on: 'old', text: 'The older draft, as one line.' },
        { on: 'tokens', text: 'The view follows the newer draft.' },
      ],
      on: {
        'web-mobile': {
          anchors: { old: `${LINE}:has-text("Replaced")` },
          notes: [{ on: 'old', text: 'The older draft, as one line.' }],
        },
      },
    }),
    {
      id: 'accept',
      action: 'presses Accept on the view',
      trigger: `${BOX} [data-draft="accept"]`,
      go: ({ tap }) => tap(`${BOX} [data-draft="accept"]`),
      settle: ACCEPTED,
      rest: 2500,
      clip: true,
      caption: 'The stylesheet is written and the spec is read again. The commit is offered where the owner looks.',
      anchors: { commit: `${BOX} [data-draft="commit"]`, card: ACCEPTED },
      notes: [
        { on: 'commit', text: 'The commit, with its message, on the view.' },
        { on: 'card', text: 'The chat offers the same commit.' },
      ],
      on: inChat('accept', {
        caption: 'The stylesheet is written, and the chat offers the commit.',
        anchors: { commit: `${ACCEPTED} [data-draft="commit"]` },
        notes: [{ on: 'commit', text: 'The commit, with its message.' }],
      }),
    },
    commits('theme.css', `${BOX} [data-draft="commit"]`, 'presses Commit now on the view'),
  ],
};
