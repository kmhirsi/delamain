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
  about: 'A blocking check fails: the owner sees it on Execution, reads it in Health, and fixes it.',
  scene: 'unhealthy',
  start: 'map',
  steps: [
    {
      id: 'badge',
      action: 'The owner opens the app',
      caption: 'The score of the repo is on every view, and it is not 100.',
      anchors: { badge, start },
      notes: [
        { on: 'badge', text: 'The health score. Red means a blocking check fails.' },
        { on: 'start', text: 'A feature whose tickets are ready.' },
      ],
      on: {
        'web-mobile': {
          anchors: { badge, row: ROW },
          notes: [
            { on: 'badge', text: 'The health score. Red means a blocking check fails.' },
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
      settle: '[data-item="hero:gates"]',
      clip: true,
      caption: 'Health: one sentence, then the checks by group.',
      anchors: {
        hero: '[data-item="hero:gates"]',
        check: '[data-item="gates"]',
        docs: '[data-item="view:claude-md"]',
        groups: 'main h2:has-text("Tracker and board")',
      },
      notes: [
        { on: 'hero', text: 'The one thing to do first.' },
        { on: 'check', text: 'The check that fails, with what it found and its fix.' },
        { on: 'docs', text: 'Opens the file a check reads.' },
        { on: 'groups', text: 'The checks by group: the context of the agents, the tracker, the standards.' },
      ],
    },
    {
      id: 'fix',
      action: 'presses Fix',
      trigger: '[data-item="gates"]',
      lands: 'dialog.ask',
      go: ({ tap }) => tap('[data-item="gates"]'),
      settle: 'dialog.ask[open]',
      clip: true,
      caption: 'The fix: the exact command, shown before it runs.',
      anchors: { command: '.fix-command', run: 'dialog.ask button.primary' },
      notes: [
        { on: 'command', text: 'What will run in the repo folder. A fix can also be a skill of an agent.' },
        { on: 'run', text: 'Runs it, then checks the repo again.' },
      ],
    },
    {
      id: 'fixed',
      action: 'presses Run',
      trigger: 'dialog.ask button.primary',
      go: async ({ page, press, scene }) => {
        await press('dialog.ask button.primary');
        await page.keyboard.press('Escape');
        await scene('planned');
      },
      settle: 'main h2:has-text("Ready")',
      clip: true,
      caption: 'Every check passes. The repo is ready, and the score is 100.',
      anchors: { ready: 'main h2:has-text("Ready")', badge },
      notes: [
        { on: 'ready', text: 'The sentence of a healthy repo.' },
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
      settle: 'main h2:has-text("Ready")',
      clip: true,
      caption: 'Back to the checks.',
    },
  ],
};
