import { AGENT_BOX, MORE, TEAM, agent, closeBox, editTeam, leaveTeam, sheet, stage } from '../marks.mjs';

const newUnit = 'button[title="Ask an agent for a new unit"]';
const pickLists = async ({ page, tap }) => {
  const lists = page.locator('.ae select');
  const count = await lists.count();
  const one = async (n) => {
    await tap(`.ae select >> nth=${n}`);
    await lists.nth(n).selectOption({ index: 1 });
  };
  await Array.from({ length: count }).reduce((chain, _, n) => chain.then(() => one(n)), Promise.resolve());
};
const NEW_UNIT = { id: 'new-unit', name: 'New unit', in: 'agents' };
const newAgent = 'button[title="Ask an agent for a new agent"]';

export default {
  id: 'pipeline',
  order: 8,
  category: 'run',
  story: 'Change the pipeline',
  about: 'Who works in a round and in what order: the ladder, the stages, the units and the agents.',
  scene: 'tour',
  start: 'agents',
  steps: [
    {
      id: 'agents',
      action: 'The owner opens Agents',
      caption: 'Agents: the team of a round, drawn as the tickets run it.',
      anchors: {
        team: TEAM,
        unit: '.pipe-picker',
        ladder: '.ag-mini',
        call: '.ag-call',
        edit: '[data-act="edit-team"]',
        agent: newAgent,
      },
      notes: [
        {
          on: 'team',
          text: 'A round: build, merge, gates, review, land. The lines that go back are what a failed round does.',
        },
        { on: 'unit', text: 'The units of the repo: another team for one kind of ticket.' },
        { on: 'ladder', text: 'A ticket starts on its planned tier, and climbs one step when a round fails.' },
        { on: 'call', text: 'The agents that work when something calls for them.' },
        { on: 'edit', text: 'Changes the team: who works, in what order, and what a failure does.' },
        { on: 'agent', text: 'Ask an agent to draft a new agent.' },
      ],
    },
    {
      id: 'ladder',
      place: { id: 'ladder', name: 'The ladder', in: 'agents' },
      action: 'clicks the small ladder',
      trigger: '.ag-mini',
      go: ({ tap }) => tap('.ag-mini'),
      settle: '.ladder-card',
      clip: true,
      caption: 'Nine steps. Each shows how many tickets started there, landed there, and at what cost.',
      anchors: { ladder: '.ladder-card', provider: '[data-item="provider-antigravity"]' },
      notes: [{ on: 'provider', text: 'The ladder of each Provider.' }],
    },
    {
      id: 'stage',
      action: 'closes it, presses Edit team and clicks the reviewer',
      trigger: stage('review'),
      go: async (hands) => {
        await hands.page.keyboard.press('Escape');
        await editTeam(hands);
        await hands.tap(stage('review'));
      },
      settle: 'text=Review stage',
      clip: true,
      caption: 'The settings of a stage: its agents, and what a FAIL does.',
      anchors: {
        stage: stage('review'),
        role: 'text=Agent definition',
        fail: 'text=A failed review is',
        add: 'button:has-text("Add agent")',
        move: 'button:has-text("Move earlier")',
        remove: 'button:has-text("Remove stage")',
      },
      notes: [
        { on: 'stage', text: 'The stage that is open.' },
        { on: 'role', text: 'The agent of the stage: its definition, and a model and effort, or those of the ladder.' },
        { on: 'fail', text: 'Hard: the ticket climbs one step. Soft: the output goes back, and two in a row climb.' },
        { on: 'add', text: 'A second reviewer, such as one for the UI.' },
        { on: 'move', text: 'Where the stage sits in the round.' },
        { on: 'remove', text: 'Takes the stage out of the draft.' },
      ],
    },
    {
      id: 'choices',
      action: 'picks another choice in each list of the stage',
      trigger: `${AGENT_BOX} select`,
      go: async ({ page, tap }) => {
        const pick = async (n) => {
          await tap(`${AGENT_BOX} select >> nth=${n}`);
          await page.locator(`${AGENT_BOX} select`).nth(n).selectOption({ index: 1 });
        };
        await pick(0);
        await pick(1);
        await pick(2);
        await pick(3);
        await pick(4);
      },
      clip: true,
      caption: 'The lists of a stage: the agent, its model and effort, and what a FAIL does. The file is not written.',
      anchors: { flow: '.pipe-flow', file: '.pipe-file' },
      notes: [{ on: 'file', text: 'Each choice is a change of the draft; Save writes the file.' }],
    },
    {
      id: 'edit-stage',
      place: { id: 'stage-draft', name: 'A stage in the draft', in: 'agents' },
      action: 'moves the stage earlier and later, and adds a second agent',
      trigger: 'button:has-text("Move earlier")',
      go: async ({ tap }) => {
        await tap('button:has-text("Move earlier")');
        await tap('button:has-text("Move later")');
        await tap('button:has-text("Add agent")');
      },
      clip: true,
      caption: 'The stage in the draft: a place in the round, and one more agent.',
      anchors: { flow: '.pipe-flow', file: '.pipe-file' },
      notes: [{ on: 'file', text: 'The file changes only on Save.' }],
    },
    {
      id: 'remove-agent',
      place: { id: 'agent-removed', name: 'An agent taken out', in: 'agents' },
      action: 'presses Remove agent',
      trigger: 'button:has-text("Remove agent")',
      go: ({ tap }) => tap('button:has-text("Remove agent")'),
      clip: true,
      caption: 'The second agent is out of the stage again.',
      anchors: {},
      notes: [],
    },
    {
      id: 'remove-stage',
      place: { id: 'stage-removed', name: 'A stage taken out', in: 'agents' },
      action: 'presses Remove stage',
      trigger: 'button:has-text("Remove stage")',
      go: ({ tap }) => tap('button:has-text("Remove stage")'),
      clip: true,
      caption: 'The stage is out of the draft.',
      anchors: { flow: '.pipe-flow' },
      notes: [{ on: 'flow', text: 'The rest of the round closes over it.' }],
    },
    {
      id: 'add',
      place: { id: 'add-stage', name: 'Add a stage', in: 'agents' },
      action: 'presses the plus between two stages, and picks Gates',
      trigger: '.st-open',
      go: async (hands) => {
        await closeBox(hands);
        await hands.tap('.st-open');
        await hands.tap('.ag-add button:has-text("Gates")');
      },
      clip: true,
      caption: 'A draft of the team with one more stage. The file changes only on Save.',
      anchors: { flow: '.pipe-flow', file: '.pipe-file' },
      notes: [
        { on: 'flow', text: 'The new stage is in the team. Each line between two stages has a plus.' },
        { on: 'file', text: 'The state of the pipeline file: the default, saved, or a draft with changes.' },
      ],
    },
    {
      id: 'add-review',
      place: { id: 'add-review', name: 'Add a review stage', in: 'agents' },
      action: 'presses the last plus, and picks Review',
      trigger: '.st-open',
      go: async (hands) => {
        await closeBox(hands);
        await hands.tap('.st-open >> nth=-1');
        await hands.tap('.ag-add button:has-text("Review")');
      },
      clip: true,
      caption: 'A review stage in the draft.',
      anchors: {},
      notes: [],
    },
    {
      id: 'unit',
      place: { id: 'unit', name: 'Unit picker', in: 'agents' },
      action: 'picks the unit no-tests',
      trigger: '[data-item="unit-no-tests"]',
      go: async (hands) => {
        await closeBox(hands);
        await hands.tap('[data-item="unit-no-tests"]');
      },
      clip: true,
      caption: 'A unit: another pipeline for one kind of ticket. This one has no tester.',
      anchors: { picker: '.pipe-picker', flow: '.pipe-flow' },
      notes: [
        { on: 'picker', text: 'The units of the repo. A ticket names its unit, or runs on the default.' },
        { on: 'flow', text: 'The stages of this unit.' },
      ],
    },
    {
      id: 'restore',
      place: { id: 'unit-restored', name: 'A stage brought back to a unit', in: 'agents' },
      action: 'presses Restore tester',
      trigger: 'button:has-text("Restore tester")',
      go: ({ tap }) => tap('button:has-text("Restore tester")'),
      clip: true,
      caption:
        'The changes of the unit against the default. The unit takes the tester back: in the draft, not in the file.',
      anchors: {},
      notes: [],
    },
    {
      id: 'unit-settings',
      place: { id: 'unit-settings', name: 'Settings of a unit', in: 'agents' },
      action: 'presses Unit settings',
      trigger: 'button:has-text("Unit settings")',
      go: ({ tap }) => tap('button:has-text("Unit settings")'),
      clip: true,
      caption: 'What a unit is for, and when a ticket takes it.',
      anchors: {},
      notes: [],
    },
    {
      id: 'unit-default',
      place: { id: 'unit', name: 'Unit picker', in: 'agents' },
      action: 'goes back to the Default unit',
      trigger: '[data-item="unit-"]',
      go: async (hands) => {
        await closeBox(hands);
        await hands.tap('[data-item="unit-"]');
      },
      clip: true,
      caption: 'Default is the pipeline as written, with no unit.',
      anchors: { picker: '.pipe-picker' },
      notes: [],
    },
    {
      id: 'tables',
      place: { id: 'agent-tables', name: 'Agents and units', in: 'agents' },
      action: 'opens All agents',
      trigger: '.ag-call button[aria-label="All agents"]',
      go: ({ tap }) => tap('.ag-call button[aria-label="All agents"]'),
      settle: '.ag-sheet:not([hidden])',
      clip: true,
      caption: 'Every agent, with what it may touch and its numbers.',
      anchors: { agents: '.ag-sheet', units: '[data-item="sheet-units"]' },
      notes: [
        {
          on: 'agents',
          text: 'The agents: where each runs, its access, its context and its numbers. A row opens the agent.',
        },
        { on: 'units', text: 'The units, in the same place.' },
      ],
    },
    {
      id: 'units-card',
      place: { id: 'agent-tables', name: 'Agents and units', in: 'agents' },
      action: 'opens the units and presses one, then the default',
      trigger: '[data-item="sheet-units"]',
      go: async ({ tap }) => {
        await tap('[data-item="sheet-units"]');
        await tap('[data-unit="no-tests"]');
        await tap(MORE);
        await tap(sheet('units'));
        await tap('[data-unit="default"]');
      },
      clip: true,
      caption: 'A unit of the table shows its team; the default row goes back.',
      anchors: { team: TEAM },
      notes: [],
    },
    {
      id: 'agent',
      place: { id: 'agent-settings', name: 'Settings of an agent', in: 'agents' },
      action: 'leaves Edit team and clicks the coder',
      trigger: agent('coder'),
      go: async (hands) => {
        await leaveTeam(hands);
        await hands.tap(agent('coder'));
        await pickLists(hands);
      },
      clip: true,
      caption: 'An agent: where it runs, what it may touch, its context and its limits.',
      anchors: {},
      notes: [],
    },
    {
      id: 'agent-permissions',
      place: { id: 'agent-permissions', name: 'Agent: permissions', in: 'agents' },
      action: 'opens Permissions and adds a rule',
      trigger: '[role="tab"]:has-text("permissions")',
      go: async ({ page, tap, type }) => {
        await tap('[role="tab"]:has-text("permissions")');
        await pickLists({ page, tap });
        await type('.ae-add input', 'Bash(npm test)');
        await tap('button:has-text("Add rule")');
      },
      clip: true,
      caption: 'The tools an agent may use, and the rules that allow or deny a call.',
      anchors: {},
      notes: [],
    },
    {
      id: 'agent-context',
      place: { id: 'agent-context', name: 'Agent: context', in: 'agents' },
      action: 'opens Context and adds a server',
      trigger: '[role="tab"]:has-text("context")',
      go: async ({ tap, type }) => {
        await tap('[role="tab"]:has-text("context")');
        await type('.ae-add input', 'docs');
        await tap('button:has-text("Add server")');
      },
      clip: true,
      caption: 'What an agent reads before it starts: files and servers.',
      anchors: {},
      notes: [],
    },
    {
      id: 'agent-prompt',
      place: { id: 'agent-prompt', name: 'Agent: prompt preview', in: 'agents' },
      action: 'opens the prompt and its Preview',
      trigger: '[role="tab"]:has-text("prompt")',
      go: async ({ tap }) => {
        await tap('[role="tab"]:has-text("prompt")');
        await tap('button:has-text("Preview")');
      },
      clip: true,
      caption: 'The prompt of the agent as it reads, in the file.',
      anchors: {},
      notes: [],
    },
    {
      id: 'agent-discard',
      place: { id: 'agent-discard', name: 'Agent: draft discarded', in: 'agents' },
      action: 'presses Discard',
      trigger: 'button:has-text("Discard") >> visible=true >> nth=-1',
      go: ({ tap }) => tap('button:has-text("Discard") >> visible=true >> nth=-1'),
      clip: true,
      caption: 'The edits of the agent are gone; the file did not change.',
      anchors: {},
      notes: [],
    },
    {
      id: 'agent-close',
      action: 'closes the agent',
      trigger: '.ae-head button[aria-label="Close"]',
      go: ({ tap }) => tap('.ae-head button[aria-label="Close"]'),
      clip: true,
      caption: 'The team again.',
      anchors: { team: TEAM },
      notes: [],
    },
    {
      id: 'new-unit',
      place: NEW_UNIT,
      action: 'opens More and presses New unit',
      trigger: MORE,
      go: async ({ tap }) => {
        await tap(MORE);
        await tap(newUnit);
      },
      settle: 'button:has-text("Discard")',
      clip: true,
      caption: 'The assistant: say what the unit is for, and it writes a draft.',
      anchors: {
        ask: 'main textarea',
        send: '.ac-talk button[aria-label="Send"]',
        keep: 'button:has-text("Keep")',
        discard: 'button:has-text("Discard")',
      },
      notes: [
        { on: 'ask', text: 'What the unit is for, in words. Each answer is a new draft on the right.' },
        { on: 'send', text: 'A turn of the agent. The cost of the turns shows under the box.' },
        { on: 'keep', text: 'Writes the draft to the repo. Nothing is written before.' },
        { on: 'discard', text: 'Leaves with no change.' },
      ],
    },
    {
      id: 'ask-unit',
      place: NEW_UNIT,
      action: 'asks the assistant for a unit and presses Send',
      trigger: 'main textarea',
      go: async ({ tap, type }) => {
        await type('main textarea', 'A unit for the tickets that change only the docs: no tester.');
        await tap('.ac-talk button[aria-label="Send"]');
      },
      clip: true,
      caption: 'A turn of the assistant. The stand-in agent answers, and no real agent runs.',
      anchors: { ask: 'main textarea', send: '.ac-talk button[aria-label="Send"]' },
      notes: [],
    },
    {
      id: 'new-agent',
      place: { id: 'new-agent', name: 'New agent', in: 'agents' },
      action: 'leaves, and presses New agent',
      trigger: newAgent,
      go: async ({ page, tap }) => {
        await tap('button:has-text("Discard") >> visible=true >> nth=-1');
        await page.keyboard.press('Escape');
        await tap(newAgent);
      },
      settle: 'button:has-text("Discard")',
      clip: true,
      caption: 'The assistant for an agent: say what the agent is for, and it writes a draft.',
      anchors: { ask: 'main textarea', send: '.ac-talk button[aria-label="Send"]' },
      notes: [],
    },
    {
      id: 'ask-agent',
      place: { id: 'new-agent', name: 'New agent', in: 'agents' },
      action: 'asks the assistant for an agent and presses Send',
      trigger: 'main textarea',
      go: async ({ tap, type }) => {
        await type('main textarea', 'An agent that reads a ticket and lists the files it will touch.');
        await tap('.ac-talk button[aria-label="Send"]');
      },
      clip: true,
      caption: 'A turn of the assistant for an agent: the stand-in answers.',
      anchors: {},
      notes: [],
    },
    {
      id: 'unit-form',
      place: { id: 'unit-form', name: 'The form of a new unit', in: 'agents' },
      action: 'leaves, and presses the plus of the unit picker',
      trigger: '[aria-label="Add a unit"]',
      go: async ({ page, tap }) => {
        await tap('button:has-text("Discard") >> visible=true >> nth=-1');
        await page.keyboard.press('Escape');
        await tap('[aria-label="Add a unit"]');
      },
      settle: 'input[name="name"]',
      clip: true,
      caption: 'The form of a new unit: its name, what it is for and when a ticket takes it.',
      anchors: {},
      notes: [],
    },
    {
      id: 'add-unit',
      place: { id: 'unit-form', name: 'The form of a new unit', in: 'agents' },
      action: 'writes the name of a new unit and presses Add unit',
      trigger: 'button:has-text("Add unit")',
      go: async ({ tap, type }) => {
        await type('input[name="name"]', 'docs-only');
        await tap('button:has-text("Add unit")');
      },
      clip: true,
      caption: 'A new unit: it starts as the default pipeline, under its own name.',
      anchors: {},
      notes: [],
    },
    {
      id: 'save-open',
      place: { id: 'save-dialog', name: 'The dialog to save the pipeline', in: 'agents' },
      action: 'presses Save',
      trigger: '.pipe-save',
      go: async (hands) => {
        await closeBox(hands);
        await hands.tap('.pipe-save');
      },
      settle: 'dialog[open] button:has-text("Save file")',
      clip: true,
      caption: 'The dialog shows what the file will change.',
      anchors: {},
      notes: [],
    },
    {
      id: 'save',
      place: { id: 'save-dialog', name: 'The dialog to save the pipeline', in: 'agents' },
      action: 'presses Save file',
      trigger: 'dialog[open] button:has-text("Save file")',
      go: async ({ tap }) => {
        await tap('dialog[open] button:has-text("Save file")');
      },
      clip: true,
      caption: 'The pipeline file is written in the demo repo. It is not committed.',
      anchors: { file: '.pipe-file' },
      notes: [{ on: 'file', text: 'The file says Saved; git has the change, and the owner commits it.' }],
    },
  ],
};
