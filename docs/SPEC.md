# Delamain Web UI: UI and UX spec

Status: parents 1 to 3 of section 11 are built. It replaced the first one-page Web UI (v1).

- Mock: [`mock.html`](mock.html). Open the file in a browser. It has sample data and no server. Views: `#map` `#feature` `#inbox` `#plan` `#agents` `#insights` `#codebase` `#health`. Query: `?theme=light|dark`, `?still` (no demo loop), `?sel=316` (open the inspector). The Feature view runs a demo loop: a ticket lands, the next one is unblocked, an agent goes to it. The thinking orbs load only over http: run `python -m http.server 8765` in the repo root and open `http://127.0.0.1:8765/docs/mock.html`. Opened as a file, the mock shows a ring with a moving dot in their place.
- Screenshots: [`mocks/`](mocks). The mock is the reference for sizes, colours and spacing. This file is the reference for behaviour.

## 1. Goal

Run a coding project from one page: plan a feature, start it, watch it, answer it, learn from it.

What is wrong in v1:

- It shows one run at a time. No view shows all the features.
- Seven panels have the same weight. Alerts stack as banners with shell commands.
- The tier of a ticket is 9 small segments with no label.
- Events and worktrees are separate lists. The user joins them to a ticket by its number.
- It does not show blocking relations, what the agents are good at, the cost history, or the state of the repo.
- A new feature starts in a terminal.

## 2. Art direction

Three rules. Each one answers one question.

1. **VS Code is the shell: where things are.** Activity bar, command palette, side inspector, bottom panel, status bar.
2. **GitHub is the vocabulary: what state things are in.** State colours, issue and PR icons, chips, underlined tabs.
3. **The graph is the content: what happens next.** Work flows from left to right and ends in `main`.

### Shapes

One shape has one meaning in every view.

| Shape             | Meaning                                     |
| ----------------- | ------------------------------------------- |
| Rounded rectangle | Work: a ticket, a feature, a decision       |
| Orb               | An AI agent that thinks now (4.9)           |
| Hexagon cell      | An agent of the swarm, in the hive mark     |
| Coloured label    | A model: Haiku, Sonnet or Opus              |
| Person icon       | A person                                    |
| Pill              | A git ref or a PR                           |
| Line              | "blocked by", drawn from blocker to blocked |
| Left colour bar   | The state of the work                       |

### Brand mark

Delamain's brand mark is an escalating three-hexagon triad (`skills/ticket-swarm/webui/v2/shell/logos/delamain.svg`, `viewBox="8 8 48 48"`, true transparent `evenodd` cutouts) encoding the three model tiers in ascending size (Haiku bottom-left, Sonnet top-left, Opus right apex) with uniform 2.6 px gutters, paired with the bold tracked-uppercase `DELAMAIN` wordmark (`0.14em` tracking). It uses vibrant tier tokens (`--brand-haiku` `#4c8c00` / `#82c91e`, `--brand-sonnet` `#0891b2` / `#22b8cf`, `--brand-opus` `#c2255c` / `#e64980`) so ticket and orb tier tokens stay unchanged. The titlebar mark rests still while idle and runs a gentle Haiku → Sonnet → Opus cascade pulse (`data-live="true"`) while at least one swarm run is live (off under `prefers-reduced-motion`). The same SVG serves as the browser tab favicon.

### Provider icons

Wherever a Provider's icon shows, it is the logo its owner publishes (`webui/v2/shell/logos/<id>.png`: Claude Code and Antigravity), never redrawn or recoloured. A Provider with no logo shows a neutral icon.

### Colour

One colour has one meaning. Text never uses a state colour alone: an icon or a word goes with it.

| Token      | Light / dark          | Meaning, and nothing else            |
| ---------- | --------------------- | ------------------------------------ |
| `--grey`   | `#636c76` / `#7d8590` | Blocked or held (dashed border)      |
| `--text`   | `#1f2328` / `#e6edf3` | Ready: waits for a slot              |
| `--blue`   | `#0969da` / `#4493f8` | In progress, live, the selected item |
| `--purple` | `#8250df` / `#a371f7` | In review, PR                        |
| `--green`  | `#1a7f37` / `#3fb950` | Done, PASS                           |
| `--amber`  | `#9a6700` / `#d29922` | Needs you. v1 also used it for Ready |
| `--red`    | `#cf222e` / `#f85149` | FAIL, stopped, died                  |

Each model has one colour. The colours sit in the gaps between the state colours. A model colour shows on four things only: the label of the model, the orb of an agent on that model, the cell of that agent in the hive mark (5.6) while it thinks, and the series of that model in a chart.

| Token      | Light / dark          | Model  |
| ---------- | --------------------- | ------ |
| `--haiku`  | `#467500` / `#7fae28` | Haiku  |
| `--sonnet` | `#04758a` / `#2aa9bd` | Sonnet |
| `--opus`   | `#b5267a` / `#d24d96` | Opus   |

Each state and model colour has a contrast of 4.5:1 or more on the canvas of its theme, and each brand colour 3:1 or more; the UI view (5.15) shows the numbers and a unit test holds them. The three pass the palette validator in both themes (all pairs, colour-blind checks included). The label always shows the name or the letter, so the model never depends on colour alone.

Surfaces: chrome `#010409`, canvas `#0d1117` with a dot grid, panel `#161b22`, line `#30363d` (light: `#eaeef2`, `#f6f8fa`, `#fff`, `#d0d7de`). A chart with one series uses blue.

### Type, space, motion, sound

- UI text: `Segoe UI Variable Text`, then the system font, 13 px. Ids, branches, commands and file names: `Cascadia Code`, 12 px. Section labels: 11 px capitals.
- Space on a 4 px grid. Radius 6 px for controls, 8 px for nodes, 12 px for lanes and cards.
- Motion shows a change of state and nothing else. No motion loops on idle items: the hive mark (5.6) moves only for the agents that think now. With `prefers-reduced-motion`, a change shows as a 1 s highlight.
- Sound stays as in v1 and plays only for a new Inbox item.

## 3. Shell

![Map](mocks/01-map.png)

