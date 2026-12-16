// The controls of a run, on the demo repo while two tickets are built (`../demo.mjs`, scene `running`): pause,
// the slots, the orchestrator and the Provider. Every control is shown and none is used: no run is steered.
// The shape of a step is in `idea-to-merge.mjs`.
import { FEATURE } from '../demo.mjs';
import { inOrder } from '../in-order.mjs';

const lane = `.lane[data-n="${FEATURE}"]`;
// The Map while a feature runs: its lane has the hive bar, which the first shot of the Map (no run) has not.
const MAP_RUN = { id: 'map-run', name: 'A lane with a run', in: 'map' };
const pause = '.feature-head details.menu';
const PAUSE = { id: 'pause', name: 'Pause menu', in: 'feature' };
/** Closes the Pause menu, whatever its state. */
const closeMenu = (page) =>
  page.evaluate(() => document.querySelector('.feature-head details.menu')?.removeAttribute('open'));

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
      place: PAUSE,
      action: 'opens the Pause menu',
      trigger: `${pause} summary`,
      go: ({ tap }) => tap(`${pause} summary`),
      settle: `${pause}[open]`,
      clip: true,
      caption: 'Pause: stop at once, or let the agents at work finish first.',
      anchors: { now: `${pause} button:has-text("Pause now")`, drain: `${pause} button:has-text("Finish, then stop")` },
      notes: [
        { on: 'now', text: 'Stops every agent now. Resume starts the rounds again.' },
        { on: 'drain', text: 'Starts no new ticket, and lets the rounds that run end.' },
      ],
    },
    {
      id: 'pause-now',
      place: PAUSE,
      action: 'presses Pause now',
      trigger: `${pause} button:has-text("Pause now")`,
      go: async ({ page, press }) => {
        await press(`${pause} button:has-text("Pause now")`);
        await closeMenu(page);
      },
      clip: true,
      caption:
        'The press starts a job of the machine. The demo repo has a board file but no GitHub, so a job that reads GitHub ends with an error and one that only writes the repo runs.',
      anchors: { menu: `${pause} summary` },
      notes: [{ on: 'menu', text: 'On a real run the lane turns grey and Resume takes the place of Pause.' }],
    },
    {
      id: 'drain',
      place: PAUSE,
      action: 'presses Drain',
      trigger: `${pause} summary`,
      go: async ({ page, tap, press }) => {
        await tap(`${pause} summary`);
        await press(`${pause} button:has-text("Finish, then stop")`);
        await closeMenu(page);
      },
      clip: true,
      caption: 'Drain lets the agents at work finish, then ends the run.',
      anchors: { menu: `${pause} summary` },
      notes: [
        { on: 'menu', text: 'The press starts a job of the machine, which ends with an error on the demo repo.' },
      ],
    },
    {
      id: 'slots',
      place: { id: 'slots', name: 'Hive: slots and gates', in: 'feature' },
      action: 'looks at the limits of the run',
      go: ({ page }) => closeMenu(page),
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
      go: async ({ page, tap }) => {
        const labels = [
          'One slot more',
          'One slot less',
          'One gate more',
          'One gate less',
          'One file more per gate',
          'Files per gate: the default',
          'One file more per gate',
          'One file less per gate',
        ];
        await inOrder(labels, async (label) => {
          // Each press starts a job of the machine; the next press of the same stepper waits for it.
          await page.locator(`.hive [aria-label="${label}"]:enabled`).waitFor({ timeout: 90_000 });
          await tap(`.hive [aria-label="${label}"]`);
        });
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
      place: { id: 'orch-settings', name: 'Orchestrator settings', in: 'orchestrator' },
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
      id: 'chat',
      place: { id: 'orch-chat', name: 'Orchestrator chat', in: 'orchestrator' },
      action: 'opens the Chat of the orchestrator',
      trigger: '.orch button:has-text("Chat")',
      go: ({ tap }) => tap('.orch button:has-text("Chat")'),
      settle: '.chat button:has-text("Show orchestrator chats")',
      clip: true,
      caption: 'The chat of the orchestrator: pick a chat, start one, or write to it.',
      anchors: { chat: '.chat', start: '.chat button:has-text("Start orchestrator")' },
      notes: [
        { on: 'start', text: 'Starts an orchestrator on a model of the owner. The stand-in agent runs it here.' },
      ],
    },
    {
      id: 'chat-start',
      place: { id: 'orch-chat', name: 'Orchestrator chat', in: 'orchestrator' },
      action: 'shows the chats, picks a mode and a model, and starts an orchestrator',
      trigger: '.chat button:has-text("Show orchestrator chats")',
      go: async ({ page, tap }) => {
        await tap('.chat button:has-text("Show orchestrator chats")');
        const pick = async (select) => {
          await tap(select);
          await page.locator(select).first().selectOption({ index: 1 });
        };
        await pick('.chat select[aria-label="Permission mode"]');
        await pick('.chat select[aria-label="Model"]');
        await tap('.chat button:has-text("Start orchestrator")');
      },
      clip: true,
      caption: 'The orchestrator starts on the stand-in agent: it answers at once, and no real agent runs.',
      anchors: { chat: '.chat' },
      notes: [],
    },
    {
      id: 'provider',
      place: { id: 'provider-choice', name: 'Provider choice', in: 'shell' },
      action: 'clicks the Provider in the status bar',
      trigger: '#status-provider',
      go: async ({ tap }) => {
        await tap('.chat button:has-text("Close")');
        await tap('#status-provider');
        await tap('#usage-panel [data-provider="claude"]');
        await tap('summary:has-text("Change the default Provider")');
        await tap('#provider-choice [data-provider="antigravity"]');
        await tap('#status-provider');
        await tap('#provider-choice [data-provider="claude"]');
        await tap('#status-provider');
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
      place: MAP_RUN,
      action: 'goes back to the Map',
      go: async ({ page, open }) => {
        // The story goes by the address, which no click dismisses: close the menu as a click elsewhere would.
        await page.evaluate(() => document.getElementById('provider-menu')?.hidePopover?.());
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
      id: 'map-tune',
      place: MAP_RUN,
      action: 'moves the slots and the gates from the Map',
      trigger: `${lane} .hive [aria-label="One slot more"]`,
      go: async ({ page, tap }) => {
        const labels = [
          'One gate more',
          'One gate less',
          'One file more per gate',
          'Files per gate: the default',
          'One file more per gate',
          'One file less per gate',
          'One slot less',
          'One slot more',
        ];
        await inOrder(labels, async (label) => {
          // Each press starts a job of the machine; the next press of the same stepper waits for it.
          await page.locator(`${lane} .hive [aria-label="${label}"]:enabled`).waitFor({ timeout: 90_000 });
          await tap(`${lane} .hive [aria-label="${label}"]`);
        });
      },
      clip: true,
      caption: 'The hive bar of the Map moves the same limits as the one of the feature.',
      anchors: { hive: `${lane} .hive` },
      notes: [{ on: 'hive', text: 'The same limits of the run, from the Map.' }],
    },
    {
      id: 'map-backup',
      place: MAP_RUN,
      action: 'turns on the backup Provider of the lane',
      trigger: `${lane} input[data-backup]`,
      go: async ({ page, tap }) => {
        // The presses above started jobs; the switch waits for them.
        await page.locator(`${lane} input[data-backup]:enabled`).waitFor({ timeout: 90_000 });
        await tap(`${lane} input[data-backup]`);
      },
      clip: true,
      caption:
        'The switch starts a job of the machine. The demo repo has a board file but no GitHub, so a job that reads GitHub ends with an error and the switch stays as it was.',
      anchors: { backup: `${lane} input[data-backup]` },
      notes: [
        {
          on: 'backup',
          text: 'On a real run, the feature moves to the backup Provider when the first is at its limit.',
        },
      ],
    },
    {
      id: 'map-provider',
      action: 'picks the Provider of the repo from the status bar',
      trigger: '#status-provider',
      go: async ({ page, tap }) => {
        // The first press of a step still belongs to the place before it; the next ones belong to the Map.
        await tap(`${lane} button[data-provider="antigravity"]`);
        await tap(`${lane} button[data-provider="claude"]`);
        await tap('#status-provider');
        await tap('#provider-choice [data-provider="antigravity"]');
        await tap('#status-provider');
        await tap('#provider-choice [data-provider="claude"]');
        await page.evaluate(() => document.getElementById('provider-menu')?.hidePopover?.());
        await page.keyboard.press('Escape');
      },
      clip: true,
      caption: 'The status bar holds the default Provider of every feature, on every view.',
      anchors: { badge: '#status-provider' },
      notes: [{ on: 'badge', text: 'The default Provider, and the plan usage of the day.' }],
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
