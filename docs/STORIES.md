# Delamain Stories

What a person can do with Delamain, as they see it. Each `##` is a surface and names its part of [MAP.md](MAP.md) in brackets; each `###` is a story; each numbered step names the file where it happens, and `Frame:` names what the owner sees. A story goes from the surface inward: what the server sends back to the page is no step. The format is that of `docs/SPEC.md` section 5.10, and the `map-codebase` skill drafts it.

## The Web UI (Web UI pages)

The views of the Web UI pages, served by the Web UI server.

### Ask Delamain what to do next on Home

The owner opens the repo on Home and writes in the chat beside the first sentence of what to do next.

1. The owner opens Home and reads the first sentence and the starter questions. `skills/ticket-swarm/webui/v2/views/home/home.mjs` Frame: the first sentence of the repo's state, the chat box and the starter questions.
2. The chat box of Home is the agent's chat, drawn inline on the page. `skills/ticket-swarm/webui/v2/shell/pet.mjs`
3. The owner writes and sends, and the server takes the message. `skills/ticket-swarm/webui/server/webui-routes.mjs`
4. The server routes the message to the chat of the agent. `skills/ticket-swarm/webui/pet/pet-routes.mjs`

### Read the graph of a feature's tickets

The owner sees the tickets of a feature as a graph of columns and edges, drawn from the same facts as the other views.

1. The owner opens a feature in the Execution view. `skills/ticket-swarm/webui/v2/views/feature/graph.mjs` Frame: the tickets in columns, with the edges between them.
2. The graph reads the lanes of the map for the state of each ticket. `skills/ticket-swarm/webui/v2/views/map/lanes.mjs`

### Start a plan session from an idea

The owner writes an idea, and an agent asks the first questions of a plan session.

1. The owner writes the idea and presses Start. `skills/ticket-swarm/webui/v2/views/plan/plan.mjs` Frame: the form of a new feature over the saved sessions.
2. The server takes the idea. `skills/ticket-swarm/webui/server/webui-routes.mjs`
3. The server opens a plan session. `skills/ticket-swarm/webui/plan/webui-plan-routes.mjs`
4. The session is saved and its first turn starts. `skills/ticket-swarm/webui/plan/webui-plan.mjs`
5. One turn of the agent runs and asks its questions through the ask tool. `skills/ticket-swarm/webui/plan/webui-plan-turn.mjs`
6. The questions wait as a round of the session. `skills/ticket-swarm/mcp/plan-mcp.mjs`

### Answer the questions of a plan session

The owner answers a round, and the agent asks the next one or writes the scope.

1. The owner answers the question cards. `skills/ticket-swarm/webui/v2/views/plan/plan.mjs` Frame: the rounds as question cards, with the scope written beside them.
2. The server takes the answers. `skills/ticket-swarm/webui/server/webui-routes.mjs`
3. The server finds the session. `skills/ticket-swarm/webui/plan/webui-plan-routes.mjs`
4. The answers are saved and the next turn starts. `skills/ticket-swarm/webui/plan/webui-plan.mjs`
5. One turn of the agent runs. `skills/ticket-swarm/webui/plan/webui-plan-turn.mjs`

### Approve the scope, the UI, the UX and the architecture of a plan

The owner approves the scope, then the three views of the contract in any order, and an approval starts the turn that is still missing.

1. The owner reads the scope and presses Approve the scope. `skills/ticket-swarm/webui/v2/views/plan/plan.mjs` Frame: the scope as one sheet, with the track of stations over it and the approval at the foot.
2. The page opens the three views of the contract and finds the turn that comes next. `skills/ticket-swarm/webui/plan/plan-stations.mjs`
3. The server saves the approval and starts the turn. `skills/ticket-swarm/webui/plan/webui-plan-routes.mjs`
4. The planner lists the screens and the journeys in one turn, and the architecture in another. `skills/ticket-swarm/webui/plan/webui-impact.mjs`
5. The designer draws each screen. `skills/ticket-swarm/webui/plan/webui-design-turn.mjs`
6. The planner cuts the tickets from the approved contract. `skills/ticket-swarm/webui/plan/webui-plan-tickets.mjs`

### Talk to the agent of one view of the contract

The owner asks about the UI, the UX or the architecture of a plan, or changes it, in the chat of that view.

1. The owner opens a view and writes in the chat beside it. `skills/ticket-swarm/webui/v2/views/plan/plan-agents.mjs` Frame: a view of the contract with its own chat at the right, and a chip for the planner and for each of the three.
2. The server takes the message. `skills/ticket-swarm/webui/server/webui-routes.mjs`
3. The server routes the message to the chat of that view. `skills/ticket-swarm/webui/pet/pet-routes.mjs`
4. The server opens the lasting chat of that view. `skills/ticket-swarm/webui/pet/pet-session.mjs`
5. The message takes with it what changed in the plan since the last one. `skills/ticket-swarm/webui/plan/webui-view-agents.mjs`
6. The agent answers, or proposes a change with its tool. `skills/ticket-swarm/mcp/contract-tools.mjs`
7. The owner reads the change on its card and accepts it. `skills/ticket-swarm/webui/v2/shell/talk-change.mjs`
8. The change goes into that view, and the other approvals stay. `skills/ticket-swarm/webui/plan/webui-contract-change.mjs`

