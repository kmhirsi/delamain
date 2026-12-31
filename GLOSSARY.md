# Delamain

Delamain Web UI for autonomous agent swarms, repo health monitor, GitHub Projects board integration, and engineering skills toolkit.

## Language

**Swarm**:
A coordinated run against a parent feature issue that executes its child tickets through stages in isolated worktrees.
_Avoid_: Batch, job, agent pool

**Feature**:
A parent GitHub issue whose child issues form a dependency graph executed by a swarm.
_Avoid_: Epic, milestone

**Ticket**:
A child GitHub issue belonging to a feature, tracked on the project board with a `Status` and `Planned model`.
_Avoid_: Task, card, story

**Orchestrator**:
The agent session that runs one feature for the owner: it starts the swarm runner, watches it and answers what the runner cannot.
_Avoid_: Manager, supervisor, lead agent

**Delegate**:
The owner's act of handing a feature to an Orchestrator, with the choices of its run.
_Avoid_: Assign, Start swarm

**Plan session**:
The work in the Web UI that takes an idea through the stations to tickets on the board.
_Avoid_: Planning chat, wizard

**Station**:
One step of a plan session: Idea, Questions, Scope, UI, UX, Architecture, Tickets or Build. The approved scope opens UI, UX and Architecture together, in any order; every other station opens when the one before it is done. UI and UX are skipped when nothing changes on screen.
_Avoid_: Tab, tile, phase

**View agent**:
The lasting agent of one view of the contract: the UI designer, the UX or the Architect. It answers on its view, and changes that view only once the owner accepts.
_Avoid_: Lens agent, planner

**Planner**:
The lasting agent of a plan outside its contract: it asks the questions, writes the scope and cuts the tickets, and talks in one chat. It changes the scope or a ticket only once the owner accepts.
_Avoid_: Plan bot, designer

**Plain chat**:
A chat with Claude Code or Antigravity that gets the words of the owner and the files of the repo, and no instructions, tools or page from Delamain.
_Avoid_: Raw chat, vanilla chat, direct chat

**Scope**:
What the feature is and is not, written from the owner's answers and approved before any UI, UX or architecture. On GitHub it is the text of the parent issue.
_Avoid_: PRD, spec outline

**Draft**:
The tickets a plan session proposes, which the user reads and changes before they go on the board.
_Avoid_: Preview, proposal

**Test seam**:
Where a ticket's tests attach, written in its text; a ticket that needs no new test says `Tests: none` instead, and then gets no tester.
_Avoid_: Test plan, test hook

**Provider**:
The agent CLI that runs a swarm's agents (Claude Code or Antigravity CLI).
_Avoid_: Backend, engine

**Model**:
The language model an agent runs on, named by a ticket's `Planned model` and by the model tiers of the ladder. Not the Provider.

**Model tier**:
The rank of a model in the ladder, by number: Tier 1 (the lightest), Tier 2, Tier 3 (the strongest). The code, the CLI (`tier1|tier2|tier3`) and the board's `Planned model` (`Tier 1|Tier 2|Tier 3`) name models only this way, for every Provider, since the models behind a tier change; each Provider maps a tier to its real model. Not the map's Tier.
_Avoid_: naming a model or a model family in the UI

**UI census**:
The list of every piece of a repo's UI, made by a script: its components, variant maps, stylesheets, rules and assets, and its findings (hand-written values, inline styles, copies). Agents label its items; they never draw it up. The UI view is complete when every item is shown or excused (`docs/UI-CENSUS.md`).
_Avoid_: UI audit, UI inventory

**Priority Provider**:
The Provider a swarm uses whenever it has usage left.
_Avoid_: Primary, default

**Backup Provider**:
The Provider a swarm moves to while its priority Provider is out of usage.
_Avoid_: Fallback, secondary

**Stage**:
A single step in a ticket's pipeline (such as `code`, `test`, `review`, or `merge`).
_Avoid_: Phase, step

**Ticket gate**:
A gate of a ticket round (`swarm.ticketChecks`): only the tests the ticket needs, while its feature is being built.
_Avoid_: Fast gate, partial gate

**Weakened test**:
A test that a ticket deleted, skipped or left with fewer assertions than on the base branch. It fails the ticket gate, unless the ticket has the line `Removes tests:`.
_Avoid_: Cheated test, loosened test

**Full gate**:
A gate of the end of a feature (`swarm.checks`), end-to-end tests included.
_Avoid_: Big gate, final check

**Unit test**:
A small test that a ticket gate runs; the repo decides which tests these are.
_Avoid_: Fast test

