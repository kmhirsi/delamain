import { LOOK } from '../demo.mjs';
import { BOX, ROW, boxOf, card } from '../marks.mjs';

const TURN = { id: 'human', name: 'Ticket for a person', in: 'ticket' };
const SHOWN = { id: 'human-demo', name: 'Demo of one ticket', in: 'feature' };
const SIGN = { id: 'sign', name: 'Approve a ticket', in: 'feature' };
const dialog = 'dialog.ask[open]';
const demo = '.ex-lens[data-lens="demo"]';
const approve = `${demo} button:has-text("Approve")`;
const shows = `${BOX} [data-part="scenes"] a`;

export default {
  id: 'sign-off',
  order: 34,
  category: 'answer',
  story: 'Look at the work and sign it off',
  about:
    'One ticket of the feature is for a person. The demonstrator shows what was built, and the owner approves it or sends it back.',
  scene: 'turn',
  start: 'map',
  steps: [
    {
      id: 'turn',
      action: 'A ticket needs the eyes of the owner',
      caption: 'The feature waits for the owner, while its other ticket is still built.',
      anchors: { row: ROW, look: `${ROW} .ex-due a`, ticket: card(LOOK.n) },
      notes: [
        { on: 'look', text: 'Goes straight to the ticket.' },
        { on: 'ticket', text: 'The ticket for a person. It asks only when its demo is recorded.' },
      ],
    },
    {
      id: 'box',
      place: TURN,
      action: 'presses Look',
      trigger: `${ROW} .ex-due a`,
      lands: '.ex-box',
      go: ({ tap }) => tap(`${ROW} .ex-due a`),
      settle: `${boxOf(LOOK.n)} .ex-acts`,
      clip: true,
      caption: 'The box of the ticket: what to look at, what the demo shows, and the answer.',
      anchors: {
        why: `${BOX} [data-part="why"]`,
        shows,
        approve: `${BOX} button:has-text("Approve")`,
        back: `${BOX} button:has-text("Send back")`,
      },
      notes: [
        { on: 'shows', text: 'The stories that the demonstrator recorded for this ticket.' },
        { on: 'approve', text: 'Closes the ticket, and the run goes on.' },
        { on: 'back', text: 'Says what is wrong. A ticket for the fix joins the feature.' },
      ],
      on: {
        'web-mobile': {
          action: 'opens the feature and taps the ticket',
          trigger: `${ROW} .ex-link`,
          go: async ({ tap }) => {
            await tap(`${ROW} .ex-link`);
            await tap(card(LOOK.n));
          },
        },
      },
    },
    {
      id: 'demo',
      place: SHOWN,
      action: 'opens what the demo shows',
      trigger: shows,
      go: ({ tap }) => tap(shows),
      settle: `${demo} .ex-pair`,
      clip: true,
      caption: 'The demo of the ticket, with the same answers beside it.',
      anchors: { shot: `${demo} .ex-shot`, approve },
      notes: [
        { on: 'shot', text: 'The page before and after.' },
        { on: 'approve', text: 'The answer, with no way back to look for.' },
      ],
    },
    {
      id: 'approve',
      place: SIGN,
      action: 'presses Approve',
      trigger: approve,
      go: ({ tap }) => tap(approve),
      settle: dialog,
      clip: true,
      caption: 'A note goes with the answer, if the owner wants one.',
      anchors: { note: `${dialog} textarea`, send: `${dialog} button[type="submit"]` },
      notes: [{ on: 'note', text: 'It shows on the ticket.' }],
    },
    {
      id: 'approved',
      place: SHOWN,
      action: 'confirms',
      trigger: `${dialog} button[type="submit"]`,
      go: ({ press }) => press(`${dialog} button[type="submit"]`),
      clip: true,
      caption: 'The answer goes to GitHub. The demo repo has none, so the ticket stays open here.',
      anchors: { demo },
      notes: [],
    },
  ],
};
