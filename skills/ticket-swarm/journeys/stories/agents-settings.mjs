// The story `Change the pipeline` of docs/STORIES.md, the part about settings: the lists and fields of a stage and of
// an agent, and the assistant that is asked from the agent. Nothing is saved.
// The shape of a step is in `idea-to-merge.mjs`.
import { inOrder } from '../in-order.mjs';

const stage = (id) => `.pipe-editor .stage[data-stage="${id}"]`;
const newAgent = 'button[title="Ask an agent for a new agent"]';
const coder = '[aria-label="Coder: open its settings"]';
const STAGE_LISTS = '#inspector select';
const AGENT_LISTS = '.ae select';

// Escape closes an open list; the Close button closes the panel, which covers the editor on a phone.
const close = async (page) => {
  await page.keyboard.press('Escape');
  const button = page.locator('#inspector button[aria-label="Close"]:visible').first();
  if ((await button.count()) > 0) {
    await button.click();
  }
  await page.keyboard.press('Escape');
};

// Each list of a panel takes its second choice, then the first again; nothing is saved.
const pickAll = async ({ page, tap }, lists) => {
  const count = await page.locator(lists).count();
  await inOrder(
    Array.from({ length: count }, (_, n) => n),
    async (n) => {
      await tap(`${lists} >> nth=${n}`);
      await page.locator(lists).nth(n).selectOption({ index: 1 });
    },
  );
};

const STAGE_GATES = { id: 'settings-gates', name: 'Settings of the gates stage', in: 'agents' };
const STAGE_REVIEW = { id: 'settings-review', name: 'Settings of the review stage', in: 'agents' };
const AGENT = { id: 'settings-agent', name: 'Settings of an agent', in: 'agents' };
const AGENT_PROMPT = { id: 'settings-prompt', name: 'Agent: prompt and Provider', in: 'agents' };

