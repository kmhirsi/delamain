// The controls of a run, on the demo repo while two tickets are built (`../demo.mjs`, scene `running`): pause,
// the slots, the orchestrator and the Provider. Every control is shown and none is used: no run is steered.
// The shape of a step is in `idea-to-merge.mjs`.
import { FEATURE } from '../demo.mjs';

const lane = `.lane[data-n="${FEATURE}"]`;
const pause = '.feature-head details.menu';

export default {
  id: 'steer',
  order: 4,
  category: 'run',
  story: 'Steer a run',
  about: 'What the owner can change while the agents work: pause, the slots, the orchestrator and the Provider.',
  scene: 'running',
  start: `feature/${FEATURE}`,
  steps: [
    {
      id: 'run',
      action: 'The owner opens the feature that runs',
      caption: 'A live run: two tickets are built, and each has a coder and a tester.',
      anchors: { head: '.feature-head', node: '.feature :is(.node, .mini)[data-n="13"]', hive: '.hive' },
      notes: [
        { on: 'head', text: 'How long the run is live, its Provider, its branch, and what it cost so far.' },
        { on: 'node', text: 'The step of the ticket, and what each agent does right now.' },
        { on: 'hive', text: 'The hive bar: the limits of the run, then one cell per agent.' },
      ],
    },
    {
      id: 'pause',
      place: { id: 'pause', name: 'Pause menu', in: 'feature' },
      action: 'opens the Pause menu',
      trigger: `${pause} summary`,
      go: ({ tap }) => tap(`${pause} summary`),
      settle: `${pause}[open]`,
      clip: true,
      caption: 'Pause: stop at once, or let the agents at work finish first.',
      anchors: { now: `${pause} button:has-text("Pause now")`, drain: `${pause} button:has-text("Drain")` },
      notes: [
        { on: 'now', text: 'Stops every agent now. Resume starts the rounds again.' },
        { on: 'drain', text: 'Starts no new ticket, and lets the rounds that run end.' },
      ],
    },
    {
      id: 'slots',
      place: { id: 'slots', name: 'Hive: slots and gates', in: 'feature' },
      action: 'looks at the limits of the run',
      go: ({ tap }) => tap(`${pause} summary`),
      clip: true,
      caption: 'The limits: how many tickets run at once, and how heavy the gates may be.',
      anchors: { slots: '.hive .slots', gates: '.hive .gates', bar: '.hive' },
      notes: [
        { on: 'slots', text: 'The slots: one ticket per slot. More slots, more tickets at the same time.' },
        { on: 'gates', text: 'How many tickets may run their gates at once, so the machine keeps up.' },
        { on: 'bar', text: 'Then the test files per gate, and each agent with its tool call.' },
      ],
    },
    {
      id: 'tune',
      action: 'moves the slots and the gates',
      trigger: '.hive [aria-label="One slot more"]',
      go: async ({ tap }) => {
        const press = (label) => tap(`.hive [aria-label="${label}"]`);
        await press('One slot more');
        await press('One slot less');
        await press('One gate more');
        await press('One gate less');
        await press('One file more per gate');
        await press('One file less per gate');
      },
      clip: true,
      caption: 'Each limit moves one step at a time, and the run follows at once.',
      anchors: { slots: '.hive .slots', gates: '.hive .gates' },
      notes: [{ on: 'slots', text: 'The plus and the minus change the limit of the run, not the repo settings.' }],
    },
    {
      id: 'orchestrator',
      action: 'opens the Orchestrator',
      trigger: '.orch-button',
      lands: '.orch',
      go: ({ tap }) => tap('.orch-button'),
      settle: '.orch-feed',
      clip: true,
      caption: 'The orchestrator panel: the agent that runs the feature, what it did, and a chat with it.',
      anchors: { status: '.orch-status', settings: '.orch-settings', log: '.orch-log', dock: '.orch-dock' },
      notes: [
        { on: 'status', text: 'Whether an orchestrator session is live for this feature.' },
        { on: 'settings', text: 'Auto merge, the demonstrator and the optimizer of this feature.' },
        { on: 'log', text: 'What the orchestrator did and said, the newest last.' },
        { on: 'dock', text: 'Write to the orchestrator: a question, or a change of plan.' },
      ],
    },
    {
      id: 'settings',
      place: { id: 'orch-settings', name: 'Orchestrator settings', in: 'orchestrator' },
      action: 'opens its Settings',
      trigger: '.orch-settings summary',
      go: ({ tap }) => tap('.orch-settings summary'),
      settle: '.orch-settings[open]',
      clip: true,
      caption: 'How far the feature may go alone.',
      anchors: { switches: '.orch-switches' },
      notes: [
        {
          on: 'switches',
          text: 'Auto merge merges the pull request with no person. The demonstrator records a proof of the feature. The optimizer splits a ticket that costs too much.',
        },
      ],
    },
    {
      id: 'switches',
      action: 'turns Auto merge, the Demonstrator and the Optimizer',
      trigger: '.orch-switches [aria-label="Auto merge"]',
      go: async ({ tap }) => {
        await tap('.orch-switches [aria-label="Auto merge"]');
        await tap('.orch-switches [aria-label="Demonstrator"]');
        await tap('.orch-switches [aria-label="Optimizer"]');
      },
      clip: true,
      caption: 'The three switches of the feature, turned on the demo repo.',
      anchors: { switches: '.orch-switches' },
      notes: [{ on: 'switches', text: 'Each change is saved at once, and the feed reads it back.' }],
    },
    {
      id: 'provider',
      place: { id: 'provider-choice', name: 'Provider choice', in: 'shell' },
      action: 'clicks the Provider in the status bar',
      trigger: '#status-provider',
      go: async ({ tap }) => {
        await tap('.orch [data-act="close"]');
        await tap('#status-provider');
        await tap('summary:has-text("Change the default Provider")');
      },
      settle: '#provider-choice',
      clip: true,
      caption: 'The Provider: which agent CLI runs the agents, and how much of its plan is used.',
      anchors: { choice: '#provider-choice', badge: '#status-provider' },
      notes: [
        { on: 'choice', text: 'The default Provider of the repo, and the model behind each step of the ladder.' },
        { on: 'badge', text: 'The Provider and its mode. With a plan, the share that is used shows beside it.' },
      ],
    },
    {
      id: 'lane',
      action: 'goes back to the Map',
      go: async ({ page, open }) => {
        await page.keyboard.press('Escape');
        await open('map');
      },
      settle: lane,
      clip: true,
      caption: 'The same run on the Map: the lane holds its slots and its Provider.',
      anchors: {
        provider: `${lane} button[data-provider="antigravity"]`,
        backup: `${lane} input[data-backup]`,
        live: '.map-head [data-filter="live"]',
      },
      notes: [
        { on: 'provider', text: 'The Provider of this feature alone.' },
        { on: 'backup', text: 'Use the backup Provider when the first one is at its limit.' },
        { on: 'live', text: 'The filter that keeps only the features that run.' },
      ],
    },
    {
      id: 'command',
      action: 'types "pause" in the command box',
      trigger: '#command',
      go: async ({ tap, type }) => {
        await tap('#command');
        await type('dialog[open] input', 'pause');
      },
      settle: '[data-id^="pause:"]',
      clip: true,
      caption: 'The same commands from the keyboard.',
      anchors: { pause: '[data-id^="pause:"]' },
      notes: [{ on: 'pause', text: 'Enter pauses the run. A paused run shows Resume here.' }],
    },
  ],
};