### Plan a change that nobody sees on screen

The owner approves that every screen stays as it is, and the plan goes from the scope to the architecture.

1. The owner reads the word of the planner on the scope, and can turn it. `skills/ticket-swarm/webui/v2/views/plan/plan-spec.mjs`
2. The server takes the word of the owner. `skills/ticket-swarm/webui/server/webui-routes.mjs`
3. The server finds the plan session and saves the word. `skills/ticket-swarm/webui/plan/webui-plan-routes.mjs`
4. The word is saved, and an approved scope stays approved. `skills/ticket-swarm/webui/plan/webui-plan-shows.mjs`
5. UI and UX are skipped, and UX opens again when the plan touches a screen. `skills/ticket-swarm/webui/plan/plan-stations.mjs`

### Publish the draft as a feature

The owner reads the tickets and puts them on the board as a feature.

1. The owner reads and edits the tickets and presses Create. `skills/ticket-swarm/webui/v2/views/plan/plan.mjs` Frame: the tickets as they will run, with their warnings, the estimate and Create at the foot.
2. The server takes the draft. `skills/ticket-swarm/webui/server/webui-routes.mjs`
3. The server finds the session. `skills/ticket-swarm/webui/plan/webui-plan-routes.mjs`
4. The publish route checks the draft. `skills/ticket-swarm/webui/plan/webui-draft-routes.mjs`
5. The server publishes the draft as a parent with its child tickets. `skills/ticket-swarm/webui/plan/webui-draft.mjs`
6. The board gets each ticket with its Status and Planned model. `skills/update-gh-board/board.mjs`

### Delegate a feature

The owner hands a feature to an orchestrator.

1. The owner finds the feature under **Up next** in Execution and presses Delegate on its line. `skills/ticket-swarm/webui/v2/views/execution/acts.mjs` Frame: one line per feature off the line of main, in groups, with Delegate on the line.
2. The Delegate dialog opens with the Provider picker. `skills/ticket-swarm/webui/v2/views/feature/delegate.mjs` Frame: the Delegate dialog with the Provider picker.
3. The server takes the action. `skills/ticket-swarm/webui/server/webui-routes.mjs`
4. The server checks the blocking health checks and starts the orchestrator of the feature. `skills/ticket-swarm/webui/server/webui-control.mjs`
5. Before it starts, the Start gate reads fresh that the gates are green on main and that each ticket has a planned model. `skills/ticket-swarm/health/start/start-gate.mjs`

### Talk to the orchestrator of a feature

The owner follows a feature on its graph and steers its orchestrator from its orb in the orbit.

1. The owner sees the orb of the orchestrator circle the pet, with its agents around it, and presses it. `skills/ticket-swarm/webui/v2/shell/orbit.mjs` Frame: the orb with the crew around it, an amber ring on a crew orb that is stuck.
2. The owner writes to the orchestrator in its window and sends. `skills/ticket-swarm/webui/v2/views/inspector/orch-tab.mjs` Frame: the window with the feed of the orchestrator and the box to write in.
3. The server takes the message. `skills/ticket-swarm/webui/server/webui-routes.mjs`
4. The message goes to the orchestrator of the feature. `skills/ticket-swarm/webui/orchestrators/webui-chat.mjs`
5. The owner can open the session in a terminal; from the phone the button says that it opens on the PC. `skills/ticket-swarm/webui/v2/shell/device.mjs`

### Read what the orchestrator did in its feed

The owner reads the feed of an orchestrator, one line for each thing it did.

1. The owner opens the orchestrator window of a feature. `skills/ticket-swarm/webui/v2/views/inspector/orch-feed.mjs` Frame: the feed of the orchestrator, one line per action.
2. The feed words each action in plain text. `skills/ticket-swarm/webui/orchestrators/webui-orch-feed-text.mjs`

### Read the rounds of a ticket

The owner opens a ticket of the graph and reads what each round did.

1. The owner clicks a card. `skills/ticket-swarm/webui/v2/views/execution/ticket-box.mjs` Frame: the box of the ticket beside the graph, with the strand of its team.
2. The owner opens the Rounds fold. `skills/ticket-swarm/webui/v2/views/execution/rounds.mjs` Frame: the rounds of the ticket, newest first, each with its verdict and cost.
3. The server takes the request. `skills/ticket-swarm/webui/server/webui-routes.mjs`
4. The server reads the ticket, its rounds and its gates. `skills/ticket-swarm/webui/model/webui-ticket.mjs`
5. The rounds come from the run files. `skills/ticket-swarm/runner/files.mjs`
6. The owner opens a changed file or a transcript: in the editor at the PC, inside Delamain on the phone. `skills/ticket-swarm/webui/v2/views/inspector/ticket-folds.mjs` Frame: the file viewer with the diff of the file.

