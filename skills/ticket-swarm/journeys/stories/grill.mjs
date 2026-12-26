import { SESSION } from '../demo.mjs';

const dock = 'aside.pf-dock';

export default {
  id: 'grill',
  order: 13,
  category: 'build',
  story: 'Answer the grill beside the code, the journeys and the screens',
  about:
    'The grill of a plan session: the questions in one tab, the Planner chat beside them, and the tabs the questions need: the architecture, the journeys, the UI and the spec.',
  scene: 'asking',
  start: `plan/${SESSION}`,
  steps: [
    {
      id: 'open',
      action: 'The owner opens the grill session',
      settle: dock,
      caption: 'The grill: the questions in the first tab, and the Planner chat beside them.',
      anchors: {
        card: '.pf-questions .question >> nth=0',
        accept: '[data-accept] >> nth=0',
        tabs: '.focus-tabs [role="tablist"]',
        dock,
      },
      notes: [
        { on: 'card', text: 'One question with its options, and the answer the agent would pick.' },
        { on: 'accept', text: 'Y accepts the recommended answer.' },
        { on: 'tabs', text: 'One tab per part of the plan. The questions come first.' },
        { on: 'dock', text: 'The Planner chat: the open question, and a box to answer or to ask.' },
      ],
    },
    {
      id: 'mark',
      place: { id: 'mark', name: 'Mark what changes', in: 'session' },
      action: 'opens Architecture and presses Estimate the impact',
      trigger: '[data-item="tile:code"]',
      go: async ({ tap, press, scene }) => {
        await tap('[data-item="tile:code"]');
        await press('[data-item="estimate-impact"]');
        await scene('marked');
      },
      settle: '.pf-seat .ct-box',
      clip: true,
      caption: 'One planner turn marks the files the feature changes, on the map of the code.',
      anchors: { strip: '.ct-box > header', files: '.ct-list', map: '.pf-seat' },
      notes: [
        { on: 'strip', text: 'What changes: the files, and the lines added and removed. No file is written yet.' },
        { on: 'files', text: 'Each file that changes, by area, one click away.' },
        { on: 'map', text: 'The Theme and the Pages change: the rest stays as it is.' },
      ],
    },
    {
      id: 'mocks',
      place: { id: 'mocks', name: 'UI tab', in: 'session' },
      action: 'opens the UI tab',
      trigger: '[data-item="tile:ui"]',
      go: ({ tap }) => tap('[data-item="tile:ui"]'),
      settle: '.pc-page',
      clip: true,
      caption: 'The UI of the plan: the mocks of the screens the feature changes.',
      anchors: { list: '.pc-list', page: '.pc-page' },
      notes: [
        { on: 'list', text: 'The screens, the components and the rest of the look, one row each.' },
        { on: 'page', text: 'The Settings page, with the switch where Q2 would put it.' },
      ],
    },
    {
      id: 'colour',
      action: 'opens the colours',
      trigger: '[data-item="row:colour"]',
      go: ({ tap }) => tap('[data-item="row:colour"]'),
      settle: '[data-item="row:colour"][aria-pressed="true"]',
      clip: true,
      caption: 'The colours of the mocks, measured in each theme.',
    },
    {
      id: 'spec',
      place: { id: 'spec', name: 'Spec tab', in: 'session' },
      action: 'opens the Spec',
      trigger: '[data-item="tile:spec"]',
      go: ({ tap }) => tap('[data-item="tile:spec"]'),
      settle: '[aria-label="Sections"]',
      clip: true,
      caption: 'The spec fills in, section by section, as the questions close.',
      anchors: { sections: '[aria-label="Sections"]', page: '.pc-page' },
      notes: [
        { on: 'sections', text: 'The sections of the spec: written, or waiting for an answer.' },
        { on: 'page', text: 'The text of each section, as far as it is written.' },
      ],
    },
    {
      id: 'accept',
      place: { id: 'accept', name: 'Accept all', in: 'session' },
      action: 'accepts the recommended answers',
      trigger: '[data-accept]',
      go: async ({ tap, press, scene, page }) => {
        await tap('[data-item="tile:interview"]');
        await press('[data-accept]');
        await page.route(`**/plan?id=${SESSION}`, async (route) => {
          const response = await route.fetch();
          await route.fulfill({ response, json: { ...(await response.json()), state: 'thinking' } });
        });
        await scene('writing');
      },
      settle: '.pf-thread-stage .writing',
      clip: true,
      caption: 'The answers go to the agent, and it writes the next round.',
      anchors: { writing: '.pf-thread-stage .writing' },
      notes: [{ on: 'writing', text: 'The agent at work: its orb stays until the round is ready.' }],
    },
    {
      id: 'round',
      place: { id: 'round', name: 'Next round', in: 'session' },
      action: 'waits for the next round',
      go: async ({ scene, page }) => {
        await page.unrouteAll({ behavior: 'wait' });
        await scene('round2');
      },
      settle: '.pf-q[data-status="asking"]',
      clip: true,
      caption: 'The settled questions stay as lines with their answers, and round 2 asks the next question.',
      anchors: { settled: '.pf-q[data-status="settled"] >> nth=0', card: '.pf-questions .question >> nth=0' },
      notes: [
        { on: 'settled', text: 'A settled question: its answer in one line.' },
        { on: 'card', text: 'The question of round 2, with its options and the answer the agent would pick.' },
      ],
    },
  ],
};
