// The story `Change the pipeline` of docs/STORIES.md, on the demo repo (`../demo.mjs`, scene `tour`): the ladder,
// the pipeline editor, the units and the assistant that drafts a unit or an agent. Nothing is saved.
// The shape of a step is in `idea-to-merge.mjs`.
const stage = (id) => `.pipe-editor .stage[data-stage="${id}"]`;
const newUnit = 'button[aria-label="Ask an agent for a new unit"]';
// Each list of the open agent takes another choice; the draft is discarded by a later step.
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
const newAgent = 'button[aria-label="Ask an agent for a new agent"]';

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
      caption: 'Agents: the ladder of the models over the pipeline of a round.',
      anchors: {
        ladder: '.ladder-card',
        provider: '[data-item="provider-antigravity"]',
        pipeline: '.pipe-editor',
        unit: newUnit,
        agent: newAgent,
      },
      notes: [
        {
          on: 'ladder',
          text: 'Nine steps. Each shows how many tickets started there, landed there, and at what cost.',
        },
        { on: 'provider', text: 'The ladder of each Provider.' },
        {
          on: 'pipeline',
          text: 'A round: build, merge, gates, review, land. The dashed lines are where a FAIL goes back.',
        },
        { on: 'unit', text: 'Ask an agent to draft a new unit.' },
        { on: 'agent', text: 'Ask an agent to draft a new agent.' },
      ],
    },
    {
      id: 'stage',
      action: 'clicks the review stage',
      trigger: stage('review'),
      go: ({ tap }) => tap(stage('review')),
      settle: 'text=Review stage',
      clip: true,
      caption: 'The settings of a stage: its agents, and what a FAIL does.',
      anchors: {
        stage: stage('review'),
        role: 'text=Agent definition',
        fail: 'text=A FAIL is',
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
      trigger: '#inspector select',
      go: async ({ page, tap }) => {
        const pick = async (n) => {
          await tap(`#inspector select >> nth=${n}`);
          await page.locator('#inspector select').nth(n).selectOption({ index: 1 });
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
      action: 'presses Add gates stage',
      trigger: '[data-act="add-gates"]',
      go: async ({ page, tap }) => {
        await page.keyboard.press('Escape');
        await tap('[data-act="add-gates"]');
      },
      clip: true,
      caption: 'A draft of the pipeline with one more stage. The file changes only on Save.',
      anchors: { flow: '.pipe-flow', file: '.pipe-file', ask: '[data-act="ask"]' },
      notes: [
        { on: 'flow', text: 'The new stage is in the flow. The plus signs between two stages add one there.' },
        { on: 'file', text: 'The state of the pipeline file: the default, saved, or a draft with changes.' },
        { on: 'ask', text: 'Or say the change in words, and an agent edits the draft.' },
      ],
    },
    {
      id: 'add-review',
      place: { id: 'add-review', name: 'Add a review stage', in: 'agents' },
      action: 'presses Add review stage',
      trigger: '[data-act="add-review"]',
      go: async ({ page, tap }) => {
        await page.keyboard.press('Escape');
        await tap('[data-act="add-review"]');
      },
      clip: true,
      caption: 'A review stage in the draft.',
      anchors: {},
      notes: [],
    },
    {
      id: 'plus',
      place: { id: 'add-here', name: 'Add a stage here', in: 'agents' },
      action: 'presses the plus between two stages',
      trigger: 'summary[aria-label="Add a stage here"]',
      go: async ({ page, tap }) => {
        await page.keyboard.press('Escape');
        await tap('summary[aria-label="Add a stage here"]');
      },
      clip: true,
      caption: 'The plus sign between two stages adds one there.',
      anchors: {},
      notes: [],
    },
    {
      id: 'unit',
      place: { id: 'unit', name: 'Unit picker', in: 'agents' },
      action: 'picks the unit no-tests',
      trigger: '[data-item="unit-no-tests"]',
      go: ({ tap }) => tap('[data-item="unit-no-tests"]'),
      // The settings of a stage cover the editor on a phone: the owner closes them to reach the units.
      on: {
        'web-mobile': {
          action: 'closes the stage and picks the unit no-tests',
          go: async ({ page, tap }) => {
            await page.keyboard.press('Escape');
            await tap('[data-item="unit-no-tests"]');
          },
        },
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
      caption: 'The unit takes the tester back: a change of the draft, not of the file.',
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
      // The settings of a unit cover the editor on a phone: the owner closes them first.
      go: async ({ tap }) => {
        await tap('button[aria-label="Close"] >> visible=true >> nth=0');
        await tap('[data-item="unit-"]');
      },
      clip: true,
      caption: 'Default is the pipeline as written, with no unit.',
      anchors: { picker: '.pipe-picker' },
      notes: [],
    },
    {
      id: 'tables',
      place: { id: 'agent-tables', name: 'Agents and units', in: 'agents' },
      action: 'scrolls to the agents and the units',
      go: ({ show }) => show('main h2:has-text("Units")'),
      clip: true,
      caption: 'Every agent with what it may touch, and every unit with when it applies.',
      anchors: { agents: 'main h2:has-text("Agents")', units: 'main h2:has-text("Units")' },
      notes: [
        {
          on: 'agents',
          text: 'The agents: where each runs, its access, its context and its numbers. A row opens the agent.',
        },
        { on: 'units', text: 'The units: their name, what they are for, and when a ticket takes them.' },
      ],
    },
    {
      id: 'units-card',
      place: { id: 'agent-tables', name: 'Agents and units', in: 'agents' },
      action: 'presses a unit of the table, and then the default',
      trigger: '[data-unit="no-tests"]',
      go: async ({ show, tap }) => {
        await show('[data-unit="no-tests"]');
        await tap('[data-unit="no-tests"]');
        await show('[data-unit="default"]');
        await tap('[data-unit="default"]');
      },
      clip: true,
      caption: 'A row of the Units table shows that unit in the pipeline; the default row goes back.',
      anchors: { units: 'main h2:has-text("Units")' },
      notes: [],
    },
    {
      id: 'agent',
      place: { id: 'agent-settings', name: 'Settings of an agent', in: 'agents' },
      action: 'opens the settings of the coder',
      trigger: '[aria-label="Coder: open its settings"]',
      go: async ({ page, show, tap }) => {
        await page.keyboard.press('Escape');
        await show('[aria-label="Coder: open its settings"]');
        await tap('[aria-label="Coder: open its settings"]');
        await pickLists({ page, tap });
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
      caption: 'The Agents view again, with the units and the agents to ask for.',
      anchors: { unit: newUnit, agent: newAgent },
      notes: [],
    },
    {
      id: 'new-unit',
      place: NEW_UNIT,
      action: 'presses New unit',
      trigger: newUnit,
      go: async ({ show, tap }) => {
        await show(newUnit);
        await tap(newUnit);
      },
      settle: 'button:has-text("Discard")',
      clip: true,
      caption: 'The assistant: say what the unit is for, and it writes a draft.',
      anchors: {
        ask: 'main textarea',
        send: 'button:has-text("Send")',
        keep: 'button:has-text("Keep")',
        discard: 'button:has-text("Discard")',
      },
      notes: [
        { on: 'ask', text: 'What the unit is for, in words. Each answer is a new draft on the right.' },
        { on: 'send', text: 'A turn of the agent. The cost of the turns shows beside it.' },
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
        await tap('button:has-text("Send")');
      },
      clip: true,
      caption: 'A turn of the assistant. The stand-in agent answers, and no real agent runs.',
      anchors: { ask: 'main textarea', send: 'button:has-text("Send")' },
      notes: [],
    },
    {
      id: 'new-agent',
      place: { id: 'new-agent', name: 'New agent', in: 'agents' },
      action: 'leaves, and presses New agent',
      trigger: newAgent,
      go: async ({ page, show, tap }) => {
        await tap('button:has-text("Discard") >> visible=true >> nth=-1');
        await page.keyboard.press('Escape');
        await show(newAgent);
        await tap(newAgent);
      },
      settle: 'button:has-text("Discard")',
      clip: true,
      caption: 'The assistant for an agent: say what the agent is for, and it writes a draft.',
      anchors: { ask: 'main textarea', send: 'button:has-text("Send")' },
      notes: [],
    },
    {
      id: 'ask-agent',
      place: { id: 'new-agent', name: 'New agent', in: 'agents' },
      action: 'asks the assistant for an agent and presses Send',
      trigger: 'main textarea',
      go: async ({ tap, type }) => {
        await type('main textarea', 'An agent that reads a ticket and lists the files it will touch.');
        await tap('button:has-text("Send")');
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
      trigger: '[aria-label="New unit: its name, about and when"]',
      go: async ({ page, show, tap }) => {
        await tap('button:has-text("Discard") >> visible=true >> nth=-1');
        await page.keyboard.press('Escape');
        await show('[aria-label="New unit: its name, about and when"]');
        await tap('[aria-label="New unit: its name, about and when"]');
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
      trigger: 'button:has-text("Save…")',
      go: async ({ page, show, tap }) => {
        await page.keyboard.press('Escape');
        await show('button:has-text("Save…")');
        await tap('button:has-text("Save…")');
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