### Open the folds of a ticket

The owner opens a fold of a ticket's box and reads one of its changed files.

1. The owner opens a fold of the ticket box. `skills/ticket-swarm/webui/v2/views/inspector/ticket-folds.mjs` Frame: the fold with the changed files of the ticket.
2. The owner opens a changed file. `skills/ticket-swarm/webui/v2/shell/file-viewer.mjs` Frame: the file over the page, with what changed in it.

### Look at what a feature will be, and what is built

The owner opens the contract of a feature at any time, from its first ticket to the merge.

1. The owner opens a feature and picks Story, UI, Architecture or Demo in its head. `skills/ticket-swarm/webui/v2/views/execution/contract.mjs` Frame: the real view of the app, on what was agreed or on what is built.
2. The server takes the request. `skills/ticket-swarm/webui/server/webui-routes.mjs`
3. The server reads the plan of the feature from its branch, and what the branch changed. `skills/ticket-swarm/webui/model/webui-contract.mjs`

### Read what a feature agreed in the UX view

The owner opens the UX view inside a feature and reads what was agreed beside the real screens.

1. The owner opens the Contract switch of the UX view in a feature. `skills/ticket-swarm/webui/v2/views/contract/contract-host.mjs` Frame: the real UX view, with the agreed items as extras.
2. The host seats the agreed items as extras of the view. `skills/ticket-swarm/webui/v2/shell/seat.mjs`

### Answer a ticket for a person

A demo is recorded, and the owner approves it or sends it back with words.

1. The owner opens the ticket and looks at its stories. `skills/ticket-swarm/webui/v2/views/execution/human-box.mjs` Frame: the box with the stories of the demo, Approve and Send back.
2. The server takes the answer and runs the swarm command. `skills/ticket-swarm/webui/server/webui-actions.mjs`
3. The ticket closes, or a child ticket with the words of the owner blocks it. `skills/ticket-swarm/runner/demo/demo-owner.mjs`

### Review a feature that is complete

The last ticket landed; the owner is pinged once, when the demo, the screens and CI are done.

1. The owner opens the feature and presses its landing. `skills/ticket-swarm/webui/v2/views/execution/landing-box.mjs` Frame: the box of the landing, with each step done.
2. The server takes the landing as an action. `skills/ticket-swarm/webui/server/webui-routes.mjs`
3. The server runs the swarm command of the landing. `skills/ticket-swarm/webui/server/webui-control.mjs`
4. The server builds the automerge argument of the landing. `skills/ticket-swarm/webui/server/webui-actions.mjs`
5. The landing catches up with main, waits for CI and for the demo, and walks the screens of the branch. `skills/ticket-swarm/runner/commands/automerge.mjs`

The owner then looks at the demo and at what changed, and presses Merge; the demo is the Execution view's lens, which no step above names.

### Answer what an agent asks

An agent needs a permission or an answer; the bell sounds, the owner answers it in the Inbox and the run goes on. On a phone there is no bell: the owner taps the Inbox tab, and opens the item from its row.

1. The owner opens the item and picks an answer. `skills/ticket-swarm/webui/v2/views/inbox/inbox.mjs` Frame: the detail of the item with its answers.
2. The server takes the answer as an action. `skills/ticket-swarm/webui/server/webui-routes.mjs`
3. The server checks the action. `skills/ticket-swarm/webui/server/webui-control.mjs`
4. The server writes the answer file. `skills/ticket-swarm/webui/server/webui-answer.mjs`
5. The decision has its answer, and the ask tool of the agent returns it. `skills/ticket-swarm/runner/pause/decisions.mjs`

### Run a command from the command box

The owner runs a command, such as Pause or Go to Remote control, from any view.

1. The owner presses Ctrl K, or the magnifier on the phone. `skills/ticket-swarm/webui/v2/shell/shell.mjs`
2. The owner types, and the box lists the commands that match. `skills/ticket-swarm/webui/v2/shell/command-box.mjs` Frame: the command box over the view.
3. The owner picks a command, and the page sends it. `skills/ticket-swarm/webui/v2/shell/commands.mjs`
4. The server takes the action. `skills/ticket-swarm/webui/server/webui-server.mjs`
5. The server runs the swarm command. `skills/ticket-swarm/webui/server/webui-control.mjs`

### Start a plain chat with Claude Code or Antigravity

The owner talks to an agent about the repo, with nothing of Delamain in the way.