| Part         | Content                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Title bar    | Delamain brand mark (pulsing while a run is live), `DELAMAIN` wordmark, and repo name (it opens the repo menu, 5.16). Command box (`Ctrl K`): go to a ticket, run any action. **Refresh**: an icon with the time of the last read. The **bell** with the Inbox count: it opens the Inbox tray (5.4). **New feature** (opens Plan). No button is there without an action.                                                                                            |
| Activity bar | Home first, then the places in three groups, each named for its axis of the work: Architecture (the Codebase view), UX (Design) and UI; Execution (the Map) and Agents; Health and Insights. Planning (the Plan view) is a tab on a phone only. The addresses keep the names of the views (`#codebase`, `#design`, `#map`, `#plan`). Health shows its score. The Inbox and the Plan view open from the title bar; below 900 px each has a tab here (section 9).     |
| View         | The selected view.                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Inspector    | Right side, 24 rem. Opens for a selected ticket. Also holds the orchestrator chat.                                                                                                                                                                                                                                                                                                                                                                                  |
| Hive bar     | Bottom of Feature. One cell per agent at work, one per gate the runner has in progress, one per free slot, and the slot stepper. On the Map each lane has its own hive (5.1); a bar under the Map shows only the runs and orchestrators of no lane.                                                                                                                                                                                                                 |
| Panel        | Closed by default (`Ctrl J`). Tabs: Log (the raw run log of v1), Output (the output of actions).                                                                                                                                                                                                                                                                                                                                                                    |
| Status bar   | Lead segment, Provider badge, live runs, agents and free slots (beside the agent count, the runner's gates and the lock waits: `#318 tests 62% · #315 2nd for lock`), plan usage meter (the highest used share across Providers, with its name), spend today and per hour, last event. Each fact is in one place: the Health score is in the activity bar, the time of the last read on Refresh, the Inbox on the bell, and how far a branch is behind in its lane. |

The lead segment of the status bar takes the colour of the worst state: red (a runner died or a ticket stopped), amber (something needs you), blue (live), grey (idle). A click opens the Inbox. This is the VS Code debug-colour idiom.

A control that sends a command shows it from the press on (`shell/pressed.mjs`): it is dimmed with a spinner and marked busy (`data-sent`, `aria-busy`) until the answer of the server, a second press on it does nothing, and a redraw of the view keeps the mark on the control with the same words. A checkbox shows the mark on its label. So no press waits for its request with nothing on screen.

## 4. Components

### 4.1 Tier badge

The tier is the model and the effort of a round. It is the answer to "how hard is this ticket for the agents".

- A **label** in the colour of the model, like a GitHub label: tinted fill, thin border, the name of the model.
- Three **bars** of rising height inside the label show the effort, like a signal meter: 1 lit is `medium`, 2 is `high`, 3 is `xhigh`.
- A full node adds the word of the effort (`[Sonnet ▂▄▆] high`). A mini node shows the letter and the bars only (`[S ▂▄▆]`).
- `↑2` in amber shows that the ticket climbed 2 rungs above its planned tier.
- A ticket planned for a person shows a grey label with a person icon.

### 4.2 Ladder rail

The inspector shows all 9 rungs as bars of rising height in 3 groups (Haiku, Sonnet, Opus), each in the colour of its model with its label below. Rungs below the planned tier are dim. A failed rung is red with `✕`. The current rung is solid with `●`. The text says the tier, `rung 2 of 9` and `7 left before a stop`.

### 4.3 Round pips

One mark per round, in order: `✕` red is a FAIL, `≈` amber is a soft FAIL, `●` blue is the running round, `✓` green is the PASS. The marks differ in shape, not only in colour.

### 4.4 Phase track

One segment per stage of the pipeline the ticket runs (five by default: build (coder and tester), merge, gates, review, land; a unit can drop or add stages). A ticket that nobody has taken up (blocked, held, or ready with no round and no step) has no track, only the line: its unit and so its stages are not known yet. Done segments are dim, the active one shimmers. The line below names the active phase and its time (`review · 3m`), or says why nothing runs (`blocked by #316`, `ready: waits for a free slot`, `waits for you`).

### 4.5 Ticket node

264 × 132 px. Rows: state icon, number and title (2 lines at most); phase track and phase line; tier badge, round count and pips, cost; then one foot line. While a model works on the ticket, the state icon is its orb. The foot line shows the agents at work (role, last tool), or the runner step, or the reason the ticket needs you.

While the runner tests the ticket (step `gates`, no agent at work), the state icon is the **gate mark** (4.9): a ring around a flask that fills with the progress of the gate. The model gives it as `ticket.gate` (`gateOf` of `webui-gate-progress.mjs`, from the progress file `.claude/swarm/gates/<run>-<n>.json` of the runner): `{ mode, pct, done, total, cmd, i, of, eta, elapsedMs, recent, end }`, with `i` of `of` the command that runs, counted from 1, and `eta` the ms left when known. `pct` is `doneMs / totalMs` in `count` mode, or the elapsed time over the median of past runs, at most 95, in `estimate` mode. A file of another step, or one that ended more than 15 s ago, gives no gate. The phase line reads `gates · 62% · 2/3` (the text of the mark, then the command i of n) and the foot line `runner <command> · ~1m 40s left`.

**End states.** When `gate.end` appears, the ring takes its end state and holds it until the ticket's step moves on: on pass it closes green with a short burst, on fail it turns red with a short shake (`gatePass`, `gateFail` of the change feed, once per end; a replay of the same snapshot plays nothing). With `prefers-reduced-motion` the mark takes the end state with no motion.
While the ticket waits for a test lock (`ticket.lockWait` `{ name, since, ahead, queue, holder }`; `ahead` counts the live waits before it, `queue` gives their tickets, and `holder` is `{ ticket, role, testing }` of the oldest live hold, with `testing` when the runner holds it; dead pids count for nothing) and no agent works on it, the state icon is the gate mark in its `waiting` mode, and the node shows where it stands. A bubble at the top right reads `⧗ 2nd in line`, with one dot per wait before it (`queueBubble` of `v2/views/feature/node.mjs`). The phase line reads `gates · waiting 1m 20s`. The foot line names who is ahead: `behind #318 (testing) · #316`. An agent that waits for a lock (a `lock-wait/<pid>.json` that is no runner's) carries `lockWait` `{ name, since, ahead }` in the agents model; its orb has the `lock` pattern, and its cell in the foot line and in the hive bar shows the same bubble. The status bar reads `#315 2nd for lock` (4.8).

| State        | Look                                         |
| ------------ | -------------------------------------------- |
| Blocked/held | Grey bar, dashed border, lock icon           |
| Ready        | White bar, issue icon                        |
| In progress  | Blue bar; the orb of the agent as state icon |
| In review    | Purple bar; the orb of the reviewer          |
| Done         | Green bar, content at 72% opacity            |
| Needs you    | Amber border and a slow amber halo           |
| Stopped      | Red border, stop icon                        |

A ticket planned for a person (`Human`) wears a **coin** at the top right corner of its node and of its mini node (4.6): a person icon and the number of open tickets that wait behind it, through any chain of blockers. The coin is light and neutral while the ticket waits on others, and amber and pulsing once it is ready and nobody has taken it: from then on the swarm cannot move past it. It has no colour of its own, because pink, purple and teal already mean agents and review. The tooltip says the same in words. A done ticket has no coin. Only the coin of a full node is a button: clicking it (or pressing Enter or Space on it) opens the Proof viewer (5.11) of the ticket's `human-<n>` milestone, and does not select the node. A ready ticket (no open blocker) with no proof of its own opens the newest proof of its parent instead; a waiting one does not, so its viewer reads `No proof yet.` A mini node's coin (Map, loose tickets, zoomed-out canvas) is a mark with no action of its own.

### 4.6 Mini node

160 × 56 px, for the Map. Line 1: number and title, cut. Line 2: the phase track (4.4). Line 3: the active phase and its time while the ticket runs, else the state word; then the round. While agents work on the ticket, the orb of each one (20 px, 4.9) hovers at the top right corner of the node, like a bee at its flower; a paused or lock-waiting one is still, and so are all with reduced motion. While the runner tests the ticket and no agent works on it, the gate mark (4.9) sits at that corner instead, at mini size (20 px).

### 4.7 Edges and the land node

- An edge goes from the right side of the blocker to the left side of the blocked ticket.
- Grey dots: the blocker is open. Green line: the blocker is done. Blue moving dashes: the blocker is done and the ticket runs.
- Each graph ends in a **land node** (a pill): `PR → main, opens at 9 of 9`, then `PR #309, ready for review` in purple.
- The **end gates** (the full suite the runner runs on the base after a run's last ticket; `state.endGates = { phase, base, sha, since, ms, failedCmd, tail }`, model `run.endGates`) show in the land node. While `running`: a purple ring with the gate mark (the `end` progress file), `full suite · 62%` and `~3m left`. Then a green `full suite passed · 4m 12s`, or a red `full suite failed: npm test` with the tail as tooltip. The four land bars stay.
- A **landing** (`p<n>-landing.json`, all tickets done) shows in the land node: four bars (catch up, tests, CI, merged; green done, blue pulsing running, red stuck) and one line (`tests · 8 min`, `CI 2/3 · 4 min`, `merged`; `CI failed`, `held`, `tests failed`, or `runner died` after 2 minutes with no beat), with the reason as tooltip. The lane chip reads `landing`, `waiting for CI` or a red `held`. While a landing runs, the Inbox has no PR ready item.
- A parent with a **catch-up** shows a banner on its lane in place of the chip: 8 dots for the steps of the catch-up (done green, the running one pulsing), the running step with its time (`Gates · 1m 10s`) and `pass 2` during a re-sync. A failed or died catch-up shows it red with the step it failed at (`Failed at Gates`). A click opens the Feature view (`?catchup=open`) with the catch-up panel expanded.
- Layout: columns by dependency depth, a ticket goes one column after its last blocker. An edge that skips a column goes around the nodes.

### 4.8 Hive bar

One cell per agent: its 40 px orb (4.9, the colour of the model), role, ticket, last tool call in mono. The slots of a run (`skills/ticket-swarm/swarm.mjs slots`) are an agent budget, not a count of tickets: no more agents run at once than the run has slots, whatever their tickets, and an agent that has no slot yet waits (the runner's `AgentGate`) and has no cell. One dashed ring per free slot, so a slot that no agent uses is an empty ring, with the ticket it takes next or `nothing is Ready`. The stepper changes the slots of the run, one click per step (same request as `swarm.mjs slots`). A count the runner has not taken is marked `pending: <now> → <k>`; the runner takes it within a few seconds and starts Ready tickets for the new slots. The last cell shows the highest used share of a plan limit across Providers, with the name of that Provider; there is no such cell when no run read one. A redraw changes the stepper in place, so agent activity swallows no click. The hive bar is the stage of the orbs: all the agents that think are in one row. A "Gates at once" stepper beside it sets how many gates run at once on this machine (`.claude/swarm/test-slots.json`, 1 to 16; the `testSlots` action, `run.tests.gates = { now, pending, max }`); it shows `1 → 2` while a change is pending, and a raise lets a waiting gate in at once. A "Files per gate" stepper next to it sets how many test files one gate runs at once, for the whole run (`swarm.mjs test-slots --files m`, 1 to the CPU count, `--files default` removes it; the `testSlots` action takes `{ files }`; `run.tests = { gates, files: { now, pending, max }, cpus }`). The runner gives each gate command `SWARM_TEST_JOBS=<files>` (read on each gate, so a change applies to the next gate); with the default it is unset and `bin/test-unit.mjs` keeps CPUs − 1, shown as `auto (23)`. When gates × files is over the CPUs the hive warns: `3 × 12 files > 24 CPUs: tests will slow each other`. Per ticket: `swarm.mjs test-jobs <key> <n> <m|default>` writes `<key>.jobs-<n>.json`; `tick()` stores it as `T.testJobs` (`default` removes it) and logs `#n test files at once: m`, and the gates of that ticket get `SWARM_TEST_JOBS=<testJobs>` instead of the run-wide `files`. The inspector menu "Test files at once" (Default, 1 to CPUs) posts the `testJobs` action `{ n, value }`; `ticket.testJobs` is in the model.

The runner and the lock waits have cells too (`barsModel` of `webui-hive.mjs`). `hive.runners` lists each gate a live run has in progress, from its progress file `gates/<key>-<label>.json`: `{ key, parent, ticket, label, gate }`, with `label` `gates` for a ticket and `catchup` or `end` for the gates of a parent (whose ticket is the parent); a gate that ended over 15 s ago is gone. Each has a runner cell after the agents (`runnerCell` of `v2/shell/hive.mjs`): the mini gate mark (4.5), `runner · #318 gates`, the running command with its share (`npm run test:unit · 62%`) and a thin bar. It takes no slot, so the free count stays the same; a click opens the ticket. A redraw updates a runner cell in place, like the steppers. `hive.waits` lists each live lock wait: `{ ticket, by, role, name, ahead, since }`, `by` `agent` or `runner`. The cell of an agent that waits for a lock has the `lock` orb and the bubble `⧗ 2nd in line`. Neither list is in the model while it is empty. The status bar (`agentsText` of `v2/shell/status.mjs`) reads them beside the agent count: `1 agent · #318 tests 62% · #315 2nd for lock · 1 free slot`; with no agent at work the count gives way to them.

### 4.9 Thinking orb

v1 has animated orbs (`vendor/thinking-orbs`). In v2 **the orb is the agent.** It has no frame: the dots are the mark. An orb shows that a model thinks now, which model, and what kind of work it does.

| Rule                    | Detail                                                                                                                                                                                                                                                                                                               |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The colour is the model | Haiku, Sonnet or Opus colour. An orb with no model (the mark of a role, the brand) is white or blue.                                                                                                                                                                                                                 |
| The pattern is the work | Coder `working`, tester `composing`, reviewer `searching`, merger `weaving`, optimizer `solving`, orchestrator `connecting`. Claude waits for you in Plan: `listening`.                                                                                                                                              |
| Never a spinner         | A load, a gate or a git command is not thinking. It uses the phase track.                                                                                                                                                                                                                                            |
| No frame, no glow       | The orb sits on the surface like an icon. It replaces the icon of the thing that thinks; it is never an extra ornament.                                                                                                                                                                                              |
| 20 px or more           | Below 20 px the dots do not read. A small orb gets more ink (alpha × 2 at 28 px or less).                                                                                                                                                                                                                            |
| One orb per thing       | A ticket node has one orb (its state icon) even with two agents. Each agent has its own orb: in the hive bar, and on the Map at the mini node of its ticket, where its hive cell keeps a ring in the colour of its model.                                                                                            |
| It slows                | Pause and lock wait: the orb drifts at a tenth of its speed (`shaping`, the `lock` pattern, for a lock). A stopped or dead orchestrator: the orb holds one frame. Its speed eases between the two, it never jumps. The agent ends (its process has exited, not only returned its result): the state icon comes back. |
| One loop                | One animation loop paints all orbs. It stops when the tab is hidden. Reduced motion or "animations off": one still frame.                                                                                                                                                                                            |

Places and sizes:

- Brand mark in the title bar: 24 px, blue. It moves while a run is live.
- Lane hive on the Map: the orchestrator of the feature, 40 px, in its cell; it moves only during a turn.
- Ticket node: 20 px, in place of the state icon, in the colour of the model. Mini node: 20 px per agent, at its corner.
- Hive bar: 40 px, one per agent at work.
- Inspector: 32 px on the running round, beside the role and the last tool.
- Plan: 32 px on a fact lookup; 28 px `listening` in the answer box while Claude waits; 96 px in the session while Claude writes the next round.
- Insights: 96 px in the Retro card while the retro runs.
- Agents: 28 px on each agent row, 22 px on each agent of a stage card, 32 px in the head of the agent inspector. With no agent of the role at work it is white and still, as the mark of the role. In the assistant canvas: 20 px on a lookup, 24 px `listening` in the ask box.
- A free slot has no orb. A dashed ring with no motion says "idle".

**The gate is a ring, not an orb.** The runner is no model, so a ticket at its gates has no breathing orb. It has the gate mark (`v2/views/feature/gate-mark.mjs`): an SVG ring around a flask with rising bubbles, in the colour of its mode. `count`: a solid arc and `62%`. `estimate`: a dotted arc and `~62%`. `unknown` (no count, no past run): a spinning arc and the elapsed time, never a made-up percentage. `waiting` (the ticket waits for the test lock): an amber dashed full ring that turns slowly, a still flask, `⧗` and its place in line (`2nd in line`). `pass`: a green full ring and a tick. `fail`: a red ring, stopped where it was, and a cross. Sizes: `node` (30 px, the state icon), `mini` (20 px, at the corner of a mini node) and `big` (108 px, with the text and a second line inside). A new snapshot changes the arc and the text of the same element (`updateGateMark`); a redraw of the node takes its mark again, and the motion takes its phase from the clock, so it never restarts. With reduced motion nothing spins, turns or bubbles; the arc still shows the value.

### 4.10 Round flow

The swarm runs each ticket in rounds. The text of this loop is in `.claude/skills/ticket-swarm/SKILL.md` ("What the script does"). No diagram of it exists today. The round flow is that diagram, live, for one ticket.

- Nodes, from left to right: **coder** and **tester** side by side (they run in parallel), then **merge**, **gates**, **review**, **land**.
- A node is done (green border, tick), active (state colour ring; the orb of the agent when a model works), not run in this round (dashed, `not rerun`), or to do (dashed, grey).
- A FAIL draws a red dashed arrow from the step that failed back to each role that the findings name: from review to the coder, to the tester, or to both; from gates to the workers. The arrow has the round and its mark (`R1 ✕`, `R2 ≈`).
- A ticket with the line `Tests: none` has no tester node. A merge that needs the merger agent shows its orb on the merge node.
- The phase track of a node (4.4) is the same flow on one line, with no back arrows.
- Today the loop is fixed in the runner code. [`PIPELINE.md`](PIPELINE.md) is the scope of an editable pipeline: the loop as one data file that the runner reads and the Web UI draws and edits. The round flow and the phase track draw the pipeline of the run (the default loop above with no copy); until the editor, they are read-only.

## 5. Views

### 5.1 Map: all the features

The home view. It answers: what runs, what waits for me, what is next.

- `main` is a vertical trunk on the left. Each feature (a parent ticket) is a **lane** that leaves the trunk. The colour of the branch line is the state of the lane.
- Lane head: state icon, number, title; a runner chip (`live 1h 12m`, `runner died 14m ago`, `PR #309 waits for you`, `not started`); a `needs you` chip; a segmented bar of the child states; `2 of 9 done · $3.63 · 3 behind · parent/312`.
- Lane body: the graph of the child tickets as mini nodes, with edges and the land node.
- Lane action, only when one is due: **Delegate** (5.9), **Review PR**.
- Lane hive, along the bottom of a lane that has one: the cell of its orchestrator (state in words, green during a turn and red when dead, spend, last action, **Bring back** when dead), the slot stepper while its run is live and selected, one cell per agent at work and one ring per free slot (4.8). The orb of an agent is at its ticket (4.6). The lane of a dead orchestrator has a red branch line. While a pointer is down in a lane hive the Map does not redraw, so a redraw takes no click.
- In the Delegate dialog, a picker names the Provider (its icon beside each name, §2), preselected to the repo default. An unavailable one (no CLI, or no skills) is disabled with the reason and the fix. It is locked to the saved Provider while the run has unfinished tickets. The blocking health checks at start include the CLI and skills of the selected Provider. When a blocking check of the saved health result fails, a start with no override runs the checks again and judges the fresh result. A plan publish and a quick ticket also run them again.
- Beside the picker, a **use backup** switch takes the repo default (`swarm.backup`). A live feature run keeps the picker and the switch on its lane: a change of priority or switch applies from the next ticket attempt (`swarm.mjs provider`). The ticket inspector lists the Provider of each attempt, and the time and reason of each switch.
- The Provider badge of the status bar opens a menu that changes the repo default. It writes `swarm.provider` in `docs/agents/board.json` (a file change in git, for everyone once committed); flat `swarm.modelMap` and `swarm.coAuthor` move to `swarm.providers.<old>`. Saved runs and chats keep their Provider.
- When a swarm switches to its backup, the Orchestrator starts a new session there (its runner keeps the priority `--provider`), and returns once no ticket runs on the backup. Its chat shows the earlier sessions too. A stopped Orchestrator stays stopped; chats and Plan sessions do not move.
- Every Provider tag (runs and chats) and the status bar badge show the mode: `auto`, or an amber **Turbo** warning (every action is approved, only the deny list is refused), which the picker, the menu and the chat notes spell out.
- One live runner per parent. A second start of the same parent, even at the same moment, refuses and names the live runner (pid and command). The runner of a delegated feature cuts a new `parent/<n>` from the default branch fetched from origin, not from the checkout. No swarm step moves the local default branch.
- Order: lanes that need you, live lanes, lanes with a PR, planned lanes. Then **Loose tickets** (no parent). Then **Shipped**: one line per merged feature, as a commit dot on the trunk (tickets, rounds, cost and age, one column each; the logo of its Provider; an icon that opens the feed of its orchestrator). The filter All shows the newest 8 and **Show N more**. A line opens the GitHub issue of its feature in a new tab; with no repo known it is not a link.
- Filters: All, Live, Needs you, Planned, Shipped, each with its count; a count of 0 does not show. Beside them, one dot per ticket state, with the word as its tooltip.
- Wrong target: when the newest PR from `parent/<n>` does not target the default branch, the lane head, the Feature head and the shipped line show `PR #<pr> targets <target>, not <expected>`. It shows while the PR is open, and after a merge while the default branch (as last fetched) does not hold the head commit of the PR; a commit that is not present locally counts as missing. It clears once those commits reach the default branch (a squash of them does not count). A PR that targets the default branch never warns.
- A click on a lane opens the Feature view. A click on a mini node opens it with that ticket selected.
- A lane with more than 4 columns or 4 rows folds its done tickets into one `+5 done` node.
- Empty: "No feature yet" and the **New feature** button.

### 5.2 Feature: one parent

![Feature](mocks/02-feature.png)

- Head: breadcrumb `Map > #312 title`, runner chip, base branch, `2 of 9 done · $3.63`, `3 behind main · Catch up`, Pause (menu: Pause now, Drain), Orchestrator (orb, model letter, spend).
- Catch-up row (built), under the head while the parent catches up with main (`v2/views/feature/catch-up.mjs`, model `catchUpOf` of `webui-catchup.mjs`): `Catch-up`, the phase chip, and a stepper Lock → Deps → Merge → Conflicts → Gates → Re-sync → Land → Done. Each step is done, running (it pulses) or to come, with its time under it (`steps: [{ step, at, ms }]` of the runner's `mark`, all passes added up). Deps, Conflicts and Re-sync show skipped when the catch-up passed them by (no install, a clean merge, a base that did not move); after a move of the base Re-sync says `pass 2 of 5`. Gates holds the mini gate mark, from the `catchup` progress file of the run. A click opens the panel: the running step's title and facts (base, sha, commits, new commits), the gate ring with its commands, a ticker of the last log lines, the merger line, and the time per step. A redraw updates the row in place, so an open panel stays open.
- Canvas: the same graph with full ticket nodes. It fits the width; below 70% zoom the nodes become mini nodes. Drag to pan, `Ctrl` and wheel to zoom, `0` to fit.
- A click on a node selects it and opens the inspector. `Esc` closes it.
- Orchestrator opens the Orchestrator tab in the inspector, which is the orchestrator chat; Chat in its head opens the v1 chat panel and its "Start orchestrator" action.
- Once the feature has an open PR, its PR row shows **See proof** (the `pr` milestone, 5.11) and the badge of that demo beside Review PR.

### 5.3 Ticket inspector

![Ticket inspector](mocks/03-ticket-inspector.png)

The inspector replaces the Events panel, the Worktrees panel and the ticket menu of v1.

- Head: state chip, number, GitHub link, title, ladder rail, `Round 3 ✕≈● · $1.10 · planned Haiku`.
- Actions: Retry (menu: on a model), Debug…, Ask for a split (runs the optimizer), Hold.
- **Branches** (only while worktrees exist): `ticket/316`, `-coder`, `-tester` with added and deleted lines and one state word (`clean`, `4 files changed`, `wip saved`, `stale`). Open in VS Code. A stale one has its own Clean up.
- Tabs:
  - **Timeline**: one card per round, newest first. Head: round, tier badge, verdict chip. The running round shows its round flow (4.10) first. Rows: each agent with time and cost, merge, each gate with its time, the review. A FAIL lists its findings with the role tag and the severity. A soft FAIL says why the tier does not climb. The running round shows the live agent with its thinking orb and its last tool. While the runner tests the ticket, the running round shows the live gate panel in place of its gate rows: the big gate mark (4.5), one row per command with its state and its own bar (done and cached first, then the running one with its count, then those to come), a ticker of the last finished files, green or red, each shown once, and the time so far and the time left. While the ticket waits for the test lock, the panel shows the amber dashed row of the command that waits, `lock` at its end, and under the head its place in line, the holder and how long it has waited (`test lock · 2nd in line behind #318 · waited 1m 20s`). Each snapshot updates the panel in place.
  - **Brief**: the ticket text, the acceptance list (ticked by the last review), the test seam, blocked by, blocks, with the ticket's warnings on top. While the board status is Todo, Ready or Backlog and no stage started, **Edit** changes the title, text, planned model and blockers; Save writes them to GitHub (`POST /ticket/edit`), and is refused when the issue changed since it was read. With a warning, such a ticket also has **Fix**: one read-only agent call, with the ticket text, its warnings and the parent body, proposes a new text (`POST /ticket/fix`, which saves nothing); the changed sections show with **Discard** and **Keep and save** (`POST /ticket/edit`).
  - **Diff**: the diff of the integration branch against the base.
  - **Transcripts**: the agent streams of each round.
  - **UI check** (only on a ticket with a `Mockup:` line): the stored mockup against the built screen of the last round, with its checks. The badge counts the failed checks. See 5.13.

### 5.4 Inbox: what needs you

![Inbox](mocks/04-inbox.png)

All that stops and waits for a person, in one list. It replaces the banners and the Decisions panel.

| Kind        | Source                           | Answers                                        |
| ----------- | -------------------------------- | ---------------------------------------------- |
| Permission  | `NEED permission`, `ask-mcp`     | Allow once, Always allow (adds the rule), Deny |
| Question    | `ask-mcp` `ask`, `swarm.mjs ask` | The options of the question                    |
| Stop        | exhausted, blocked, critical     | Retry, Retry on a model, Ask for a split, Hold |
| Runner died | no heartbeat past the grace      | Restart runner                                 |
| PR ready    | every child is done              | See proof, Review PR                           |
| Your turn   | a ready Human ticket has a proof | See proof                                      |
| Clean up    | stale worktrees and branches     | Clean up (shows the list first)                |

Questions (both Providers): the Orchestrator and chats ask through the `ask` tool of `ask-mcp` (`question`, `options`, `default`). A question opens as a pop-up (Later closes it; it stays in the Inbox) and its answer goes back to the same session. An Orchestrator question takes its safe default after 30 minutes; a chat question (a turn the owner's message started) waits. When the tool call no longer waits (it timed out or its turn ended), the Web UI sends the answer to the conversation as the next message. Claude Code's own question tool is refused by the permission prompt; `agy` skips its own in headless mode. Swarm agents cannot ask: the tool refuses them, and a question they need stops their ticket with the question as the reason.

- Demo items ("PR ready" and "Your turn") carry the demo badge of their milestone: `Demonstrating…` while it runs, then `PASS`, `GAPS` or `BLOCKED`. The badge also shows on the inbox tray row and on the Feature view's PR row.
- Left: the list, newest first, with kind icon, title, run and ticket, age. Right: the detail with the reason, the command or the output, the answer buttons with key hints, and the ticket node.
- "Always allow" saves the rule in `swarm.allow`, and the same command is not asked again. A prompt with no derivable rule has no "Always allow".
- A timer chip shows the time to the default answer (`auto-deny in 24m`).
- `J` `K` move, the letter on the button answers. An answer opens the next item.
- Worktrees have no panel. Clean up is one Inbox item and one Health row. Nothing else shows worktrees, apart from the Branches of a ticket.
- Each item also shows on its node (amber halo), on its lane (chip) and in the status bar (lead segment).
- **Inbox tray**: the bell of the title bar opens the same items as a list under it, in any view. Each row has its kind icon, title, run and ticket, age and timer, and opens its item in the Inbox view. An item shows up to two of its answers and the tray sends them as the Inbox view does; an answer that opens a page, and a Clean up (it shows its list first), stay in the Inbox view.
- Empty: "Nothing needs you" and the time of the last answer.

### 5.5 Plan: from an idea to tickets

![Plan](mocks/05-plan.png)

A **Plan session** in the page: a grill session that ends in tickets on the board. Its **Draft** is the spec outline and the ticket preview it builds as it goes. Steps: **1 Grill, 2 Spec, 3 Review, 4 Tickets, 5 Start**. They map to the skills `grilling`, `to-spec`, the planner's impact turn and the `swarm-designer` agent (5.12), `to-tickets` and to `swarm.mjs run`. Every plan has the Review step: it makes the **contract** of the feature that the owner signs before any ticket (5.12). With no screen the contract is lean (the Story and Code lenses); when the design tree settles a "Screens" decision with at least one screen, it is full (their mockups and the UI lens too). A session with a draft goes to Review while its contract is not signed, then to Tickets.

- **The sign-off rail.** Once a session has a draft and until its tickets are created, it shows as one frame: a rail on the left and the stage of the part picked. The rail has the title, **All sessions**, the model and the cost of the session, and **History** with the newest revision (`r6`). Then one row per part: **Interview**, **Story** (Story, Places, Ways), **Code** (Files, Interfaces, Assets) and, with screens, **UI** (Screens, Components, Colour, Assets, Decisions), with the Decisions row under the last lens of the contract. Each row says where it stands: signed (a check and `signed at r4`), needs you (a word such as `to sign`, `Q4 asks you` or `3 to approve`, and a coloured mark), changed since it was signed (amber, `changed since r5`) or blocked (grey). A row under a part says what changed since the signature, how many of its items fail, or what it asks, on one line: a word too long for the rail is cut with an ellipsis and shows whole as its tooltip. At the foot, **Next** names the first thing that needs the owner and how many there are (`Next: fix 2 in Files · 4 need you`), on key `N`; under it the gate of Create, one segment per lens (green signed, amber changed, grey open) and `Create 5 tickets · 1 of 3 signed`, locked until every lens is signed, every question settled and every mockup approved. No ticket shows before: the ticket preview, its edits and Drop are not in the frame. Once the gate is open it reads **Create 5 tickets**, and a click opens the **Tickets** step: the conversation, the draft tickets with their edits, warnings and Fix, and Create on the board with its confirm (below).
- **The stage.** Its head has the name of the part, what it holds (`5 files · 2 interfaces · 1 asset`), the chip of its state (an outline in the light theme), the link to the view it is drawn on and one main action: **Sign Code**, **Sign Code again** once it changed, or **Take back** once signed; off, with what blocks it as its title, while something blocks it. The side panel has three tabs. On the Interview the first tab is **Answer** while a question is open (**Spec** once all are settled): what sending the answer does, one card each, live as the owner types (**Q4 settles** with the answer, **Q5 opens** for a question locked on it alone, **Nothing signed is taken back** or the parts it would take back), then the spec outline these answers build and a line that the tickets open once every part is signed. A settled answer that lists screens reads as their titles. Elsewhere it is **Sign-off**: what changed since the signature, item by item, each with **Diff** (the fields then and now); what is still as signed; what blocks the sign-off, each item that fails by name; warnings, which never block; and **Code back to r5**, which restores the part as it was signed (`POST /plan/restore` with `{ rev, part }`). **History**: the revisions of the part, newest first; the newest is the part as it stands (`now`), and each other has **Compare** (the History of the plan, at that revision) and **Restore** (the part as it stood after it, `POST /plan/restore` with `{ rev, part }`). On UI the versions of each mockup come first, newest first, one card each: its name (`v3`, or `B2` on a screen with takes), the time it was drawn, its cost, `to approve` on the one shown or `approved`, the designer's line (a take's first version has the take's name) and what it was drawn or restored from, a chip `from B1` on the first version of a branched take, and the links **Compare** (with the version shown), **Restore** (not on the newest of its take: `POST /plan/mockup/restore`, which copies it forward in its take and runs no turn) and **Branch**; the version shown has no links. **Branch** starts a new take from that version with what the ask bar says (`POST /plan/mockup` with `{ screen, from, ask }`, one designer turn); with nothing typed it says `Say in the ask bar what the new take tries, then Branch.` and puts the cursor there. A screen with takes has its track map over the cards, one lane per take (a blue ring on the version shown, a green check on the approved one, a dashed grey ring on a folded take, a dashed curve where a take branched), and one dashed row per folded take with its name, its number of versions and **Unfold**. A note under them says what Restore and Branch cost (`one designer turn, about $0.12`, from `meanUsd`), and that a folded take keeps every version. Branching from another take while one version is approved keeps the approval; the head offers **Approve D1 instead**, which moves it. **Thread**: each turn of the part with who made it, its cost and the revisions `r5 → r6`, and **Undo** (`POST /plan/restore` with `undo`). Under the stage the ask bar is scoped to the part (`@ Code`): it asks the planner for a change (`POST /plan/change`), answers the open question in the owner's words on the Interview, and on UI with a mockup selected asks the designer. Over the box it shows the last two turns of the part, and the box alone while the Thread tab is open.
- **The History of the plan.** **History** on the rail opens it in place of the stage, and a second press or **Close** shuts it. A table lists every revision, newest first: its number, time, who made it (the planner, the designer or you), what changed, the parts it changed, each with a check when it was signed at that revision (an open check when its signature no longer matched), and its cost, with the total under it; **Parts** filters it to the revisions of one part. A revision picked in it is compared with now (`GET /plan/compare`), one card per part: what changed (`1 file changed, 1 file new`, the mockup versions `v1 → v3`) or `the same`, and the sign-off then and now; a part that changed has **Diff**, which lists what changed between that revision and now: the files and interfaces on Code, the mockup versions on UI, the text on Story, each with the fields then and now. **Restore r3** makes the next revision a copy of r3, and **Only Code back to r3** restores that part alone, one per part that changed; the revisions after it stay in the list, nothing is deleted, and no turn runs or is paid again. When nothing changed since, it says so and offers no restore. Under it the ask bar is scoped to the revision picked (`@ r4`, `@ History` with none): it asks the planner what changed between the revision and now, or what a restore would undo, as a change turn (`POST /plan/change`) that answers and changes the draft only if the question asks; it never restores.
- **The parts.** The **Interview** is a thread: a settled question is one line with its answer, the open question is its card (Accept on `Y`, Other…), and a question that waits for another is dashed; a Thread and Graph switch shows the design tree instead. **Story** is the Story lens (5.12). **Code** draws the files on the map of the Codebase view itself, with a switch of the areas the feature touches (Overview, then each area) that moves the camera, the strip of counts, the legend and the files, a file outside the area picked dimmed. **UI** is the UI lens with its mockups (5.12), one kind at a time: the rail row under UI picks Screens, Components, Colour, Assets or Decisions, and with none picked the stage opens on the first kind that needs the owner.
- **The UI part.** On Screens the stage shows one mockup in focus, not a grid of cards. Its head reads `UI › Screens › <title>`, and the title is a menu of the screens of the kind, each with its state, to move the focus. Then a stepper of its versions (`‹ v3 of 3 ›`), the chip of the version shown (`approved`, `to approve`, `change asked`, `older version`, or `v2 approved` on another one), **Open** (the HTML in its sandboxed frame, in place of the PNG; **Close**) and one main action: **Approve v3**, **Approve v2 instead** on an older one while another is approved, **Draw** on a screen with no version, or **Sign UI** once the version shown is the approved one. Under the PNG a line says where the version comes from (`v3 drawn from v2`, `restored from v1` or `the first draw`), its cost and the ask that made it, with **Compare with v2**: a swipe of the two versions, one over the other with a bar to drag (a slider on the arrow keys, Page Up and Page Down, Home and End), and a select of the version to compare with; the two versions are named in a strip above the swipe (`v1` left of the bar, `v3` right of it), never over the mockup. The approved version shows its checks, which the owner edits (`POST /plan/checks`). A bar over the stage counts the mockups not drawn yet and draws them. Components are cards, each drawn alone, its mockup filling the width of the card at the shape of a mockup, with Open, Approve or Draw, and the components of the UI view the feature checks against under them. Colour is a table per screen of the version that ships (the approved one, else the newest), open while it fails, and a failing row has its fixes as buttons (`Ask the designer for a light value`, `Use a token of the app instead`, `Ask the designer for a token`) that fill the ask bar, which the owner sends or changes. Assets are cards: a thumbnail of what the asset is (`Aa` for a font, else the extension of its file), its name and folder, what uses it, and its state (`new`, `replace`, `remove`, or why it fails). Decisions is its lens section. The Sign-off tab adds **This screen**: its place, size and theme, the ticket that builds it and its checks. The ask bar names the screen and the version (`@ Home with the shelf · v3`), and the turn edits that version (`from`); over the ask bar the dock shows the designer turns of the screen in focus from the mockup chat (`Home with the shelf with the designer · 2 turns · $0.40`, then the last two), or `No designer turn yet`, never the turns of the planner. **Next** moves the focus to the screen or component it names.
- **Takes of a screen.** **Options** on the ask bar, next to send, opens a panel over it for the screen in focus: how many takes in all (2 or 3; what the screen has, `v1 to v3`, becomes take A), or on a screen that has takes how many to add (1 or 2); where they start, the version shown as it is now or the spec only; one optional line per take (`Take B`, `Take C`; an empty line lets the designer choose); and the estimate, `2 designer turns · about $0.24`, the mean cost of the draws of the screen (`meanUsd` of the session read) times the takes. **Draw 2 takes** sends `POST /plan/mockup` with `{ takes, from }` and the stage turns to **Compare**: the takes side by side, one card each with its badge, its name (its line, else `Take B`; `What you had` for A), its picture, the designer's line and its facts: the colours it adds that are not tokens of the app (`none new`, or each by name and whether it has a light value), the classes of the app it reuses and the new ones, read from its HTML, and its versions and what they cost. The take being drawn says so, where it starts and what it should cost, and has **Stop drawing** (`POST /plan/mockup/stop`; it costs what it used); the takes after it wait. While a take is drawn Options is off and the ask bar's send waits (`Take C is being drawn: send once it is done`). The head of Compare reads `3 takes · 1 being drawn` (`B2 approved`, `none chosen yet`), with **Side by side**, **Swipe** and **Overlay** of two takes (the list of the takes beside them, with **Show left**, **Show right**), and **Close compare**; Compare takes the width of the side panel. **Continue with B** on a card folds the others (`POST /plan/mockup/fold` with `{ keep }`) and shows B's newest version; **Fold** folds one. A screen with takes names its versions by take: the head has one badge per open take (the one shown pressed, a check on the approved one), `+2 folded ▾`, a menu of the folded takes with **Unfold**, and the stepper within the take (`‹ B2 of 2 ›`); a version whose parent is in another take has the chip `branched from B1`. **Compare with A2, the approved one** under the picture is the swipe of two versions, and **Compare takes** opens Compare. The ask bar says `Say what to change on take B` and goes on in that take. The Screens row of the rail says `drawing take C`, `3 takes to pick` or `B2 to approve`, and `B2 approved` once one is. Colour has a table for each version that ships while no take is approved.
- **Left, the session.** The idea of the user, then one card per question of the round. A card has the question, a recommended answer, **Accept** (`Y`) and **Other…**. "Accept all recommended" answers the round. A fact lookup by an agent shows as one line with its orb. The answer box shows the `listening` orb while Claude waits for the user. While Claude writes the next round, a large orb holds the place of the cards. Earlier rounds fold to one line.
- **Middle, the design tree.** One node per decision, as in the `grilling` skill. Settled: green tick and the answer. Asking now: blue ring. Locked: dashed, waits for its parents. Lookup: an orb at work. A click on a settled node changes its answer and opens the nodes after it again.
- **Middle, a draft ticket.** Once a draft exists, a toggle switches the column between the design tree and the selected ticket; it shows the ticket when the tree has no open node. A click on a row of the ticket preview selects it. The ticket shows its title, planned model, blockers, what it blocks, warnings and whole text as Markdown, then **From the spec**: the spec sections and the decisions it comes from (the `from` field of the draft ticket).
- **Direct edits.** **Edit** on the ticket opens a form in the middle column: title, planned model (Haiku, Sonnet or Opus, with the rubric), blocker pills with **+ Add**, and the text with Write and Preview. **Drop** takes the ticket out of the draft and of the other tickets' blockers, with a note that names them; **Undo** brings both back; when a later blocker edit would make a loop with them, it is refused and names the loop. `POST /plan/edit` saves it with the checks of publishing, refuses a blocker loop and names it, runs no turn and never changes the spec. An edited ticket shows "edited by you"; a note says when the edit takes out what the spec or a decision says. A new draft from the session starts with no edit.
- **Ask for a change.** After the last round the answer box is the change box, with a target pill: "Whole draft" or the selected ticket. `POST /plan/change` takes `{ id, comment, ticket? }` and sends one turn to the same session (`--resume`) with the comment, the target and the merged draft; an empty comment, an unknown ticket or no draft is refused with 400. While it runs the targeted tickets are marked `rewriting` and Create is off. The turn may give a new draft, outline and question cards; the decisions keep their answers, and a question card holds Create until it is answered: a comment against a settled decision gets a card, never a silent change. A ticket that the owner edited keeps the edit and gets the rewrite as its pending `suggestion`. The conversation shows each change as a round "Change: <comment>".
- **Warnings and Fix.** The session gives every ticket a Test seam, or `Tests: none`, before it returns a Draft. A warning is one of five kinds: `no-seam` (No test seam), `empty-seam` (Test seam is empty), `docs-only` (Docs only: say `Tests: none`), `too-large` (Too large: split), and `lesson` (`Lesson: <title>`, an applied lesson from Insights whose check the ticket fails). Each kind shows once per ticket. A ticket with warnings has **Fix** and **Write it myself** (the edit form at the Test seam), and the preview has the count of open warnings with **Fix all** next to Create. `POST /plan/fix` takes `{ id, ticket? }` and sends one turn that names the warnings of that ticket, or of every ticket with one; a ticket with no warning is refused with 400. Each rewrite is the ticket's pending suggestion, never applied on its own. The ticket view and the preview row show it with **Keep** (`POST /plan/edit` with `keep: true`, saved as an edit of the user) and **Discard** (`discard: true`). **Warnings never block**: Create stays on with open warnings, and no warning stops a ticket from being created.
- **Right, the draft.** The spec outline: each section is done, waits for a question, or is locked. Then the ticket preview: title, tier badge of the planned model, one line of why. It changes as the user answers. The warnings (see Warnings and Fix) show as amber on the draft, and a lesson from Insights shows there as `Lesson: <title>`. An estimate of cost and rounds comes from similar past tickets.
- **Create on the board** is off until the tree has no open node, while a change or fix turn runs, while the session has no impact, while a mockup of the session is not approved, and while a lens of the Review step is not signed off (5.12). **Create without mockups** shows only for a plan with screens: it takes the mockups and the UI lens away, so the tickets get no mockup and no check and the parent body says that the owner chose it; the lean contract (Story and Code signed, every decision chosen) still holds. Its confirm dialog asks "Create on the board?" and offers **Create on the board** and **Publish and delegate**. Create on the board creates the parent and its tickets in Todo; it starts nothing. Then the after-creation screen lists the parent and its tickets in Todo, with **Delegate** (step two: off before the tickets are created; it opens the Delegate dialog (5.9) of the new parent) and **Open the Map**. Publish and delegate publishes, then opens the same dialog; its start moves the view to the Map.
- **Quick ticket** (one form: title, text, planned model with the rubric beside it) shows live warnings under the text once typing stops (`POST /ticket/warnings`). They are the same kinds as above, with no Fix, and no warning blocks the create.
- **Brief tab of a Todo ticket.** On the Brief tab, a Todo ticket that has not started is edited (`POST /ticket/edit`). The edit sends the time the brief was read; when the issue changed on GitHub since, the server refuses it with 409 ("Changed on GitHub, reload"), the tab shows that error and saves nothing. A refused edit (a started ticket, a blocker loop) is a 400, and a failed write on GitHub is a 502. **Fix** on the Brief tab sends `POST /ticket/fix`, which proposes a ticket text and saves nothing; the tab shows the sections it changes, and saves them only on **Keep** (`POST /ticket/edit`) or drops them on **Discard**.
- Other entries: "Grill this issue" on an open issue.
- **Revisions.** Every turn and every action that changes the plan is one revision of the session: the first read of the idea, each round of answers, a reopened node, an edit of a ticket, a change or fix turn, the impact, a choice, a sign-off, a designer turn and an approval. A revision has its number, its time, who made it (`planner`, `designer` or `you`), one line of what it did, the parts it changed (`interview`, `story`, `code`, `ui`) and what it cost, and it keeps a copy of the plan as it stood after it. Each entry of the conversation and of the mockup chat carries the cost of its turn and its revision. `POST /plan/restore` takes `{ id, rev, part? }` and copies revision `rev` forward as a new revision, the whole plan or one part of it; it runs no turn and costs nothing. `undo: n` in place of `rev` restores the parts that revision n changed to how they stood before it ("Undid rn"); there is nothing to undo before r1. Each revision the session shows carries `signed`: by lens, `signed` when the lens was signed at that revision and `changed` when its signature no longer matched its content. `GET /plan/compare?id=&rev=&to=` lists what changed, part by part, from one revision to another (to the current plan with no `to`).
- Sessions are saved. The Plan view lists the drafts.

### 5.6 Agents: who can work

![Agents](mocks/06-agents.png)

Shots: [light](mocks/06-agents-light.png), a unit picked ([dark](mocks/06h-agents-unit-ui.png), [light](mocks/06i-agents-unit-light.png)), the ladder of [Antigravity](mocks/06j-agents-antigravity.png).

The view answers: who works, how each one runs, and what it costs. Its icon in the activity bar is a small honeycomb. The numbers are of the last 30 days. A number the server does not have is left out.

**Head.** The hive mark, the title, a chip with the agents at work and the free slots, **New unit** and **New agent**.

- **Hive mark**: a honeycomb of 44 px. The centre cell has the count of agents at work. Around it is one ring cell per agent. A cell is lit in the colour of the model while its agent thinks, with one dot per run of that agent; an idle cell is grey. A dashed cell stands for each free slot. Only a lit cell moves (a slow pulse); with reduced motion it is still. The tooltip of a cell says the agent, how many are at work and on which model.

**Ladder.** One card: the 9 rungs as stairs of rising height, then the stop step. It is also the legend of the tier badge (4.1).

- A **Provider switch** (Claude Code, Antigravity) picks whose numbers and model names show. The logos are the files of their owners (§2).
- A step: the tier badge, the tickets that landed there, the round pass rate, the mean cost per run. The first step of each model has a flag with the tickets that start there. The last step is **stop**: `needs you`, after the last model, with its count.
- Under the stairs, the effort of each step. An effort the Provider cannot run names the one it runs at (`runs at high`).
- Under them, one block per model: its label, the model name of the Provider, the mean cost per run, the round pass rate with its counts, "Plan it when" (the rubric of `update-gh-board`), "Learned here" (lessons from Insights), and the role that is pinned to this model.
- The head says when a ticket climbs (`A review FAIL, or 2 soft FAILs, climbs one step.`) and shows the person label: `never swarmed`.
- With a unit picked that has its own ladder, the models outside it are dim and a chip names its models in order.

**Pipeline.** The flow of a ticket as stage cards from left to right, ending in the land pill. It is the editor of [`PIPELINE.md`](PIPELINE.md) 3.4.

- Head: a unit picker (Default, each unit), the path of the file, **Add stage**, **Ask an agent…** (the assistant canvas, for a unit).
- One line says the Provider the swarm runs on, and the one it goes on with at a usage limit.
- A stage card: icon, id and kind; a `soft FAIL` (amber) or `hard FAIL` (red) chip on a check stage; the body (each agent with its orb, role, a note and its model label or `ladder`; the merge order; the gate commands and the ones that run again once alone; the size above which a diff is split); a foot line with its numbers (time and cost per round, pass rate).
- The **FAIL loops** are under the cards: a dashed arrow from each check stage back to the `work` stage, amber for a soft FAIL and red for a hard one, with one line each: what goes back, to whom, and what it does to the tier (`✕ FAIL · back to the roles in the findings · one step up`). A stage with `recheck: from-failed` says so (`checks again from ui-review`).
- A click on a stage opens its settings in the inspector. A `+` between two stages adds a stage there.
- With a unit picked, the flow shows the stages of the unit: an added stage or agent is green with `added`, a changed one is marked, a dropped one is struck through.
- The orb of an agent in a card is in the colour of its model and moves only while an agent of that role thinks. Else it is the white mark of the role, still.

**Agents.** One row per agent: Coder, Tester, Reviewer, Merger, Optimizer, Orchestrator, then the agents a repo adds.

| Column             | Content                                                                                                   |
| ------------------ | --------------------------------------------------------------------------------------------------------- |
| Agent              | The orb of the role (28 px), the name, `● 2 at work` in blue while it has runs, one line on the job       |
| Runs at            | The Provider logo, and `ladder tier`, the pinned model label, or `session model` (the orchestrator)       |
| Access             | Own worktree and which files, read-only, or the repo root                                                 |
| Context at spawn   | The mean tokens of the first turn, with a bar                                                             |
| Compact.           | The mean compactions per run; amber from 1                                                                |
| Runs · time · cost | The runs, the mean time and the mean cost                                                                 |
| Own settings       | One chip per run setting that is not the default (`cap $3.00`, `no MCP`, `on Antigravity`), or `defaults` |

A click on a row opens the agent inspector.

**Units.** One row per unit: its name, `about`, what picks it (`Unit: light`, a label, or `the fallback`), its changes against the default pipeline (`−tester · −gates · reviewer on Haiku`), and its tickets with their mean cost. A click picks the unit in the flow and the ladder.

**Agent inspector.** It opens in the inspector for one agent.

- Head: the orb (32 px), the name and the definition name, the job, where it runs, the access, one line of numbers, and **Ask an agent…** (the assistant canvas, for this agent), **Open file**, **Duplicate**.
- Four tabs. Shots: [Prompt](mocks/06e-agent-prompt.png), [Limits](mocks/06b-agent-limits.png), [Limits, At a cap](mocks/06k-agent-limits-cap.png), [Permissions](mocks/06c-agent-permissions.png), [Context](mocks/06d-agent-context.png).
  - **Prompt**: the definition (file, kind, description) and the prompt with Write and Preview, its lines and its tokens at spawn. "Added by the runner" lists, locked, what the runner adds to every prompt. A save goes to `POST /agent-file` `{ name, text, dryRun }`, which returns `{ errors, diff }` and writes `.claude/agents/<name>.md` only with no error and no dry run. It does not commit.
  - **Limits**: four sections.
    - Model: the model and the effort (`ladder`, or a fixed one that does not climb; they are saved in the stage entry of the agent), the Provider (`run default`, or one Provider), and the model names it runs as on each Provider.
    - Caps per run: budget cap, token cap (with the tokens of the past runs as dots and the cap as a line), timeout, attempts. A blank field is the default, shown as the placeholder.
    - **At a cap**: what the runner does when a run reaches a cap: Ask the optimizer (the default), Climb one step, Stop the ticket, Ask me. With the optimizer, "If it keeps it": Raise the cap once, to double (the default), or Stop the ticket. A second hit of the cap stops the ticket and comes to the Inbox. The optimizer, the merger and the orchestrator cannot go to the optimizer: their default is Stop the ticket, and the section says so. One line counts the runs that reached a cap and what followed.
    - Compaction: the autocompact window (`auto`, or at least 100k tokens), with the compactions per run.
  - **Permissions**: the permission mode and the tools (one toggle per tool; a tool that is on adds its schema to the context); "Allowed, this agent only" and "Denied, this agent only" with **Add rule**; a rule that was refused in past runs is offered with **Allow**. Then, locked: "Allowed for every agent" and "Always denied by the runner". The base deny list of the runner always stays.
  - **Context**: the tokens at spawn with their parts as a bar and a list; what the agent loads (each MCP server as a switch, the skills, `CLAUDE.md`); the cache (the stable prompt prefix switch, the cache read share).
- A setting that only one Provider honours shows the logo of that Provider and a word (`only`, `stops itself`, `cut by the runner`).
- The Limits, Permissions and Context tabs edit `agents.<definition name>` of the pipeline draft ([`PIPELINE.md`](PIPELINE.md) 3.6). The foot counts the changes that are not saved, with **Discard** and **Save…**. Save shows the diff of the file first, then writes it, as for a stage. One line says: `Saved in pipeline.json. The runner applies it when it supports the setting.`

**Assistant canvas.** **New agent**, **New unit** and **Ask an agent…** replace the page with a canvas: the owner describes what is wanted, then iterates on a draft. Shots: [an agent](mocks/06f-agent-canvas.png), [a unit](mocks/06g-unit-canvas.png).

- Head: `Agents > New agent` (or the name of what changes), a chip `Draft 2 · nothing is written`, a switch between the drafts, **Discard** and **Keep** (`Keep: write 2 files`, `Keep: save the pipeline`).
- Left, the talk: the messages of the owner; each lookup of the assistant as one line with its orb; each reply with the list of what it changed and the chip of its draft. The ask box has a target pill (the whole draft, or one part), the `listening` orb, the turns and their cost, and **Send** (`Ctrl Enter`).
- Right, the draft. It stays open and editable between turns, and an edit of the owner is the start of the next turn.
  - An agent: the definition (name, kind, description, the prompt with each changed line marked and **Undo**), the run settings (a changed value shows the old one struck through), where it runs (the flow with the agent in it), and the checks.
  - A unit: its name, `about` and `when`; the flow against the default pipeline with one row per change and **Restore** or **Undo**; an estimate from similar past tickets; the lines of the file.
  - Each card has **Ask about this**: a change of that part only.
- One turn is `POST /agents/assist` `{ id?, kind, target?, message, draft? }`. It returns `{ id, reply, proposal, errors, cost }`: the draft and what the checks of the server say about it. This route writes nothing.
- **Nothing is written before Keep.** Keep writes with the routes that exist: `POST /agents/new` (a new agent), `POST /agent-file` (a changed agent), `POST /pipeline` (the run settings and the units). Discard drops the draft.
- A new agent has a name `swarm-*`, a kind (worker or reviewer), a description, a model and a prompt. Keep writes `.claude/agents/<name>.md` from a template. It never overwrites a file and does not commit.

**Routes.** Only the page of the Web UI's own address may call them, by the rule of `POST /action`. A refusal is `{ error }` with its status.

- `GET /agent-file?role=<role>` returns `{ file, text }`: the definition file of a role.
- `POST /agent-file` `{ name, text, dryRun }` returns `{ errors: string[], diff: string }`. `name` is the definition name (`swarm-*`) and `text` the whole file. The checks: the frontmatter parses and has the same name, a description and a model, and a prompt follows it. The write is atomic and keeps the line ends of the file. A body of the wrong shape or a wrong name is a 400, an agent with no definition file a 404, a file that is a link out of the repo a 403.
- `POST /agents/assist` `{ id?, kind: 'agent' | 'unit', target?, message, draft? }` returns `{ id, reply, proposal, errors: string[], cost }`.
  - `id` is the session: missing on the first turn, then the `id` of the last answer. `target` is the name of an agent definition or a unit that exists, to change it; missing to make a new one. `draft` is the proposal as the owner edited it.
  - `proposal` is `{ kind: 'agent', name, text, settings }` (`text` is the whole definition file, `settings` the run settings of [`PIPELINE.md`](PIPELINE.md) 3.6 or `{}`), or `{ kind: 'unit', name, unit }` (`unit` is the object of `profiles.<name>`), or null when the turn only asks or answers.
  - `errors` is what the checks say about the proposal: those of `POST /agent-file` and of the run settings for an agent, the pipeline check with the unit in a copy of the pipeline for a unit. `cost` is the cost of the turn in dollars.
  - A wrong field is a 400, a target that does not exist a 404, a second turn of a session whose turn still runs a 409, a turn that failed or took over 10 minutes a 502.

**Roster.** `roster` of the view model has the numbers of the view, of the active Provider and the last 30 days.

| Field                   | Content                                                                                                                                                                                                                                                                                                  |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `roles[]`               | `role`, `definition` (the definition name, the key of the run settings; `orchestrator` for the orchestrator), `description`, `access`, `pinned`, `file`, `runs`, `meanMs`, `meanCost`, `compactions` (the mean per run), `spawnTokens` (the mean tokens of the first turn; null when no record has them) |
| `models[]`              | `model`, `tier`, `meanCost`, `passed`, `rounds`, `planWhen`, `starts` (the tickets whose first round ran on the model: the planned model they started at), `rungs`                                                                                                                                       |
| `models[].rungs[]`      | One per effort: `{ effort, landed, passed, rounds, meanCost }`. `landed` counts the tickets that are done and passed their last round at the rung; `passed` and `rounds` the rounds with a verdict; `meanCost` is the mean cost of an agent run at the rung, null with no run                            |
| `stopped`               | The tickets that failed every rung (`exhausted`) and wait for a person                                                                                                                                                                                                                                   |
| `units`                 | `{ <unit>: { tickets, meanCost } }` for each unit a ticket ran with: its tickets and their mean cost. `default` is the pipeline as written                                                                                                                                                               |
| `baseDeny`, `baseTools` | The deny rules and the tools that the runner gives every swarm agent. The Permissions tab shows the deny rules, locked                                                                                                                                                                                   |

- A ticket counts by the time of its rounds. A ticket with no round history (a state of an older run) is in no count.
- The unit of a ticket is the one the log of its run names. A ticket whose run has no log line of it is in no unit.
- Each model of a Provider (`providers[].models[]`) has `maxEffort` when the Provider runs it under the highest effort of the ladder (`high` for one Antigravity model). The stairs then say `runs at high`.

Later: a table of ticket kind against model with the first-pass rate, when tickets have a kind label.

### 5.7 Insights: cost, results, lessons

![Insights](mocks/07-insights.png)

Filters: time range (24 h, 7 d, 30 d, all) and scope (this repo, all repos). Each chart has a tooltip and a table view.

| Block                | Form                                                      | Question it answers                                                                          |
| -------------------- | --------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| 6 tiles              | Number, with a change where it helps                      | Spend, tickets landed, first-pass rate, rounds to PASS, cost per landed ticket, wasted spend |
| Plan usage           | One bar per Provider: used % and reset time; merged spend | How close is each plan to its limit                                                          |
| Spend per day        | Stacked columns by Provider, or by model                  | Where does the money go                                                                      |
| Round that passed    | Columns: round 1, 2, 3, 4, 5+                             | The success rate per round                                                                   |
| Why rounds fail      | Bars, sorted                                              | What to fix first                                                                            |
| Planned → passed     | 3 × 3 table of counts                                     | Are the planned models right                                                                 |
| Tokens per agent run | Dots per role, with the mean                              | Which conversations are too large                                                            |
| Code search vs grep  | Stacked columns per day: search and Grep+Glob calls       | Do the agents use code search                                                                |
| Waiting for locks    | Bars per day: minutes waited, with the number of waits    | Do the test locks slow the run                                                               |

**Retro** (right column). A Claude prompt reads the rounds, findings, stops, usage records and the optimizer counts of the range. It returns **lessons**. A lesson has a title, the evidence with numbers and ticket links, a scope (`This repo` or `All repos`), and one action:

- change the planned-model rubric, add a size check to Plan, or add a line to an agent prompt;
- or Dismiss.

A lesson is `New`, then `Applied`, then `Verified` when its number improves after the change. Lessons for all repos are about how to cut and plan work, not about this code: ticket too large, model too strong, vague test seam. The Plan view and the Agents view read the lessons. The card shows what the retro read and its cost.

### 5.8 Health: is the repo ready for agents

![Health](mocks/08-health.png)

- The code quality grades are in the Codebase view (5.10). `#health/quality` opens `#codebase?lens=quality`. The Health view has no Code quality tab. They are no part of the score or the hero sentence.
- Hero: a ring with the score, one sentence (`Ready` or `Not ready: 1 blocking check fails`), and one button for the blocking check.
- A check is `pass`, `warn`, `fail` or `skip` (the repo gates in CI also `pending` or `unknown`, outside the score), and is `blocking` or not. A blocking fail turns Start off for new runs; one click overrides it and the log records it. Live runs continue.
- A row: status icon, name, one line of facts, and one action (Fix runs a command or a skill and shows it first; Open opens the file). An Agent context row has View in place of Open.
- Docs reader (`#health/docs`): `CLAUDE.md`/`AGENTS.md`, `docs/MAP.md`, `GLOSSARY.md`, the ADRs (a list with status and date) and the coding standards doc, as sanitised Markdown. The glossary has a search, and `#health/docs/glossary/<term>` scrolls to a term.
- Review: each context row with a doc, and the coding standards row, has a Review button. A cheap read-only agent judges the doc against a skill (`CLAUDE.md`/`AGENTS.md`: writing-for-agents; map: codebase-design; glossary and ADRs: domain-modeling; coding standards: setup-coding-standards; `board.json` `health.reviewSkills` replaces one, keyed by doc name such as `CLAUDE.md` or `MAP.md`, or by kind `rules`, `map`, `glossary`, `adr` or `standards`). The cached verdict of the current content replaces the row's status and detail, with the findings under the row (line links into the reader) and the cost. No review runs on a tick.

| Group             | Checks                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Agent context     | `claude-md` (CLAUDE.md and its size budget), `map-doc` (`docs/MAP.md`, covers the feature folders), `glossary` (`GLOSSARY.md`), `adr` (the ADRs), `other-docs` (other docs over the budget), `mcp-config` (`.mcp.json` is valid)                                                                                                                                                                                                                                          |
| Code search       | `search-server` (the cocoindex MCP server answers), `search-index` (the index is at HEAD); the search probe (each Provider's agent gets a search hit, once per HEAD of main and on **Run**) and `search-use` (agents use code search, not grep)                                                                                                                                                                                                                           |
| No cheating       | `gates-cover` (the gates cover format, lint, tests and types), `lint-strict` (lint rules are not weakened), `suppressions` (no suppression in the repo, blocking), `coding-standards-doc` (the coding standards doc)                                                                                                                                                                                                                                                      |
| Standards on main | `ci-main` (CI on main), `git-hooks` (git hooks are installed); the repo gates (blocking) and the tests run at the HEAD of main                                                                                                                                                                                                                                                                                                                                            |
| Tracker and board | `gh-login` (`gh` login and scopes), `github-api` (the GitHub API budget and rate-limit waits), `board-config` (`board.json` matches the project), `triage-labels`, `board-size` (the item count against the project's item limit, warn past 80%, and the finished items `board.mjs archive` would move), `planned-model` (each open ticket has a planned model, blocking)                                                                                                 |
| Swarm runtime     | `agent-cli` (Claude CLI version and sign-in), `plan-usage`, `agent-definitions`, `webui-skills` (the skills the Web UI starts), `shared-install` (matches the lockfile), `demonstrator-definition` (the swarm-demonstrator agent is defined, while `swarm.demonstrator` is on), `demonstrator-browser` (playwright-core and Chrome are there, while it is on); the first four run once per Provider; `model-check` (a run per ladder tier, per Provider, only on **Run**) |
| Swarm pipeline    | `pipeline-file` (the swarm pipeline, blocking), `ui-check` (`swarm.shot` has the placeholders of the UI check, 5.13; warn)                                                                                                                                                                                                                                                                                                                                                |

- No cheating checks that the gates cannot be bypassed: the gates cover format, lint, tests and types; no lint rule is weakened; no suppression remains in the tracked files (a lint, type, test-skip, coverage or script bypass). A suppression blocks Start.
- Swarm runtime shows one card per Provider (icon and name), the default first and marked `default`, with the rows CLI and sign-in, agents loaded, skills loaded and plan usage (a bar of the most used window, with its reset time). A failure on another card shows `does not block Start`. The swarm pipeline and the shared install are plain rows under the cards.
- Tracker and board shows a **GitHub API** card (`github-api`): for `core` and `graphql`, used of limit with a usage bar and the local reset time, and the rate-limit waits of the last hour (count, last time and call), which `gh()` records in `.claude/swarm/gh-waits.jsonl` (the last 100). It reads `gh api rate_limit` at most once a minute. It warns above 80% of a budget or after a wait in the last 10 minutes, fails when a budget is spent, and is skipped when the read fails.
- Above the groups, the warnings, outside the score: stale worktrees and merged branches, and low disk space. Under 2 GB free the disk warning turns Start off.
- Fast checks run when the Web UI starts and each 5 min.
- The repo gates show the latest `ci.yml` run for the HEAD of `origin/main`, with a link to the run: green passes, a failed run fails and names the job, a running one is `pending`, and no run or no `gh` is `unknown`. No lock and no local run; the tests count is not made.
- The quality record (`health/quality/quality-history.mjs`) is made once for each new HEAD of main, in each gates mode, from the files in git at that HEAD and the git log only: the grades, issues, churn and hotspot of each file and the architecture counts, with `.claude/swarm/architecture.json`. It runs no test and takes no lock: coverage is measured on demand only (5.10), and each record keeps the last measured one with its `coverageSha` and `coverageAt`; before the first run `coverage` and `coverageGrade` are null and the note says that coverage is measured on demand.
- A `swarm.health.gates: "local"` setting is ignored, with a one-time warning: the CI state is shown. A repo with no `.github/workflows` shows the gates check as skipped, "no CI to read", and runs nothing. `swarm.health` may be an object, with custom checks in its `checks`.
- One module per check: `{ id, group, title, blocking, run(root) }` returns `{ status, detail, fix? }`. A repo adds its own checks in `board.json`. No check names this repo.

### 5.9 Delegate: the orchestrator of a feature

**Delegate** hands a feature to an **Orchestrator** (`GLOSSARY.md`). It is on the lane, in the command box and in Plan ("Publish and delegate"). Its dialog, "Delegate #n to an orchestrator", has the orchestrator model (preselected from `swarm.orchestrator.model`, default Opus), the Provider, the backup switch, Auto merge, an optimizer switch (on by default), an optional note that the orchestrator gets with its first prompt, and the health block. When a blocking check fails, or after the server refused the start, the confirm reads "Delegate anyway" and overrides.

**Orchestrator tab** (built): the inspector has an "Orchestrator #n" tab, opened from the Orchestrator button of the feature head (`#feature/n?tab=orch`), also after the feature shipped (its Shipped line links to it). It shows the sessions with their spend, all but the latest collapsed, a filter All, Actions, Messages, and a link on each action row that names a ticket; with chats off, actions and spend only. The orchestrator's questions are cards in the feed (also with chats off), with a countdown to the default; an answered one folds to one line. An open one also shows on the lane of the Map and in the Inbox, and one answer closes all three. The tab is a chat (built): a composer is pinned at the bottom and works while the orchestrator is busy (images by paste, drop or the attach button; a pending bubble until the stream replays the message), **Stop turn** interrupts the running turn, an **Ask / Edits / Auto** toggle sets its permission mode, partial text streams in and messages render as markdown. The **Settings** popover of the tab head holds the Auto merge and Optimizer switches, until the feature ships.

**Live input** (built, Claude only): a Claude orchestrator is one long-lived `claude -p --input-format stream-json` process per parent. The Web UI appends each message, interrupt and mode change to the inbox file `<stream>.in.jsonl`; the detached host (`runner/run-files/hidden-host.mjs`) forwards each new line to the child's stdin, so a message sent mid-turn reaches the orchestrator at its next tool boundary. `POST /orch` takes `start`, `send` (with optional `images`), `interrupt`, `mode` and `stop`; the summary carries `live`, `busy`, `mode` and `queued`. A live process with no turn for 30 minutes gets its stdin closed and exits; the next message resumes the session in a new process, and a message sent while no process runs resumes it at once. The inbox file stays on disk, but a new process empties it at start, and a line the host has not forwarded when its process dies is not delivered. A Provider with no live input (Antigravity) keeps one process per turn: a message sent during a turn waits in the server's memory queue (also for a live process that is closing) and is lost when the Web UI stops.

The rest of this section is the design of parent #161. Its later tickets build it; what runs today is what the sections above say.

**Lifecycle** (Web UI only in v1):

- A Web UI feature always has an orchestrator. Delegate starts it; it ends when the feature lands or its PR opens.
- It restarts a dead runner up to twice, then asks the owner. Meanwhile the lane chip reads "runner died · orchestrator on it". Restart runner leaves the lane and the command box.
- When the orchestrator dies, the runner goes on, and the Inbox offers "Bring the orchestrator back": it resumes the session or starts a new one. When both are dead, the Inbox shows one item.
- Stop can also pause the runner.
- A parent whose orchestrator runs in a terminal (the peers lock) shows "orchestrated from a terminal", and Delegate is disabled.

**Spend records**: each orchestrator `result` appends one record to `usage.jsonl` with `role: "orchestrator"`, no ticket, the parent, model, Provider, session id and the difference to the previous total of that session. Past sessions are not backfilled. The feature total and the parent's board Cost include it; ticket costs do not change. Optimizer spend shows as its own line.

**Optimizer default**: on unless a repo sets `swarm.optimizer: false`. With no key it uses `{ compactions: 3, failRounds: 3, cost: 15 }` with the timeout and size triggers; an object overrides only the keys it names. It stays Sonnet at medium effort. Health says once that it is now on by default. The Delegate dialog and the Orchestrator tab head turn it off for one feature. The runner emits an event when it starts and when it answers. Undo restores the ticket while no new child has started.

**Presence**:

- Hive: the orchestrator cell at the left, behind a divider, outside the slot count: orb (it moves only during a turn), status line, `tokens · $`, last action. Stopped: grey ring. Dead: red ring and Bring back. The optimizer is a short-lived 28 px "solving" cell.
- Lane head: the orb during a turn, else the state icon and the model letter.
- Feature head: the Chat button becomes the Orchestrator button (orb, model letter, spend).
- Map: compact cells (28 px orb, `#n`, `$`, an amber dot for a question, a tooltip), `+N` after three.
- Inspector: an "Orchestrator #n" tab; on a phone the tabs are at the top of the sheet. Its feed covers the whole life of the feature and stays readable after it ships: session dividers with their spend (older sessions collapsed), a filter All, Actions, Messages, questions as cards with a countdown (answered in the tab, the Inbox or the lane; one answer closes the others and the card folds), and each action row links to its ticket. With chats off it shows only actions and spend.

**Flights and stamps** (built):

- A change to a ticket flies, in at most 600 ms, from the orchestrator or optimizer cell to the ticket and lands as a stamp that stays 4 s. A read gets an eye tag and no motion.
- One flight at a time; more than 3 actions in 5 s become one flight with a stamp on each ticket. Nothing moves while idle.
- Reduced motion or animations off: a 1 s highlight and the stamp. Below 900 px: a stamp on the row, no flight.
- A stamp is a tag on the top border of the node: right edge 10 px from the node's, 10 px above its top, at most the node width less 24 px (then an ellipsis), 20 px high, with a 3 px ring of the page background. Tags that share a place stack down. A row stamp, or one on a lane or fold that stands for the node, starts with `#<ticket>`.
- The timing and queueing rules are a pure `flightPlan()` beside the change diff.

**Coverage** (built): the orchestrator, a ticket round and a catch-up start no coverage run; coverage is measured on demand only (5.10).

### 5.10 Codebase: the product, its parts and their code

![Codebase](mocks/10-codebase.png)

The view is one canvas with the whole codebase on it, as an architect would draw it. It answers, in this order: how the app is built and how big it is, what a user can do with it, which parts are behind that, and what each part offers to the others and who relies on it. The owner moves and zooms as on a map. Far out it shows the user, the parts and how modular they are; closer it shows the names of each interface and the wires to them; closest it shows the text of each file. The layout never changes: a story of the user is a path traced over it, and the code quality is a second paint of the same map.

Six rules:

1. **The user first.** The user is a component of the map, at its front, with the stories of the app: what a person can do with it. The parts the user touches are beside it, the tiers behind them go inward column by column, and what the product relies on outside the repo is last. The names are those of the product (`docs/MAP.md`, `docs/STORIES.md`, `GLOSSARY.md`), not those of folders.
2. **One canvas, and the zoom is the level.** Every part, interface name, area and file has one place in a flat 2D world and keeps it. No page replaces another: the camera moves, and the detail that shows follows the scale. The area of a shape is its lines of code.
3. **The interface before the inside.** The names a part offers sit on its edge. Far out, the uses of one part by another are one wire with their number; with a part in focus, a wire runs from each user to the name it takes, and a use that goes around the interface is a wire that passes the edge and ends on a file. Everything outside the part dims except the names and files it is wired to.
4. **Structure by default, and three lenses on one layout.** The view opens on **Structure**: the parts, their size and their contracts, with no grade and no colour of debt. **Stories** traces what the user does over the same map. **Code quality** paints the same map with the state of each file. A lens changes what is lit and what is listed; it moves nothing.
5. **Contracts are what to look at.** In Structure the findings are about how parts talk: a contract that is not kept, one that is not clear, and talk that is too tangled. Debt inside a file is for the Code quality lens.
6. **Words before numbers.** A state is a word with an icon (`Clear contracts`, `In a cycle`). A problem is a sentence that names the files. The numbers are in the panel.

**Coverage is on demand** (built). No health tick, ticket round or catch-up measures it. The owner asks with **Measure coverage** at the head of the Code quality lens, or with `swarm.mjs coverage`. One run at a time (a second request is refused with "a coverage run is in progress"): under the `gates` lock, it runs the test script of the HEAD of main with `--experimental-test-coverage` in an own worktree, and writes the line coverage and grade of each file and of the repo (A at 90%, B 80%, C 70%, D 60%, else F) with that HEAD and the time. The head shows them with the HEAD and date, and says when they are older than the grades. A failed run keeps the previous coverage and shows the end of its output; a test script with no `node --test` runs nothing.

**Words.** `Feature` keeps its meaning of the glossary (a parent issue), so this view has its own:

| Word                     | Meaning                                                                                                                 |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| Part                     | A large piece of the product, such as `Swarm and Web UI`. A `##` section of `docs/MAP.md`                               |
| Area                     | One thing the product does inside a part, such as `Plan session and draft`. A bullet of a part                          |
| Surface                  | Where a user meets a part or an area: a view, a route, a command                                                        |
| Entry                    | The file of an area that the surface calls first                                                                        |
| Base                     | A part that more than half of the other parts use. It is drawn under the map with no arrows                             |
| Interface                | What a part offers to the other parts: the names that its interface files export. The map doc names the interface files |
| Use                      | One name that one file imports from a file of another part. `A uses B in 14 places` counts them                         |
| Use around the interface | A use of a file of the part that is no interface file                                                                   |
| Top                      | A part with a surface and no interface. No part should use it                                                           |
| Outside                  | What the product relies on and the repo does not hold: a system reached by a command, a package, or a built-in module   |
| User                     | The person who uses the app. A component of the map, in front of the parts with a surface                               |
| Story                    | One thing a user can do with the app, such as `Start a run from the Plan view`. An entry of `docs/STORIES.md`           |
| Step                     | One thing that happens in a story, in order, in one file                                                                |
| Frame                    | What the user sees at a step                                                                                            |
| Front                    | The parts with a surface: what the user touches                                                                         |
| Plumbing                 | The parts with no surface. The user never sees them                                                                     |
| Tier                     | How far a part is from the user: front, middle, back, or support. The map doc names it                                  |
| Bundle                   | The uses of one part by another, drawn as one wire with their number                                                    |
| Lens                     | What the canvas lights and lists: Structure, Stories or Code quality                                                    |

**Route.** `#codebase[/<part>[/<area>]]` is the place in focus; `?lens=stories` or `?lens=quality` picks a lens (Structure with none), `?story=<id>` the story that is traced, `?file=<path>` opens the panel of a file, `?layer=interfaces` the interface layer and `?lang=<id>` picks one language. The head shows the focus as a breadcrumb (`repo › part › area`), the lens switch (one control, each lens with its icon and the count of what it has to look at), the language filter, and the size of the repo (`7 parts · 36 files · 7,638 lines · 7 stories`); in the Code quality lens it shows the grade and the number of issues with its change over a week. The camera (place and scale) is no part of the route; it is kept while the view stays open.

**The world.** One layout for a HEAD of main, made by code:

- A **part** is a rounded region. Its name is at least 12 px on screen when the whole map is fitted to the canvas of a 1440×900 window (about 1100×750): in a bigger repo the name and its head grow with the map. Its left edge has the colour of its state (green, amber or red). Its head has the name, the logos of its languages, one state, the purpose, the surface, and the interface in one line (`Interface · 9 names · 3 parts rely on it · 8 around it`, or `No interface · 5 of 6 files are used from outside`, or `The top: no part uses it`). A part is as wide as its column, or narrower when its files would be a strip under 60 units high: a small part is a small box.
- The **tiers** are the columns, from the user inward, each with a caption and a dashed line before it: **Front: what the user touches**, **Middle: between the front and the back**, **Back: what the others build on**, and **Outside: not in the repo**; where its columns are narrower than a caption, the caption is the name of the tier alone (**Outside**). The map doc names the tier of a part (`Tier: back`). A part with none is of the front when it has a surface, else of the **Plumbing: hidden from the user**, between the middle and the back. The base, when no part names a tier, is in a row under the columns, with the files on no area.
- **The systems outside that the front and the middle reach are over the columns**, over a line with a caption: a system is there when most of the parts that reach it are not of the back. Each is over the column after the middle of those parts, where its pins face them, or over a column near it with more room; the lanes of the wires that go from a gutter to another are under that line and over the parts, so a wire goes under those systems and never around them. A system that the back reaches is beside it, in the last column. A system over the columns with more than 8 pins has half of them on each edge, so it is half as high, and its name grows with the names of the parts. The caption of that line is over it, at its left end; the caption of each tier is under it, over its column, and both hold 11 px on the screen at the fit.
- **A wire that crosses columns goes between two parts of each of them**, at one height, when that is shorter than over the columns and no part or other wire is there; it crosses the wires of the gutters and does not go around.
- **The user is at the middle of the front column**: it reaches nothing else.
- **The parts of a column that is lower than the highest are spread over its height**, with the same room over, between and under them.
- **A line across the map sets apart what the product does not run.** Over it is what runs for the user. Under it, with a caption, is what is only for the developers of the repo: each part of the tier `support` (fixtures, gates, docs), then the tests of each part as a part of their own, named `<part>: tests`, in as many rows as the width of the map takes, under the user too. A part of a row whose files need less width than its name is as wide as its name and as low as its files make it, so its files fill it. A file is of the tests by its name (`.test.`, `.spec.`) or by its folder (`fixtures/`, `__tests__/`, `test/`, `tests/`, `__mocks__/`, `testdata/`, `__snapshots__/`, `e2e/`). The part over the line has only the files the product runs, and its lines count only those. The panel of the tests of a part says their files and lines by area, and their share of the part. Two Structure findings keep the line true: **the package publishes files for the developers** (the `files` of `package.json`, with its entries that begin with `!`, set against those files), and **a part runs code for the developers** (a file of the product imports one). A tier that is too high for the window is two columns.
- **Outside** is the last column: one box for each system that a part reaches and the repo does not hold, with its name, what it is and how many parts use it, and its risk marks at the right of its name: a door (one part is the door to it), a warning triangle (three parts or more reach it and none is its door), a bolt (the code does there what is hard to undo), an arrow into a tray (it brings in what the repo does not write). Each mark says its fact on a hover; the name ends before the marks, and the box is wide enough for both. A system is a dependency with a contract, as a part is: its third line has its roles and how many parts use it, its fourth its interface in one line (the command or the package that reaches it, and how many operations the code runs on it of each kind: `gh · 11 read · 13 change · 2 hard to undo`). Under its head it has its interface as a part has: one pin on its left edge for each operation the code runs on it, as wide as the box and with the words of the operation, in the order of the kinds (reads, changes, hard to undo with a red edge, then those the map doc does not name, dashed in amber: an interface yet to be declared). A system that parts use by no named operation has no pin, and its line says `no interface`. Its left edge has the colour of its contract, green when it is clear and amber when it is not. The contract is clear when the map doc gives the system a known role and a reason, names the operations the code runs on it when a command reaches it (a system that parts reach by no command has to name what they use of it, or the code has to import names from its package), and names one door when three parts or more of the product reach it. Each part that reaches a system has a dotted wire to each pin it uses (to the left edge of a system with no pin), always drawn as one bundle to the system and, in focus, each by itself; a wire says on a hover the operation that part runs there; the wires to one system share a lane, so they are one line as far as they part. A system is as near as the column lets it to the middle of the parts that reach it, and the systems are in the order of those heights; one that no part reaches is under the others. The systems are those of the `Outside` section of the map doc (found by the commands the code runs, the packages it imports for them, and the parts the doc names), then each other package that the code imports or that `package.json` names. A system is a **service** (a program or a site the code talks to: it has a command, or no package) or a **library** (code taken in by a package alone). The map shows the services; a library stays a tag on the bottom edge of the parts that import it, has its panel, and is a note of the Security lens, which says whether it ships with the product or is a tool of the repo and which parts use it. When the pins make the column too high, the services are in two columns or more. Built-in modules are not there: they stay tags on the bottom edge of a part. A click on a system opens its panel and does not move the camera: how the code reaches it and how `package.json` lists it (it ships with the product, or it is a tool of the repo), its role, why it is there, short flags (its contract, clear or each thing that is missing of it, its door or the lack of one, that it can do what is hard to undo, that it brings in what the repo does not write), the parts that reach it with their files, what it brings in, and each operation of its interface by kind (Reads, Changes, Hard to undo, Not in the map doc) with the parts and files that run it.
- **Data** is a shelf under the map, at the right: one sheet (a box with a folded corner) for each kind of file that is read and not run, with its name and its count of files. The kinds, the first that takes a file: **Test data** (files of a `fixtures` folder that are no code), **Agent instructions** (`CLAUDE.md`, `AGENTS.md`, `SKILL.md`, and the Markdown of `skills/`, `agents/`, `.claude/`), **Config** (JSON, YAML, TOML, dot files), **Docs** (other Markdown and text), **Styles and pages** (CSS, HTML), **Images and fonts**. A data file that the map doc puts in an area keeps its block there, with a dashed edge. The readers of a data file are the code files that name it: by its path, or by its file name in quotes (for a name that many folders have, such as `SKILL.md`, by its folder). A test counts as a reader of test data only. A thin dashed line runs from each sheet to each part whose code names a file of the kind. Pointing at a sheet shows its lines alone, full, each with the number of files; pointing at a part shows the same for the lines from each kind it names. In a focus or under a traced story no such line shows. A click on a sheet opens its panel and does not move the camera: the parts that name the kind, then its files (at most 60), those named in code first, each with the files that name it.
- **Order.** Inside a tier, the parts are in the order with the fewest crossings of wires first, and then the shortest wires (one crossing costs as much as 2,500 world units of wire): from the order of the map doc, the best swap of two parts of one tier is taken, eight times at most. A part never leaves its tier. The same snapshot gives the same order.
- The **user** is a region at the left of all parts, with one tag for each story, grouped by the surface the story starts on (`In the Web UI`, `On the command line`). A wire runs from each story to the front part it starts in, on the grid: out of the tag, along a lane of its own beside the user, and into the left edge of the part at a place of its own. The wires to one part keep the order of their tags, so none crosses another. A story with no path in the code has a dashed amber tag and no wire; neither has a story that starts behind the front.
- The **interface** of a part is a column of name tags on the edge that faces most of its users, half outside the region; those of the base are on its top edge. Each name has one tag, those in use first; a name that a second interface file exports again is one name. A name that no part uses has a dashed amber tag. When a tag for each unused name would make the part higher than its files do, they are one tag (`+8 unused`) whose tip lists them. A part that others reach into with no interface has a dashed amber edge in the place of the tags.
- An **area** is a label over its files, on a plate of its own size. A **file** is a block whose area is its lines; it has one plain tint, and the tint of its state only in the Code quality lens. An interface file has a blue edge, a file that is used around the interface an orange edge. The name of a file is at its top left corner, under the label and the purpose of its area in the first row.
- A **wire** is the uses of one part by another, as one line (a **bundle**): as thick as the uses are many, with their number on it, and in the colour of its worst use. Grey: through the interface. Orange: around it. Amber and dashed: to a part with no interface. Red: a use that a rule forbids. It runs on the grid with round corners, in a lane of its own in the gutters, so no two wires lie on each other; the wires of one part have one shade. It ends with an arrow on the interface tags, or with a dot on the edge of a part with no interface. The tip of a bundle says the pair and the number, then the sentence of each use (`Screen takes viewMatrix and project from camera.mjs in 6 places, around the interface of Rendering`).
- **Languages.** The language of a file is told by the end of its name (JavaScript, TypeScript, CSS, HTML, Markdown, JSON, Shell, Python); its share is by lines. The head of a part has the logo of each of its languages after its name, three at most and the biggest first, each on a light plate so it reads in both themes, with its share when the part has more than one. The logos are the files their owners publish (`views/codebase/logos/`), never redrawn or recoloured. With no language picked, the files in another language than most of the repo have the tint of their language. The **language filter** of the head (All, then each language of at least one percent of the lines, with its logo and its share) picks one: its files are tinted and the files of the others dim. In the Code quality lens the tints are those of the grades. A repo of one language has no filter.
- **The row of a part title** is fitted by measure at each paint, so nothing lies on the name and nothing leaves the part: for want of room the shares go first, then the logos after the first. Close up, the first logo goes next and the words of the state stay, and only then are the words cut to their short form and to the icon alone. Far out, where the text is drawn larger, the first logo stays and the words of the state leave its icon. A name that is wider than its part is cut with an ellipsis.
- **The legend** is a panel over the map that the Legend button of the controls opens and closes; it is closed at first, and it scrolls when it is higher than the canvas. It says what each colour, line and mark means in the lens that is on.
- **In focus**, the wires of the place are drawn each as itself: the uses of one part are one line as far as they part, then one line to each name tag, or past the edge of the part to the edge of each file, faint. The other bundles dim.
- **Pointing at a part** or at a system outside draws its bundles heavy, gives it a blue edge, and dims the other bundles and each part and system that it has no wire with; nothing moves and the route does not change. The wires to and from the row under the columns show only then, or in focus.
- A **pin** with a number marks the place of each finding, in the colour of its severity: a circle, or a pill for three digits. It keeps clear of the label of an area where the place has room for both, and the label and the name of a file end before a pin on their row. A blue tag with a ticket number marks a file that an agent is changing, at its bottom left corner. The built-in modules a part imports are tags on its bottom edge, from the second level.
- Lines and edges keep their width on the screen at every scale. Text grows with the scale, and far out it is never under about 9 px on the screen where its place has room: the labels of the areas, the lines of a head and the names of the stories grow in the world to stay readable. A text is measured and cut with an ellipsis; one that has no room for four letters is not drawn. A line of a head or the label of an area that would still be too small to read (under about 7 px) is not drawn; a state then shows its icon alone.

**Levels of detail.** The scale decides what shows. A level adds to the one before; nothing moves.

| Scale        | Shows                                                                                                                                                            |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Under 145%   | The parts with their heads, the interface tags with no text, the area labels, the files as tinted blocks, the pins, the bundles between the parts of the columns |
| 145% to 290% | Also the name in each interface tag, the purpose of each area, the name of each file, the built-in modules of each part                                          |
| Over 290%    | Also, in each file: what it is for, its lines, its state and how well it is tested                                                                               |

**Lenses.** A switch in the head. The layout, the user, the interfaces and the agents at work are the same in all four.

| Lens         | Lit                                                                            | Listed at the right                                   | Bar with no focus                                                             |
| ------------ | ------------------------------------------------------------------------------ | ----------------------------------------------------- | ----------------------------------------------------------------------------- |
| Structure    | The wires between parts, the interface tags, the pins of the contract findings | The contract findings                                 | How modular the repo is, in one sentence                                      |
| Stories      | The path of the story that is traced                                           | The stories; the traced one with its steps and frames | How many stories have a path, and how many cross a contract that is not clear |
| Code quality | The tint of each file by its state, the pins of the quality findings           | The quality findings                                  | The issues, the files that need work and the health bar                       |
| Security     | The wires between parts, the pins of the security findings                     | The security findings                                 | What was found where the outside gets in, in one sentence                     |

**Security.** The findings of this lens are read from the code and the map doc; they are places to check, and no proof of a fault. One finding for each system that brings in what the repo does not write (`Brings in:`), with the parts that read it; one for each part that opens a port (a call of `createServer`); one for each part and system where the part runs an operation that is hard to undo; and one, of the severity `info`, for each part that runs command lines through a shell (`shell: true`). Test files and the parts of the tier `support` are not read.

**Stories.** A story is traced over the map and nothing moves:

- Pointing at a story, on the user or in the list, draws its path over the map as it is. A click traces it: the lens is Stories, the camera fits the parts of the path, and everything that is no part of it dims.
- The **path** is one blue line from the story through each step in order, in flat and upright segments that run through no part but those of its ends; the legs of one path keep gaps of their own. It passes through the interface tag when the step is reached through a name of an interface. A numbered mark sits on the file of each step.
- A step that is reached with **no clear contract** has an amber dashed line and an amber mark: it reaches a part with no interface, goes around an interface, or closes a cycle. So a story shows which contracts its user depends on.
- The list shows the steps in order: what happens, the part and the file, the name it goes through, what is unclear, and the **frame** of the step. A step in the plumbing has no frame and says so. The frames are mostly on the front of the map.
- A frame is a caption in the first version, with a drawn placeholder. Later it is a shot or a clip of the app at that step.
- The order of the steps is what the stories doc says. Code checks that each file exists and that each step can reach the next by an import, an interface name or a declared contract; a step that cannot is a finding.

**The stories doc.** `docs/STORIES.md` says what the app is for, as the user sees it:

- A `##` heading is a surface (`The Web UI`, `The command line`), and names the part it belongs to.
- A `###` heading is a story, and the paragraph under it is the story in one or two sentences.
- A numbered list under it is the steps: `1. The owner presses Start. \`webui/v2/views/plan/plan.mjs\``. The path in backticks is the file of the step. `Frame: <caption>` at the end of a step names what the user sees; a later version adds the path of an image or a clip.
- A story with no steps is allowed: it is in the product and not in the code, and it is a finding.
- The `map-codebase` skill drafts the doc with the map, from the surfaces inward, and the owner approves the diff. The owner corrects what the app should do; the skill corrects which files do it.

**Moving.** The wheel zooms at the pointer (30% to 900%). A drag moves the world. `+`, `−` and **Fit** are at the bottom left, with the scale. `0` fits the repo. The fit leaves the room of those controls free, so they cover nothing of the world.

**Focus.** A click on a part, an area label, a pin or a row of the findings list puts that place in focus, and the camera glides to it in 0.5 s (at once with reduced motion):

- With no focus the camera fits the repo, the bar over the canvas has the sentence on how modular the repo is, and only the wires between neighbours show.
- A part in focus fills the canvas with room around it. Everything else dims, except the interface names and the files that a wire of this part ends on, and the tags of the parts those wires come from. All wires of the part show, also those that cross other parts. The bar has its name, purpose, glossary terms and one sentence on its interface (`Offers 9 names to 3 parts. 8 of their 18 uses go around the interface`), **Numbers and review**, and **Zoom out**.
- An area in focus fills the canvas, so its files show their text.
- A click on a file opens its panel and does not move the camera. `Esc` or **Zoom out** goes one step out.

**Interfaces only.** A switch beside the zoom controls dims the files that are no part of a contract and the area labels, so the canvas shows the interface names, the files used around them, and the wires: the contracts of the repo and nothing else.

**To look at.** In Structure, Code quality and Security, the findings of the lens for the place in focus are a list at the right of the canvas, with their count and the place they are of (**Whole repo**, or the part or the area in focus).

- The findings are in **groups by kind of problem** (Cycles, Uses around an interface, Story gaps, …), the worst kind first, each with its count. An open group says in one line what the kind is and how it is fixed, then has its rows, the heaviest first, 8 of them and **Show n more**. With at most 12 findings every group is open; with more, the first one is. A click on the name of a group opens or shuts it.
- A **row** is one line: the number of its pin, a short title (the parts, the file or the story it is about) and its measure in a few words (`14 files`, `30 names`, `16 commits`). The snapshot gives each finding its `kind`, `title`, `measure` and `weight`; a finding with no title has the head of its sentence.
- A click on a row opens it and goes to its place. An open row has its sentence (four lines at most, whole on a hover), its names and its files (8 of each, then how many more), and the ways to a fix: **Plan a fix**, which opens the Plan view with the finding, what its kind asks for and its files, and writes nothing; and **Copy fix prompt**, the same as text for an agent. A finding about the files of the map has **Update the map** on its row.
- Pointing at a row lights its part and its wires on the map, as pointing at the part does.
- A **filter** over the list keeps the rows that hold each of its words, in the title, the sentence, a part or a name. The filter, the open groups and the open row are kept while the view stays open.

![A part in focus](mocks/10b-codebase-part.png)

![A part with no interface](mocks/10g-codebase-no-interface.png)

![An area in focus](mocks/10c-codebase-area.png)

![Interfaces only](mocks/10h-codebase-interfaces.png)

![Stories: a story traced over the map](mocks/10i-codebase-story.png)

![Code quality](mocks/10j-codebase-quality.png)

**Without the canvas.** Under 900 px, and for a screen reader, the same data is an outline: the stories first, each with its steps, then the parts in the order of the map doc, each with its interface names and who relies on them, its areas and their files, then the systems outside with the parts that use each, and the findings of the lens. The canvas has `aria-hidden`, and each story, part, area and file of the outline is a link to its focus.

**The map doc is the source of the names.** `docs/MAP.md` is read like this:

- A `##` heading is a part. The first paragraph under it is its purpose. The section `## Outside` is no part: each of its bullets is a system outside the repo, with its purpose and how the code reaches it: `Commands:` with the names of the commands it runs (a call whose first argument is that name), `Packages:` with the packages it imports for it, or `Used by: Runner, Providers` for what the code does not show. Its interface follows: `Reads:`, `Changes:` and `Hard to undo:`, each with the operations the code runs on it, in backticks (`issue view`, `pr merge`, or a flag such as `--force`); `Door: <part>` for the one part that is meant to reach it; and `Brings in: <text>` for what comes in from it that the repo does not write. What it is there for comes last: `Role:` with one or more of `product`, `storage`, `agents`, `testing` and `checks`, and `Why: <text>` with the reason the repo relies on it, in one sentence. The record sets the operations against the code: an operation is found after a direct call of a command of the system (`execFileSync('gh', ['pr', 'merge'`, `git(root, 'push'`), and one of two words or with a dash also at the start of any list. Four Structure findings come of it: an operation the code runs and the doc does not name (warning), one the doc names and no code runs (info), a part that reaches the system around its door (warning), and a system with no role or no reason (warning; a note for a package of the tools of the repo that the doc does not name).
- A bullet that starts with bold text is an area: the bold text is its name and the first sentence its purpose. Each path in backticks that is a tracked file, a folder or a glob belongs to the area; the first file is the entry. Text in brackets after a path is the purpose of that file.
- `Surface: <text>` in the paragraph of a part or in the bullet of an area names what the user touches: `Surface: the Plan view (#plan)`, `Surface: delamain health`.
- `Interface: <paths>` in the paragraph of a part names its interface files: the files that other parts may import. A part with no such line has no interface.
- `Tier: front|middle|back|support` in the paragraph of a part names its tier. With none, a part with a surface is of the front and the others are the plumbing. `support` is for what is only for the developers of the repo: it is under the line of the map.
- `Contract: <kind>, <where>, for <part>` in the paragraph of a part names what it offers by another way than an import: `Contract: HTTP routes, webui/server/webui-routes.mjs, for Pages`. The kinds are `HTTP routes`, `commands` and `files on disk`.
- The order of the doc is the order of the view, with the parts and areas that have a surface first. So the doc is written from the user inward.
- A file with no purpose in the doc takes the first sentence of its top comment.
- A source file in no area is in the part `Not on the map`, by folder, and is a finding. With no `docs/MAP.md` the parts are the top folders, and the first finding says to write the map.

**Interfaces and who relies on them.** A codebase is modular when a part can change inside without a change in the parts that use it. So the view shows, for each part, the contract and its users, from the imports and exports of the same parse:

- **What a part offers**: the names its interface files export, and for each name the parts that import it. A name that an interface file passes on from another file counts as offered. A name that no other part imports shows as `No part uses it`.
- **Who relies on it**: each part that imports from it, with the names it takes and the number of uses.
- **What it relies on**: the same list in the other direction, then the packages and built-in modules it imports, with the number of files that import each.
- **A use around the interface**: an import, by a file of another part, of a file that is no interface file. The sentence names the file, the names taken and the user. A test file belongs to the part of the file it tests, so a test that imports an inner file is no use around the interface.
- **No interface**: other parts use the part and the map doc names no interface file. The card lists the files they reach, with who takes how many names.
- **A top**: a part with a surface and no interface. A use of it is a finding.
- An `import *` and a dynamic import count as one use of the whole file and show as `all names`.
- A **contract** of the map doc shows on the Interface card with the word `declared` and gives an arrow from the part it is for. Code does not check it in the first version, so a route that a page calls and no contract names is not found.

The numbers of a part are in its panel: the names offered, the names used, the parts that rely on it, the uses through and around the interface, and the commits of its interface files in 90 days.

**Where the agents work.** The parts and areas are also the places of the running work. For each ticket in progress, the server reads the files that its branch changed against its base, and those that its worktree changed and did not commit, and maps them to areas (`ticket.places`: a list of `{ part, area, files, interface }`, in the view model).

- On the map, an area with running work has a mark with the ticket number; its tip names the role and the files. The row **Agents at work** under the map lists them.
- A ticket that changes an interface file is a finding, in blue: `#317 is changing the interface of Saves`, with the names of the file and the parts that rely on them. It is a notice, not an error.
- Two tickets in progress that change files of the same area are a finding that names both.
- In the Feature view, a ticket node in progress shows its places as `Part › Area`, and the inspector lists them with a link to the area. This comes after the Codebase view (build order).

**Who writes the map.** The boxes, sizes, arrows, states and findings are made by code, with no agent, for each HEAD of main. The split of the product into parts and areas is a judgement, so an agent writes it, with the `map-codebase` skill, and the owner approves it:

- The skill describes the code as it is. It starts from the surfaces (views, routes, commands), follows each one inward to its files, names parts and areas with the words of `GLOSSARY.md`, and writes `docs/MAP.md` in the format above. For the `Interface:` line of a part it takes the files that other parts import today when they are few and made for that use; when other parts reach into most of the files it writes no line, so the view says `No interface`. It writes a `Contract:` line where two parts talk by routes, commands or files. It proposes no change to the code; that is the job of the agent review.
- **First map**: with no map doc, or one in another format, the view shows the top folders and one action, **Write the map**. It runs the skill on Opus, read-only but for `docs/MAP.md`.
- **Upkeep**: when files are not on the map, or the map names a file that is gone, the finding has **Update the map**. It runs the skill on the cheapest model with the list of those files and the map as it is, and only places or removes them.
- Both show the cost first and end as a diff of `docs/MAP.md` that the owner accepts or discards (`POST /codebase/map` `{ mode: 'first' | 'update', dryRun }` returns `{ diff, cost }`). No map is written on a tick. `board.json` `health.reviewSkills.map` replaces the skill.

**What the map shows, and what only a review can.** The map is the product as the map doc cuts it, not the folder tree; folders are the fallback with no map doc. From code alone it shows the facts of structure: size, what each part offers, who relies on it, a use around an interface, a part with no interface, a forbidden use, a cycle, files that change together, thin modules, missing tests, and where the product and the folders disagree. It cannot judge design: whether an interface is the right one and hides enough, whether a module would pass the deletion test, whether one concept is spread over many small modules, whether a seam is real. Those are the candidates of the agent review, and the map is where the owner decides which place to review.

**The glossary gives the context.** A term of `GLOSSARY.md` shows with its definition on a part or an area when it is its name or when its purpose uses the term. The term links to the docs reader (`#health/docs/glossary/<term>`). A part or area whose name is an `_Avoid_` word of a term is a finding that names the term to use. The agent review gets the terms of the place.

**States.** One state per card, the worst that applies.

| On                   | Words                                                                                                                                                   |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A file               | `Healthy` (grade A or B), `Some debt` (C), `Needs work` (D or F)                                                                                        |
| A file, tests        | `Well tested` (70% of the lines or more), `Thinly tested`, `No tests`                                                                                   |
| An area              | `N files need work`, else `Some debt`, else `Healthy`                                                                                                   |
| A part, Structure    | `Breaks a rule`, else `In a cycle`, else `Used around its interface`, else `No interface` (other parts use it and it is no top), else `Clear contracts` |
| A part, Code quality | `Debt builds up` (over 25% of its lines need work), else `Healthy`                                                                                      |

The **health bar** of a part or an area is the share of its lines in each file state: green, amber, red, with the shares as its label.

Debt shows as **issues**: the count, and the worst one as a sentence (`one function is far too complex (line 88)`). The view shows no time to fix. The minutes of the quality engine are a fixed 30 per issue; they rank files and give the grade, and they are no estimate.

**Findings.** Each is a sentence with the files. A finding belongs to one lens.

Structure, in this order. The first four are contracts that are not kept, the next four are contracts that are not clear, the rest is talk that is too tangled:

1. **Rule break**: a part or area uses one that a rule forbids. `health.architecture.rules` of `board.json` is a list of `{ from, deny, except?, exceptFrom?, why }`; `from` and `deny` are names of parts or areas, or path globs, and `why` names the ADR. `except` (a spec or a list of specs) takes an import whose target matches it out of the rule, and `exceptFrom` (a spec or a list) takes an import whose importing file matches it out.
2. **Use around an interface**: a part imports a file of another part that is no interface file. One finding for each pair of parts, with the files, the names and the number of uses.
3. **Story with no path**: the stories doc names a story and no step for it.
4. **Broken step**: a step of a story names a file that is gone, or cannot reach the next step.
5. **No interface**: other parts use a part that names no interface file. With the files they reach and the number of names.
6. **Hidden pair**: two files that changed in the same commits and do not import each other, so they talk in a way the code does not show. From 5 shared commits and 50% of the commits of the file that changed less; a commit of more than 30 files counts for no pair, and a file with its own test is no pair.
7. **Names offered and not used**: an interface is smaller without them.
8. **Surface with no story**: a view, a route or a command that no story starts on.
9. **Cycle**: two parts or areas use each other, with the imports that close the ring.
10. **Relies on too much**: a part that uses more than half of the other parts, the base not counted, with the number of names it takes.
11. **Scattered area**: the files of one area are in 3 folders or more, or one folder holds files of 3 areas or more. The product and the folders disagree; the sentence names them.
12. **Interface in work**: a ticket in progress changes an interface file. In blue, with the parts that rely on it.
13. **Files not on the map** (with **Update the map**) and **avoided words**.

Code quality, in this order:

1. **Fix first**: a file that changes often and needs work (the highest commits in 90 days times issues).
2. **Needs work**: each other file in that state, with its worst issue as a sentence.
3. **Thinly tested**: a file that needs work or changes often, with under 70% of its lines covered.
4. **Thin modules**: files that add names and hide little (under 8 lines for each export and parameter, with an importer), and files that only pass names on. An interface file that only passes names on is no thin module.
5. **Unused exports**.

**Where the numbers are from.** All local, one record per HEAD of main, made with the quality record (`health/quality/quality-history.mjs`): the grade, issues, churn and coverage of each file as before, and from the same parse of each JS and TS file its exports and, for each import, the file or package and the names taken. A relative import resolves to a tracked file; a package or built-in module is counted for the part and not drawn; a test file counts as the test surface of what it imports. `A uses B` between parts or areas is the sum of the uses between their files. Files of other languages have a state and no arrows, and the note of the record says so.

![The panel of a file](mocks/10d-codebase-file.png)

**Panel.** A click on a file, or **Numbers and review** on a part, opens the panel. It has the grade, the flags, the numbers (lines, issues, coverage, commits, fan-in, fan-out, interface, depth, unused exports), **Offers to other parts** (each name with the parts that rely on it, and `around` on a name that is taken around the interface), the issues as the engine reports them, and **Plan a fix**. Plan a fix opens Plan with an idea that names the place by its part and area, its findings and the `improve-codebase-architecture` skill; it creates no ticket.

![Agent review](mocks/10e-codebase-review.png)

**Agent review.** The panel of a part or an area has **Review**. A cheap read-only agent reads its files with the `improve-codebase-architecture` skill (its steps 1 and 2; `board.json` `health.reviewSkills.architecture` replaces the skill), with the purpose, the glossary terms, the interface with who relies on each name, the uses around it, the findings and the ADR titles of the place. It returns **candidates**. A candidate has a title, the files, the problem, the solution, the benefits in terms of locality and leverage, a before and after shape, and a strength: `Strong`, `Worth exploring` or `Speculative`. A candidate that contradicts an ADR names it. Each one has **Plan a fix** and Dismiss. The answer stays until a file of the place changes, and the panel shows what the agent read and its cost. No review runs on a tick.

**Data.** The record of a HEAD adds its counts (issues, rule breaks, cycles, uses around an interface, parts with no interface, stories with no path, hidden pairs, thin modules) to its line of `quality.jsonl`, for the change over time, and writes the whole snapshot to `.claude/swarm/architecture.json`, which holds the last HEAD only. `GET /codebase` returns the snapshot (with `outside`, each system with its `users`, `operations`, `door` and `brings`; `data`, each kind with its `files` and `readers`; and `lenses`, the findings by lens) with the parts and areas of the map doc, the stories of the stories doc with the place of each step, and the terms of the glossary; the view reads it once per HEAD, and it is no part of the view model. `POST /codebase/review` `{ part, area? }` runs a review. `GET /codebase`, `GET /insights` and the event stream `GET /events` answer only a request whose `Host` is the Web UI's own address, by the rule of `POST /action`: a page of another host name that resolves to this machine gets a 403. In `ci` mode of the gates the record is made without coverage.

Not in the first version: shots and clips of the app as the frames of a story, an order of steps that is read from a run of the app (it is declared in the doc), the places of the tickets that are done (the run log keeps no files of a ticket), a check of the contracts that are no imports, arrows for other languages, and a history of the whole snapshot.

### 5.11 Demonstrator: the proof of a milestone

The demonstrator shows the owner that a milestone works from the user's side, before the owner merges or hands over a ticket. The runner's `swarm-demonstrator` agent is the only one that does it (SKILL: **Demo**).

- **Milestones**: `human-<n>` is one ready Human ticket (open, no open blocker), shown once per head of its parent's branch. `pr` is the parent's PR, shown once per PR head. The milestone step runs when the runner finds no demo of a ready Human ticket's head, when the orchestrator opens the PR, and when the automerge gate finds no proof of the PR head. Each run is an attempt, numbered per milestone, and writes its proof record and media to the proof folder.
- **Proof viewer** (a modal over any view): one row per scenario, `before | after`, with the image, video or transcript of each side and the status `not present before` where the feature did not exist. The gaps are listed under the rows, with their tickets where the parent's gap record names them (see **Gaps**). A viewer on a running demo reads again every 5 s and shows `Demonstrating…`.
- **Gaps**: a proof lists its gaps, and a `BLOCKED` proof shows its reason. **Demonstrate now** in the Proof viewer runs the milestone again. Not yet wired (the follow-up of a proof, `onProof` in `runner/demo/demo-gaps.mjs`, has no caller): one `demo-gap` ticket per gap that the milestone waits for, the next demo once they close, and after two loops the owner's choice of **Accept as is**, **One more loop** or **Hold**.
- **Merge gate**: with `swarm.demonstrator` on, Auto merge merges a PR only on a `PASS` proof of its head (or on a head recorded as accepted, which nothing records yet). Any other verdict holds the PR and raises an Inbox item.
- **Switch**: the Demonstrator switch in the Orchestrator Settings popover, saved as `swarm.demonstrator` in the board config. Off stops the automatic demos (runner and Auto merge) and the merge gate, and its two health rows are skipped (5.8). A manual `demo` and **Demonstrate now** still run.
- **Coin**: the coin of a Human ticket's full node opens its proof; a mini node's coin does not (4.5).

### 5.12 Review: the contract of a feature, and the mockups of its screens

Design: page 3 of the artifact "Delamain front page declutter". Every plan ends its Review step with a **contract**: what the feature does to the app, which the owner signs before any ticket and which holds while its parent is open. Agents read it while they build.

- **Lean or full.** A plan with no screen has a lean contract: the Story and Code lenses, signed off, and the choice of each decision of the impact. A plan with screens has a full one: the approved mockups and the UI lens too. **Create without mockups** makes a full plan lean.
- **The files.** On Create, once the parent has its number `n`, the server commits to `parent/<n>` (made from the head of the default branch when it does not exist) the folder `docs/mockups/p<n>/`: `contract.md`, `story.md` and `impact.json` always, and with screens `checks.json` and each `<screen>.html` and `.png` (component mockups included). `contract.md` is the record that agents read: the parent, its weight (lean or full and how many screens), which lenses are signed, the story, the places and ways, the files with their areas and tickets, the interfaces, the dependencies and assets, with screens the screens (each with its mockup) and the components (a new or extended one with its mockup), the decisions with their choices, and the tickets with their files and screens. The commit is "Contract of #n", or "Contract and mockups of #n".
- **The line.** The parent and every ticket get the line `Contract: docs/mockups/p<n>/contract.md`.
- **Map updates.** A feature that changes the app makes its maps stale, so Create adds one ticket per stale map after the feature tickets, each blocked by every one of them: **Recapture the Design map** (Sonnet) when the Story lens has places or ways, its acceptance one line per place and way and `npm run journeys:check`; **Update the UI view** (Sonnet) when the UI lens adds or extends a component or names an asset, or the approved mockups add a colour, its acceptance one line per component and asset and one per colour (a new token, a token drawn with another value, or a raw colour that is no token's value; at most 16, then a count); **Refresh the Codebase map (docs/MAP.md)** (Haiku) when the Code lens adds or removes files, one line per file. The ticket preview lists them under **Map updates**, each with **Drop**, or **Keep** once dropped (`POST /plan/map-ticket` with `{ id, ticket, drop }`; 400 for another ticket, 409 once on the board), and the count of Create includes the kept ones. The server reads the approved mockups and the tokens of `shell.css` itself, with the same comparison the UI lens uses in the page, so a feature whose only change is new colours still gets the UI ticket.
- **No contract, no Create.** The server refuses Create for a session with no impact ("The session has no contract: run the Review step first."), with a lens of the contract not signed off, with a decision of the impact that has no choice, and in a repo with no default branch to make `parent/<n>` from. A quick ticket (5.5) has no plan and so no contract.

In a Plan session with screens, the Review step draws one mockup for each screen that the feature changes. The owner approves each one. An approved mockup is stored with the feature, and its checks go into the tickets that build the screen. After the build, the UI check (5.13) compares the screen against it.

- **Screens.** The "Screens" decision of the design tree lists the screens. A screen has a title, a view (the hash of the page, for example `inbox`), a width in px, a theme (`dark` unless the owner picks `light`), a fixture (the folder of sample data the screen shows) and whether the view exists today. A screen at two widths is two screens, for example "Map" at 1440 px and "Map on a phone" at 390 px. **Add a screen** opens the same fields as a form and starts one turn.
- **The designer.** The `swarm-designer` agent draws the mockups. It runs on Opus unless the Agents view sets another model, and its runs go through the provider adapters, like the turns of a plan session. When the step opens, it draws every screen at once, one turn for each. For a view that exists today, it gets a screenshot of the view first, taken with `swarm.shot` and the screen's fixture when the fixture exists, and the CSS of the view; it redraws from them. A new view starts from the CSS of the app alone. The turn also gets the spec outline and the settled decisions. The head of the session shows the cost of all its turns, designer turns included.
- **A mockup** is one HTML file with no outside resource: its CSS and its scripts are inline. The server refuses to save a mockup that loads a file, a font or an image from a URL or a path, and the turn is told why. The server renders the PNG of each version with the headless Chrome of `--shot` at the screen's width and theme. The page shows a mockup in an iframe with `sandbox="allow-scripts"` (no same origin) and a CSP that allows no network.
- **Layout of the step.** In the sign-off rail (5.5) the Review step is its Story, Code and UI parts, and the rail, the side panel and the ask bar hold the sign-off strip, the chat and Create. Without the rail (a session with no draft): left, the idea, the mockup chat (the owner's asks and the designer's answers, each with the screen and the version it is about) and the change box ("Say what to change on the selected mockup", **Send to the designer**; with no mockup selected, or on another tab, it asks the planner instead, **Send to the planner**). Middle: the sign-off strip (Story › Code › UI, each with where it stands, the UI step with how many mockups are approved while one waits; a click opens its tab; Story › Code with no screen), then the tabs Design tree, Story, Code (files) and UI (screens), the last only with screens; the step opens on UI, or on Story with no screen. The UI tab holds the mockups, one card per screen: the PNG, the title, `v<k> · <width> px`, a state chip, the number of checks and what they cover, **Open**, **Versions**, and **Approve** on a mockup that is not approved. A click on a card selects it, and a second click deselects it. Under the cards: the checks of the selected mockup. Right: the spec draft, the contract with its weight and the files that will be stored, the ticket preview (how many tickets change a screen), a warning while a mockup is not approved, **Create tickets on the board** and **Create without mockups**.
- **The lenses.** Three tabs show what the feature does to the app before any ticket, so that the owner sees the design whole and does not learn it from the built code. **Estimate the impact** starts one planner turn (`POST /plan/impact`), which writes them as one JSON object from the spec outline, the settled decisions, the tickets, the screens, the stories of `STORIES.md` and the places of the journeys map. The server checks each item against the repo and gives the planner one more turn with the errors; an item that still fails stays, marked with why. A new impact keeps the choices whose decision still offers the option. Each change is marked **new**, **extend**, **modify** or **remove**.
  - **Story**: the user story the feature serves, the stories of `STORIES.md` it adds or changes, and the places of the Design view (5.14) it extends or modifies, with the ways between them. A story or place to change must exist, and a new place must not. Under the story the lens draws the Design map of the scheme the page shows, laid out as the Design view lays it out, with the changes over it: a changed place is framed in the colour of its change with a badge (green new, blue extend, amber modify, red remove, struck through), a new place is a dashed ghost card that the layout places by its ways, a new way is a green line with its words, and a removed way a red dashed one; the rest is dimmed. A drag moves the map, the wheel zooms, and Fit (or a double click) shows the changes. A change the map cannot hold (a place it lacks, a way it has not) is listed under **Not on the map**, and the tables of the stories, places and ways follow. While the map loads or when the journeys have none, the tables stand alone. Each screen of the plan sits at a place of the map, or at a new place of the lens (`screens: [{ id, place }]` in the impact); the map marks each place with its screens, and a screen with no place, or a place neither the map nor the lens has, fails. **Open in Design** links the view.
  - **Code**: the files the feature touches, on the parts and areas of `docs/MAP.md` (5.10), each new, edited or removed, with the lines it adds or removes, its tickets, and **guess** when the planner did not open it; the interfaces (routes, exports) it adds or changes; the dependencies it adds or removes (npm packages, checked against `package.json`) and the assets (checked against the files of the repo; a path under `docs/mockups/` is refused, since Create writes those), shown in a card beside the map; and a summary. The lens draws them on the map of the Codebase view itself, the same layout and paint, with the wheel to zoom, a drag to move, Fit and a tip on each mark: an edited file has an amber edge and a `~` badge, a removed one a red dashed edge and a `−` badge, a new file a dashed green chip at the foot of its area (or of its part, for a new area), each area with a change a tag that counts them (`+1 ~2 −1`), and a changed interface an amber edge on its tag; the parts with no change dim, and the camera fits the parts that change. A file with no part on the map is listed beside it, under **Outside the map**. While the map loads, or when it cannot be read, the files show grouped by part. A file to edit or remove must be tracked, a new file must go in a folder the repo has, and a route to change must be in the code. **Open in Codebase** links the view.
  - **UI**: drawn in the format of the UI view (5.15), with its rail and its sections: Screens (the place of each screen on the journeys map, then the mockup cards), Colour (for each screen, a table of the colours the mockup uses with their swatch, token and contrast in both themes, then the classes), Components (tiles grouped New, Extended and Reused, a new or extended one with the state of its mockup), Assets (the new files, such as icons or images, the feature adds) and Decisions. It reads: the components of the UI view the feature reuses, extends or adds (a new one must not be in the UI view, an extended one must be); for each screen, what its approved mockup does to the rules, read in the page: the classes it shares with the app and the ones it adds, the tokens it adds or gives another value, and each colour it writes outside a token with its contrast on the canvas of both themes (a translucent colour blended over the canvas first, as the page paints it); and the decisions the planner leaves to the owner, each with its options. **Open in UI** links the view.
  - **Sign-off.** Each lens has **Approve** (`POST /plan/signoff`; **Sign Story**, **Sign Code** and **Sign UI** in the head of the stage of the rail, 5.5), off while an item of the lens fails and, for the last lens of the contract (UI with screens, else Code), while a decision has no choice (`POST /plan/choose`). The UI lens is also off until each screen and each component mockup is approved, and its blockers name each one that waits.
  - **Component mockups.** Each component that the UI lens adds or extends gets a mockup of its own, approved like a screen: `component-<name>` at 960 px, drawn by the designer as one sheet with each state and variant side by side and named, on the look of the app; an extended one shows it as it is today, then its new states marked new. Its card in the UI tab has a ◇ before the title. Nothing draws a mockup unasked: a screen or component mockup with no version and no turn is `to draw`, with a dashed frame and Draw on its card, and a bar over the cards counts them and draws them all (`POST /plan/mockup` with `undrawn: true`, one designer turn each); the spinner and `drawing` show only while a turn runs. A plan with no screen but a new or extended component has the UI lens and a full contract; Create without mockups drops the component mockups too. The server refuses a sign-off the page would refuse.
  - **Changed since signed.** A sign-off stores the revision it was made at and a hash of what the lens held. When the lens changes after it (a new impact, a choice, a restore, an approval), it is no longer signed: the session says, for each lens with a sign-off, the revision it was signed at, whether it changed and what changed since, item by item (added, removed or changed, with the value then and now). Restoring the lens as it was signed makes it signed again.
  - **On Create** the impact is committed with the contract as `docs/mockups/p<n>/contract.md`, `story.md` and `impact.json`, and the parent body gets the story and the lenses.
- **States of a mockup**: `drawing` (a turn runs, the orb), `to approve`, `change asked` (a change turn runs), `approved`. A change asked on an approved mockup makes a new version, and the mockup is `change asked`, then `to approve`, again. **Versions** lists every version, and the owner can approve any of them; in the sign-off rail (5.5) the stepper of the stage walks them and the swipe compares two. Each version names its parent, the version it was drawn from (none for the first), and the cost of the turn that drew it. A designer turn on a screen that has a version continues one: the newest, or the one the owner names (`from` in `POST /plan/mockup`), and the turn gets its HTML to edit rather than drawing anew. `POST /plan/mockup/restore` takes `{ id, screen, v }` and copies version `v`, its HTML and its PNG, forward as the next version, with `v` as its parent; it runs no turn, costs nothing, and is a revision of the UI part (5.5) that names the screen by its title (`Restored Home with the shelf v1 as v4`).
- **Takes of a mockup.** A take is one direction of a screen: a track of versions, labelled by its letter and number (`B2`, the second version of take B), with no file renamed: the versions stay `v<k>`, and each keeps its take and parent in the session (`mockupVersions`); the session keeps each take's `{ id, title, from, folded }` (`takes`). A screen with no takes reads as one take A. `POST /plan/mockup` takes three shapes on one screen: `{ takes: [{ hint }], from? }` draws 1 to 3 new takes, one designer turn each, one after the other, from version `from` or from the spec alone, each told its own line (`hint`) or, with none, to differ from the others; `{ take, ask, from? }` continues a take from its newest version (or `from`); `{ from, ask }` with no take branches: a new take from that version. The designer always gets the parent's HTML. A take that drew nothing is dropped. `POST /plan/mockup/stop` stops the take being drawn; its turn is charged what it used so far, as a revision (`Stopped take B of Board`). `POST /plan/mockup/fold` with `{ take, folded }` folds or unfolds a take, and with `{ keep }` folds every other take (`Went on with take B of Board, Folded take A and C`); it runs no turn, costs nothing and deletes no version. A restore copies a version to the next number of its own take. Approval stays one version of the screen. What ships, and what Colour and the checks read, is the approved version, else the newest version of each take not folded. `POST /plan/mockup/estimate` with `{ screen, n }` is `n` times the mean cost of the designer turns of this screen (else of the session), before a draw. The same mean is in each mockup of the session read (`meanUsd`), so the Options panel shows the estimate as the owner changes the count, with no request. Every action on a take is a revision of the UI part with its cost.
- **Checks.** Approve starts a designer turn that writes the checks of the approved version. Each check has a kind:
  - `present`: an element exists. `absent`: no element matches.
  - `layout`: one relation, measured from the boxes of the elements: `same-row` (the boxes share one row), `above` (the bottom of A is over the top of B), `inside` (the box of A is in the box of B), `no-overflow` (A does not overflow its box or its parent's box), `no-overlap` (no box of A meets a box of B) or `min-size` (A is at least the given width and height).
  - `look`: what the boxes cannot say (order, spacing, tones). The UI reviewer judges it from the images.
- **Selectors.** A check names its elements by ARIA role and accessible name (`{ "role": "button", "name": "Inbox*" }`, where a final `*` matches the start of the name), optionally `within` another selector. Never by class or id. The selectors are a contract: the ticket lists them as acceptance items, and the coder builds the elements so that they match.
- **Edits of the checks.** Until Create, the owner edits, adds and removes rows of the list (kind, text, selector, relation). When a later approval rewrites the checks, a row the owner edited keeps the edit and shows the rewrite as its pending suggestion with **Keep** and **Discard**, as ticket edits do (5.5). After Create, a check changes only by Waive (5.13).
- **Before Create**, the versions live in the plan session's folder (`mockups/<screen>/v<k>.html` and `.png`), not in git.
- **On Create** the contract commit (above) holds the approved version of each screen: `<screen>.html`, `<screen>.png` and one `checks.json` for the parent. Each ticket that changes a screen gets a line `Mockup: docs/mockups/p<n>/<screen>.html` (one line for each screen) and the checks of that screen as acceptance items. The files stay on the default branch after the feature lands, as the record of the design.
- **No UI check in this repo.** When `swarm.shot` is missing or lacks one of the placeholders of 5.13, the step says "No UI check in this repo" and why. The mockups are still drawn, approved and committed, and the tickets link them in their text, but no ticket gets a `Mockup:` line. Health has a row for it (5.8).
- **After Create** no designer turn runs on the feature. Accept and Waive (5.13) are the only changes.

`checks.json`:

```json
{
  "parent": 210,
  "screens": [
    {
      "id": "inbox-tray",
      "title": "Inbox tray",
      "view": "inbox",
      "width": 480,
      "theme": "dark",
      "fixture": "skills/ticket-swarm/fixtures/webui/inbox-tray",
      "html": "inbox-tray.html",
      "png": "inbox-tray.png",
      "version": 2,
      "outdated": false,
      "checks": [
        {
          "id": "bell",
          "kind": "present",
          "text": "A bell button with the count of items that need you",
          "a": { "role": "button", "name": "Inbox*", "within": { "role": "banner" } }
        },
        {
          "id": "answers-one-row",
          "kind": "layout",
          "relation": "same-row",
          "text": "The answer buttons of a question stay on one row",
          "a": { "role": "button", "within": { "role": "listitem" } }
        },
        {
          "id": "look",
          "kind": "look",
          "text": "Same order, spacing and tones as the mockup",
          "waived": { "reason": "The tones change in #214", "at": "2026-12-10T09:00:00Z" }
        }
      ]
    }
  ]
}
```

A `layout` check has `relation`, `a`, `b` for `above`, `inside` and `no-overlap`, and `min` (`{ "width", "height" }`) for `min-size`. `waived` is set by Waive, and `outdated` and a new `version` by Accept (5.13).

### 5.13 UI check: the built screen against its mockup

Design: page 4 of the artifact "Delamain front page declutter". A ticket with a `Mockup:` line runs the `ui` unit (PIPELINE.md 3.5). Its `ui-review` stage compares the built screen with the stored mockup and its checks.

- **Screenshots.** For each `Mockup:` line of the ticket, the runner runs `swarm.shot` in the integration worktree, once in each theme, with these placeholders: `{out}` (the image folder of the round, as today), `{view}`, `{width}`, `{theme}`, `{fixture}` (from `checks.json`) and `{probe}` (a JSON file with the selectors of the screen's checks). The command writes the image, and `probe.json` in `{out}`: for each selector, the boxes of the elements it matches and whether they overflow. Delamain's own command is `node skills/ticket-swarm/webui.mjs --root {fixture} --view {view} --width {width} --theme {theme} --probe {probe} --shot {out}`, and its probe is a module that a repo's own shot script can import. The tester of the ticket writes the fixture of the screen. A missing fixture is a finding for the tester.
- **The runner's checks.** The runner decides `present`, `absent` and `layout` from `probe.json`, in both themes. They cost nothing and give the same answer each time. A failed check says what was found, for example `Found 2 rows: "Open the ticket again" wraps under "Rerun".`
- **The reviewer's checks.** `swarm-ui-reviewer` (Sonnet in the `ui` unit) judges the `look` checks. It gets the mockup PNG and the screenshot in the mockup's theme, the `look` checks and the results of the runner's checks. It judges order, spacing and tones, and ignores the text of the data.
- **Verdict.** The runner's checks and the reviewer's verdict make one result of the `ui-review` stage. Any failed check fails it. Each failed check is one finding: `role` `coder` (`tester` for a missing fixture), the check as the acceptance item, the image that shows it. The stage sends the findings back to the coder and the next round checks again from the UI review on (PIPELINE.md 3.5). There is no pixel limit.
- **The tab** (UI check, in the inspector, 5.3). Head: the stage chip (`UI review · round <k> · PASS|FAIL`), the reviewer, its model and its cost. Two panes: **Mockup** (path and version) and **Built** (width, theme, round; a theme switch when both themes were shot). The view picker: **Side by side**, **Overlay** with a slider, **Changed pixels**. These help the owner look and decide nothing. Then `<passed> of <all> checks pass`, and the list: state (`pass`, `fail`, `waived`), kind, text, what was found when it failed, the reason when it is waived, and who judged it (`DOM`, `DOM boxes`, `vision`). The screenshots of each round stay in `.claude/swarm/shots/<key>/<n>/<round>/`.
- **Accept the built screen as the new mockup.** The server commits the screenshot of the last round, in the mockup's theme, to `parent/<n>` as the new `<screen>.png`. In `checks.json` the screen gets the next `version` and `outdated: true`, because the HTML no longer matches the PNG. From the next review on, `look` compares against the new PNG.
- **Waive a check.** The owner gives a reason. The server writes it to the check in `checks.json` on `parent/<n>`, and later reviews skip the check. The list shows it as `waived` with the reason.
- Both apply from the next review. A round that runs is not stopped. The next round of the ticket merges the commit like any change of its base.
- Not in this scope: a new designer turn on a mockup after Create.

### 5.14 Design: the app as its stories go

The Design view (`#design`) draws what the Journeys captured as one map, on a canvas with the camera of the Codebase view (5.10): drag to pan, the wheel to zoom, `0` to fit. With no capture it says so and offers **Run journeys**.

- **Places.** A card per place of the app: a view, or a panel or a dialog that opens over one (dashed border). A card is two things, apart. The shot of the place is the app as it is: whole, in the shape of its screen, with nothing drawn over it. The bubble under it, with a tail that points at the shot, is what the map says of the place: its name, how many of its features a story shows, how many of the controls on its shot the stories press, its ways out, and the steps of the story that end there. Far out a card is its shot and its name.
- **Size.** A card is wider the more places have a way into it, in any story, the bars of the shell included: 200 px with none, 40 more for each, 440 px at the most. A place that many others lead to (the Map, a ticket, the Feature view) is a key frame of the app and reads as one. A phone-shaped shot is 60 % of that width.
- **Groups.** The places lie scattered, not in a tree: they push each other apart, the ways that stories walked pull their two places together, and the places of one view gather around their view (a panel or a dialog with the view it opens over; the Plan session with Plan, the Docs reader with Health; the Command box and the Panel in the Shell). Each group has a soft tint of its own hue under its cards, with no border so the ways over it stay readable, and its name in small capitals. The layout has no random part: the same map is always laid out the same. No two groups meet: each keeps a rect around its places clear of the others, and a weak pull toward the middle keeps a group that few ways hold from drifting out.
- **Spots.** Each control on the shot that a story used from the place is a spot: it can be clicked, and has no box of its own, so the shot reads as the app does. A click does on the map what the control does in the app: the frames of that move play over the shot, as on the frame board, then the camera goes to the place the control leads to; in a story that takes that way, it goes to the step that takes it. A control that stays in its place singles the place out. A control of the bars of the shell is a spot on every shot that has it, once a story used it from any place: it leads where it led there, with no clip. The capture records the box of each control on each shot.
- **Controls** (`spots=on`) draws the boxes: blue for a spot (dotted when it stays in its place), grey for a control of the shell, and dashed amber for a gap, a control on the shot that no story presses from any place. The side of a place lists its gaps.
- **Ways.** An arrow per way a story took from one place to another, with the words of its control. It starts with a dot on the control that takes it, when the shot of the place has it, and at the side of the card when not (a key). It has the colour of the category most of its stories are of, and is thicker when more stories use it; it keeps its width on the screen at any zoom. A way that goes back is a second arrow, so a loop shows as a loop. The ways of the shell (the activity bar, the command box, the keys that go to a view) are grey, dashed and faint; **Shell** (`shell=off`) turns them off, with the controls of the shell on the shots. Under its words, a way has the time of the press that takes it to show a change on screen, from the presses of the Web UI benchmark for the load shown: green up to 100 ms, amber up to 300 ms, red over that or with nothing on screen ("no change"). A way with several uses has the slowest; with a story picked, that of the story. A way taken by a key has no time.
- **Stories by category.** The left list has the stories under their category: Build a feature, Steer a run, Answer the agents, Read what happened, Know the repo, Get around. Each story file names its category. The search finds a story by its name, a step, an action or a place.
- **One place** (`#design?place=<id>`). A click on a card lights the place with its ways in and out and dims the rest. The side says what the place is for (its features of the coverage map, with those no story shows), what is done there, its ways out and in, and the stories through it.
- **One story** (`#design/<story>?step=<step>`). A click on a story lights its path in the colour of its category: each way has the number of its step, each place the steps that end in it. The side has the step with its shot and the list of the steps. `Left` and `Right`, or the two buttons, walk the steps; the camera goes to the screen of the step, and the way of the step is drawn thicker. The card of the step shows the step itself, not the usual shot of its place: a step forward first plays the frames of its move over the shot it starts from, with a line that says how far the clip is, and the camera moves when they are over; a second key in a clip ends it and goes at once. The control that the next step presses is the one spot of the card, so a click on it walks on, and the way of that step starts on it. **Play** walks the story to its end by itself, each step with its clip, with a pause between two steps (a number of ms beside it, 800 at first); from the last step it starts over. **Pause**, a step by hand, a click on a spot or another address ends it. **Whole path** shows it all again. A click on a lit place goes to the step that ends there. `Esc` goes back to the whole app.
- **Target and colour scheme** (`target=<id>`, `scheme=<name>`). Two toggles in the head choose the variant of the app the whole map is of: where a person uses it, and in which colours. An app names its targets among Desktop app, PC web, Mobile web and Mobile app; this app is for PC web (1280 × 800) and Mobile web (390 × 844, touch), each in the dark and the light scheme, and a kind that is no target of the app is struck through. The Journeys walk every story once for each variant. The stories are one list for every target: a step is done another way on a target where the app asks for it (the Inbox tab of a phone, not the bell), or says in one sentence why the target has none of it (a phone has no keyboard). PC web is the reference. On another target the map shows what it lacks of the reference: a place no story reaches there is an empty card with a dashed red border, a way it does not take is a dotted red arrow, and the head counts both. A step the target has none of is amber, with its reason; a step the capture could not walk there (its control is not on the screen, or what it lands on never shows) is red, **not walked**, with the steps after it, and the list of the stories counts them on each story. The cards have the shape of the screen of the target.
- **Load** (`load=<name>`). A third toggle in the head chooses the load of the app whose speed is on the map: Demo (the small repo of the Journeys) or Large (2,520 files, a board of 12 features); a load that the Web UI benchmark has not timed is greyed. The shots stay those of the Journeys. The bubble of a place has chips: when its view was ready, the slowest paint of its canvas (the Codebase view), and how many of its controls did not answer a press at once. A control is silent when a press sends a request and shows nothing until the reply (red), and waits or is slow when its first change comes with the reply or late (amber). Green is in the budget, amber over it, red far over it: a view is ready in 400 ms, then 1,000 ms; a paint takes 16 ms, then 33 ms. Each such control that the shot has gets a box of its colour; the side of the place lists them all with what happened, and the side of the whole app lists the places over their budget. Far out, a place over its budget keeps a dot of its colour. A press in a panel or a dialog is of the place whose shot has its control, else of the view it was pressed in.
- **Coverage report** opens the index page of the Journeys, with the coverage map and the interactions report. The frames and the clip of a step open from the side.

### 5.15 UI: the rules of the interface

The UI view (`#ui`, "UI rules" in the activity bar) is the brand guideline of the app, in the app. It shows no data of a run. Its values are not a second copy: each colour is read from the stylesheet of the shell, and each component is drawn by the classes and the marks of the app (`shell/marks.mjs`), so the page and the app cannot disagree.

![UI rules: the mark, its sizes and its rules of use](mocks/11-ui.png)

The head has the title, one sentence, the audit of the colours and the theme switch. A rail at the left lists the sections in four groups; the address of a section is `#ui/<section>`, and a click scrolls to it. On a phone the rail is a row of pills above the page.

- **Mark** (`#ui/mark`). The mark with its construction (the box of 48 × 48, the circle of each cell, the triangle of their middles), at 16, 20, 24, 32, 48 and 64 px, and the rules: the box is the clear space, 16 px is the least size, it pulses only while a run is live, and the brand colours are for the mark alone. Then where it goes (chrome, canvas, panel) and what not to do: one colour, turned, on a colour, outlined, stretched.
- **Wordmark and lockups** (`#ui/lockups`). The horizontal lockup, the stacked one, the mark alone and the tab of the browser, each with its place. No tagline sits in a lockup.
- **Colour** (`#ui/colour`). The states, the models and the brand colours as tables: the colour in light and in dark, its token, its one meaning, its value in each theme and its contrast on the canvas of that theme. A state or a model colour passes at 4.5:1, a brand colour at 3:1 (it is a shape, never text). Then the surfaces.
- **Type** (`#ui/type`). The two faces and a specimen of each size in use, with the three rules: sentence case, numbers to compare in the mono face, no italics.
- **Space and shape** (`#ui/space`). The grid of 4 px, the three radii, the line and the one shadow.
- **Components** (`#ui/components`). Buttons, chips, state marks, tier badges, round pips, orbs and the coin of a person, pills, the left colour bar, toasts and the section label, each with what it means and where it goes. The samples are inert: they do nothing when pressed.
- **Motion and sound** (`#ui/motion`). The pulse of the mark, an orb that thinks, and the highlight of reduced motion.
- **Words** (`#ui/words`). Pairs of "not this" and "this", and the table of what each shape means.
- **Assets** (`#ui/assets`). **Copy** and **Download** for the mark and for the lockup in the dark and in the light colours, and **Copy** for the tokens as CSS or as JSON. A Copy button says "Copied" for a moment, or "Not copied" when the browser refuses.

The audit says "13 colours pass in light and dark", or how many checks fail, in red. A test holds the stylesheet to it: a new value that does not pass fails the unit tests.

The theme switch (**System**, **Light**, **Dark**) sets the theme of the whole app, and the app keeps it in the browser (`webui.theme`). System follows the theme of the machine.

### 5.16 Home: the first page of a repo

The Home view (`#home`) is the page the app opens on, and the page of an address with no view. It welcomes the owner with a chat and tells the state of the repo; it manages nothing. Each thing it names is managed in its own view.

From the top:

- **Head.** The mark and one line: "What next for <repo>?", or "Welcome. This is <repo>." when the repo has no run and no feature yet.
- **Passport line.** The kind of the codebase, the first sentence of its README, and at most five targets. **Passport** opens the whole passport in the inspector.
- **Talk.** The first message is not from an agent: it is one sentence made from the view model, on the thing that most needs the owner (an Inbox item, a runner that died, a live run, a pull request, a draft), or on how to start when there is none. The messages of the chat follow it. When an answer points at a view, a card under it opens that view.
- **Chat box.** Enter sends, Shift Enter makes a line. It shows the Provider that answers. **New chat** forgets the session. Under it are starter questions, shown until the first message.
- **Status row.** Nine tiles, one per axis of the work: Inbox, Architecture (Codebase), UX (Design), UI, Planning (Plan), Execution (Map), Agents, Health, Insights. A tile has one number or word and one line of detail. A click opens the view; the tile does nothing else. The tile of the view the last answer pointed at is lit.

**The chat.** `POST /home/chat` (`{id?, message, context?}`) runs one read-only headless turn of the default Provider of the repo, and resumes the session of `id`. The first turn carries the passport, a guide to the views and the lines of the status row, so the agent can answer "what is this" and "how do I start" about the repo and about Delamain. The agent has one tool, `show` (`skills/ticket-swarm/mcp/home-mcp.mjs`): it names a view and a reason, and the page draws the card. The agent changes no file and starts no run. The page keeps the chat for the tab (`webui.home.chat`).

**The passport.** `GET /passport` is read from the repo alone, with no agent and no file of Delamain in it, so it is the same for any repo, and it is read again when `HEAD` moves:

| Field    | From                                                                                                                                          |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Name     | The title of the README, else the name of the folder.                                                                                         |
| About    | The first paragraph of prose of the README (Markdown, reStructuredText or plain), without headings, badges or HTML, at most 400 characters.   |
| Kind     | Operating system kernel, Mobile app, Desktop app, Firmware, Web app, Command-line tool, Service, Library, or Codebase when no rule says more. |
| Used on  | The devices: a phone, a PC, a browser, a server, a board.                                                                                     |
| OS       | The operating systems.                                                                                                                        |
| CPU      | The processor architectures.                                                                                                                  |
| Runtime  | The language runtime and its version.                                                                                                         |
| Ships as | The package, the binary or the image.                                                                                                         |
| Made of  | The languages by share of files, the files, the commits, the people, the first year and the licence.                                          |

Each target has its proof and its source file: **tested in CI** (a runner of a workflow), **declared** (a manifest says so: `os`, `cpu`, `engines` and `bin` of `package.json`, `Cargo.toml`, `pyproject.toml`, `go.mod`, `pubspec.yaml`, an Android manifest, an Xcode project), or **inferred** (the layout says so: a `Dockerfile`, the `arch/` folders of a kernel). A row shows at most eight values and the count of the rest. A row with no evidence is left out; the passport does not guess.

**The repos.** The repo name of the title bar, and the name in the head of Home, open the repo menu. It lists the repos that were opened, the one of this page first, each with its folder and its state: **Open here**, **Running** (a Web UI serves it now) or **Not running**. A click goes to the Web UI of that repo. **Open another** takes the full path of a folder: any folder of a git repo opens the repo that holds it, and a path that is no folder, or is in no repo, is refused in one sentence under the field.

One Web UI server serves one repo, so to switch is to go to another server. `POST /repos/open` (`{root}`) answers with its address: a server that runs is used, and else one is started on a free port, apart from this server, so it lives on when this one ends. Each Web UI writes its repo and its port in `~/.claude/swarm/repos.json` when it starts (at most 20 repos, newest first; a folder that is gone is left out), and `GET /repos` reads the list. A server counts as running only when it answers `GET /repos/here` with the same folder, since another program may have its port by now. A running repo of another page has **Stop** beside its row: `POST /repos/stop` (`{root}`) asks that server to end through its own `POST /repos/quit` (no process is killed by its id), only when the repo is in the list and its server answers `GET /repos/here` for that folder, and never for the server of the page itself. `/repos/quit` exists only on a Web UI started from the command line; it takes the repo off the list and ends the process. Below 900 px the title bar has no repo name: the menu opens from the name in the head of Home, and from the command `Switch repo` of the command box in any view; its rows are 2.75 rem high there.

## 6. Live choreography

| Event                      | What the user sees                                                                                                                                               |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tickets are created (Plan) | A lane grows from the trunk. The nodes appear one by one from left to right, then the edges draw.                                                                |
| A blocker lands            | Its edges turn green. The blocked node loses its dashed border and pops once: Ready.                                                                             |
| A ticket is dispatched     | An orb leaves a free ring of the hive and goes to the node, where it stays. The node turns blue.                                                                 |
| An agent works             | Its orb moves: in the hive bar and as the state icon of the node (Feature), at the corner of the mini node (Map). The hive cell and the node show the last tool. |
| The phase changes          | The next segment of the phase track starts to shimmer.                                                                                                           |
| FAIL                       | A red `✕` joins the pips. The tier badge moves one rung up and shows `↑1`.                                                                                       |
| Soft FAIL                  | An amber `≈` joins the pips. The tier does not move.                                                                                                             |
| PASS                       | The node pops green. A dot goes along the edge to the land node. A toast shows rounds and cost.                                                                  |
| Needs you                  | Amber halo on the node, chip on the lane, new Inbox item, amber lead segment, sound.                                                                             |
| The runner died            | The branch line of the lane turns red. Red chip. Inbox item with Restart runner. Not within the grace of a live orchestrator.                                    |
| Pause                      | The orbs stop on one frame. The lane chip says `paused` and why.                                                                                                 |
| The feature lands          | The lane folds into one Shipped line with a green dot on the trunk.                                                                                              |

**The runner died** applies to a run with no live heartbeat whose log has no FINISHED line after the last START, unless it started at most `swarm.diedGraceSec` seconds ago (default 120) and its orchestrator is live or it has none. A run whose orchestrator ended died at once. Within the grace of a live orchestrator the lane chip is a grey `restarting`: no sound, no Inbox item.

Each change takes 600 ms or less. Two changes on one node run in order, not at the same time.

## 7. Where the parts of v1 go

| v1                             | v2                                                                         |
| ------------------------------ | -------------------------------------------------------------------------- |
| Run picker, live runs row      | Map lanes                                                                  |
| Alert banners, Decisions panel | Inbox, node halo, lane chip, lead segment                                  |
| Agents panel, slot stepper     | Hive bar                                                                   |
| Tickets list, ticket menu      | Ticket nodes, inspector actions                                            |
| Events panel                   | Timeline of the ticket; last event in the status bar; raw log in the Panel |
| Worktrees panel, Clean up      | Branches of the ticket; one Inbox item; one Health row                     |
| Board panel                    | Segmented bar of the lane head; the states of the nodes                    |
| Usage meter                    | Status bar; Insights                                                       |
| Orchestrator chat              | Chat in the inspector                                                      |

The Orchestrator tab shows the permission mode of the orchestrator (Ask for permission, Accept edits, Auto mode) and the owner can change it: a live Claude process takes it at once, a resumed one starts with it. It starts as Auto mode when `swarm.autoMode` is true, else as `swarm.permissionMode`, else as Auto mode. No mode skips the permission checks.

A chat of an Antigravity conversation has **Open in terminal**: `POST /action` `{ action: 'terminal', chat }` (`p<parent>` or `s:<conversation>`) opens `agy --conversation <id>` in a new terminal window of the repo.

The Settings popover of the Orchestrator tab also has an **Auto merge** switch: the setting `swarm.autoMerge` of `board.json` (`POST /settings` `{ autoMerge }` writes it), off by default. While it is off, a finished parent opens a PR and waits for the owner. While it is on, the orchestrator runs `swarm.mjs automerge <parent>`, a script with fixed checks: the PR targets the default branch (never another `parent/<n>`), every child is closed (`Human` ones too), every blocking parent's commits are on the default branch (else it waits), the branch is caught up with the default branch and pushed (so CI reruns), the PR reads at the pushed head, CI is green on it, and the PR has no conflicts. Then it merges, confirms the commits are on the default branch and closes the parent. Failing or missing CI, a conflict or a failed merge leaves the PR open and raises a decision in the Inbox.

## 8. Keyboard

`Ctrl K` command box. `G` then `M`, `I`, `P`, `A`, `N`, `C`, `H`: go to Map, Inbox, Plan, Agents, Insights, Codebase, Health. Arrows move between nodes along the edges. `Enter` opens, `Esc` closes. `0` fits the graph. `R` retries the selected ticket. `Space` pauses or resumes the run of the view. `Ctrl J` opens the Panel. In the Inbox: `J` `K` and the answer letters. In Plan: `Y` accepts the recommended answer, and `N` goes to the next thing that needs you. In Design: `Left` and `Right` walk the steps of a story.

## 9. Small screens and access

- Below 900 px the activity bar moves to the bottom and the inspector opens as a full sheet. The Map shows the lane heads as a list; a lane opens its graph. The Inbox is the first tab on a phone, and the Plan view has a tab; the bell of the title bar does not show there.
- Each node is a button with a full label (`#316, Feature graph, in review, round 3, Haiku high`). The graph also exists as a list for screen readers.
- State never shows by colour alone. Contrast is 4.5:1 for text in both themes. Focus rings are 2 px blue.

The server runs `git fetch --prune origin` at its start and then about every 60 s, and reads the merged branches and the features again after each fetch, so "N behind main" and merged branches follow a merge on GitHub. It is on by default. The fetch changes only the remote-tracking refs, never the working tree or a local branch. It never asks for a credential, stops after 60 s and never overlaps another fetch. A failed fetch keeps the last data and shows a warning in the status bar (`webui.originError`). A repo with no `origin` remote and recorded (fixture) data get no fetch.

The **Refresh** button of the title bar (`POST /refresh`) fetches from origin, then reads closed issues, merged branches, features (with their PRs), every board read so far and the worktrees again, so a PR merged on GitHub shows as merged when it ends. The button is off while a refresh runs, and requests made meanwhile share that run. The button shows the time GitHub was last read without error, and its tooltip says when that was, and says if a read failed (`webui.read`: `at`, `error`, `refreshing`). Only the page of the Web UI's own address may trigger it, by the rule of `POST /action`; the answer is `webui.read` after the refresh.

On Windows a swarm opens no terminal window: every child process of the server, runner, health scheduler and board scripts is hidden, and a detached runner or orchestrator runs on a hidden console (`runner/run-files/hidden.mjs`) that its tool calls inherit. Both still survive a restart of the Web UI.

## 10. Data the server must add

v1 has the run files, the worktrees, the live runs, one board and the usage records. v2 also needs:

| Need                                                                                                                                     | Today                                                                                                                                                                                                                    |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| All open parents with their children                                                                                                     | The snapshot holds the board of the selected run                                                                                                                                                                         |
| Blocked-by links of each ticket                                                                                                          | `board.mjs` reads them for `sync` only                                                                                                                                                                                   |
| The history of rounds of a ticket                                                                                                        | Log lines and the swarm log; the state keeps the last findings only                                                                                                                                                      |
| The PR of a parent and "behind main"                                                                                                     | Not in the snapshot                                                                                                                                                                                                      |
| Tokens, compactions and timeouts per run                                                                                                 | `usage.jsonl` and the optimizer counts, not grouped                                                                                                                                                                      |
| Live gate progress and gate times                                                                                                        | `.claude/swarm/gates/<key>-<label>.json` (commands, counts, last 6 files, `end`; written at most once a second) and `.claude/swarm/gate-times.jsonl` (`{cmd, ms, ok, t}`, last 20 per command, the base of the estimate) |
| The agent roster, with numbers per rung                                                                                                  | `.claude/agents/*.md`, `swarm.roleModels`                                                                                                                                                                                |
| Health checks                                                                                                                            | None                                                                                                                                                                                                                     |
| Plan sessions and a question tool                                                                                                        | The orchestrator chat can start and resume a session                                                                                                                                                                     |
| Lessons                                                                                                                                  | None                                                                                                                                                                                                                     |
| The parts and areas of the map doc, the interface of each part and who relies on it, change coupling, the places of a ticket in progress | `quality.jsonl` has the grade, churn and coverage of each file only                                                                                                                                                      |
| The screens, mockup versions and checks of a plan session                                                                                | None                                                                                                                                                                                                                     |
| The UI check of each round: the probe, the results of the checks and the screenshots                                                     | The screenshots of a round, in `.claude/swarm/shots/`                                                                                                                                                                    |

## 11. Build order

Each line is one parent ticket. Each one ships alone.

1. **Shell and Map**: shell, snapshot of all features with blocked-by, lanes, mini nodes, hive bar, status bar.
2. **Feature and inspector**: full nodes, edges, tier badge, ladder rail, round history, Branches, live choreography.
3. **Inbox**: all kinds in one list, keys, clean-up item. Remove the banners and the old panels.
4. **Health**: check registry, the checks of section 5.8, the gate on Start.
5. **Agents**: roster and numbers; the hive mark, the ladder stairs, the agent inspector and the assistant canvas (5.6).
6. **Insights**: charts, retro prompt, lessons store.
7. **Plan**: grill session, design tree, draft, ticket creation. Lessons warn on drafts.
8. **Editable pipeline**: the loop as a data file, the runner reads it, the Web UI edits it. Scope: [`PIPELINE.md`](PIPELINE.md). It changes the core of the runner, so it has its own scope and can run beside parents 3 to 7.
9. **Codebase**: the `map-codebase` skill with Write the map and Update the map, which also drafts `docs/STORIES.md`; the reading of the map doc, the stories doc and the glossary; the architecture record with the exports and the names of each import; `GET /codebase`; the world layout as a pure function with tests, run first on this repo and looked at before the rest is built; the canvas (pan, zoom, levels of detail, focus, the interface layer) with the user and the Structure lens, and its outline; the contract findings with their pins; the Stories lens with the traced path; the Code quality lens, which takes the Code quality tab of Health; the agents at work; then the agent review (5.10). Then the places of a ticket in the Feature view.
10. **Mockups and UI check**: first the Mockups step of Plan (5.12): the screens decision, the `swarm-designer` agent and its turns, the saved and sandboxed mockups, approval and checks, and the commit on Create. Then the UI check (5.13): the placeholders of `swarm.shot` and the probe, the runner's checks, the `look` review, the UI check tab, Accept and Waive. The designer's turns are tested with the stand-in provider, the runner's checks against small HTML fixtures in a headless browser, and one `*.e2e.test.mjs` runs a ticket with a `Mockup:` line through a failed and a passed UI check.

## 12. Open questions

Each one has a recommended answer.

1. "Notify when we need a worktrees regression": this spec reads it as clean-up of stale worktrees (`gc`). Confirm.
2. Model colours: Haiku lime, Sonnet cyan, Opus magenta. They are the only free gaps between the state colours. Lime is near the green of Done; the label and the orb keep them apart by form. Confirm the three hues.
3. Ready changes from amber to white, so that amber means only "needs you". Recommended: yes.
4. The hive bar is a fixed bar, not a floating dock. Recommended: fixed. A dock hides the last lane.
5. Questions in Plan: a tool call with a schema (like `ask-mcp`), or the text format of the `grilling` skill. Recommended: the tool. The cards do not break when the wording changes.
6. Lessons store: `~/.claude/swarm/lessons.jsonl` for all repos, and the repo notes in `docs/agents/board.md` for this repo. Confirm the places.
7. More than one repo: the repo switcher shows one repo at a time; only Insights can sum all repos. Recommended: yes for v2.
8. Code: plain ES modules served by the Web UI server with no build step, as v1, split by view. A graph under 50 nodes needs no library. Recommended: yes.
