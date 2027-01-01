import { FEATURE } from '../demo.mjs';

const orb = `.orbit-orb[data-key="${FEATURE}"]`;
const win = '.orbit-win';
const box = `${win} textarea[aria-label="Message the orchestrator"]`;

export default {
  id: 'orbit',
  order: 33,
  category: 'answer',
  story: 'Talk to the agents from the orb',
  about:
    'The assistant orb carries the orchestrators of the repo around it, each with its crew. A question shows beside its orchestrator, and a click opens the chat in a window of its own.',
  scene: 'orbit',
  start: 'map',
  steps: [
    {
      id: 'ring',
      action: 'The orchestrator orbits the assistant',
      caption: 'The assistant orb, with the orchestrator of the feature around it and its agents around that.',
      anchors: { orb, crew: '.orbit-mini', pet: '.pet-orb', ask: '.orbit-peek[data-kind="ask"]' },
      notes: [
        { on: 'orb', text: 'One orb for each orchestrator. The amber dot says a question waits.' },
        { on: 'crew', text: 'Its agents, as small orbs. An amber ring means one is stuck or blocked.' },
        { on: 'ask', text: 'The question shows beside its orchestrator, with the answers.' },
      ],
    },
    {
      id: 'answer',
      action: 'picks an answer in the card',
      trigger: '.orbit-peek-answers button.primary',
      go: ({ tap }) => tap('.orbit-peek-answers button.primary'),
      settle: 'body:not(:has(.orbit-peek:not([hidden])))',
      clip: true,
      caption: 'One click answers. The card goes, and so does the dot.',
      anchors: { orb },
      notes: [{ on: 'orb', text: 'Nothing waits any more.' }],
    },
    {
      id: 'agent',
      action: 'clicks an agent of the crew',
      trigger: '.orbit-mini',
      go: async ({ page, tap }) => {
        await page.locator('.orbit-mini').first().focus();
        await tap('.orbit-mini', { moves: true });
      },
      settle: '.orbit-peek[data-kind="crew"]',
      clip: true,
      caption: 'An agent opens a read-only card: what it does, its ticket and its model.',
      anchors: { card: '.orbit-peek[data-kind="crew"]', message: '.orbit-peek-acts button' },
      notes: [{ on: 'message', text: 'To say something to it, write to its orchestrator.' }],
    },
    {
      id: 'window',
      action: 'clicks the orchestrator',
      trigger: orb,
      go: async ({ tap, page }) => {
        const covered = await page.evaluate((sel) => {
          const el = document.querySelector(sel);
          const r = el.getBoundingClientRect();
          const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
          return top !== el && !el.contains(top);
        }, orb);
        await tap(covered ? '.orbit-peek-acts button' : orb, { moves: !covered });
      },
      settle: `${win} .orch-feed`,
      clip: true,
      caption: 'The chat of the orchestrator opens beside its orb, with its agents in the header.',
      anchors: { window: win, crew: `${win} .orbit-crew`, log: `${win} .orch-log` },
      notes: [
        { on: 'crew', text: 'The agents that work for this feature.' },
        { on: 'log', text: 'What the orchestrator did and said, the newest last.' },
      ],
    },
    {
      id: 'write',
      action: 'writes to the orchestrator',
      trigger: box,
      go: async ({ tap, type }) => {
        await tap(box);
        await type(box, 'Hold ticket 15 until the colours land.');
        await tap(`${win} button[aria-label="Send"]`);
      },
      settle: `${win} .orch-log :text("Hold ticket 15")`,
      clip: true,
      caption: 'The message goes to the orchestrator, in the same window.',
      anchors: { log: `${win} .orch-log` },
      notes: [{ on: 'log', text: 'The window stays while the owner moves between the views.' }],
    },
  ],
};