**End-to-end test**:
A test that only a full gate runs, unless the ticket adds or changes its file; the repo decides which tests these are.
_Avoid_: Integration test, slow test

**Ladder**:
The ordered escalation of model and effort tiers a stage tries across rounds when a previous attempt fails.
_Avoid_: Retry policy, fallback chain

**Board**:
The GitHub Projects v2 board configured in `docs/agents/board.json` that holds ticket `Status`, `Planned model`, `Rounds`, and `Cost`.
_Avoid_: Kanban

**Tracker**:
Where tickets live as issues: GitHub Issues, named in `docs/agents/issue-tracker.md`. The board shows them; it is not the tracker.
_Avoid_: Issue list

**Inbox**:
The Web UI queue of pending human decisions: permission prompts, agent questions, and stopped tickets.
_Avoid_: Notifications, alerts

**Health check**:
A readiness check in `skills/ticket-swarm/health/` that scores a repository across context, search, standards, tracker, runtime, git, and pipeline.
_Avoid_: Doctor, audit

**Pipeline**:
The editable stage, gate, and ladder configuration in `docs/agents/pipeline.json` (or the built-in default).
_Avoid_: Workflow, DAG

**Shared install**:
A single `node_modules` install cached under `.claude/worktrees/` and symlinked into each swarm worktree when dependencies match.
_Avoid_: Global cache, hoisted modules

**Part**:
A large piece of the product, such as `Swarm and Web UI`; a `##` section of `docs/MAP.md`.
_Avoid_: Module, component, layer

**Area**:
One thing the product does inside a part, such as `Plan session and draft`; a bullet of a part.
_Avoid_: Domain, section

**Surface**:
Where a user meets a part or an area: a view, a route, a command.
_Avoid_: Entry point, user interface

**Web UI**:
The local page of Delamain in the browser and the server behind it, which `delamain webui` starts.
_Avoid_: Dashboard, frontend

**Remote control**:
The use of the Delamain of your PC from your phone, through your own tailnet; one switch for the whole PC, and the view that holds it (`docs/REMOTE.md`).
_Avoid_: Remote access, mobile mode, sharing

**Tailnet**:
The private network that Tailscale makes of the devices of one account or team.
_Avoid_: VPN, cloud

**Tunnel**:
The drawing of the private way between the PC and the phone in the Remote control view: a cable that is grey when off, glows when on, and carries light while a phone is connected.
_Avoid_: Bridge, link

**Entry**:
The file of an area that the surface calls first.
_Avoid_: Main file, index

**Base**:
A part that more than half of the other parts use; it is drawn under the map with no arrows.
_Avoid_: Core, common, shared

**Interface**:
What a part offers to the other parts: the names that its interface files export. The map doc names the interface files.
_Avoid_: API, public API, facade

**Use**:
One name that one file imports from a file of another part; `A uses B in 14 places` counts them.
_Avoid_: Dependency, reference

**Use around the interface**:
A use of a file of a part that is no interface file.
_Avoid_: Leak, bypass

**Top**:
A part with a surface and no interface; no part should use it.
_Avoid_: Root, app layer

**Outside**:
What the product relies on and the repo does not hold: a system it reaches by a command (GitHub through `gh`, git, an agent CLI), a package, or a built-in module that a part imports. The map doc names the systems in its `Outside` section.
_Avoid_: External, third party

**Operation**:
One thing the code runs on a system outside: a subcommand (`pr merge`) or a flag. The map doc lists the operations of a system by kind: those that read, those that change, and those that are hard to undo. Together they are the interface of the system.
_Avoid_: API call, endpoint

**Door**:
The one part that is meant to reach a system outside; a part that reaches it directly goes around the door.
_Avoid_: Adapter, gateway, wrapper

**Data**:
A file of the repo that is read and not run: agent instructions, config, docs, styles and pages, images and fonts, test data. Its readers are the code files that name it.
_Avoid_: Asset, resource, static file

**User**:
The person who uses the app; a component of the map, in front of the parts with a surface.
_Avoid_: Customer, actor

**Story**:
One thing a user can do with the app, such as `Start a run from the Plan view`; an entry of `docs/STORIES.md`. Not a ticket.
_Avoid_: User story, journey, flow

**Step**:
One thing that happens in a story, in order, in one file. Not a stage of a pipeline.
_Avoid_: Hop, action

**Frame**:
What the user sees at a step.
_Avoid_: Screenshot, screen

**Place**:
Where a user is in the app at a step: a view, or a panel or a dialog that opens over one. A card of the Design view.
_Avoid_: Screen, page, node

