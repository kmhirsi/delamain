import { FEATURE } from '../demo.mjs';
import { BOX, HEAD, boxOf, card, lens } from '../marks.mjs';

const at = (name) => `.ex-lens[data-lens="${name}"]`;
const REVIEW = { id: 'review-lens', name: 'Review of a feature', in: 'feature' };

export default {
  id: 'landing',
  order: 35,
  category: 'run',
  story: 'Review a feature that is ready',
  about:
    'The last ticket landed. The Landing team catches up, tests, waits for CI and records the demo; then one notice asks for the review.',
  scene: 'landing',
  start: `feature/${FEATURE}`,
  steps: [
    {
      id: 'lands',
      place: { id: 'land', name: 'Landing box', in: 'feature' },
      action: 'The owner clicks the Landing card at the end of the tickets',
      trigger: card('land'),
      lands: '.ex-box',
      go: ({ tap }) => tap(card('land')),
      settle: `${boxOf('land')} .ex-team`,
      clip: true,
      caption: 'The Landing: CI runs, and the demonstrator records at the same time. Nothing asks for the owner yet.',
      anchors: {
        team: `${BOX} .ex-team`,
        ci: `${BOX} [data-part="ci"]`,
        demo: `${BOX} [data-part="demo"]`,
      },
      notes: [
        { on: 'team', text: 'The team that ends a feature: catch-up, tests, pull request, CI and the demonstrator.' },
        { on: 'ci', text: 'The checks of the pull request, each with its state.' },
        { on: 'demo', text: 'What the demonstrator does right now.' },
      ],
    },
    {
      id: 'ready',
      place: { id: 'land', name: 'Landing box', in: 'feature' },
      action: 'gets the one notice: the review is complete',
      go: async ({ scene, open }) => {
        await scene('ready');
        await open(`feature/${FEATURE}?sel=land`);
      },
      settle: `${BOX} a:has-text("Look at the demo")`,
      clip: true,
      caption: 'CI is green, the demo is recorded and the pictures are taken: now it is the turn of the owner.',
      anchors: {
        look: `${BOX} a:has-text("Look at the demo")`,
        merge: `${HEAD} button:has-text("Merge")`,
        back: `${HEAD} button:has-text("Send back")`,
      },
      notes: [
        { on: 'look', text: 'The review starts with the demo.' },
        { on: 'merge', text: 'Merges the pull request, after one more question.' },
        { on: 'back', text: 'Says what is wrong, and the tickets go on.' },
      ],
    },
    {
      id: 'demo',
      place: REVIEW,
      action: 'presses Look at the demo',
      trigger: `${BOX} a:has-text("Look at the demo")`,
      go: ({ tap }) => tap(`${BOX} a:has-text("Look at the demo")`),
      settle: `${at('demo')} .ex-pair`,
      clip: true,
      caption: 'Demo: each story of the feature on the real app, before and after.',
      anchors: { shot: `${at('demo')} .ex-shot`, list: `${at('demo')} .ex-side` },
      notes: [
        { on: 'shot', text: 'A drag of the line compares the page before and after.' },
        { on: 'list', text: 'The stories, and how many of them work.' },
      ],
    },
    {
      id: 'story',
      place: REVIEW,
      action: 'opens UX',
      trigger: lens('UX'),
      go: ({ tap }) => tap(lens('UX')),
      settle: `${at('story')} .ct-box`,
      rest: 1500,
      clip: true,
      caption: 'UX: the map of the app, with the places that were agreed marked on it.',
      anchors: { map: at('story') },
      notes: [{ on: 'map', text: 'The UX view itself, with one switch more: Contract.' }],
    },
    {
      id: 'ui',
      place: REVIEW,
      action: 'opens UI',
      trigger: lens('UI'),
      go: ({ tap }) => tap(lens('UI')),
      settle: `${at('ui')} .ui`,
      rest: 900,
      clip: true,
      caption: 'UI: the screens that changed, against the main branch.',
      anchors: { screens: `${at('ui')} .ui` },
      notes: [{ on: 'screens', text: 'The UI view itself, and first the screens of this feature, before and after.' }],
    },
    {
      id: 'code',
      place: REVIEW,
      action: 'opens Architecture',
      trigger: lens('Architecture'),
      go: ({ tap }) => tap(lens('Architecture')),
      settle: `${at('code')} .ct-box`,
      rest: 2500,
      clip: true,
      caption: 'Architecture: each agreed file on the map, and whether the branch did what was agreed.',
      anchors: { map: at('code'), box: `${at('code')} .ct-box` },
      notes: [
        { on: 'map', text: 'The Architecture view itself, with one lens more: Contract.' },
        { on: 'box', text: 'Code compares the branch with what the owner signed.' },
      ],
    },
    {
      id: 'merge',
      place: { id: 'merge', name: 'Merge a feature', in: 'feature' },
      action: 'presses Merge',
      trigger: `${HEAD} button:has-text("Merge")`,
      go: ({ tap }) => tap(`${HEAD} button:has-text("Merge")`),
      settle: 'dialog.ask[open]',
      clip: true,
      caption: 'One question more, and the pull request merges.',
      anchors: { merge: 'dialog.ask button[type="submit"]' },
      notes: [{ on: 'merge', text: 'Merges it, closes the tickets and moves the feature to Shipped.' }],
    },
  ],
};