1. The owner presses Chat in the title bar and picks Claude Code or Antigravity. `skills/ticket-swarm/webui/v2/shell/chat-chooser.mjs` Frame: the menu with the plain chats and Delamain.
2. An empty chat opens and says what the agent has and what it does not. `skills/ticket-swarm/webui/v2/shell/plain-window.mjs` Frame: the window with its four lines.
3. The owner writes, and the server takes the words. `skills/ticket-swarm/webui/server/webui-routes.mjs`
4. The server starts the agent with those words alone. `skills/ticket-swarm/webui/pet/pet-plain.mjs`
5. The owner starts a second chat, which stands beside the first. `skills/ticket-swarm/webui/v2/shell/plain-chats.mjs` Frame: two chats side by side.
6. The owner closes a window; its chat goes on as a bubble with its state. `skills/ticket-swarm/webui/v2/shell/pet-chats.mjs` Frame: the bubble by the orb.

### Start Claude Code or Antigravity in a terminal

The owner wants the program itself, not a chat.

1. The owner presses Chat in the title bar, then In a terminal, or the Antigravity row of that menu. A row that is off says why. `skills/ticket-swarm/webui/v2/shell/chat-chooser.mjs` Frame: the menu with the row.
2. The shell of the page takes the choice and starts a terminal for that program. `skills/ticket-swarm/webui/v2/shell/shell.mjs`
3. The page opens the terminal at the foot. `skills/ticket-swarm/webui/v2/shell/terminal-seat.mjs` Frame: the panel.
4. A new browser is asked for its code once, and the page opens the socket. `skills/ticket-swarm/webui/v2/views/terminal/terminal-wire.mjs`
5. The server takes the pair and opens the socket of the terminal. `skills/ticket-swarm/webui/terminal/terminal-routes.mjs`
6. The server opens the usual shell in the repo folder and types the name of the program. `skills/ticket-swarm/webui/terminal/terminal-host.mjs` Frame: the program in a tab with its name.

### Open the terminal from the status bar

The owner opens a shell of the machine from any view, without a chat.

1. The owner presses Terminal in the status bar, or Ctrl and the backtick key. `skills/ticket-swarm/webui/v2/shell/terminal-seat.mjs` Frame: the panel at the foot, with its first shell.
2. The terminal page asks for its code and opens the socket. `skills/ticket-swarm/webui/v2/views/terminal/terminal-wire.mjs`
3. The server takes the pair and the socket, and opens the shell. `skills/ticket-swarm/webui/terminal/terminal-routes.mjs`

### Check whether the repo is ready for agents

The owner reads what is left to set up and sets one thing up.

1. The owner opens the Health view and presses the button of a row that is not set up. `skills/ticket-swarm/webui/v2/views/health/health.mjs` Frame: how many things are set up, one tab per harness, the groups in two columns and the files of the three views.
2. A button that needs an agent opens a new Delamain chat with the prompt written; the owner presses Enter to send it. `skills/ticket-swarm/webui/v2/shell/agent-button.mjs` Frame: the new chat with the prompt in its box.
3. A button that needs no agent goes to the server, which runs the fix, then the checks again. `skills/ticket-swarm/webui/server/webui-routes.mjs`
4. The checks run in a child process. `skills/ticket-swarm/webui/health/webui-health.mjs`
5. The checks run. `skills/ticket-swarm/health/index.mjs`

### Run the guided setup of a repo

The owner goes through the setup of a repo, step by step, and sees which steps are left.

1. The owner opens Setup and reads the steps that are left. `skills/ticket-swarm/webui/v2/views/start/start.mjs` Frame: the steps in order, the next one open.
2. The server gives the steps and takes the drafts the owner says yes to. `skills/ticket-swarm/webui/server/webui-routes.mjs`

### Open a repo from the projects page

The owner starts Delamain outside a repo and opens one of their repos.

1. The owner opens the projects page and picks a repo. `skills/ticket-swarm/webui/v2/shell/projects-page.mjs` Frame: the repos you opened, and the three ways to a new one.
2. The server opens the repo at its own address. `skills/ticket-swarm/webui/server/webui-routes.mjs`
3. The server lists the repos and keeps the one that is opened. `skills/ticket-swarm/webui/home/webui-repos.mjs`

### Save a file from the editor

The owner edits a file of the repo beside the map, and saves it.

1. The owner edits a file in the editor panel and presses Save. `skills/ticket-swarm/webui/v2/views/editor/editor.mjs` Frame: the panel with the file and its saved mark.
2. The server takes the save. `skills/ticket-swarm/webui/server/webui-routes.mjs`
3. The server passes the save to the editor routes. `skills/ticket-swarm/webui/editor/editor-routes.mjs`
4. The file is written if it is unchanged since it was read. `skills/ticket-swarm/webui/editor/editor-files.mjs`

### Read the getting-started guide

The owner reads the steps from a repo to a merged ticket, in one page.

1. The owner opens the Guide view. `skills/ticket-swarm/webui/v2/views/guide/guide.mjs` Frame: the steps, the views by what they are for, and the words of the glossary.

### Change the pipeline

The owner edits the stages of the pipeline and saves the file.