**Way**:
A move from one place to another that a story made, with the control that made it. An arrow of the Design view.
_Avoid_: Link, transition, edge

**Target**:
Where a person uses the app: a kind of device with its screen. One of Desktop app, PC web, Mobile web, Mobile app.
_Avoid_: Platform, device, breakpoint

**Variant**:
The app on one target in one colour scheme. The journeys are captured once for each.
_Avoid_: Mode, flavour

**Load**:
How much the app has to show: a repo and its board of one size, made for the Web UI benchmark. Demo is small, Large is of the size of a real product.
_Avoid_: Scenario, dataset, stress level

**Front**:
The parts with a surface: what the user touches.
_Avoid_: Frontend, UI layer

**Plumbing**:
The parts with no surface; the user never sees them.
_Avoid_: Backend, internals

**Tier**:
How far a part is from the user: `front`, `middle`, `back`, or `support`. Not a Model tier. The map doc names it for each part (`Tier: back`); a part with none is of the front when it has a surface, else of the plumbing.
_Avoid_: Layer, level

**Middle**:
The tier of the parts between the front and the back: they serve the front and build on the back.

**Back**:
The tier of the parts the others build on: they serve no surface of their own and reach what is outside.
_Avoid_: Backend

**Support**:
The tier of what is no part of the running product: fixtures, vendored code, docs and config. Drawn under the map.

**Support level**:
How well Delamain supports a repo: Supported (every language with at least 10% of the code files has a verified standards pack), Best effort (any other git repo) or Unsupported (no git repo, or a GUI-only language). Shown on the passport. Not the Support tier.
_Avoid_: Compatibility, status

**Standards pack**:
The tools that gate one language, one per gate: format, lint, types, tests, coverage and security. Verified when its fixture repo proves in CI, on Linux, Windows and macOS, that every gate runs and fails when it should (`docs/STACKS.md`).
_Avoid_: Toolchain, preset

**Accepted finding**:
A finding of the architecture record that the owner agreed to leave as it is, kept with its reason in `docs/agents/accepted-findings.json`. It leaves the map and the lists, and comes back when it grows.
_Avoid_: Waiver, ignored finding, dismissed finding

**Lens**:
What the codebase canvas lights and lists: Structure, Stories, Code quality, Security or Changes.
_Avoid_: Mode, filter, tab

**Threat model**:
What a repo protects, from whom, and how each of them could get at it, kept in `docs/agents/threat-model.json`. A draft until the owner confirms it.
_Avoid_: Security report, risk register

**Actor**:
Someone or something the threat model protects against: a website, a package author, an agent that slips.
_Avoid_: Attacker, adversary, user

**Asset**:
What the threat model protects: your PC, your credentials, the package you publish.
_Avoid_: Resource, target

**Audit**:
An agent's try to get past what stops one threat. Its findings are for the owner to decide on, and an audit that finds nothing proves nothing.
_Avoid_: security review, scan

**Attack**:
A program that searches for an input that gets past a guard. Delamain runs it, and it counts only when it also gets through on copies with no guard and with a weaker one.
_Avoid_: Fuzzing, property test, exploit

**Threat**:
One way an actor could get at an asset: open, accepted or guarded.
_Avoid_: Vulnerability, risk, finding

**Guard**:
The place in the code that stops a threat. Tested when a test covers it, attacked when an attack held on it and broke without it.
_Avoid_: Mitigation, control

**Way in**:
A place where the product takes input from outside, such as a port, a route or a file it opens.
_Avoid_: Entry point, attack surface

**Way out**:
A place where the product calls another server or uses a saved login. The other end can lie.
_Avoid_: Egress, outbound surface

**Private mode**:
Delamain used by one person in a repo that others share. Tickets, the board and your files live in a private repo of yours; their repo gets only the branch and pull request you approve.
_Avoid_: solo mode, stealth mode

**Publish**:
In private mode, sending a finished feature to their repo: you review what they will see, and only your approval pushes it and opens the pull request.
_Avoid_: ship, release

**Kept copy**:
What Delamain saves in the repo before an act in the Git view that can lose work: files, what was staged, and commits. It can be brought back for 30 days.
_Avoid_: backup, snapshot

**Clean-up**:
Removing worktrees and branches that nobody uses any more, after a look at what goes.
_Avoid_: prune, garbage collection

**Machine**:
A container on other hardware that runs tests for this PC, and nothing else.
_Avoid_: Test node, build box

**Dry run**:
The five steps a machine passes before it takes tests of a repo.
_Avoid_: Trial, health check
