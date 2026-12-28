import { SESSION } from '../demo.mjs';

const dock = 'aside.pf-dock';
const track = '.pf-track';
const step = '.pf-step';

const later = (scene, trigger) => ({
  trigger,
  go: async (hands) => {
    await hands.press(trigger);
    await hands.scene(scene);
  },
});

export default {
  id: 'grill',
  order: 13,
  category: 'build',
  story: 'Plan a feature, one step after the other',
  about:
    'A plan from its first question to its files: the scope is approved first, then UX, UI and Architecture, each drawn from the one before.',
  scene: 'asking',
  start: `plan/${SESSION}`,
  steps: [
    {
      id: 'open',
      action: 'The owner opens the plan',
      settle: dock,
      caption: 'The first step: one question at a time in the chat, and the scope that fills beside it.',
      anchors: { track, card: '.pq-card', accept: '[data-accept] >> nth=0', step, dock },
      notes: [
        { on: 'track', text: 'The steps of a plan, in their order. A step opens when the one before it is approved.' },
        { on: 'card', text: 'One question with its options, and the answer the agent would pick.' },
        { on: 'accept', text: 'Y accepts the recommended answer.' },
        { on: 'step', text: 'What comes next, always in this place.' },
        { on: 'dock', text: 'The one chat of the plan: the questions, the answers, and a box to ask the planner.' },
      ],
    },
    {
      id: 'accept',
      place: { id: 'accept', name: 'Reading the answers', in: 'session' },
      action: 'accepts the recommended answers',
      trigger: '[data-accept]',
      go: async ({ press, scene, page }) => {
        await press('[data-accept]');
        await page.route(`**/plan?id=${SESSION}`, async (route) => {
          const response = await route.fetch();
          await route.fulfill({ response, json: { ...(await response.json()), state: 'thinking' } });
        });
        await scene('writing');
      },
      settle: `${step} [data-kind="work"]`,
      clip: true,
      caption: 'The answers go to the agent, and it writes the next round.',
      anchors: { step },
      notes: [{ on: 'step', text: 'The step says what the agent does until the round is ready.' }],
    },
    {
      id: 'round',
      place: { id: 'round', name: 'Next round', in: 'session' },
      action: 'waits for the next round',
      go: async ({ scene, page }) => {
        await page.unrouteAll({ behavior: 'wait' });
        await scene('round2');
      },
      settle: '.pq-card',
      clip: true,
      caption: 'The answers are in the scope, and round 2 asks the next question.',
      anchors: { settled: '[data-land] >> nth=0', card: '.pq-card' },
      notes: [
        { on: 'settled', text: 'What the owner settled so far.' },
        { on: 'card', text: 'The question of round 2, with its options and the answer the agent would pick.' },
      ],
    },
    {
      id: 'spec',
      place: { id: 'spec', name: 'Scope', in: 'session' },
      action: 'accepts the last one, and goes on to the scope',
      trigger: '[data-accept]',
      go: async ({ press, scene, tap }) => {
        await press('[data-accept]');
        await scene('scoped');
        await tap('[data-item="next"]');
      },
      settle: '[data-item="approve-scope"]',
      clip: true,
      caption: 'The scope: what the feature does, before anything is drawn.',
      anchors: { page: '.pf-sheet', go: '[data-item="approve-scope"]' },
      notes: [
        { on: 'page', text: 'The document the owner reads and corrects in the chat.' },
        { on: 'go', text: 'UX, UI and Architecture are drawn from what is approved here.' },
      ],
    },
    {
      id: 'ux',
      place: { id: 'ux', name: 'UX of the plan', in: 'session' },
      action: 'approves the scope, and sees what changes for the reader',
      ...later('journeys', '[data-item="approve-scope"]'),
      settle: '[data-item="signoff:story"]',
      clip: true,
      caption: 'UX: the places of the app the feature changes, on the map of the journeys.',
      anchors: { strip: '.ct-box > header', go: '[data-item="signoff:story"]' },
      notes: [
        { on: 'strip', text: 'What changes for the person who uses it.' },
        { on: 'go', text: 'The designer draws each screen once this is approved.' },
      ],
    },
    {
      id: 'mocks',
      place: { id: 'mocks', name: 'All drawings', in: 'session' },
      action: 'approves UX, and looks at the drawings',
      ...later('drawn', '[data-item="signoff:story"]'),
      settle: '.pu-card[data-works="false"], .pu-card:not([data-works])',
      clip: true,
      caption: 'UI: every screen the feature changes, drawn in one style.',
      anchors: { cards: '.pu-cards', go: '[data-item="signoff:ui"]' },
      notes: [
        { on: 'cards', text: 'One card per screen. A press opens it to read and to change.' },
        { on: 'go', text: 'The drawings that are approved become the checks of the build.' },
      ],
    },
    {
      id: 'colour',
      action: 'opens the colours',
      trigger: '[data-item="row:colour"]',
      go: ({ tap }) => tap('[data-item="row:colour"]'),
      settle: '[data-item="row:colour"][aria-pressed="true"]',
      clip: true,
      caption: 'The colours of the drawings, measured in each theme.',
    },
    {
      id: 'mark',
      place: { id: 'mark', name: 'Architecture of the plan', in: 'session' },
      action: 'approves the drawings, and sees the files',
      ...later('marked', '[data-item="signoff:ui"]'),
      settle: '[data-item="signoff:code"]',
      clip: true,
      caption: 'Architecture: the files the feature changes, on the map of the code.',
      anchors: { strip: '.ct-box > header', files: '.ct-list', go: '[data-item="signoff:code"]' },
      notes: [
        { on: 'strip', text: 'What changes: the files, and the lines added and removed. No file is written yet.' },
        { on: 'files', text: 'Each file that changes, by area, one click away.' },
        { on: 'go', text: 'With this the contract is signed, and the planner cuts it into tickets.' },
      ],
    },
  ],
};
