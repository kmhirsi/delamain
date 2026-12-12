// The story `Check whether the repo is ready for agents` of docs/STORIES.md, on the demo repo with a blocking
// check that fails (`../demo.mjs`, scene `unhealthy`). The fix is shown and not run.
// The shape of a step is in `idea-to-merge.mjs`.
import { FEATURE } from '../demo.mjs';

const lane = `.lane[data-n="${FEATURE}"]`;
const badge = 'nav.activity a[href="#health"]';

export default {
  id: 'health',
  order: 10,
  category: 'repo',
  story: 'Check whether the repo is ready for agents',
  about: 'A blocking check fails: the owner sees it on the Map, reads it in Health, and fixes it.',
  scene: 'unhealthy',
  start: 'map',
  steps: [
    {
      id: 'badge',
      action: 'The owner opens the app',
      caption: 'The score of the repo is on every view, and it is not 100.',
      anchors: { badge, lane },
      notes: [
        { on: 'badge', text: 'The health score. Red means a blocking check fails.' },
        { on: 'lane', text: 'A feature that is ready to delegate.' },
      ],
    },
    {
      id: 'delegate',
      action: 'presses Delegate anyway',
      trigger: `${lane} button.primary`,
      lands: 'dialog.delegate',
      go: ({ tap }) => tap(`${lane} button.primary`),
      settle: 'dialog.delegate[open]',
      clip: true,
      caption: 'The Delegate dialog names the check that fails, and asks before it goes on.',
      anchors: {
        health: '.delegate-health',
        model: 'dialog.delegate select',
        provider: 'dialog.delegate .provider-pick',
        switches: 'dialog.delegate .delegate-switch',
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
  ],
};