1. The owner opens the Agents view and presses Edit team. `skills/ticket-swarm/webui/v2/views/agents/agents.mjs` Frame: the strand of the team, with an opening at each place where a stage or an agent can join.
2. The owner changes a stage and saves. `skills/ticket-swarm/webui/v2/views/agents/pipeline-editor.mjs` Frame: the strand of the draft and the settings of the stage.
3. The server takes the draft. `skills/ticket-swarm/webui/server/webui-routes.mjs`
4. The server checks the draft and writes the file. `skills/ticket-swarm/webui/agents/webui-pipeline-routes.mjs`
5. The file is checked against its schema. `skills/ticket-swarm/runner/pipeline/pipeline.mjs`

### Add a test machine

The owner gives Delamain another computer that runs the tests.

1. The owner opens the Machines view and presses Add a machine. `skills/ticket-swarm/webui/v2/views/machines/machines.mjs` Frame: a row per machine, and the box with the devices of the Tailscale network.
2. The owner picks a device, and runs the one command of its new row on it. `skills/ticket-swarm/webui/v2/views/machines/machine-row.mjs` Frame: the row with the command and the five steps of the dry run.
3. The server takes the machine. `skills/ticket-swarm/webui/server/webui-routes.mjs`
4. The server saves it, sends it the setup file and starts the dry run. `skills/ticket-swarm/webui/machines/webui-machines-routes.mjs`
5. The dry run connects, proves that failures show, runs the tests, and lets the machine join. `skills/ticket-swarm/runner/machines/dry-run.mjs`

### Read what the runs cost

The owner reads the spend and the results of the runs.

1. The owner opens the Insights view, picks a tab, and opens one agent, one feature or one day. `skills/ticket-swarm/webui/v2/views/insights/insights.mjs` Frame: the tiles, the charts and the tables.
2. The server takes the request. `skills/ticket-swarm/webui/server/webui-routes.mjs`
3. The server sums the spend and the rounds. `skills/ticket-swarm/webui/insights/webui-insights.mjs`

### Learn from the runs with the retro

The owner runs the retro from a Delamain chat and reads its lessons.

1. The owner presses Run the retro on the Lessons tab: a new Delamain chat opens with the prompt drafted, and the owner presses Enter. `skills/ticket-swarm/webui/v2/views/insights/retro.mjs` Frame: the Retro card with its lessons.
2. The chat runs delamain retro with the range of the view. `skills/ticket-swarm/webui/insights/retro-cli.mjs`
3. A headless agent reads the rounds and returns lessons. `skills/ticket-swarm/webui/insights/webui-retro.mjs`

### Apply a lesson of the retro

The owner applies a lesson, and its note goes into the file it names.

1. The owner presses Keep on a lesson, reads the change and presses Write it. `skills/ticket-swarm/webui/v2/views/insights/retro.mjs` Frame: the change of the lesson.
2. The server takes the request. `skills/ticket-swarm/webui/server/webui-routes.mjs`
3. The lesson routes apply the lesson. `skills/ticket-swarm/webui/insights/webui-lesson-routes.mjs`
4. The note is written into its file. `skills/ticket-swarm/webui/insights/webui-lesson-apply.mjs`

### See the repo as one world

The owner looks at the parts, the stories and the findings of the codebase. A phone shows the findings under the map, and they scroll together with the outline. Two fingers zoom and move the map there, also where a plan or a feature shows it.

1. The owner opens the Codebase view. `skills/ticket-swarm/webui/v2/views/codebase/codebase.mjs` Frame: the repo on its canvas, lit by a lens.
2. The server takes the request. `skills/ticket-swarm/webui/server/webui-routes.mjs`
3. The server makes the architecture snapshot of HEAD, once for each HEAD. `skills/ticket-swarm/webui/codebase/webui-codebase.mjs`
4. The map, the stories and the imports are read and checked. `skills/ticket-swarm/health/architecture/architecture.mjs`

### Accept a finding as it is

The owner agrees with an agent to leave a finding as it is, in the chat or in the grilling of a plan, or records it by hand. It leaves the map and the lists, with its reason kept.

1. The owner says yes to an exception, and the agent calls the tool; or the owner runs delamain findings accept. `skills/ticket-swarm/health/findings.mjs`
2. The finding, its reason and what it covers go in the list of the repo. `skills/ticket-swarm/health/architecture/architecture-accepted.mjs`

### Walk a story on the map of the app

The owner sees the places of the app and the ways between them on one canvas, and singles out one story. On a phone, two fingers zoom and move the canvas.

1. The owner opens the Design view. `skills/ticket-swarm/webui/v2/views/design/design.mjs` Frame: a card per place, an arrow per way, the stories by category.
2. The owner picks a story of a category. `skills/ticket-swarm/webui/v2/views/design/design-focus.mjs` Frame: the path of the story lit, each way with the number of its step.

### Step through a story with the keys

The owner follows one story step by step, by hand or by itself.

1. The owner presses Right, or Play to let the story walk by itself. `skills/ticket-swarm/webui/v2/shell/actions.mjs` Frame: the next step, its way drawn thicker, its shot at the side.
2. The view moves to the next step of the story. `skills/ticket-swarm/webui/v2/views/design/design.mjs`
3. The address says which step is lit. `skills/ticket-swarm/webui/v2/views/design/design-focus.mjs`

