import { inOrder } from '../in-order.mjs';
import { DELEGATE_ON_PHONE, ROW } from '../marks.mjs';

const DELEGATE = { id: 'delegate', name: 'Delegate dialog', in: 'map' };
const start = `${ROW} .ex-due button`;
const badge = 'nav.activity a[href="#health"]';

export default {
  id: 'health',
  order: 10,
  category: 'repo',
  story: 'Check whether the repo is ready for agents',
  about: 'A blocking check fails: the owner sees it on Execution, reads it in Health, and fixes it with one button.',
  scene: 'unhealthy',
  start: 'map',
  steps: [
    {
      id: 'badge',
      action: 'The owner opens the app',
      caption: 'How much of the repo is set up is on every view, and something is left.',
      anchors: { badge, start },
      notes: [
        { on: 'badge', text: 'The Health count. Red means a blocking check fails.' },
        { on: 'start', text: 'A feature whose tickets are ready.' },
      ],
      on: {
        'web-mobile': {
          anchors: { badge, row: ROW },
          notes: [
            { on: 'badge', text: 'The Health count. Red means a blocking check fails.' },
            { on: 'row', text: 'A feature whose tickets are ready.' },
          ],
        },
      },
    },
    {
      id: 'delegate',
      place: DELEGATE,
      action: 'presses Delegate anyway',
      trigger: start,
      lands: 'dialog.delegate',
      go: ({ tap }) => tap(start),
      settle: 'dialog.delegate[open]',
      clip: true,
      caption: 'The Delegate dialog names the check that fails, and asks before it goes on.',
      anchors: {
        health: '.delegate-health',
        model: 'dialog.delegate select',
        provider: 'dialog.delegate .provider-pick',
        switches: 'dialog.delegate .switch',
        note: 'dialog.delegate textarea',
        confirm: 'dialog.delegate button.primary',
      },
      notes: [
        { on: 'health', text: 'The blocking checks. One fails: the agents would have no check command to run.' },
        { on: 'model', text: 'The model of the orchestrator.' },
        { on: 'provider', text: 'The Provider of the feature, and its backup.' },
        { on: 'switches', text: 'Auto merge and the optimizer, for this feature.' },
        { on: 'note', text: 'A note for the orchestrator.' },
        { on: 'confirm', text: 'The button says "anyway": the owner can still start, and knows the risk.' },
      ],
      on: { 'web-mobile': DELEGATE_ON_PHONE },
    },
    {
      id: 'delegate-options',
      place: DELEGATE,
      action: 'picks another model and moves the switches',
      trigger: 'dialog.delegate select',
      go: async ({ page }) => {
        await page.locator('dialog.delegate select[aria-label="Orchestrator model"]').selectOption({ index: 1 });
        const switches = page.locator('dialog.delegate .switch input');
        await inOrder([0, 1], (at) => switches.nth(at).click());
      },
      clip: true,
      caption: 'Each choice changes the form only. Nothing starts until the owner confirms.',
      anchors: { model: 'dialog.delegate select', switches: 'dialog.delegate .switch' },
      notes: [
        { on: 'model', text: 'The orchestrator takes the model that the owner picked.' },
        { on: 'switches', text: 'Auto merge and the optimizer, for this feature alone.' },
      ],
    },
    {
      id: 'health',
      action: 'cancels and goes to Health',
      trigger: badge,
      go: async ({ page, tap }) => {
        await page.keyboard.press('Escape');
        await tap(badge);
      },
      settle: 'main .hero',
      clip: true,
      caption: 'Health: how many things are set up, the harnesses in tabs, then the setup by group.',
      anchors: {
        hero: 'main .hero',
        harness: 'section[data-group="harness"]',
        tests: 'section[data-group="tests"]',
        check: '[data-check="gates-cover"]',
        docs: '[data-item="view:claude-md"]',
        groups: 'section[data-group="tracker"]',
      },
      notes: [
        { on: 'hero', text: 'How many things are set up, and how many are left.' },
        { on: 'harness', text: 'One tab per agent CLI. Claude Code is required.' },
        { on: 'tests', text: 'How long agents wait for their tests, and whether a pass can be trusted.' },
        { on: 'check', text: 'What is not set up, with what it found and the button that fixes it.' },
        { on: 'docs', text: 'Opens the file a check reads.' },
        { on: 'groups', text: 'The setup by group: gates, swarm, tracker and board, agent context.' },
      ],
    },
    {
      id: 'fixed',
      action: 'presses Fix',
      trigger: '[data-item="gates-cover"]',
      go: async ({ tap, scene }) => {
        await tap('[data-item="gates-cover"]');
        await scene('planned');
      },
      settle: 'main h2:has-text("Ready for agents")',
      clip: true,
      caption: 'The fix runs its command in the repo folder. Then everything is set up.',
      anchors: { ready: 'main h2:has-text("Ready for agents")', badge },
      notes: [
        { on: 'ready', text: 'The sentence of a repo that is set up.' },
        { on: 'badge', text: 'Green on every view.' },
      ],
    },
    {
      id: 'docs',
      action: 'presses View on the CLAUDE.md check',
      trigger: '[data-item="view:claude-md"]',
      go: ({ tap }) => tap('[data-item="view:claude-md"]'),
      settle: 'main a:has-text("Back to Health")',
      clip: true,
      caption: 'The docs reader: the files that give the agents their context.',
      anchors: { links: 'main a:has-text("Glossary")', back: 'main a:has-text("Back to Health")' },
      notes: [
        { on: 'links', text: 'The rules, the map, the glossary, the decisions and the coding standards of the repo.' },
        { on: 'back', text: 'Back to the checks.' },
      ],
    },
    {
      id: 'glossary',
      action: 'opens the Glossary',
      trigger: 'nav.docs-nav a[href="#health/docs/glossary"]',
      go: ({ tap }) => tap('nav.docs-nav a[href="#health/docs/glossary"]'),
      settle: 'nav.docs-nav a[href="#health/docs/glossary"][aria-current="page"]',
      clip: true,
      caption: 'The terms of the repo, one by one.',
    },
    {
      id: 'adrs',
      action: 'opens the ADRs',
      trigger: 'nav.docs-nav a[href="#health/docs/adr"]',
      go: ({ tap }) => tap('nav.docs-nav a[href="#health/docs/adr"]'),
      settle: 'nav.docs-nav a[href="#health/docs/adr"][aria-current="page"]',
      clip: true,
      caption: 'The decisions of the repo, with their status and date.',
    },
    {
      id: 'standards',
      action: 'opens the Coding standards',
      trigger: 'nav.docs-nav a[href="#health/docs/standards"]',
      go: ({ tap }) => tap('nav.docs-nav a[href="#health/docs/standards"]'),
      settle: 'nav.docs-nav a[href="#health/docs/standards"][aria-current="page"]',
      clip: true,
      caption: 'The rules the code is held to.',
    },
    {
      id: 'doc-map',
      action: 'opens the Map',
      trigger: 'nav.docs-nav a[href="#health/docs/map"]',
      go: ({ tap }) => tap('nav.docs-nav a[href="#health/docs/map"]'),
      settle: 'nav.docs-nav a[href="#health/docs/map"][aria-current="page"]',
      clip: true,
      caption: 'The map of the repo.',
    },
    {
      id: 'rules',
      action: 'opens the Rules',
      trigger: 'nav.docs-nav a[href="#health/docs/rules"]',
      go: ({ tap }) => tap('nav.docs-nav a[href="#health/docs/rules"]'),
      settle: 'nav.docs-nav a[href="#health/docs/rules"][aria-current="page"]',
      clip: true,
      caption: 'The rules the agents read first.',
    },
    {
      id: 'docs-back',
      action: 'presses Back to Health',
      trigger: 'nav.docs-nav a[href="#health"]',
      go: ({ tap }) => tap('nav.docs-nav a[href="#health"]'),
      settle: 'main h2:has-text("Ready for agents")',
      clip: true,
      caption: 'Back to the checks.',
    },
  ],
};
