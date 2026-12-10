// The coverage map of the journeys: every feature and every way to move in the Web UI, with the step of a journey
// that shows it (`at`: `<journey>/<step>`), or why no journey shows it yet (`gap`). The index page draws it, and
// the test checks that each `at` names a step that exists. A new feature of the app gets a line here.

const shown = (feature, at) => ({ feature, at });
const gap = (feature, why) => ({ feature, at: null, gap: why });

/** What the demo repo cannot show: it has no GitHub, no branch of a ticket and no agent. */
const GITHUB = 'Reads the ticket on GitHub; the demo repo has none.';
const BRANCH = 'Reads the branch of the ticket; the demo repo has none.';
const AGENT = 'Needs the answer of a live agent; the journeys start none.';

/** @type {{ area: string, features: { feature: string, at: string | null, gap?: string }[] }[]} */
export const COVERAGE = [
  {
    area: 'Shell: the bars of every view',
    features: [
      shown('Activity bar: Map, Agents, Insights, Codebase, Health', 'tour/map'),
      shown('Command box (Ctrl K): views and commands', 'tour/palette'),
      shown('Command box: find a ticket by number or title', 'keys/command'),
      shown('Command box: pause or resume a run', 'steer/command'),
      gap('Command box: Retry a stopped ticket, Delegate a feature', 'The demo repo has no stopped ticket.'),
      shown('Refresh: read GitHub and git again', 'tour/map'),
      shown('Inbox bell and its count', 'answer/asked'),
      shown('Inbox tray under the bell', 'answer/tray'),
      shown('New feature button', 'tour/plan'),
      shown('Status bar: what needs the owner, runs, agents, spend, last event', 'tour/map'),
      shown('Status bar: the default Provider and its plan usage', 'steer/provider'),
      shown('Health score badge on every view', 'health/badge'),
      gap('Phone layout', 'The journeys are captured at one desktop size.'),
      gap('Light theme', 'Built with --theme light; the default build is dark.'),
    ],
  },
  {
    area: 'Keyboard',
    features: [
      shown('g then a letter: go to a view', 'keys/insights'),
      shown('Arrow keys: move the focus on a graph', 'keys/arrows'),
      shown('Enter: open the ticket in focus', 'keys/enter'),
      shown('Esc: close the inspector or a dialog', 'inspect/close'),
      shown('Ctrl K: the command box', 'keys/command'),
      shown('Ctrl J: the Panel, with the Log and the Output of the run', 'keys/panel'),
      shown('Inbox: a letter per answer, J and K in the list', 'keys/inbox'),
      shown('Plan: Y accepts the recommended answer', 'idea-to-merge/questions'),
      gap('Graph: 0 fits, R retries, Space pauses', 'Named in keys/enter; R and Space would steer the run.'),
    ],
  },
  {
    area: 'Map view',
    features: [
      shown('Empty repo: the first feature', 'idea-to-merge/empty-map'),
      shown('A lane per feature on the trunk of main', 'tour/map'),
      shown('Filters: All, Live, Needs you, Planned, Shipped', 'tour/map'),
      shown('Legend of the ticket states', 'tour/map'),
      shown('Mini graph of the tickets of a lane', 'idea-to-merge/planned'),
      shown('Delegate from the lane', 'idea-to-merge/planned'),
      shown('The agents at work in the slots of a lane', 'tour/map'),
      shown('Provider and backup of one feature', 'steer/lane'),
      shown('A lane that waits for the owner', 'answer/asked'),
      shown('Review the pull request of a finished feature', 'idea-to-merge/pull-request'),
      shown('Shipped features', 'idea-to-merge/shipped'),
      gap('Loose tickets: tickets with no feature', 'The demo repo has none yet.'),
      gap('Catch-up: a feature branch behind main', 'The demo repo has no branch.'),
      gap('Stale worktrees and merged branches to clean', 'The demo repo has no worktree.'),
    ],
  },
  {
    area: 'Feature view',
    features: [
      shown('The graph of the tickets, with what blocks what', 'idea-to-merge/running'),
      shown('A node: step, model, effort, round pips, cost, agent at work', 'tour/feature'),
      shown('The feature head: live time, Provider, branch, progress, cost', 'steer/run'),
      shown('Pause menu: Pause now, Drain', 'steer/pause'),
      shown('Hive bar: slots, gates at once, files per gate, one cell per agent', 'steer/slots'),
      shown('The pull request node', 'tour/feature'),
      shown('Delegate dialog: orchestrator model, Provider, switches, note, health', 'health/delegate'),
      shown('Delegate anyway when a blocking check fails', 'health/delegate'),
      gap('Resume a paused run', 'The demo repo has no paused run.'),
      gap('Zoom and pan of a large graph', 'Three tickets fit the view.'),
    ],
  },
  {
    area: 'Ticket inspector',
    features: [
      shown('State, ladder rail, round, pips, cost, planned model', 'inspect/open'),
      shown('Timeline tab: each round as the stages of the pipeline', 'inspect/timeline'),
      shown('A round that failed the review, with its finding', 'inspect/timeline'),
      shown('Actions: Retry, Debug, Ask for a split, Hold, Test files at once', 'inspect/actions'),
      shown('Transcripts tab', 'inspect/transcripts'),
      shown('Orchestrator tab', 'inspect/orchestrator'),
      shown('A ticket that landed in one round', 'inspect/done'),
      gap('Brief tab: the text, acceptance, test seam, blockers; edit before the start', GITHUB),
      gap('Diff tab', BRANCH),
      gap('Retry on a model, and the Debug dialog', 'Only a stopped ticket offers them.'),
      gap('Proof viewer of the demonstrator', 'The demo repo has no recorded proof.'),
    ],
  },
  {
    area: 'Orchestrator',
    features: [
      shown('The orchestrator panel: status, log, chat dock', 'steer/orchestrator'),
      shown('Settings: Auto merge, Demonstrator, Optimizer', 'steer/settings'),
      gap('A live orchestrator: its feed, its questions and the chat', AGENT),
    ],
  },
  {
    area: 'Inbox view',
    features: [
      shown('The list of items, with the time left before the default', 'answer/item'),
      shown('The detail of a permission, with its answers', 'answer/item'),
      shown('Where the ticket is', 'answer/item'),
      shown('Answer, and the empty Inbox', 'answer/answered'),
      shown('Allow desktop notifications', 'answer/item'),
      gap(
        'A question of an agent with options, a stopped ticket, an item for information',
        'The demo has one permission.',
      ),
      gap('Always allow: a rule in the allowlist', 'It edits the settings of the repo.'),
    ],
  },
  {
    area: 'Plan view',
    features: [
      shown('A new session from an idea', 'idea-to-merge/idea'),
      shown('Question cards, with the recommended answer', 'idea-to-merge/questions'),
      shown('The outline of the spec', 'idea-to-merge/questions'),
      shown('The draft: tickets, estimate, Create on the board', 'idea-to-merge/draft'),
      shown('Quick ticket', 'plan/quick'),
      shown('Saved sessions', 'plan/index'),
      shown('Design tree', 'plan/tree'),
      shown('A draft ticket: Edit and Drop', 'plan/session'),
      shown('Draft editor: title, planned model and rubric, blockers, Write and Preview', 'plan/edit'),
      shown('Ask the agent for a change, on the draft or one ticket', 'plan/change'),
      shown('Create and delegate at once', 'plan/session'),
      gap('An answer in the words of the owner (Other)', 'The journey accepts the recommended answers.'),
      gap('Warnings of a draft and their fix', 'The demo draft has no warning.'),
      gap('Plan a change of an existing ticket', GITHUB),
    ],
  },
  {
    area: 'Agents view',
    features: [
      shown('The ladder, with the numbers of each step', 'pipeline/agents'),
      shown('The ladder of each Provider', 'pipeline/agents'),
      shown('The pipeline of a round as a flow', 'pipeline/agents'),
      shown('Stage settings: agents, model, effort, FAIL kind, move, remove', 'pipeline/stage'),
      shown('Add a gates or a review stage', 'pipeline/add'),
      shown('Units: another pipeline for a kind of ticket', 'pipeline/unit'),
      shown('The tables of the agents and the units', 'pipeline/tables'),
      shown('New unit with the assistant', 'pipeline/new-unit'),
      gap(
        'New agent with the assistant, and the agent inspector with its prompt',
        'Same canvas as New unit; not walked yet.',
      ),
      gap('Save the pipeline file', 'It would write the file; the draft is shown.'),
      gap('Ask an agent to edit the pipeline', AGENT),
    ],
  },
  {
    area: 'Insights view',
    features: [
      shown('Range and scope', 'insights/tiles'),
      shown('Plan usage of each Provider', 'insights/tiles'),
      shown('Tiles: spend, landed, first-pass rate, rounds, cost per ticket, wasted', 'insights/tiles'),
      shown('Spend per day, by Provider or by model', 'insights/stack'),
      shown('Round that passed', 'insights/stack'),
      shown('Why rounds fail; planned model against the one that passed', 'insights/why'),
      shown('Tokens per agent run; code search against grep', 'insights/why'),
      shown('Retro card', 'insights/retro'),
      shown('Table view', 'insights/table'),
      gap('The lessons of a retro, and Apply', AGENT),
    ],
  },
  {
    area: 'Codebase view',
    features: [
      shown('Structure lens: parts, tiers, contracts', 'codebase/structure'),
      shown('To look at: findings by kind, and the filter', 'codebase/structure'),
      shown('Fly to a finding; Copy fix prompt', 'codebase/finding'),
      shown('Stories lens: a story as a path through the code', 'codebase/stories'),
      shown('Code quality lens; Measure coverage', 'codebase/quality'),
      shown('Security lens', 'codebase/security'),
      shown('Zoom, Fit, Everything or Interfaces only, Legend', 'codebase/interfaces'),
      gap('Review of a part by an agent, and Plan a fix', AGENT),
      gap('Draft the map with an agent', AGENT),
      gap('The marks of the tickets at work on the map', 'The demo tickets name no file of the map.'),
    ],
  },
  {
    area: 'Health view',
    features: [
      shown('The score, one sentence, the checks by group', 'health/health'),
      shown('A blocking check that fails', 'health/health'),
      shown('Fix: the command, shown before it runs', 'health/fix'),
      shown('A healthy repo', 'health/fixed'),
      shown('Docs reader: rules, map, glossary, ADRs, coding standards', 'health/docs'),
      gap('Run the probes again; the CI check', 'They run commands of the machine.'),
    ],
  },
];
