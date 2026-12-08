# Delamain Stories

What a person can do with Delamain, as they see it. Each `##` is a surface and names its part of [MAP.md](MAP.md); each `###` is a story; each numbered step names the file where it happens, and `Frame:` names what the owner sees. The format is that of `docs/SPEC.md` section 5.10, and the `map-codebase` skill drafts it.

## The Web UI

The views of the Web UI pages, served by the Web UI server.

### Plan a feature from an idea

The owner writes an idea, answers the questions of a plan session, and publishes the draft as a feature with its tickets on the board.

1. The owner writes the idea and presses Start. `skills/ticket-swarm/webui/v2/plan-index.mjs` Frame: the form of a new feature over the saved sessions.
2. The server opens a plan session. `skills/ticket-swarm/webui/webui-plan-routes.mjs`
3. One turn of the agent runs and asks its questions through the ask tool. `skills/ticket-swarm/webui/webui-plan-turn.mjs`
4. The questions wait as a round of the session. `skills/ticket-swarm/mcp/plan-mcp.mjs`
5. The owner answers the question cards. `skills/ticket-swarm/webui/v2/plan-session.mjs` Frame: the rounds as question cards, with the design tree beside them.
6. The owner reads and edits the draft tickets. `skills/ticket-swarm/webui/v2/plan-draft.mjs` Frame: the draft with its warnings, estimate and the Create button.
7. The server publishes the draft as a parent with its child tickets. `skills/ticket-swarm/webui/webui-draft.mjs`
8. The board gets each ticket with its Status and Planned model. `skills/update-gh-board/board.mjs`

### Delegate a feature and watch it run

The owner hands a feature to an orchestrator and follows its tickets from the Map to the inspector.

1. The owner opens a feature from its lane on the Map. `skills/ticket-swarm/webui/v2/views/map.mjs` Frame: the trunk with one lane per feature.
2. The owner presses Delegate and picks the Provider. `skills/ticket-swarm/webui/v2/delegate.mjs` Frame: the Delegate dialog with the Provider picker.
3. The server checks the blocking health checks and starts the job. `skills/ticket-swarm/webui/webui-control.mjs`
4. The orchestrator of the feature starts the runner. `skills/ticket-swarm/webui/webui-orch.mjs`
5. The runner keeps its slots filled with tickets. `skills/ticket-swarm/runner/loop.mjs`
6. Each ticket runs its rounds in its worktrees. `skills/ticket-swarm/runner/ticket.mjs`
7. The server streams the new view model. `skills/ticket-swarm/webui/webui-server.mjs`
8. The graph of the feature shows each node with its phase, tier and pips. `skills/ticket-swarm/webui/v2/views/feature.mjs` Frame: the graph of the tickets, with the hive bar of the agents at work.
9. The owner clicks a node and reads its rounds. `skills/ticket-swarm/webui/v2/inspector.mjs` Frame: the inspector with the ladder rail and the Timeline tab.

### Answer what an agent asks

An agent needs a permission or an answer; the owner answers it in the Inbox and the run goes on.

1. A permission prompt of an agent becomes a decision. `skills/ticket-swarm/mcp/ask-mcp.mjs`
2. The decision waits for the owner. `skills/ticket-swarm/runner/decisions.mjs`
3. The server lists it as an Inbox item. `skills/ticket-swarm/webui/webui-inbox.mjs`
4. The bell sounds and the tray shows the item. `skills/ticket-swarm/webui/v2/inbox-tray.mjs` Frame: the Inbox tray under the bell of the title bar.
5. The owner opens the item and picks an answer. `skills/ticket-swarm/webui/v2/views/inbox.mjs` Frame: the detail of the item with its answers.
6. The server writes the answer file. `skills/ticket-swarm/webui/webui-answer.mjs`

### Check whether the repo is ready for agents

The owner reads the readiness checks and fixes one that fails.

1. The owner opens the Health view. `skills/ticket-swarm/webui/v2/views/health.mjs` Frame: the score, one sentence and the checks by group.
2. The server runs the checks in a child process. `skills/ticket-swarm/webui/webui-health.mjs`
3. The checks run. `skills/ticket-swarm/health/index.mjs`
4. The owner presses Fix on a check that fails. `skills/ticket-swarm/webui/v2/fix.mjs` Frame: the fix of the check and its result.

### Change the pipeline

The owner edits the stages of the pipeline and saves the file.

1. The owner opens the Agents view. `skills/ticket-swarm/webui/v2/views/agents.mjs` Frame: the hive mark, the ladder and the Pipeline card.
2. The owner changes a stage in the pipeline editor and saves. `skills/ticket-swarm/webui/v2/pipeline-editor.mjs` Frame: the flow of the draft and the settings of the stage.
3. The server checks the draft and writes the file. `skills/ticket-swarm/webui/webui-pipeline-routes.mjs`
4. The file is checked against its schema. `skills/ticket-swarm/runner/pipeline-schema.mjs`

