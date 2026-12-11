# Delamain Codebase Map

The product, its parts and their areas, from the user inward. The words are those of [GLOSSARY.md](../GLOSSARY.md); the format is that of `docs/SPEC.md` section 5.10, and the `map-codebase` skill keeps it. The domain layout and dependency rules of `skills/ticket-swarm/` are in [ADR-0002](adr/0002-ticket-swarm-domain-layout.md): the Web UI server may import from the Runner, Providers, Health checks and MCP servers; the Runner never imports from the Web UI. Tests sit beside the file they test as `skills/**/*.test.mjs`. Each part names its tier (front, middle, back, or support for what is no part of the running product), and the last section names what the product relies on outside the repo.

## Web UI pages

The page of the Swarm Web UI in the browser: one shell with eight views over the view model that the Web UI server streams. Surface: the views of the Web UI (#map, #feature, #inbox, #plan, #agents, #insights, #codebase, #health). Interface: `skills/ticket-swarm/webui/v2/health-quality.mjs`. Tier: front.

- **Shell**: the routes, the view model stream, the title, hive and status bars, the command box and the Inbox tray. Surface: the bars of every view and the command box (Ctrl K). `skills/ticket-swarm/webui/v2/shell.mjs`, `skills/ticket-swarm/webui/v2/index.html`, `skills/ticket-swarm/webui/v2/router.mjs`, `skills/ticket-swarm/webui/v2/status.mjs`, `skills/ticket-swarm/webui/v2/commands.mjs`, `skills/ticket-swarm/webui/v2/command-box.mjs`, `skills/ticket-swarm/webui/v2/actions.mjs`, `skills/ticket-swarm/webui/v2/keys.mjs`, `skills/ticket-swarm/webui/v2/inbox-tray.mjs`, `skills/ticket-swarm/webui/v2/alarm.mjs`, `skills/ticket-swarm/webui/v2/hive.mjs`, `skills/ticket-swarm/webui/v2/orch-cell.mjs`, `skills/ticket-swarm/webui/v2/stamps.mjs`, `skills/ticket-swarm/webui/v2/provider-menu.mjs`, `skills/ticket-swarm/webui/v2/provider-mark.mjs`, `skills/ticket-swarm/webui/v2/marks.mjs`, `skills/ticket-swarm/webui/v2/dom.mjs`, `skills/ticket-swarm/webui/v2/pending.mjs`, `skills/ticket-swarm/webui/v2/markdown.mjs`, `skills/ticket-swarm/webui/v2/usage-panel.mjs`, `skills/ticket-swarm/webui/v2/logos/`, `skills/ticket-swarm/webui/v2/shell.css`, `skills/ticket-swarm/webui/v2/phone.css`.
- **Map view**: `main` as a trunk with one lane per feature, and the live choreography of its changes. Surface: the Map view (#map). `skills/ticket-swarm/webui/v2/views/map.mjs`, `skills/ticket-swarm/webui/v2/lanes.mjs`, `skills/ticket-swarm/webui/v2/mini-graph.mjs`, `skills/ticket-swarm/webui/v2/changes.mjs`, `skills/ticket-swarm/webui/v2/choreography.mjs`, `skills/ticket-swarm/webui/v2/effects.mjs`, `skills/ticket-swarm/webui/v2/map.css`.
- **Feature view**: the graph of the tickets of one feature, its run controls, its catch-up row and the Delegate dialog. Surface: the Feature view (#feature/<n>). `skills/ticket-swarm/webui/v2/views/feature.mjs`, `skills/ticket-swarm/webui/v2/graph.mjs`, `skills/ticket-swarm/webui/v2/node.mjs`, `skills/ticket-swarm/webui/v2/gate-mark.mjs`, `skills/ticket-swarm/webui/v2/canvas.mjs`, `skills/ticket-swarm/webui/v2/catch-up.mjs`, `skills/ticket-swarm/webui/v2/delegate.mjs`, `skills/ticket-swarm/webui/v2/provider-pick.mjs`, `skills/ticket-swarm/webui/v2/provider-picker.mjs`, `skills/ticket-swarm/webui/v2/feature.css`.
- **Ticket inspector**: the panel of one ticket with its ladder rail, actions, branches, tabs and the orchestrator chat and feed. Surface: the inspector of a ticket in the Feature view. `skills/ticket-swarm/webui/v2/inspector.mjs`, `skills/ticket-swarm/webui/v2/ladder-rail.mjs`, `skills/ticket-swarm/webui/v2/ticket-actions.mjs`, `skills/ticket-swarm/webui/v2/ticket-tabs.mjs`, `skills/ticket-swarm/webui/v2/ticket-fix.mjs`, `skills/ticket-swarm/webui/v2/ticket-markdown.mjs`, `skills/ticket-swarm/webui/v2/timeline.mjs`, `skills/ticket-swarm/webui/v2/branches.mjs`, `skills/ticket-swarm/webui/v2/flow.mjs`, `skills/ticket-swarm/webui/v2/flow-layout.mjs`, `skills/ticket-swarm/webui/v2/chat.mjs`, `skills/ticket-swarm/webui/v2/chat-draw.mjs`, `skills/ticket-swarm/webui/v2/orch-tab.mjs`, `skills/ticket-swarm/webui/v2/orch-feed.mjs`, `skills/ticket-swarm/webui/v2/question-card.mjs`, `skills/ticket-swarm/webui/v2/optimizer-row.mjs`, `skills/ticket-swarm/webui/v2/inspector.css`, `skills/ticket-swarm/webui/v2/flow.css`, `skills/ticket-swarm/webui/v2/orch-compose.mjs`, `skills/ticket-swarm/webui/v2/orch-composer.mjs`, `skills/ticket-swarm/webui/v2/ui-check-shot.mjs`, `skills/ticket-swarm/webui/v2/ui-check-tab.mjs`, `skills/ticket-swarm/webui/v2/chat-pending.mjs`.
- **Inbox view**: the items that wait for the owner and the detail of one with its answers. Surface: the Inbox view (#inbox). `skills/ticket-swarm/webui/v2/views/inbox.mjs`, `skills/ticket-swarm/webui/v2/question-popup.mjs`, `skills/ticket-swarm/webui/v2/proof-viewer.mjs`, `skills/ticket-swarm/webui/v2/inbox.css`, `skills/ticket-swarm/webui/v2/proof.css`.
- **Plan view**: a plan session from an idea to a draft, its design tree, and the quick ticket. Surface: the Plan view (#plan). `skills/ticket-swarm/webui/v2/views/plan.mjs`, `skills/ticket-swarm/webui/v2/plan-*.mjs`, `skills/ticket-swarm/webui/v2/tree.mjs`, `skills/ticket-swarm/webui/v2/plan.css`.
- **Agents view**: the hive mark, the ladder, the pipeline editor, the agent inspector and the assistant canvas. Surface: the Agents view (#agents). `skills/ticket-swarm/webui/v2/views/agents.mjs`, `skills/ticket-swarm/webui/v2/agents-*.mjs`, `skills/ticket-swarm/webui/v2/agent-*.mjs`, `skills/ticket-swarm/webui/v2/pipeline-*.mjs`, `skills/ticket-swarm/webui/v2/agents.css`, `skills/ticket-swarm/webui/v2/agent-editor.css`, `skills/ticket-swarm/webui/v2/pipeline.css`.
- **Insights view**: the tiles, the charts and the Retro card with its lessons. Surface: the Insights view (#insights). `skills/ticket-swarm/webui/v2/views/insights.mjs`, `skills/ticket-swarm/webui/v2/insights-*.mjs`, `skills/ticket-swarm/webui/v2/viz.mjs`, `skills/ticket-swarm/webui/v2/retro.mjs`, `skills/ticket-swarm/webui/v2/insights.css`.
- **Codebase view**: the repo as one world on a canvas, with its camera and levels of detail. Surface: the Codebase view (#codebase). `skills/ticket-swarm/webui/v2/views/codebase.mjs`, `skills/ticket-swarm/webui/v2/codebase-*.mjs`, `skills/ticket-swarm/webui/v2/health-quality.mjs` (the seed of Plan a fix), `skills/ticket-swarm/webui/v2/codebase.css`.
- **Health view**: the readiness checks, the fix of a check, and the docs reader. Surface: the Health view (#health, #health/docs). `skills/ticket-swarm/webui/v2/views/health.mjs`, `skills/ticket-swarm/webui/v2/docs.mjs`, `skills/ticket-swarm/webui/v2/health-actions.mjs`, `skills/ticket-swarm/webui/v2/health.css`.
- **Vendor**: the orb engine that the page loads, third-party code. `skills/ticket-swarm/vendor/thinking-orbs/`.

## Command line

The commands a person types: the `delamain` CLI and the two entrypoints of the swarm skill. No part imports them. Surface: delamain. Tier: front.

- **delamain CLI**: one command with the subcommands `health`, `webui`, `swarm`, `board`, `check`, `journeys`, `init` and `setup`. Surface: delamain health, delamain webui, delamain swarm, delamain board, delamain check. `bin/cli.mjs`.
- **Init and setup**: install the skills and agents into a repo, and bootstrap its labels, board, docs and search. Surface: delamain init, delamain setup. `bin/init.mjs`, `bin/setup.mjs`.
- **Swarm command**: the thin CLI over the Runner (`run`, `ticket`, `catchup`, `watch`, `pause`, `ask`, `lock`, `deps`, `gc` and the manual commands). Surface: delamain swarm. `skills/ticket-swarm/swarm.mjs`.
- **Web UI launcher**: starts the Web UI server, or takes a screenshot of the page. Surface: delamain webui, npm run webui. `skills/ticket-swarm/webui.mjs`.
- **Web UI benchmark**: times the Web UI cold loads, warm moves, clicks and server stalls, prints the four target numbers and writes a JSON report; `--json-only` prints the report only. Surface: npm run bench:webui. `skills/ticket-swarm/webui/webui-bench.mjs`, `webui-bench-probe.mjs`, `skills/ticket-swarm/webui/webui-codebase-layout-page.mjs`.
- **Journeys**: builds the journeys of the Web UI from story files: it starts the app on a demo repo, walks each story in a browser, and writes a shot per step, the frames of each transition and a board page to read them. Its index page carries the coverage map: each feature of the Web UI with the step that shows it, or why no journey shows it yet. It also carries the interactions report (`interactions.json`): the views, commands, keys and endpoints the app declares that no journey reached, the controls on screen nobody used, the effects reached by several ways or named by the same words, the uses with no visible effect, and the front-end functions that never ran. `watch.mjs` records each use and its effect in the browser, with `probe.js` describing the page from inside; `interactions.mjs` builds the report. Nothing it writes is committed. Surface: delamain journeys, npm run journeys. `skills/ticket-swarm/journeys/capture.mjs`, `skills/ticket-swarm/journeys/demo.mjs`, `skills/ticket-swarm/journeys/coverage.mjs`, `skills/ticket-swarm/journeys/interactions.mjs`, `skills/ticket-swarm/journeys/watch.mjs`, `skills/ticket-swarm/journeys/probe.js`, `skills/ticket-swarm/journeys/reel.mjs`, `skills/ticket-swarm/journeys/stories/`, `skills/ticket-swarm/journeys/board.html`, `skills/ticket-swarm/journeys/index.html`.
- **Unit tests**: every test file that is not end-to-end, plus the files given. Surface: npm run test:unit. `bin/test-unit.mjs`.

## Skills and agents

The engineering skills and the swarm agent definitions: an asset, text that the runner hands to an agent CLI and that the Agents view shows. A person reaches them through an agent, not by themselves. Init copies or links them into a repo. Surface: the skills as slash commands of the agent CLI (/ticket-swarm, /to-tickets). Contract: files on disk, `skills/` and `agents/`, for Command line. Tier: back.

- **Swarm skill**: how to run, pause and steer a ticket swarm. Surface: /ticket-swarm. `skills/ticket-swarm/SKILL.md`.
- **Planning skills**: from an idea to a spec and tickets. `skills/to-spec/`, `skills/to-tickets/`, `skills/to-questionnaire/`, `skills/grilling/`, `skills/grill-me/`, `skills/grill-with-docs/`, `skills/wizard/`, `skills/wayfinder/`, `skills/research/`, `skills/prototype/`, `skills/triage/`.
- **Building skills**: implement, test, debug, review and hand off a change. `skills/implement/`, `skills/implement-spec/`, `skills/tdd/`, `skills/diagnosing-bugs/`, `skills/code-review/`, `skills/pr/`, `skills/handoff/`, `skills/orchestrate-parent/`, `skills/retro/`.
- **Design and domain skills**: the vocabulary of modules and of the domain, and the map of a codebase. `skills/map-codebase/`, `skills/codebase-design/`, `skills/improve-codebase-architecture/`, `skills/domain-modeling/`, `skills/teach/`, `skills/wait-what/`, `skills/ask-matt/`.
- **Skills about skills and setup**: how to write for agents, and the per-repo docs of a new repo. `skills/writing-for-agents/`, `skills/setup-khalil-skills/`.
- **Swarm agents**: the prompts of the swarm roles. `agents/swarm-coder.md`, `agents/swarm-tester.md`, `agents/swarm-reviewer.md`, `agents/swarm-ui-reviewer.md`, `agents/swarm-merger.md`, `agents/swarm-optimizer.md`, `agents/swarm-demonstrator.md`.

## Board

The GitHub Projects v2 board: read and write the `Status`, `Planned model`, `Rounds` and `Cost` of a ticket. Surface: delamain board. Interface: `skills/update-gh-board/board.mjs`, `skills/update-gh-board/api.mjs`. Tier: back.

- **Board CLI and API**: the board config, the GraphQL calls and the commands. Surface: delamain board. `skills/update-gh-board/board.mjs`, `skills/update-gh-board/api.mjs`, `skills/update-gh-board/SKILL.md`.

## Coding standards

The repo gates of formatting and lint, and the skill that sets them up: an asset like the skills, which the package ships and `delamain check` runs. Surface: delamain check. Tier: back.

- **Gates**: runs the gates of the repo. Surface: delamain check. `skills/setup-coding-standards/check.mjs`, `skills/setup-coding-standards/SKILL.md`, `skills/setup-coding-standards/TOOLS.md`.

## Web UI server

The local server behind the page: it builds the view model from the run files, git and the board, streams it, and serves the routes that start, steer and answer runs. Contract: HTTP routes, `skills/ticket-swarm/webui/webui-routes.mjs`, for Web UI pages. Tier: middle.

- **Server and actions**: the page, the event stream, the control and answer routes. `skills/ticket-swarm/webui/webui-server.mjs`, `skills/ticket-swarm/webui/webui-ready.mjs`, `skills/ticket-swarm/webui/webui-fix.mjs`, `skills/ticket-swarm/webui/webui-routes.mjs`, `skills/ticket-swarm/webui/webui-control.mjs`, `skills/ticket-swarm/webui/webui-actions.mjs`, `skills/ticket-swarm/webui/webui-answer.mjs`, `skills/ticket-swarm/webui/webui-shot.mjs`, `skills/ticket-swarm/webui/webui-proofs.mjs`, `skills/ticket-swarm/webui/webui-proof-routes.mjs`, `skills/ticket-swarm/webui/off-thread.mjs`, `skills/ticket-swarm/webui/off-thread-worker.mjs`, `skills/ticket-swarm/webui/browser.mjs`, `skills/ticket-swarm/webui/webui-mockup-create.mjs`, `skills/ticket-swarm/webui/webui-ui-accept.mjs`.
- **View model**: the features, tickets, agents, hive, roster and spend from the run files, git and GitHub. `skills/ticket-swarm/webui/webui-model.mjs`, `skills/ticket-swarm/webui/webui-features.mjs`, `skills/ticket-swarm/webui/webui-github.mjs`, `skills/ticket-swarm/webui/webui-git.mjs`, `skills/ticket-swarm/webui/webui-cache.mjs`, `skills/ticket-swarm/webui/webui-ticket.mjs`, `skills/ticket-swarm/webui/webui-gate-progress.mjs`, `skills/ticket-swarm/webui/webui-history.mjs`, `skills/ticket-swarm/webui/webui-hive.mjs`, `skills/ticket-swarm/webui/webui-agents.mjs`, `skills/ticket-swarm/webui/webui-roster.mjs`, `skills/ticket-swarm/webui/webui-catchup.mjs`, `skills/ticket-swarm/webui/webui-leftovers.mjs`, `skills/ticket-swarm/webui/webui-providers.mjs`, `skills/ticket-swarm/webui/webui-transcripts.mjs`, `skills/ticket-swarm/webui/webui-usage.mjs`.
- **Inbox**: every item that waits for the owner, newest first. `skills/ticket-swarm/webui/webui-inbox.mjs`, `skills/ticket-swarm/webui/webui-landing.mjs`.
- **Plan session and draft**: the headless grill session, its draft, the direct edits and the publish to the tracker. `skills/ticket-swarm/webui/webui-plan.mjs`, `skills/ticket-swarm/webui/webui-plan-*.mjs`, `skills/ticket-swarm/webui/webui-draft.mjs`, `skills/ticket-swarm/webui/webui-draft-*.mjs`.
- **Orchestrators**: the orchestrator of each delegated feature, its processes, chat, feed and spend. `skills/ticket-swarm/webui/webui-orch.mjs`, `skills/ticket-swarm/webui/webui-orch-*.mjs`, `skills/ticket-swarm/webui/webui-procs.mjs`, `skills/ticket-swarm/webui/webui-chat.mjs`, `skills/ticket-swarm/webui/webui-orch-feed-text.mjs`.
- **Agents and pipeline**: a new or saved agent definition, the assistant, and the pipeline file. `skills/ticket-swarm/webui/webui-agent-new.mjs`, `skills/ticket-swarm/webui/webui-agent-file.mjs`, `skills/ticket-swarm/webui/webui-assist.mjs`, `skills/ticket-swarm/webui/webui-pipeline-routes.mjs`, `skills/ticket-swarm/webui/agent-templates/`, `skills/ticket-swarm/webui/webui-stages.mjs`.
- **Insights and retro**: the insight numbers, the retro and its lessons. `skills/ticket-swarm/webui/webui-insights.mjs`, `skills/ticket-swarm/webui/webui-retro.mjs`, `skills/ticket-swarm/webui/webui-lessons.mjs`, `skills/ticket-swarm/webui/webui-lesson-*.mjs`.
- **Health and docs**: the health result, the code quality history and the context docs. `skills/ticket-swarm/webui/webui-health.mjs`, `skills/ticket-swarm/webui/webui-quality.mjs`, `skills/ticket-swarm/webui/webui-docs.mjs`.
- **Codebase**: the architecture snapshot of main, the Write and the Update of the map, the review of a place, and the places of a ticket in progress. `skills/ticket-swarm/webui/webui-codebase.mjs`, `skills/ticket-swarm/webui/webui-codebase-map.mjs`, `skills/ticket-swarm/webui/webui-codebase-review.mjs`, `skills/ticket-swarm/webui/webui-places.mjs`.

## Runner

The swarm runner: it keeps the slots of a run filled, runs each ticket through the rounds of its pipeline in worktrees, merges, gates and lands it. Other parts reach into most of its files, so it has no interface. Contract: files on disk, `skills/ticket-swarm/runner/files.mjs` (the state, event log and streams of a run), for Web UI server. Tier: back.

- **Run commands**: the commands that start, steer and watch a run. `skills/ticket-swarm/runner/start.mjs`, `skills/ticket-swarm/runner/commands.mjs`, `skills/ticket-swarm/runner/options.mjs`, `skills/ticket-swarm/runner/manual.mjs`, `skills/ticket-swarm/runner/restart.mjs`, `skills/ticket-swarm/runner/watch.mjs`, `skills/ticket-swarm/runner/debug.mjs`, `skills/ticket-swarm/runner/automerge.mjs`, `skills/ticket-swarm/runner/ask.mjs`, `skills/ticket-swarm/runner/lock.mjs`, `skills/ticket-swarm/runner/lockrecord.mjs`.
- **Run loop and rounds**: the loop over the slots, one ticket's rounds and one agent run. `skills/ticket-swarm/runner/loop.mjs`, `skills/ticket-swarm/runner/loop-while.mjs`, `skills/ticket-swarm/runner/ticket.mjs`, `skills/ticket-swarm/runner/agentrun.mjs`, `skills/ticket-swarm/runner/agents.mjs`, `skills/ticket-swarm/runner/findings.mjs`, `skills/ticket-swarm/runner/schemas.mjs`, `skills/ticket-swarm/runner/errors.mjs`, `skills/ticket-swarm/runner/signal.mjs`, `skills/ticket-swarm/runner/history.mjs`, `skills/ticket-swarm/runner/base.mjs`, `skills/ticket-swarm/runner/agent-gate.mjs`, `skills/ticket-swarm/runner/queue-order.mjs`, `skills/ticket-swarm/runner/queue-line.mjs`, `skills/ticket-swarm/runner/run-graph.mjs`.
- **Merge, gates and landing**: the round merge, the ticket gates, the review and the land of a ticket and of a feature. `skills/ticket-swarm/runner/merge.mjs`, `skills/ticket-swarm/runner/gates.mjs`, `skills/ticket-swarm/runner/affected.mjs`, `skills/ticket-swarm/runner/review.mjs`, `skills/ticket-swarm/runner/verdict.mjs`, `skills/ticket-swarm/runner/land.mjs`, `skills/ticket-swarm/runner/landing.mjs`, `skills/ticket-swarm/runner/catchup.mjs`, `skills/ticket-swarm/runner/gate-cache.mjs`, `skills/ticket-swarm/runner/gate-progress.mjs`, `skills/ticket-swarm/runner/ui-review.mjs`, `skills/ticket-swarm/runner/ui-checks.mjs`.
- **Demonstrator**: the demo of a milestone (a ready Human ticket or the PR), its proof record, the gap tickets and loop cap that follow a proof (not yet wired), and the `swarm.demonstrator` switch. `skills/ticket-swarm/runner/demo.mjs`, `skills/ticket-swarm/runner/demo-gaps.mjs`, `skills/ticket-swarm/runner/proof.mjs`, `skills/ticket-swarm/runner/demo-setting.mjs`.
- **Ladder**: the model and effort ladder and the backup Provider. `skills/ticket-swarm/runner/ladder.mjs`, `skills/ticket-swarm/runner/backup.mjs`, `skills/ticket-swarm/runner/rubric.mjs`.
- **Pipeline**: the pipeline file, its schema, units and copy in a run, and the units and agents that the base branch of a run adds. `skills/ticket-swarm/runner/pipeline.mjs`, `skills/ticket-swarm/runner/pipeline-*.mjs`, `skills/ticket-swarm/runner/pipeline.schema.json`, `skills/ticket-swarm/runner/base-defs.mjs`.
- **Optimizer**: when the optimizer runs, and the apply of its answer. `skills/ticket-swarm/runner/optimizer.mjs`, `skills/ticket-swarm/runner/optimizer-*.mjs`.
- **Pause, peers and decisions**: pause requests, the other live runs, the decisions that wait for the owner and what an agent must leave alone. `skills/ticket-swarm/runner/pause.mjs`, `skills/ticket-swarm/runner/pause-gate.mjs`, `skills/ticket-swarm/runner/peers.mjs`, `skills/ticket-swarm/runner/decisions.mjs`, `skills/ticket-swarm/runner/guard.mjs`.
- **Worktrees and installs**: the worktrees of a ticket, the shared install, and the clean-up of what finished work left. `skills/ticket-swarm/runner/worktrees.mjs`, `skills/ticket-swarm/runner/deps.mjs`, `skills/ticket-swarm/runner/sharedinstall.mjs`, `skills/ticket-swarm/runner/stale.mjs`, `skills/ticket-swarm/runner/gc.mjs`, `skills/ticket-swarm/runner/leftovers.mjs`.
- **Run files and processes**: the reads of the run files, streams and git output, and the child processes. `skills/ticket-swarm/runner/files.mjs`, `skills/ticket-swarm/runner/runlog.mjs`, `skills/ticket-swarm/runner/gitparse.mjs`, `skills/ticket-swarm/runner/proc.mjs`, `skills/ticket-swarm/runner/hidden.mjs`, `skills/ticket-swarm/runner/hidden-host.mjs`, `skills/ticket-swarm/runner/text.mjs`.

## Agent streams

The readers of what an agent CLI writes: its stream of events and transcript, its usage and cost, the files it leaves, and the names of the owner ask server. The Providers write these and the Runner and Web UI read them, so the part sits below both. Interface: `**/agent-streams/*.mjs`. Tier: back.

- **Stream and transcript**: the event stream of an agent run and its transcript. `skills/ticket-swarm/agent-streams/stream.mjs`.
- **Usage**: the tokens and cost an agent run spent, and the plan usage. `skills/ticket-swarm/agent-streams/usage.mjs`.
- **Agent files**: the files an agent run leaves beside its stream. `skills/ticket-swarm/agent-streams/agent-files.mjs`.
- **Ask server names**: the name, launch command and tool names of the owner ask server. `skills/ticket-swarm/agent-streams/ask-server.mjs`.

## Health checks

The readiness checks of a repo for agents, and the code quality record of main. Interface: `skills/ticket-swarm/health/index.mjs`. Tier: middle.

- **Check registry**: the list of checks, when each runs, and the checks a repo adds. `skills/ticket-swarm/health/index.mjs`, `skills/ticket-swarm/health/shared.mjs`, `skills/ticket-swarm/health/schedule.mjs`, `skills/ticket-swarm/health/custom.mjs`, `skills/ticket-swarm/health/config-notes.mjs`.
- **Context and search**: the context docs, their review by a cheap agent, and code search. `skills/ticket-swarm/health/context.mjs`, `skills/ticket-swarm/health/review.mjs`, `skills/ticket-swarm/health/probe.mjs`, `skills/ticket-swarm/health/search.mjs`, `skills/ticket-swarm/health/search-reachable.mjs`.
- **Standards and suppressions**: CI, the git hooks, the no-cheating checks and the suppression scanner. `skills/ticket-swarm/health/standards.mjs`, `skills/ticket-swarm/health/cheating.mjs`, `skills/ticket-swarm/health/suppressions.mjs`, `skills/ticket-swarm/health/ci-state.mjs`.
- **Demonstrator checks**: the agent definition and the browser of the demonstrator, skipped while its switch is off. `skills/ticket-swarm/health/demonstrator.mjs`.
- **Runtime, tracker and pipeline**: the agent CLI, the models, the board and the pipeline file. `skills/ticket-swarm/health/runtime.mjs`, `skills/ticket-swarm/health/tracker.mjs`, `skills/ticket-swarm/health/pipeline.mjs`, `skills/ticket-swarm/health/model-check.mjs`, `skills/ticket-swarm/health/models-listed.mjs`, `skills/ticket-swarm/health/ui-check.mjs`.
- **Code quality**: the A-F maintainability grade of each file and one record per HEAD of main with no test run; line coverage is measured on demand only. `skills/ticket-swarm/health/quality.mjs`, `skills/ticket-swarm/health/quality-history.mjs`, `skills/ticket-swarm/health/coverage.mjs`, `skills/ticket-swarm/health/coverage-run.mjs`.
- **Architecture record**: the snapshot of a HEAD of main that the Codebase view draws: the map doc, the stories doc, the uses between parts and the findings. `skills/ticket-swarm/health/architecture.mjs`, `skills/ticket-swarm/health/architecture-*.mjs`, `skills/ticket-swarm/health/map-reader.mjs`, `skills/ticket-swarm/health/stories-reader.mjs`.
- **Hygiene**: leftovers, disk space and the shared-install fix. `skills/ticket-swarm/health/hygiene.mjs`, `skills/ticket-swarm/health/stale-list.mjs`, `skills/ticket-swarm/health/unlink-deps.mjs`.

## Providers

The agent CLIs that run the agents: Claude Code and Antigravity CLI. Other parts import most of its files, so it has no interface. Tier: back.

- **Provider registry**: the active Provider from the board config and its model list. `skills/ticket-swarm/providers/index.mjs`, `skills/ticket-swarm/providers/model-list.mjs`.
- **Provider shared**: what the adapters and the registry both import: the per-Provider overrides, the swarm permission rules and the agent definitions. `skills/ticket-swarm/providers/overrides.mjs`, `skills/ticket-swarm/providers/shared.mjs`.
- **Claude Code**: CLI arguments, permissions and stream parsing for `claude`. `skills/ticket-swarm/providers/claude.mjs`.
- **Antigravity CLI**: the same for `agy`, and its read-only Plan session. `skills/ticket-swarm/providers/antigravity.mjs`, `skills/ticket-swarm/providers/antigravity-plan.mjs`.

## MCP servers

The stdio MCP servers that an agent CLI starts, so an agent can ask the owner or return a result. Contract: commands, `skills/ticket-swarm/mcp/`, for Providers. Tier: back.

- **Ask**: each permission prompt of an agent becomes a decision of the owner. `skills/ticket-swarm/mcp/ask-mcp.mjs`.
- **Plan**: the `ask` tool of a plan session. `skills/ticket-swarm/mcp/plan-mcp.mjs`.
- **Agent assistant**: the agent definition or unit the assistant of the Agents view returns. `skills/ticket-swarm/mcp/agent-mcp.mjs`.
- **Stdio server**: the JSON-RPC loop over stdio that the Plan and Agent assistant servers share. `skills/ticket-swarm/mcp/stdio-server.mjs`.

## Test support

The fakes, repos and harnesses the tests share. Tier: support.

- **Fixtures**: the harnesses one end-to-end suite shares across its split files, and the repos and streams of the tests. `skills/ticket-swarm/fixtures/*-harness.mjs`, `skills/ticket-swarm/fixtures/`.

## Docs and config

The specifications, decisions and per-repo configuration that agents and the Web UI read. Contract: files on disk, `docs/agents/board.json`, for Runner. Tier: support.

- **Specifications**: the Web UI v2 spec, the pipeline format, the map and the stories of the product. `docs/SPEC.md`, `docs/PIPELINE.md`, `docs/MAP.md`, `docs/STORIES.md`, `docs/mocks/`, `docs/mock.html`.
- **Decisions and words**: the ADRs and the glossary. `docs/adr/`, `GLOSSARY.md`.
- **Agent config**: the board, tracker, labels, domain, standards and swarm decisions of this repo. `docs/agents/`, `CLAUDE.md`.

## Outside

What the product relies on and the repo does not hold. A system is reached by a command the code runs, by a package it imports, or by the parts its line names. The operations the code runs on it are its interface: those that read, those that change, and those that are hard to undo. Each system says what it is there for: its role (`product`, `storage`, `agents`, `testing` or `checks`) and why the repo relies on it. A package that the package file names is a system too.

- **GitHub**: the issues, the pull requests and the Projects board of a repo, through the gh CLI. Commands: `gh`. Reads: `issue list`, `issue view`, `pr list`, `pr view`, `pr checks`, `run list`, `run view`, `label list`, `auth status`, `project view`, `project field-list`. Changes: `issue create`, `issue edit`, `issue close`, `issue reopen`, `issue comment`, `pr comment`, `label create`, `project create`, `project link`, `project field-create`, `project item-add`, `api graphql`, `api`. Hard to undo: `pr merge`, `project item-delete`. Brings in: the text of issues and comments, which anyone can write on a public repo. Role: product, storage. Why: the tickets, the board and the pull requests of a run live there, so a run has nowhere to take its work from or to land it without it.
- **git**: the branches, worktrees and merges of a run, and the files of a commit. Commands: `git`. Reads: `rev-parse`, `status`, `merge-base`, `symbolic-ref`, `diff`, `ls-files`, `worktree list`, `rev-list`, `for-each-ref`, `log`, `remote get-url`, `ls-remote`, `ls-tree`, `show`, `grep`. Changes: `branch`, `merge`, `fetch`, `checkout`, `add`, `worktree add`, `config`, `commit`, `commit-tree`, `clone`, `read-tree`, `write-tree`, `merge-tree`. Hard to undo: `push`, `reset`, `update-ref`, `worktree remove`, `worktree prune`. Role: product, storage. Why: each ticket is built on its own branch in its own worktree and lands by a merge, and the record of the architecture is read from a commit.
- **Agent CLIs**: Claude Code and Antigravity CLI, which run each agent; the command of each is in its Provider. Hard to undo: `--dangerously-skip-permissions`. Door: Providers. Used by: Providers, Runner, Web UI server, Health checks. Role: agents. Why: they are the agents, and the runner only starts them and reads what they return.
- **Code search**: the cocoindex-code index that the health checks probe. Commands: `ccc`. Reads: `status`. Changes: `init`, `index`. Role: agents. Why: an agent finds code by its meaning through it, and the health checks say whether it is ready for that.
- **Browser**: Chrome through Playwright, for the screenshots, the proofs and the browser tests. Packages: `playwright-core`. Role: product, testing. Why: a proof of a built feature and a test of a page both need a real browser to draw the page.
- **jscpd**: the package that finds duplicated blocks for the code quality check; it is loaded by its path. Packages: `jscpd`. Used by: Health checks. Role: product. Why: finding duplicated blocks across languages is a search of its own, which the repo would have to write and keep.
- **oxc-parser**: the parser that reads the imports, the exports and the shape of the JS and TS files. Packages: `oxc-parser`. Role: product. Why: the health checks and the Codebase view are built on what a file imports and exports, which a search of its text gets wrong.
- **Formatter and linter**: prettier and oxlint, which `npm run check` runs. Packages: `prettier`, `oxlint`. Role: checks. Why: one style and one lint gate are held by a tool on every commit and in CI, and not by a review.
- **Git hooks**: lefthook, which runs the checks before a commit. Packages: `lefthook`. Role: checks. Why: a failed gate is found on the machine of the author, before the push.
