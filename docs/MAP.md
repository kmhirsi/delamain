# Delamain Codebase Map

The product's parts and areas, from the user inward, in the words of [GLOSSARY.md](../GLOSSARY.md); the `map-codebase` skill keeps it. [ADR-0002](adr/0002-ticket-swarm-domain-layout.md) sets the layout of `skills/ticket-swarm/`, which a path writes as `**/`: the Web UI server may import from the Runner, Providers, Health checks and MCP servers; the Runner never imports from the Web UI. Tests sit beside their file as `skills/**/*.test.mjs`. Tier is front, middle, back, or support (no part of the running product); Outside names what it relies on beyond the repo.

## Web UI pages

The Swarm Web UI page: a shell with eight views over the view model the Web UI server streams. Surface: the views (#map, #feature, #inbox, #plan, #agents, #insights, #codebase, #health). Interface: `**/v2/stages.mjs`, `**/v2/landing.mjs`, `**/v2/fix.mjs`, `**/v2/orch-feed.mjs`. Contract: event stream, `skills/ticket-swarm/webui/v2/`, for Web UI server. Tier: front.

- **Shell**: the routes, view model stream, title and status bars, command box and Inbox tray. Surface: the bars and the command box (Ctrl K). `**/v2/shell.mjs`, `**/v2/index.html`, `**/v2/command*.mjs`, `**/v2/actions.mjs`, `**/v2/keys.mjs`, `**/v2/inbox-tray.mjs`, `**/v2/provider-menu.mjs`, `**/v2/usage-panel*.mjs`, `**/v2/logos/**`, `**/v2/shell.css`, `**/v2/phone.css`.
- **Page toolkit**: the elements, marks and words every view draws with. `**/v2/dom.mjs`, `**/v2/marks.mjs`, `**/v2/markdown.mjs`, `**/v2/stages.mjs`, `**/v2/status.mjs`, `**/v2/router.mjs`, `**/v2/alarm.mjs`, `**/v2/provider-mark.mjs`, `**/v2/provider-pick.mjs`.
- **Ticket widgets**: the ticket node, graph, lanes, landing, actions, proof viewer and Delegate dialog the views share. `**/v2/node.mjs`, `**/v2/graph.mjs`, `**/v2/gate-mark.mjs`, `**/v2/catch-up.mjs`, `**/v2/delegate.mjs`, `**/v2/provider-picker.mjs`, `**/v2/lanes.mjs`, `**/v2/landing.mjs`, `**/v2/ticket-actions.mjs`, `**/v2/ticket-markdown.mjs`, `**/v2/proof*`, `**/v2/agent-diff.mjs`.
- **Map view**: `main` as a trunk with a lane per feature and the hive and orchestrator cells. Surface: #map. `**/v2/views/map.mjs`, `**/v2/mini-graph.mjs`, `**/v2/changes.mjs`, `**/v2/choreography.mjs`, `**/v2/effects.mjs`, `**/v2/stamps.mjs`, `**/v2/hive.mjs`, `**/v2/orch-cell.mjs`, `**/v2/map.css`.
- **Feature view**: one feature's ticket graph, run controls and catch-up row. Surface: #feature/<n>. `**/v2/views/feature.mjs`, `**/v2/canvas.mjs`, `**/v2/feature.css`.
- **Ticket inspector**: one ticket with its ladder rail, tabs, branches and orchestrator chat and feed. Surface: a ticket in #feature/<n>. `**/v2/inspector.*`, `**/v2/ladder-rail.mjs`, `**/v2/ticket-*.mjs`, `**/v2/timeline.mjs`, `**/v2/branches.mjs`, `**/v2/flow*`, `**/v2/chat*.mjs`, `**/v2/orch-*.mjs`, `**/v2/question-card.mjs`, `**/v2/optimizer-row.mjs`.
- **Inbox view**: what waits for the owner, and one item with its answers. Surface: #inbox. `**/v2/views/inbox.mjs`, `**/v2/question-popup.mjs`, `**/v2/inbox.css`.
- **Plan view**: a plan session from idea to draft, its design tree, and the quick ticket. Surface: #plan. `**/v2/views/plan.mjs`, `**/v2/plan*`, `**/v2/tree.mjs`.
- **Agents view**: the hive mark, ladder, pipeline editor, agent inspector and assistant canvas. Surface: #agents. `**/v2/views/agents.mjs`, `**/v2/agent*`, `**/v2/pipeline*`.
- **Insights view**: the tiles, charts and Retro card with its lessons. Surface: #insights. `**/v2/views/insights.mjs`, `**/v2/insights*`, `**/v2/viz.mjs`, `**/v2/retro.mjs`.
- **Codebase view**: the repo as one world on a canvas. Surface: #codebase. `**/v2/views/codebase.mjs`, `**/v2/codebase*`, `**/v2/health-quality.mjs` (the seed of Plan a fix), `**/webui-codebase-layout-page.mjs` (a dev script).
- **Health view**: the readiness checks, the fix of one, and the docs reader. Surface: #health, #health/docs. `**/v2/views/health.mjs`, `**/v2/fix.mjs`, `**/v2/docs.mjs`, `**/v2/health.css`.
- **Vendor**: the third-party orb engine the page loads. `**/vendor/thinking-orbs/**`.

## Command line

The commands a person types: the `delamain` CLI and the two swarm skill entrypoints. No part imports them. Surface: delamain. Contract: commands, `skills/ticket-swarm/swarm.mjs`, for Skills and agents. Tier: front.

- **delamain CLI**: one command with subcommands. Surface: delamain health, delamain webui, npm run webui, delamain swarm, delamain board, delamain check, delamain init, delamain setup. `bin/cli.mjs`.
- **Init and setup**: install the skills and agents in a repo and bootstrap it. `bin/init.mjs`, `bin/setup.mjs`.
- **Swarm command**: the CLI over the Runner (`run`, `ticket`, `catchup`, `watch`, `pause` and the rest). `**/swarm.mjs`.
- **Web UI launcher**: starts the Web UI server or screenshots the page. `**/webui.mjs`.
- **Unit tests**: every non-end-to-end test, plus the files given. Surface: npm run test:unit. `bin/test-unit.mjs`.

## Skills and agents

The engineering skills and swarm agent definitions: text the runner hands to an agent CLI and the Agents view shows; init copies or links them in. Surface: the slash commands of the agent CLI (/ticket-swarm, /to-tickets). Contract: files on disk, `skills/`, for Command line. Contract: files on disk, `agents/`, for Command line. Tier: back.

- **Swarm skill**: how to run, pause and steer a ticket swarm. Surface: /ticket-swarm. `skills/ticket-swarm/SKILL.md`.
- **Planning skills**: from an idea to a spec and tickets. `skills/to-*/**`, `skills/grill*/**`, `skills/wizard/`, `skills/wayfinder/`, `skills/research/`, `skills/prototype/`, `skills/triage/`.
- **Building skills**: implement, test, debug, review and hand off a change. `skills/implement*/**`, `skills/tdd/`, `skills/diagnosing-bugs/`, `skills/code-review/`, `skills/pr/`, `skills/handoff/`, `skills/orchestrate-parent/`, `skills/retro/`.
- **Design and language skills**: module and domain vocabulary, and the codebase map. `skills/map-codebase/`, `skills/codebase-design/`, `skills/improve-codebase-architecture/`, `skills/domain-modeling/`, `skills/teach/`, `skills/wait-what/`, `skills/ask-matt/`.
- **Skills about skills and setup**: writing for agents, and a new repo's per-repo docs. `skills/writing-for-agents/`, `skills/setup-khalil-skills/`.
- **Swarm agents**: the prompts of the swarm roles. `agents/swarm-*.md`.

## Board

The GitHub Projects v2 board: the `Status`, `Planned model`, `Rounds` and `Cost` of a ticket. Surface: delamain board. Interface: `skills/update-gh-board/board.mjs`. Contract: commands, `skills/update-gh-board/board.mjs`, for Command line. Tier: back.

- **Board commands and GraphQL calls**: the config, calls and commands. `skills/update-gh-board/board.mjs`, `skills/update-gh-board/api.mjs`, `skills/update-gh-board/SKILL.md`.

## Coding standards

The formatting and lint gates, which `delamain check` runs, and the skill that sets them up. Surface: delamain check. Contract: commands, `skills/setup-coding-standards/check.mjs`, for Command line. Tier: back.

- **Gates**: runs the gates of the repo. `skills/setup-coding-standards/check.mjs`, `skills/setup-coding-standards/SKILL.md`, `skills/setup-coding-standards/TOOLS.md`.

## Web UI server

The local server behind the page: it streams the view model from run files, git and the board, and serves the routes that start, steer and answer runs. Interface: `**/webui-server.mjs`, `**/webui-shot.mjs`, `**/webui-plan.mjs`, `**/webui-git.mjs`, `**/webui/off-thread.mjs`. Contract: HTTP routes, `skills/ticket-swarm/webui/`, for Web UI pages. Contract: run files, `skills/ticket-swarm/webui/webui-server.mjs`, for Runner. Contract: run files, `skills/ticket-swarm/webui/webui-inbox.mjs`, for Runner. Tier: middle.

- **Server and actions**: the page, event stream, control and answer routes. `**/webui-server.mjs`, `**/webui-routes.mjs`, `**/webui-control.mjs`, `**/webui-actions.mjs`, `**/webui-answer.mjs`, `**/webui-shot.mjs`, `**/webui-proof-routes.mjs`, `**/webui/off-thread*.mjs`.
- **View model**: the streamed snapshot built from the other areas, and one ticket's detail. `**/webui-model.mjs`, `**/webui-ticket.mjs`.
- **View state**: features, agents, hive, roster and spend, from run files, git and GitHub. `**/webui-features.mjs`, `**/webui-github.mjs`, `**/webui-git.mjs`, `**/webui-cache.mjs`, `**/webui-gate-progress.mjs`, `**/webui-history.mjs`, `**/webui-hive.mjs`, `**/webui-agents.mjs`, `**/webui-roster.mjs`, `**/webui-catchup.mjs`, `**/webui-leftovers.mjs`, `**/webui-providers.mjs`, `**/webui-transcripts.mjs`, `**/webui-usage.mjs`, `**/webui-proofs.mjs`.
- **Inbox**: every item that waits for the owner, newest first. `**/webui-inbox.mjs`.
- **Plan session and draft**: the headless grill session, its draft, direct edits and publish to the Board. `**/webui-plan*.mjs`, `**/webui-draft*.mjs`.
- **Orchestrators**: the orchestrator of a delegated feature, its processes, chat, feed and spend. `**/webui-orch*.mjs`, `**/webui-procs.mjs`, `**/webui-chat.mjs`.
- **Agents and pipeline**: agent definitions, the assistant, and the pipeline file. `**/webui-agent-*.mjs`, `**/webui-assist.mjs`, `**/webui-pipeline-routes.mjs`, `**/webui/agent-templates/**`.
- **Insights and retro**: insight numbers, the retro and its lessons. `**/webui-insights.mjs`, `**/webui-retro.mjs`, `**/webui-lesson*.mjs`.
- **Health and docs**: the health result, quality history and context docs. `**/webui-health.mjs`, `**/webui-quality.mjs`, `**/webui-docs.mjs`.
- **Codebase**: main's architecture snapshot, the map's Write and Update, a place's review, and an open ticket's places. `**/webui-codebase*.mjs`, `**/webui-places.mjs`.
- **Benchmark**: a dev tool timing the view model build. `**/webui-bench*.mjs`.
- **Route plumbing**: the host checks, body reader, reply and errors every route shares. `**/webui-http.mjs`.

## Runner

The swarm runner: it takes each ticket of a run through its pipeline rounds in worktrees, then merges, gates and lands it. Interface: `**/runner/start.mjs`, `**/runner/commands.mjs`, `**/runner/options.mjs`, `**/runner/manual.mjs`, `**/runner/debug.mjs`, `**/runner/automerge.mjs`, `**/runner/ask.mjs`, `**/runner/lock*.mjs`, `**/runner/loop*.mjs`, `**/runner/agents.mjs`, `**/runner/landing.mjs`, `**/runner/demo*.mjs`, `**/runner/proof.mjs`, `**/runner/ladder.mjs`, `**/runner/rubric.mjs`, `**/runner/backup.mjs`, `**/runner/pipeline*.mjs`, `**/runner/optimizer-events.mjs`, `**/runner/pause.mjs`, `**/runner/peers.mjs`, `**/runner/decisions.mjs`, `**/runner/guard.mjs`, `**/runner/deps.mjs`, `**/runner/stale.mjs`, `**/runner/gc.mjs`, `**/runner/files.mjs`, `**/runner/runlog.mjs`, `**/runner/gitparse.mjs`, `**/runner/proc.mjs`, `**/runner/hidden.mjs`, `**/runner/text.mjs`. Tier: back.

- **Run commands**: start, steer and watch a run. `**/runner/start.mjs`, `**/runner/commands.mjs`, `**/runner/options.mjs`, `**/runner/manual.mjs`, `**/runner/restart.mjs`, `**/runner/watch.mjs`, `**/runner/debug.mjs`, `**/runner/automerge.mjs`, `**/runner/ask.mjs`, `**/runner/lock*.mjs`.
- **Run loop and rounds**: the slot loop, one ticket's rounds and one agent run. `**/runner/loop*.mjs`, `**/runner/ticket.mjs`, `**/runner/agentrun.mjs`, `**/runner/agents.mjs`, `**/runner/findings.mjs`, `**/runner/schemas.mjs`, `**/runner/errors.mjs`, `**/runner/signal.mjs`, `**/runner/history.mjs`, `**/runner/base.mjs`, `**/runner/agent-gate.mjs`, `**/runner/queue-*.mjs`, `**/runner/run-graph.mjs`.
- **Merge, gates and landing**: the round merge, ticket gates and their progress, review, and the land of a ticket or feature. `**/runner/merge.mjs`, `**/runner/gates.mjs`, `**/runner/gate-progress.mjs`, `**/runner/affected.mjs`, `**/runner/review.mjs`, `**/runner/verdict.mjs`, `**/runner/land.mjs`, `**/runner/landing.mjs`, `**/runner/catchup.mjs`, `**/runner/gate-cache.mjs`.
- **Demonstrator**: a milestone's demo, its proof, and the `swarm.demonstrator` switch. `**/runner/demo*.mjs`, `**/runner/proof.mjs`.
- **Ladder**: the model and effort ladder, ticket model rubric and backup Provider. `**/runner/ladder.mjs`, `**/runner/rubric.mjs`, `**/runner/backup.mjs`.
- **Pipeline**: the pipeline file, schema, units and run copy, and what the base branch of a run adds. `**/runner/pipeline*`, `**/runner/base-defs.mjs`.
- **Optimizer**: when the optimizer runs, and applying its answer. `**/runner/optimizer*.mjs`.
- **Pause, peers and decisions**: pause requests, other live runs, owner decisions and what an agent must leave alone. `**/runner/pause.mjs`, `**/runner/pause-gate.mjs`, `**/runner/peers.mjs`, `**/runner/decisions.mjs`, `**/runner/guard.mjs`.
- **Worktrees and installs**: ticket worktrees, the shared install, and clean-up of finished work. `**/runner/worktrees.mjs`, `**/runner/deps.mjs`, `**/runner/sharedinstall.mjs`, `**/runner/stale.mjs`, `**/runner/gc.mjs`, `**/runner/leftovers.mjs`.
- **Run files and processes**: reading run files and git output, and child processes. `**/runner/files.mjs`, `**/runner/runlog.mjs`, `**/runner/gitparse.mjs`, `**/runner/proc.mjs`, `**/runner/hidden*.mjs`, `**/runner/text.mjs`.

## Health checks

The readiness checks of a repo for agents, and the code quality record of main. Interface: `**/health/index.mjs`, `**/health/schedule.mjs`, `**/health/architecture.mjs`, `**/health/probe.mjs`, `**/health/review.mjs`, `**/health/coverage-run.mjs`. Tier: middle.

- **Check registry**: the checks, when each runs, and a repo's own. `**/health/index.mjs`, `**/health/schedule.mjs`, `**/health/custom.mjs`, `**/health/config-notes.mjs`.
- **Check toolkit**: the result, config, exec and cheap agent run every check uses. `**/health/shared.mjs`, `**/health/probe.mjs`.
- **Context and search**: the context docs, their review, and code search. `**/health/context.mjs`, `**/health/review.mjs`, `**/health/search*.mjs`.
- **Standards and suppressions**: CI, git hooks, no-cheating checks and the suppression scanner. `**/health/standards.mjs`, `**/health/cheating.mjs`, `**/health/suppressions.mjs`, `**/health/ci-state.mjs`.
- **Demonstrator checks**: the demonstrator agent and browser, skipped while its switch is off. `**/health/demonstrator.mjs`.
- **Runtime, Board and pipeline**: the agent CLI, models, board and pipeline file. `**/health/runtime.mjs`, `**/health/tracker.mjs`, `**/health/pipeline.mjs`, `**/health/model*.mjs`.
- **Code quality**: the A-F grade per file and the coverage store. `**/health/quality.mjs`, `**/health/coverage.mjs`.
- **Quality record**: one record per HEAD of main, no test run; coverage on demand. `**/health/quality-history.mjs`, `**/health/coverage-run.mjs`.
- **Architecture record**: the snapshot of a main HEAD the Codebase view draws: map, stories, part uses and findings. `**/health/architecture*.mjs`, `**/health/map-reader.mjs`, `**/health/stories-reader.mjs`.
- **Hygiene**: leftovers, disk space and the shared-install fix. `**/health/hygiene.mjs`, `**/health/stale-list.mjs`, `**/health/unlink-deps.mjs`.

## Providers

The CLIs that run agents: Claude Code and Antigravity CLI. Interface: `**/providers/index.mjs`, `**/providers/overrides.mjs`, `**/providers/model-list.mjs`, `**/providers/claude.mjs`, `**/providers/antigravity.mjs`. Tier: back.

- **Provider registry**: the active Provider from the board config, its overrides and model list. `**/providers/index.mjs`, `**/providers/overrides.mjs`, `**/providers/model-list.mjs`.
- **Claude Code**: CLI arguments, permissions and stream parsing for `claude`. `**/providers/claude.mjs`.
- **Antigravity CLI**: the same for `agy`, and its read-only Plan session. `**/providers/antigravity*.mjs`.

## Agent streams

What Providers and the Runner read of an agent CLI; it imports neither ([ADR-0008](adr/0008-agent-streams.md)). Interface: `**/agent-streams/*.mjs`. Tier: back.

- **Readers**: streams, usage, agent files, ask names. `**/agent-streams/**`.

## MCP servers

Stdio MCP servers an agent CLI starts, to ask the owner or return a result. Interface: `**/mcp/ask-mcp.mjs`, `**/mcp/plan-mcp.mjs`, `**/mcp/agent-mcp.mjs`. Contract: commands, `skills/ticket-swarm/mcp/`, for Providers. Tier: back.

- **Ask**: an agent's permission prompt becomes an owner decision. `**/mcp/ask-mcp.mjs`.
- **Plan**: the `ask` tool of a plan session. `**/mcp/plan-mcp.mjs`.
- **Agent assistant**: the definition or unit the Agents view assistant returns. `**/mcp/agent-mcp.mjs`.
- **Stdio plumbing**: the JSON-RPC loop Plan and Agent assistant share. `**/mcp/stdio-server.mjs`.

## Test support

The fakes, repos and harnesses the tests share. Tier: support.

- **Fixtures**: harnesses, test repos, streams, page DOMs, the browser. `**/fixtures/**`.

## Docs and config

Specs, decisions and per-repo config for agents and the Web UI. Contract: files on disk, `docs/agents/board.json`, for Runner. Contract: files on disk, `docs/MAP.md`, for Skills and agents. Tier: support.

- **Specifications**: the Web UI v2 spec, pipeline format, map, stories and mockups. `docs/SPEC.md`, `docs/PIPELINE.md`, `docs/MAP.md`, `docs/STORIES.md`, `docs/mock*/**`, `docs/mock.html`.
- **Decisions and words**: the ADRs and the glossary. `docs/adr/`, `GLOSSARY.md`.
- **Agent config**: this repo's board, tracker, labels and swarm decisions. `docs/agents/`, `CLAUDE.md`.

## Outside

What the product relies on and the repo does not hold, reached by a command the code runs, a package it imports, or the parts its line names. Its interface: the reads, changes and hard-to-undo operations the code runs. Each says its role (`product`, `storage`, `agents`, `testing` or `checks`) and why. So is a package the package file names.

- **GitHub**: the issues, pull requests and Projects board of a repo, through the gh CLI. Commands: `gh`. Reads: `issue list`, `issue view`, `pr list`, `pr view`, `pr checks`, `run list`, `run view`, `label list`, `auth status`, `project view`, `project field-list`. Changes: `issue create`, `issue edit`, `issue close`, `issue reopen`, `issue comment`, `pr comment`, `label create`, `project create`, `project link`, `project field-create`, `project item-add`, `api graphql`, `api`. Hard to undo: `pr merge`, `project item-delete`. Brings in: issue and comment text, open to anyone on a public repo. Role: product, storage. Why: the tickets, board and pull requests of a run live there; without it a run has no work and nowhere to land.
- **git**: a run's branches, worktrees and merges, and a commit's files. Commands: `git`. Reads: `rev-parse`, `status`, `merge-base`, `symbolic-ref`, `diff`, `ls-files`, `worktree list`, `rev-list`, `for-each-ref`, `log`, `remote get-url`, `ls-remote`, `ls-tree`, `show`, `grep`. Changes: `branch`, `merge`, `fetch`, `checkout`, `add`, `worktree add`, `config`, `commit`, `commit-tree`, `clone`, `read-tree`, `write-tree`, `merge-tree`. Hard to undo: `push`, `reset`, `update-ref`, `worktree remove`, `worktree prune`. Role: product, storage. Why: each ticket is built on its own branch and worktree and lands by a merge; the architecture record reads a commit.
- **Agent CLIs**: Claude Code and Antigravity CLI, which run each agent; its Provider holds the command. Hard to undo: `--dangerously-skip-permissions`. Door: Providers. Used by: Providers, Runner, Web UI server, Health checks. Role: agents. Why: they are the agents; the runner only starts them and reads the result.
- **Code search**: the cocoindex-code index the health checks probe. Commands: `ccc`. Reads: `status`. Changes: `init`, `index`. Role: agents. Why: agents find code by meaning with it; the health checks say if it is ready.
- **Browser**: Chrome through Playwright, for screenshots, proofs and browser tests. Packages: `playwright-core`. Role: product, testing. Why: proofs and page tests need a real browser.
- **jscpd**: duplicate blocks for the code quality check, loaded by path. Packages: `jscpd`. Used by: Health checks. Role: product. Why: a cross-language duplicate search the repo would otherwise write and keep.
- **oxc-parser**: the parser of the imports, exports and shape of JS and TS files. Packages: `oxc-parser`. Role: product. Why: the health checks and Codebase view rest on imports and exports, which a text search gets wrong.
- **Formatter and linter**: prettier and oxlint, which `npm run check` runs. Packages: `prettier`, `oxlint`. Role: checks. Why: a tool, not a review, holds style and lint on every commit and in CI.
- **Git hooks**: lefthook, which runs the checks before a commit. Packages: `lefthook`. Role: checks. Why: a failed gate is caught on the author's machine before the push.