### Read a place of the map

The owner clicks a place and reads what it is for and which ways lead out of it.

1. The owner clicks a place. `skills/ticket-swarm/webui/v2/views/design/design.mjs` Frame: the place with its ways in and out, and what it is for.
2. The view lays out the places and the ways, and groups each view with its panels. `skills/ticket-swarm/webui/v2/views/design/design-layout.mjs`

### Commit what changed, block by block

The owner sees what changed on the map of the code and commits a part of it.

1. The owner opens Git. `skills/ticket-swarm/webui/v2/views/git/git.mjs` Frame: a mark on the block of each changed file.
2. The server reads the uncommitted files, the branches and the places. `skills/ticket-swarm/webui/server/webui-routes.mjs`
3. The owner opens a mark and stages one block. `skills/ticket-swarm/webui/v2/views/git/git-file-box.mjs` Frame: the diff in a box beside its block.
4. The owner writes the message and presses Commit. `skills/ticket-swarm/webui/v2/views/git/git-files.mjs` Frame: a note with Undo.
5. The server has git make the commit with what is staged. `skills/ticket-swarm/webui/git/git-routes.mjs`

### Free the disk of worktrees that nobody uses

The owner removes what is merged and unused, and loses no work.

1. The owner opens Clean-up. `skills/ticket-swarm/webui/v2/views/git/git-cleanup.mjs` Frame: each worktree as an area by its size, in three groups.
2. The server says of each worktree and branch if it is safe, needs a look or is in use. `skills/ticket-swarm/webui/git/git-routes.mjs`
3. The owner ticks the safe ones and reads what goes. `skills/ticket-swarm/webui/v2/views/git/git-acts-more.mjs` Frame: the links, the kept files and the folders that go.
4. The server keeps a copy, takes the links off and has git remove the folder without force. `skills/ticket-swarm/webui/git/git-routes.mjs`

### Read the rules of the interface

The owner reads the brand and the rules of the UI, and takes the mark, a lockup or the colours as a file.

1. The owner opens the UI view. `skills/ticket-swarm/webui/v2/views/ui/ui.mjs` Frame: the mark with its construction, and the sections of the rules.
2. The view draws the mark and its lockups. `skills/ticket-swarm/webui/v2/views/ui/ui-mark.mjs` Frame: the lockups, and what not to do with the mark.
3. Each colour of the stylesheet is measured on the canvas of both themes. `skills/ticket-swarm/webui/v2/views/ui/ui-tokens.mjs` Frame: the colours with their meaning and their contrast.

### Turn on Remote control and open Delamain on the phone

The owner turns on one switch and scans a code, and the same Delamain is on the phone.

1. The owner presses the mark in the title bar and turns on the switch. `skills/ticket-swarm/webui/v2/shell/remote-panel.mjs` Frame: the PC and the phone joined by a lit cable, the QR code, and who can get in.
2. The server takes the switch. `skills/ticket-swarm/webui/server/webui-remote-routes.mjs`
3. Each repo that is open gets its own lasting address, and the PC stays awake. `skills/ticket-swarm/webui/server/webui-remote.mjs`
4. Tailscale gets one port for each repo, never one that is public. `skills/ticket-swarm/webui/server/webui-tailscale.mjs`
5. The owner scans the code, and the server lets in only the login that owns the PC. `skills/ticket-swarm/webui/server/webui-trust.mjs` Frame: the phone lit, with its name.

### Set up Tailscale for Remote control

The owner does the steps that only they can do, once, and Delamain ticks each one. The steps only the owner can do (sign in to Tailscale, allow HTTPS certificates, add the phone) are in `docs/REMOTE.md`; they are no step here.

1. The owner opens Remote control before Tailscale is ready. `skills/ticket-swarm/webui/v2/shell/remote-panel.mjs` Frame: four steps, the next one marked, each with its link or its command.
2. The server answers the state of each of the four steps. `skills/ticket-swarm/webui/server/webui-remote-routes.mjs`
3. The server reads the state of Tailscale again and ticks the step; the switch opens when the first three are done. `skills/ticket-swarm/webui/server/webui-tailscale.mjs` Frame: the switch, ready to be pressed.

### Use Delamain from the phone

The owner does on the phone what they do at the PC, and turns Remote control off from there.

1. The owner presses the Delamain mark. `skills/ticket-swarm/webui/v2/shell/here-sheet.mjs` Frame: the Delamain sheet with the repo, the branch, what runs now and Remote control.
2. The server answers the list of the opened repos. `skills/ticket-swarm/webui/server/webui-routes.mjs`
3. The owner picks another repo, which opens at its own address. `skills/ticket-swarm/webui/home/webui-repos.mjs`
4. The owner turns Remote control off, and the page asks first. `skills/ticket-swarm/webui/server/webui-remote-routes.mjs` Frame: the question Turn off Remote control?
5. The server closes every address and removes the ports it added. `skills/ticket-swarm/webui/server/webui-remote.mjs`

