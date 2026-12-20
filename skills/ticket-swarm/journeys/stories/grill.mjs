import { SESSION } from '../demo.mjs';

const drawn = '.pf-code-map > :not(.plan-note)';

export default {
  id: 'grill',
  order: 13,
  category: 'build',
  story: 'Answer the grill beside the code, the screens and the contract',
  about:
    'The grill of a plan session: one question at a time on the left, and beside it the tab the question needs: the map of the code, the mocks, the UI contract or the spec.',
  scene: 'asking',
  start: `plan/${SESSION}`,
  steps: [
    {
      id: 'open',
      action: 'The owner opens the grill session',
      settle: drawn,
      caption: 'The grill: the question on the left, the map of the code beside it.',
      anchors: {
        card: '.focus-card',
        tabs: '.focus-tabs [role="tablist"]',
        hint: '[data-item="tile:ui"]',
        suggest: '.focus-suggest',
        map: '.pf-code-map',
      },
      notes: [
        { on: 'card', text: 'One question at a time, with the answer the agent would pick.' },
        { on: 'tabs', text: 'What to look at beside the question. Architecture is open first.' },
        { on: 'hint', text: '✦ marks the tab the question asks for.' },
        { on: 'suggest', text: 'The agent says why, and one click shows it.' },
        { on: 'map', text: 'The parts of the code and how they connect.' },
      ],
    },
    {
      id: 'mark',
      place: { id: 'mark', name: 'Mark what changes', in: 'session' },
      action: 'opens Architecture and presses Mark what changes',
      trigger: '[data-item="tile:code"]',
      go: async ({ tap, press, scene }) => {
        await tap('[data-item="tile:code"]');
        await press('[data-item="estimate-impact"]');
        await scene('marked');
      },
      settle: '.pf-strip',
      clip: true,
      caption: 'One planner turn marks the files the feature changes, on the map of the code.',
      anchors: { strip: '.pf-strip', areas: '[aria-label="Area"]', map: '.pf-code-map' },
      notes: [
        { on: 'strip', text: 'What changes: files, parts, interfaces and assets. No file is written yet.' },
        { on: 'areas', text: 'Each area that changes, one click away.' },
        { on: 'map', text: 'The Theme and the Settings page change: the rest stays as it is.' },
      ],
    },
    {
      id: 'hint',
      place: { id: 'hint', name: 'Suggested tab', in: 'session' },
      action: 'presses Show UI contract',
      trigger: '[data-item="tile-open:ui"]',
      go: ({ tap }) => tap('[data-item="tile-open:ui"]'),
      settle: '.focus-pane[data-tile="ui"]',
      clip: true,
      caption: 'The tab the question suggests, with the reason on top.',
      anchors: { why: '.focus-pane[data-tile="ui"] .focus-why', contract: '[aria-label="Contract"]' },
      notes: [
        { on: 'why', text: 'Q1 asks for it: a theme adds a light and a dark value to every colour.' },
        { on: 'contract', text: 'The components, colours, assets and decisions of the UI.' },
      ],
    },
    {
      id: 'colour',
      action: 'opens the colours of the contract',
      trigger: '[data-item="contract:colour"]',
      go: ({ tap }) => tap('[data-item="contract:colour"]'),
      settle: '[data-item="contract:colour"][aria-pressed="true"]',
      clip: true,
      caption: 'The colours of the mocks, measured in each theme.',
    },
    {
      id: 'next',
      place: { id: 'next', name: 'Next question', in: 'session' },
      action: 'picks Q2',
      trigger: '[data-item="focus:where"]',
      go: ({ tap }) => tap('[data-item="focus:where"]'),
      settle: '.focus-suggest[data-tile="mocks"]',
      clip: true,
      caption: 'Another question, another tab: Q2 suggests the mocks.',
      anchors: { pill: '[data-item="focus:where"]', suggest: '.focus-suggest', hint: '[data-item="tile:mocks"]' },
      notes: [
        { on: 'pill', text: 'The open questions of the round. Any one can go first.' },
        { on: 'suggest', text: 'Where the switch sits is a question of the screen.' },
        { on: 'hint', text: 'The ✦ moves with the question.' },
      ],
    },
    {
      id: 'mocks',
      place: { id: 'mocks', name: 'Mocks tab', in: 'session' },
      action: 'presses Show Mocks',
      trigger: '[data-item="tile-open:mocks"]',
      go: ({ tap }) => tap('[data-item="tile-open:mocks"]'),
      settle: '.focus-pane[data-tile="mocks"]',
      clip: true,
      caption: 'The mocks of the screens the feature changes.',
      anchors: { screens: '[aria-label="Screen"]', pane: '.focus-pane[data-tile="mocks"] .focus-pane-body' },
      notes: [
        { on: 'screens', text: 'One mock per screen the feature changes.' },
        { on: 'pane', text: 'The Settings page, with the switch where Q2 would put it.' },
      ],
    },
    {
      id: 'split',
      place: { id: 'split', name: 'Split', in: 'session' },
      action: 'presses Split',
      trigger: '[data-item="split"]',
      go: ({ tap }) => tap('[data-item="split"]'),
      settle: '.focus-side[data-split="yes"]',
      clip: true,
      caption: 'Split: two tabs side by side, the last two the owner opened.',
      anchors: { split: '[data-item="split"]', panes: '.focus-side' },
      notes: [
        { on: 'split', text: 'Shows one tab or two.' },
        { on: 'panes', text: 'The mock and the contract of its colours, together.' },
      ],
    },
    {
      id: 'spec',
      place: { id: 'spec', name: 'Spec tab', in: 'session' },
      action: 'opens the Spec',
      trigger: '[data-item="tile:spec"]',
      go: ({ tap }) => tap('[data-item="tile:spec"]'),
      settle: '.focus-pane[data-tile="spec"]',
      clip: true,
      caption: 'The spec fills in, section by section, as the questions close.',
      anchors: { spec: '.focus-pane[data-tile="spec"] .focus-pane-body' },
      notes: [{ on: 'spec', text: 'The sections of the spec: written, or waiting for an answer.' }],
    },
    {
      id: 'accept',
      place: { id: 'accept', name: 'Accept all', in: 'session' },
      action: 'accepts both recommended answers',
      trigger: '[data-accept]',
      go: async ({ press, scene, page }) => {
        await press('[data-accept]');
        await page.route(`**/plan?id=${SESSION}`, async (route) => {
          const response = await route.fetch();
          route.fulfill({ response, json: { ...(await response.json()), state: 'thinking' } });
        });
        await scene('writing');
      },
      settle: '.focus-log .writing',
      clip: true,
      caption: 'The answers go to the agent, and it writes the next round.',
      anchors: { writing: '.focus-log .writing' },
      notes: [{ on: 'writing', text: 'The agent at work: its orb stays until the round is ready.' }],
    },
    {
      id: 'round',
      place: { id: 'round', name: 'Next round', in: 'session' },
      action: 'waits for the next round',
      go: async ({ scene, page }) => {
        await page.unroute(`**/plan?id=${SESSION}`);
        await scene('round2');
      },
      settle: '[data-item="round:1"]',
      clip: true,
      caption: 'Round 1 stays as a receipt of the answers, and round 2 asks the next question.',
      anchors: { round: '[data-item="round:1"]', lookup: '.focus-log .lookup', card: '.focus-card' },
      notes: [
        { on: 'round', text: 'The answers of round 1. A click folds them into one line.' },
        { on: 'lookup', text: 'The agent reads the code for what it can find alone.' },
        { on: 'card', text: 'The question of round 2, with its own tab to look at.' },
      ],
    },
    {
      id: 'fold',
      action: 'folds round 1',
      trigger: '[data-item="round:1"]',
      go: ({ tap }) => tap('[data-item="round:1"]'),
      settle: 'details:not([open]) > [data-item="round:1"]',
      clip: true,
      caption: 'Round 1 folds into one line, and the question of round 2 keeps the room.',
    },
  ],
};
