import { FEATURE } from '../demo.mjs';
import { inOrder } from '../in-order.mjs';
import { HEAD, card, menu } from '../marks.mjs';

const JOB_MS = 2000;
const pause = `${HEAD} details.menu:has(> summary[title="Pause"])`;
const settings = `${HEAD} details.menu:has(> summary[title="Run settings"])`;
const limits = '.ex[data-open="true"] .ex-limits.kit-float';
const limit = (name, end) => `${limits} [aria-label="${name} for #${FEATURE}: ${end}"]`;
const filesRow = `${settings} .kit-row:has-text("Test files per test run")`;
const PAUSE = { id: 'pause', name: 'Pause menu', in: 'feature' };
const LIMITS = { id: 'limits', name: 'Limits', in: 'feature' };
const SETTINGS = { id: 'slots', name: 'Run settings', in: 'feature' };
const orchestrator = `${settings} [data-act="orchestrator"]`;
const closeMenus = (page) =>
  page.evaluate(() => document.querySelectorAll('.ex-head details.menu[open]').forEach((el) => (el.open = false)));
const openSettings = async ({ page, tap }) => {
  if ((await page.locator(`${settings}[open]`).count()) === 0) {
    await tap(menu('Run settings'));
  }
};

const pressEach = ({ page, tap }, buttons) =>
  inOrder(buttons, async (button) => {
    await page.locator(`${button}:enabled`).waitFor({ timeout: 90_000 });
    await tap(button);
    await page.waitForTimeout(JOB_MS);
  });

export default {
  id: 'steer',
  order: 4,
  category: 'run',
  story: 'Steer a run',
  about: 'What the owner can change while the agents work: pause, the limits, the orchestrator and the Provider.',
  scene: 'running',
  start: `feature/${FEATURE}`,
  steps: [
    {
      id: 'run',
      action: 'The owner opens the feature that runs',
      caption: 'A live run: two tickets are built, and each has a coder and a tester.',
      anchors: { head: HEAD, node: card(13), state: `${HEAD} .ex-state` },
      notes: [
        { on: 'state', text: 'The dot beats while agents work, with how long the run is live.' },
        { on: 'node', text: 'The team of the ticket, and what it does right now.' },
      ],
    },
    {
      id: 'pause',
      place: PAUSE,
      action: 'opens the Pause menu',
      trigger: menu('Pause'),
      go: ({ tap }) => tap(menu('Pause')),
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
        await closeMenus(page);
      },
      clip: true,
      caption:
        'The press starts a job of the machine. The demo repo has a board file but no GitHub, so a job that reads GitHub ends with an error and one that only writes the repo runs.',
      anchors: { menu: menu('Pause') },
      notes: [{ on: 'menu', text: 'On a real run the feature turns grey and Resume takes the place of Pause.' }],
    },
    {
      id: 'drain',
      place: PAUSE,
      action: 'presses Finish, then stop',
      trigger: menu('Pause'),
      go: async ({ page, tap, press }) => {
        await tap(menu('Pause'));
        await press(`${pause} button:has-text("Finish, then stop")`);
        await closeMenus(page);
      },
      clip: true,
      caption: 'It lets the agents at work finish, then ends the run.',
      anchors: { menu: menu('Pause') },
      notes: [
        { on: 'menu', text: 'The press starts a job of the machine, which ends with an error on the demo repo.' },
      ],
    },
    {
      id: 'limits',
      place: LIMITS,
      action: 'moves the limits of the feature',
      trigger: limit('Agents', 'one more'),
      go: (hands) =>
        pressEach(hands, [limit('Agents', 'one more'), limit('Agents', 'one less'), limit('Test runs', 'one more')]),
      clip: true,
      caption:
        'How much of this feature works at the same time. Each press starts a job of the machine. On the demo repo the job ends with an error, so the old number comes back with the reason.',
      anchors: {
        agents: `${limits} .ex-limit:has-text("Agents")`,
        tests: `${limits} .ex-limit:has-text("Test runs")`,
      },
      notes: [
        { on: 'agents', text: 'The most agents at work at once in this feature. Fewer stops no agent.' },
        { on: 'tests', text: 'The most tickets that run their tests at once, so the machine keeps up.' },
      ],
    },
    {
      id: 'slots',
      place: SETTINGS,
      action: 'opens Run settings',
      trigger: menu('Run settings'),
      go: ({ tap }) => tap(menu('Run settings')),
      settle: `${settings} [aria-label="Test files per test run: one less"]`,
      clip: true,
      caption: 'The rest of the settings of the run, and who runs it.',
      anchors: {
        files: filesRow,
        provider: `${settings} button[data-provider="antigravity"]`,
        backup: `${settings} input[data-backup]`,
      },
      notes: [
        { on: 'files', text: 'How many test files one test run has at once.' },
        { on: 'provider', text: 'The Provider of this feature alone.' },
        { on: 'backup', text: 'Use the backup Provider when the first one is at its limit.' },
      ],
    },
    {
      id: 'tune',
      place: SETTINGS,
      action: 'moves the test files per test run',
      trigger: `${settings} [aria-label="Test files per test run: one less"]`,
      go: (hands) => pressEach(hands, [`${settings} [aria-label="Test files per test run: one less"]`]),
      clip: true,
      caption:
        'The number is for every test run of the repo. On the demo repo the job ends with an error, so the old number comes back.',
      anchors: { files: filesRow },
      notes: [{ on: 'files', text: 'Auto fits the number to the processors of this PC.' }],
    },
    {
      id: 'backup',
      place: SETTINGS,
      action: 'turns on the backup Provider, then picks another Provider',
      trigger: `${settings} input[data-backup]`,
      go: async (hands) => {
        const { page, tap } = hands;
        await openSettings(hands);
        await page.locator(`${settings} input[data-backup]:enabled`).waitFor({ timeout: 90_000 });
        await tap(`${settings} input[data-backup]`);
        await tap(`${settings} button[data-provider="antigravity"]`);
        await tap(`${settings} button[data-provider="claude"]`);
        await closeMenus(page);
      },
      clip: true,
      caption:
        'Each press starts a job of the machine. The demo repo has a board file but no GitHub, so a job that reads GitHub ends with an error and the choice stays as it was.',
      anchors: { menu: menu('Run settings') },
      notes: [
        { on: 'menu', text: 'On a real run, the feature moves to the backup Provider when the first is at its limit.' },
      ],
    },
    {
      id: 'orchestrator',
      action: 'opens Run settings, then the orchestrator',
      trigger: menu('Run settings'),
      lands: '.orbit-win',
      go: async (hands) => {
        await openSettings(hands);
        await hands.tap(orchestrator);
      },
      settle: '.orch-feed',
      clip: true,
      caption:
        'The orchestrator window beside its orb: the agent that runs the feature, what it did, and a chat with it.',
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
      id: 'provider',
      place: { id: 'provider-choice', name: 'Provider choice', in: 'shell' },
      action: 'clicks the Provider in the status bar',
      trigger: '#status-provider',
      go: async ({ tap }) => {
        await tap('.orbit-win .orbit-close');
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