export default {
  id: 'agents-settings',
  order: 43,
  category: 'run',
  story: 'Change the settings of a stage and of an agent',
  about: 'The lists and fields of the settings of a stage and of an agent, and the assistant asked from an agent.',
  scene: 'tour',
  start: 'agents',
  steps: [
    {
      id: 'agents',
      action: 'The owner opens Agents',
      caption: 'Agents: the ladder, the pipeline of a round, and the agents.',
      anchors: { pipeline: '.pipe-editor', agent: newAgent },
      notes: [{ on: 'pipeline', text: 'Each stage of the round opens its settings.' }],
    },
    {
      id: 'gates',
      place: STAGE_GATES,
      action: 'clicks the gates stage and picks a choice in each of its lists',
      trigger: stage('gates'),
      go: async ({ page, tap, show }) => {
        await show(stage('gates'));
        await tap(stage('gates'));
        await page.waitForSelector(STAGE_LISTS, { state: 'attached' });
        await pickAll({ page, tap }, STAGE_LISTS);
      },
      clip: true,
      caption: 'The gates stage: the commands it runs, what a FAIL does, and which checks run again.',
      anchors: { inspector: '#inspector' },
      notes: [{ on: 'inspector', text: 'The choices change the draft only. The file is not written.' }],
    },
    {
      id: 'review',
      place: STAGE_REVIEW,
      action: 'clicks the review stage and picks a choice in each of its lists',
      trigger: stage('review'),
      go: async ({ page, tap, show }) => {
        await close(page);
        await show(stage('review'));
        await tap(stage('review'));
        await page.waitForSelector(STAGE_LISTS, { state: 'attached' });
        await pickAll({ page, tap }, STAGE_LISTS);
      },
      clip: true,
      caption: 'The review stage: its agent, model and effort, when to split a diff, and what a FAIL does.',
      anchors: { inspector: '#inspector' },
      notes: [{ on: 'inspector', text: 'The choices change the draft only. The file is not written.' }],
    },
    {
      id: 'agent',
      place: AGENT,
      action: 'opens the settings of the coder',
      trigger: coder,
      go: async ({ page, show, tap }) => {
        await close(page);
        await show(coder);
        await tap(coder);
      },
      clip: true,
      caption: 'An agent: where it runs, what it may touch, its context and its limits.',
      anchors: {},
      notes: [],
    },
    {
      id: 'agent-lists',
      place: AGENT,
      action: 'picks a choice in each list of the limits and types a number in each field',
      trigger: AGENT_LISTS,
      go: async ({ page, tap, type }) => {
        await tap('[role="tab"]:has-text("limits")');
        await pickAll({ page, tap }, AGENT_LISTS);
        const count = await page.locator('.ae-inp input').count();
        await inOrder(
          Array.from({ length: count }, (_, n) => n),
          (n) => type(`.ae-inp input >> nth=${n}`, '5'),
        );
        await type('label:has-text("Autocompact at") input', '200k');
      },
      clip: true,
      caption: 'The limits of an agent: its caps, what happens at a cap, and when it compacts.',
      anchors: {},
      notes: [],
    },
    {
      id: 'agent-provider',
      place: AGENT_PROMPT,
      action: 'opens the prompt of the agent and picks a Provider, a model and an effort',
      trigger: '[role="tab"]:has-text("prompt")',
      go: async ({ page, tap }) => {
        await tap('[role="tab"]:has-text("prompt")');
        await pickAll({ page, tap }, AGENT_LISTS);
      },
      clip: true,
      caption: 'The Provider of the agent: the one of the run, or another. The draft changes, not the file.',
      anchors: {},
      notes: [],
    },
    {
      id: 'agent-tools',
      place: { id: 'settings-tools', name: 'Agent: tools', in: 'agents' },
      action: 'opens Permissions and turns a tool off',
      trigger: '[role="tab"]:has-text("permissions")',
      go: async ({ tap }) => {
        await tap('[role="tab"]:has-text("permissions")');
        await tap('.ae-tool >> nth=0');
      },
      clip: true,
      caption: 'A tool turned off: the list of tools is now the agent own, and Use the default is offered.',
      anchors: { reset: 'button:has-text("Use the default")' },
      notes: [{ on: 'reset', text: 'Takes the list of tools back to the default of the runner.' }],
    },
    {
      id: 'agent-tools-default',
      place: { id: 'settings-tools', name: 'Agent: tools', in: 'agents' },
      action: 'presses Use the default',
      trigger: 'button:has-text("Use the default")',
      go: ({ tap }) => tap('button:has-text("Use the default") >> visible=true >> nth=0'),
      clip: true,
      caption: 'The tools of the agent are back to the default of the runner.',
      anchors: {},
      notes: [],
    },
    {
      id: 'agent-servers',
      place: { id: 'settings-servers', name: 'Agent: servers', in: 'agents' },
      action: 'adds a server in Context',
      trigger: '[role="tab"]:has-text("context")',
      go: async ({ tap, type }) => {
        await tap('[role="tab"]:has-text("context")');
        await type('.ae-add input', 'docs');
        await tap('button:has-text("Add server")');
      },
      clip: true,
      caption: 'A server added: the agent gets only the servers it lists, and Use the default is offered.',
      anchors: { reset: 'button:has-text("Use the default")' },
      notes: [],
    },
    {
      id: 'agent-servers-default',
      place: { id: 'settings-servers', name: 'Agent: servers', in: 'agents' },
      action: 'presses Use the default',
      trigger: 'button:has-text("Use the default")',
      go: ({ tap }) => tap('button:has-text("Use the default") >> visible=true >> nth=0'),
      clip: true,
      caption: 'The servers of the agent are back to the default: the ones of the run.',
      anchors: {},
      notes: [],
    },
    {
      id: 'agent-ask',
      place: AGENT,
      action: 'presses Ask an agent from the agent, and sends a request',
      trigger: 'button:has-text("Ask an agent…") >> visible=true >> nth=-1',
      go: async ({ page, tap, type }) => {
        await tap('button:has-text("Ask an agent…") >> visible=true >> nth=-1');
        await page.waitForSelector('main textarea');
        await type('main textarea', 'Make the coder stop at a lower budget.');
        await tap('button:has-text("Send")');
      },
      clip: true,
      caption: 'The assistant edits the agent: the stand-in answers, and no real agent runs.',
      anchors: { ask: 'main textarea', send: 'button:has-text("Send")' },
      notes: [],
    },
    {
      id: 'agent-duplicate',
      place: AGENT,
      action: 'leaves the assistant, presses Duplicate, and then Discard',
      trigger: 'button:has-text("Duplicate")',
      go: async ({ page, tap }) => {
        const duplicate = 'button:has-text("Duplicate")';
        // Leaving the assistant brings the editor of the agent back as it was.
        await tap('button:has-text("Discard") >> visible=true >> nth=-1');
        await page.locator(`#inspector ${duplicate}`).waitFor();
        await tap(duplicate);
        await tap('button:has-text("Discard") >> visible=true >> nth=-1');
        await page.locator(`#inspector ${duplicate}`).waitFor();
      },
      clip: true,
      caption: 'Duplicate opens the assistant with the agent as its start; Discard leaves with no change.',
      anchors: {},
      notes: [],
    },
    {
      id: 'plus',
      place: { id: 'add-here', name: 'Add a stage here', in: 'agents' },
      action: 'presses the plus between two stages, and picks Gates and Review',
      trigger: 'summary[aria-label="Add a stage here"]',
      go: async ({ page, tap }) => {
        await close(page);
        await tap('summary[aria-label="Add a stage here"] >> nth=0');
        await tap('.ins[open] button:has-text("Gates")');
        await close(page);
        await tap('summary[aria-label="Add a stage here"] >> nth=0');
        await tap('.ins[open] button:has-text("Review")');
      },
      clip: true,
      caption: 'The plus sign between two stages offers a gates stage and a review stage.',
      anchors: {},
      notes: [],
    },
    {
      id: 'new-agent',
      action: 'presses Ask an agent for a new agent',
      trigger: newAgent,
      go: async ({ page, show, tap }) => {
        await close(page);
        await show(newAgent);
        await tap(newAgent);
      },
      settle: 'button:has-text("Discard")',
      clip: true,
      caption: 'The assistant for a new agent: say what the agent is for.',
      anchors: { ask: 'main textarea' },
      notes: [],
    },
    {
      id: 'leave',
      action: 'leaves the assistant',
      trigger: 'button:has-text("Discard") >> visible=true >> nth=-1',
      go: ({ tap }) => tap('button:has-text("Discard") >> visible=true >> nth=-1'),
      clip: true,
      caption: 'Back at Agents with no change.',
      anchors: {},
      notes: [],
    },
  ],
};