### Read what the runs cost and learn from them

The owner reads the spend and the results of the runs, and applies a lesson of the retro.

1. The owner opens the Insights view. `skills/ticket-swarm/webui/v2/views/insights.mjs` Frame: the tiles and the charts.
2. The server sums the spend and the rounds. `skills/ticket-swarm/webui/webui-insights.mjs`
3. The owner runs the retro. `skills/ticket-swarm/webui/v2/retro.mjs` Frame: the Retro card with its lessons.
4. A headless agent reads the rounds and returns lessons. `skills/ticket-swarm/webui/webui-retro.mjs`
5. The owner applies a lesson. `skills/ticket-swarm/webui/webui-lesson-apply.mjs`

## The command line

The `delamain` commands of the Command line part.

### Set up a repo

The owner bootstraps Delamain in a repo: skills, agents, labels, board, docs and search.

1. The owner runs delamain setup. `bin/cli.mjs` Frame: the help text, or the progress of the setup.
2. Setup makes the labels, the board and the docs. `bin/setup.mjs`
3. Init copies or links the skills and agents. `bin/init.mjs`
4. The board is created or linked. `skills/update-gh-board/board.mjs`
5. The readiness checks run and print. `skills/ticket-swarm/health/index.mjs` Frame: the checks by group with PASS, WARN and FAIL.

### Check repo readiness

The owner runs the health checks and reads the result in the terminal.

1. The owner runs delamain health. `bin/cli.mjs` Frame: the checks by group with PASS, WARN and FAIL.
2. The checks run. `skills/ticket-swarm/health/index.mjs`

### Run a swarm from the terminal

The owner starts a run of a feature and follows it in the terminal.

1. The owner runs delamain swarm run. `bin/cli.mjs`
2. The swarm command reads its arguments. `skills/ticket-swarm/swarm.mjs`
3. The run starts. `skills/ticket-swarm/runner/start.mjs`
4. The loop keeps the slots filled. `skills/ticket-swarm/runner/loop.mjs`
5. A ticket runs its rounds. `skills/ticket-swarm/runner/ticket.mjs`
6. The round merges and the gates run. `skills/ticket-swarm/runner/gates.mjs`
7. The ticket lands on the base. `skills/ticket-swarm/runner/land.mjs`
8. The owner follows the event log. `skills/ticket-swarm/runner/watch.mjs` Frame: the events of the run, one per line.

### Open the Web UI

The owner starts the server and opens the page.

1. The owner runs delamain webui. `bin/cli.mjs`
2. The launcher starts the server. `skills/ticket-swarm/webui.mjs` Frame: the address of the page.
3. The server serves the page and streams the view model. `skills/ticket-swarm/webui/webui-server.mjs`
4. The shell draws the Map view. `skills/ticket-swarm/webui/v2/shell.mjs` Frame: the Map view with its bars.

### Run the unit tests

The owner runs every test that is not end-to-end.

1. The owner runs npm run test:unit. `bin/test-unit.mjs` Frame: the test results of node --test.

## The board command

The delamain board command of the Board part.

### Move a ticket on the board

The owner or an agent sets the Status of a ticket.

1. The owner runs delamain board with a status. `bin/cli.mjs`
2. The command updates the board. `skills/update-gh-board/board.mjs` Frame: the ticket and its new Status.
3. The library sets the field through gh. `skills/update-gh-board/api.mjs`

## The check command

The delamain check command of the Coding standards part.

### Run the gates of the repo

The owner runs the formatting and lint gates.

1. The owner runs delamain check. `bin/cli.mjs`
2. The gates run in order. `skills/setup-coding-standards/check.mjs` Frame: each gate with its result.

## The skills

The slash commands of the Skills and agents part, in an agent CLI.

### Run a swarm with the skill

The owner asks the agent to run the swarm of a feature.

1. The agent reads the skill. `skills/ticket-swarm/SKILL.md` Frame: the agent says what it will run.
2. The agent runs the swarm command. `skills/ticket-swarm/swarm.mjs`
3. Each role of a round runs from its definition. `agents/swarm-coder.md`

### Map the codebase

The owner asks the agent to write or update the map and the stories of the repo.

1. The agent reads the skill. `skills/map-codebase/SKILL.md` Frame: the agent names the surfaces it found.
2. The agent writes the map. `docs/MAP.md` Frame: the diff of the map.
3. The agent writes the stories. `docs/STORIES.md` Frame: the diff of the stories.