### Run the app of the repo

The owner starts what an agent built and looks at it, beside their own version.

1. The owner presses Run app in the title bar, sees the command and presses Run it. `skills/ticket-swarm/webui/v2/shell/run-app.mjs`
2. The page asks the terminal socket of the server to start the app. `skills/ticket-swarm/webui/terminal/terminal-routes.mjs`
3. The server opens the terminal that runs the app. `skills/ticket-swarm/webui/terminal/terminal-host.mjs`
4. The server starts the app in that terminal and waits until its address answers. `skills/ticket-swarm/webui/run-app/run-host.mjs`
5. The server finds what can run in the repo. `skills/ticket-swarm/webui/run-app/run-found.mjs`
6. The owner opens the address, and stops the app with its whole process tree. `skills/ticket-swarm/webui/run-app/run-tree.mjs`

## The command line (Command line)

The `delamain` commands of the Command line part.

### Set up a repo

The owner bootstraps Delamain in a repo: skills, agents, labels, board and docs.

1. The owner runs delamain setup. `bin/cli.mjs` Frame: the help text, or the progress of the setup.
2. Setup copies or links the skills and agents, and makes the labels, the board and the docs. `bin/setup.mjs`
3. The readiness checks run and print. `skills/ticket-swarm/health/index.mjs` Frame: the checks by group with PASS, WARN and FAIL, and how many are set up.

### Check repo readiness

The owner runs the health checks and reads the result in the terminal.

1. The owner runs delamain health. `bin/cli.mjs` Frame: the checks by group with PASS, WARN and FAIL, and how many are set up.
2. The checks run. `skills/ticket-swarm/health/index.mjs`

### Run a swarm from the terminal

The owner starts a run of a feature.

1. The owner runs delamain swarm run, which runs the swarm command with its arguments. `skills/ticket-swarm/swarm.mjs`
2. The run starts. `skills/ticket-swarm/runner/commands/start.mjs`
3. The loop keeps the slots filled. `skills/ticket-swarm/runner/loop/loop.mjs`
4. A ticket runs its rounds in its worktrees, and lands on the base. `skills/ticket-swarm/runner/loop/ticket.mjs`
5. The round merges and the gates run. `skills/ticket-swarm/runner/merge/gates.mjs`

### Follow a run in the terminal

The owner follows the event log of a run.

1. The owner runs delamain swarm watch, which runs the swarm command with its arguments. `skills/ticket-swarm/swarm.mjs`
2. The command of the runner is found. `skills/ticket-swarm/runner/commands/commands.mjs`
3. The events of the run print as they come. `skills/ticket-swarm/runner/commands/watch.mjs` Frame: the events of the run, one per line.

### Open the Web UI

The owner starts the server and opens the page.

1. The owner runs delamain webui, and the launcher starts the server. `skills/ticket-swarm/webui.mjs` Frame: the address of the page.
2. The server serves the page and streams the view model. `skills/ticket-swarm/webui/server/webui-server.mjs` Frame: the Execution view with its bars.
3. While Remote control is on, the server joins it with the address this repo had before. `skills/ticket-swarm/webui/server/webui-remote.mjs`

### Run the unit tests

The owner runs every test that is not end-to-end.

1. The owner runs npm run test:unit. `bin/test-unit.mjs` Frame: the test results of node --test.

### Play a recorded run in the demo

The owner runs the demo of a recorded run, with no agent, no GitHub and no network.

1. The owner runs delamain demo. `skills/ticket-swarm/journeys/tape/demo.mjs` Frame: the demo with its chapters and a Play button.
2. The demo serves the recorded run as the Web UI. `skills/ticket-swarm/journeys/tape/play.mjs`

## The board command (Board)

The board command of the Board part, which the owner runs through `delamain board` and an agent runs as `board.mjs`.

### Move a ticket on the board

The owner sets the Status of a ticket.

1. The owner runs delamain board with a status. `bin/cli.mjs`
2. The command updates the board. `skills/update-gh-board/board.mjs` Frame: the ticket and its new Status.
3. The library sets the field through gh. `skills/update-gh-board/github.mjs`

### Set the planned model of a ticket

An agent gives a ticket its Planned model with the rubric of the `update-gh-board` skill.

1. The agent runs board.mjs planned. `skills/update-gh-board/board.mjs` Frame: the ticket and its Planned model.
2. The library sets the field through gh. `skills/update-gh-board/github.mjs`

## The check command (Coding standards)

The gates of the Coding standards part, which `npm run check` and `delamain check` run.

### Run the gates of the repo

The owner runs the formatting and lint gates.

1. The owner runs npm run check, and the gates run in order. `skills/setup-coding-standards/check.mjs` Frame: each gate with its result.

## The skills (Skills and agents)

The slash commands of the Skills and agents part, in an agent CLI.

