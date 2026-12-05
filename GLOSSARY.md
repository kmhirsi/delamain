# Delamain

Autonomous agent swarm Web UI, repo health monitor, GitHub Projects board integration, and engineering skills toolkit.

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
The grill conversation in the Web UI that turns an idea into a spec and a draft for a new feature.
_Avoid_: Planning chat, wizard

**Draft**:
The tickets a plan session proposes, which the user reads and changes before they go on the board.
_Avoid_: Preview, proposal

**Test seam**:
Where a ticket's tests attach, written in its text; a ticket that needs no new test says `Tests: none` instead, and then gets no tester.
_Avoid_: Test plan, test hook

**Provider**:
The agent CLI that runs a swarm's agents (Claude Code or Antigravity CLI).
_Avoid_: Backend, engine, model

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
_Avoid_: Kanban, tracker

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
