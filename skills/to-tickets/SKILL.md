---
name: to-tickets
description: Break a plan, spec, or the current conversation into tracer-bullet tickets on the project board, each with blocking edges, a planned model, and the test seam the swarm needs.
disable-model-invocation: true
---

# To Tickets

Break a plan, spec, or conversation into **tickets**: tracer-bullet vertical slices, each declaring the tickets that **block** it. Each ticket is built later by `ticket-swarm`, so it carries what the swarm reads: acceptance items, the test seam, the checks, and a planned model.

Tracker operations: `docs/agents/issue-tracker.md`. Board operations and the planned-model rubric: the `update-gh-board` skill.

## Process

### 1. Gather context

Work from the conversation. If the user passes a reference (a spec path, an issue number), read its full body and comments. When the source is an old list (a TODO file, earlier tickets), check each item against the code first: drop what is already done.

### 2. Explore the codebase

Learn the current state of the code. Use the domain glossary vocabulary and respect the ADRs in the area (`docs/agents/domain.md`). Find the test seam for each slice: the module, the exported functions, and the test helpers a tester can call. Search the existing tests that assert on the changed behaviour; for each one the change breaks, name it in the ticket and say how it must change. Look for prefactoring: "make the change easy, then make the easy change."

### 3. Draft vertical slices

<vertical-slice-rules>

- Each slice cuts a narrow but COMPLETE path through every layer it touches (data, logic, API, UI, tests).
- A completed slice is demoable or verifiable on its own.
- Each slice fits in one fresh context window of its planned model.
- Prefactoring comes first.

</vertical-slice-rules>

Give each ticket its **blocking edges**: the tickets that must complete before it can start.

Give each ticket a **planned model** from the rubric in `update-gh-board`. When one slice mixes a Tier 1 part and a Tier 2 part, split it so the Tier 1 part can land on Tier 1.

**Wide refactors are the exception to vertical slicing.** A **wide refactor** is one mechanical change whose **blast radius** fans across the codebase, so no vertical slice can land green. Sequence it as **expand–contract**: expand (add the new form beside the old), migrate call sites in batches sized by blast radius (each batch a ticket blocked by the expand), then contract (delete the old form, blocked by every batch). When the batches cannot stay green alone, let them share an integration branch that blocks a final integrate-and-verify ticket.

### 4. Quiz the user

Show the breakdown as a numbered list. For each ticket: **Title**, **Blocked by**, **Planned model** with a one-line reason, **What it delivers**.

Ask:

- Is the granularity right (too coarse / too fine)?
- Does each blocking edge gate genuinely?
- Is each planned model right? (Too low costs rounds; too high costs tokens.)
- Merge or split any tickets?

Iterate until the user approves.

### 5. Publish

Publish in dependency order (blockers first) so edges reference real numbers. For each ticket:

1. `gh issue create` with the template below and the `ready-for-agent` label (`ready-for-human` for a Human ticket). If there is a parent issue, create it as that issue's sub-issue.
2. Add the native blocked-by edges.
3. Set the planned model: `node .claude/skills/update-gh-board/board.mjs planned <n> <Model>` (this also adds it to the board).

Then run `board.mjs sync <parent>` and `board.mjs show <parent>`. Done when the parent lists every new ticket as a child and sync reports no ticket without a planned model. Leave the parent issue's body and state unchanged.

<issue-template>

## Parent

`#<parent>` (omit when there is no parent).

## What to build

The end-to-end behaviour this ticket makes work, from the player's or caller's view, not a layer-by-layer list.

## Acceptance criteria

- [ ] Criterion 1, each one checkable by a test or a named command
- [ ] Criterion 2

## Test seam

The contract the coder and tester build to at the same time, so their work fits when merged. Name exactly:

- each module path and exported name the tests call, with its signature (arguments and return shape);
- the test file path(s) to create, named by the repo's rule for unit and end-to-end tests: a ticket round runs the unit tests and only the end-to-end files the ticket adds or changes, and the end of the feature runs everything;
- the test helpers to use;
- each existing test the change breaks, and how it changes.

Name modules, not line numbers. A new name goes here only once: the coder makes it, the tester calls it.

When no new test applies (a config change, a reformat, an auto-fix that existing suites prove), write this exact line instead: `Tests: none`. The swarm then runs no tester.

When the ticket takes a feature or a behaviour away, so that old tests must go, add the line `Removes tests: <which tests and why>`. Without it the ticket gate fails when a test is deleted, skipped or checks less than on the base branch.

## Checks

The commands the reviewer runs: only this ticket's own test files and commands. Never list the full suite or `npm test`, nor a repo gate (`swarm.checks`, `swarm.ticketChecks`): the runner runs those. For visual work, the screenshot to capture.

</issue-template>

Keep code out of the body: it goes stale. Exception: a prototype snippet that encodes a decision more precisely than prose (state machine, reducer, type shape). Inline the decision-rich part and note it came from a prototype.