### Run a swarm with the skill

The owner asks the agent to run the swarm of a feature.

1. The agent reads the skill. `skills/ticket-swarm/SKILL.md` Frame: the agent says what it will run.
2. The agent runs the swarm command. `skills/ticket-swarm/swarm.mjs`
3. The run starts. `skills/ticket-swarm/runner/commands/start.mjs`

### Map the codebase

The owner asks the agent to write or update the map and the stories of the repo.

1. The agent reads the skill. `skills/map-codebase/SKILL.md` Frame: the agent names the surfaces it found.
2. The agent writes the map and the stories. `docs/MAP.md` Frame: the diff of the map and the stories.

### Read the design spec of a repo

The owner runs the design spec of the repo, for its web, mobile, desktop or command line code, and reads the verdict.

1. The owner runs delamain design. `skills/design-spec/spec.mjs` Frame: the report with its verdict, and the failure points with their file and line.

## Init and setup (Command line)

The commands that install Delamain into a repo.

### Install the skills into a repo

The owner installs the skills and agents for Claude Code or Antigravity.

1. The owner runs delamain init. `bin/init.mjs` Frame: the list of the skills and agents that were copied or linked.
2. Init finds the Claude Code command and says whether it is there. `skills/ticket-swarm/runner/interface-commands.mjs`

### Bootstrap a repo

The owner runs the whole setup in one command.

1. The owner runs delamain setup. `bin/setup.mjs` Frame: the progress of each step of the setup.
2. Setup makes the project board, and the checks read the board settings it wrote to docs/agents/board.json. `skills/update-gh-board/board.mjs` Frame: the checks by group with PASS, WARN and FAIL, and how many are set up.

## The Web UI benchmark (Web UI benchmark)

The timing of the Web UI, printed in the terminal.

### Time the Web UI

The owner runs the benchmark and reads the four target numbers.

1. The owner runs npm run bench:webui. `skills/ticket-swarm/webui/benchmark/webui-bench.mjs` Frame: the four target numbers of the cold loads, warm moves, clicks and server stalls.
2. The benchmark reads the page from inside with a probe. `skills/ticket-swarm/webui/benchmark/webui-bench-probe.mjs`

### Time the Web UI on a large repo

The owner runs the benchmark on a repo of the size of a real product and reads how the crowded views answer.

1. The owner runs npm run bench:webui -- --scene large: the benchmark makes the large repo and its board, and presses every control of every view and of every feature. `skills/ticket-swarm/webui/benchmark/webui-bench.mjs` Frame: the frames of the Codebase canvas for each gesture, with the time of one paint.
2. The benchmark writes the numbers of the scene for the Design view. `skills/ticket-swarm/webui/benchmark/perf.mjs`

### Read the speed of the app on its map

The owner picks a load in the Design view and reads which places are slow and which controls do not answer a press.

1. The owner picks Large in the head of the Design view. `skills/ticket-swarm/webui/v2/views/design/design.mjs` Frame: each place with its chips; a red or amber dot on a place over its budget.
2. The view puts the numbers of the load on each place, and a red box on each control that did not answer at once. `skills/ticket-swarm/webui/v2/views/design/design-perf.mjs` Frame: the place opened, with the list of the controls in the side.

## The journeys (Journeys)

The shots and clips of the Web UI on a demo repo.

### Build the journeys

The owner builds the shots of each story and reads them on a board page.

1. The owner runs delamain journeys. `skills/ticket-swarm/journeys/capture.mjs` Frame: the board page with a shot per step.
2. The demo repo is written for the app to run on. `skills/ticket-swarm/journeys/demo.mjs`

### Walk the stories on a target of the app

The owner reads the same map on the screens of a phone, with what a phone does not reach in red.

1. The owner runs delamain journeys. `skills/ticket-swarm/journeys/capture.mjs` Frame: the board page with a shot per step and per variant.
2. Each story is walked once for each target of the app in each colour scheme. `skills/ticket-swarm/journeys/targets.mjs` Frame: the same map on the screens of a phone.
3. Three tests walk every story on Mobile web, and fail on a step that failed, diverged or was not reached, or that is left out for another reason than the keyboard or the PC. `skills/ticket-swarm/fixtures/phone-walk.mjs`

### Write the map of the app

The places and the ways of the stories are written for the Design view, one map per variant.

1. The owner runs delamain journeys. `skills/ticket-swarm/journeys/capture.mjs`
2. The places, the ways and the controls of each shot are written to the map. `skills/ticket-swarm/journeys/places.mjs` Frame: a box over each control of each shot, dashed where no story presses it.

### Check that the stories miss no control

The owner runs the gate and reads which controls of the app no story presses and nobody explained.

1. The owner runs npm run journeys:check. `skills/ticket-swarm/journeys/completeness.mjs` Frame: the controls that no story presses, by view, and the controls whose reason is out of date.
2. The gate reads the map of the stories for the controls that a story pressed. `skills/ticket-swarm/journeys/places.mjs`
