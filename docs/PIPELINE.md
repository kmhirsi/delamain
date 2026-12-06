# Editable swarm pipeline: scope

Status: tickets 1 to 6 of section 7 are built: the model, `pipeline show` and `check`; the `work` stage; the `merge`, `gates` and `review` stages in the order of the file; the way back and the ladder; the pipeline copy in the state (`pipeline`: of the run, and resolved in each ticket); the profiles. Of ticket 7, the Web UI draws the round flow, the phase track and the agents of a step from that copy. The editor (ticket 8) is in the Agents view: `GET /pipeline` reads the file, and `POST /pipeline` `{ pipeline, dryRun }` returns `{ errors, diff }` and writes the file only with no error and no dry run. Parent ticket 8 of the build order in [`SPEC.md`](SPEC.md).

## 1. Problem

The swarm runs each ticket through one loop: coder and tester in parallel, round merge, gates, review, then land or a new round. The shape of this loop is JavaScript:

| What                               | Where it is fixed today                                        |
| ---------------------------------- | -------------------------------------------------------------- |
| The order of the steps             | `runner/ticket.mjs` (`playRound`, `roundMerge`, `roundPasses`) |
| The roles that work in parallel    | `runner/ticket.mjs`, `runner/worktrees.mjs` (coder, tester)    |
| Who works again after a FAIL       | `runner/findings.mjs` (`routed`)                               |
| The tiers and when a FAIL climbs   | `runner/ladder.mjs`                                            |
| The step-to-role map of the Web UI | `webui/webui-agents.mjs` (`STEP_ROLES`), a copy of the above   |

A user can change parameters only: the `swarm` block of `docs/agents/board.json`, the agent definitions in `.claude/agents/`, and the ticket line `Tests: none`. A user cannot add a second reviewer, add a worker, change the order of the checks, or see the loop as data.

## 2. Goal

The loop is one data file. The runner reads it. The Web UI draws it and edits it. With no file, the swarm runs as it does today.

## 3. In scope

### 3.1 The pipeline file

- One JSON file per repo, `docs/agents/pipeline.json`, with a version number. The schema is `runner/pipeline.schema.json` in the skill folder; `runner/pipeline.mjs` adds the order and name rules.
- A file that omits `back`, `ladder` (or a key of it), `commands`, `rerun` or `splitAbove` gets the value of `board.json`, else of the default.
- `run` and `ticket` refuse an invalid file for a new run. A run with a state does not read the file: it uses its copy, else the default.
- The runner has a built-in default pipeline that is equal to the loop of today. A repo with no file uses it.
- `swarm.mjs pipeline show` prints the pipeline in use. `swarm.mjs pipeline check` validates a file and names the field that is wrong.
- The gate, ladder and role-model keys of `board.json` (`checks`, `rerun`, `gateFailsPerTier`, `roleModels`) move into the pipeline. The runner still reads the old keys when the file has none.
- Gates have two levels (ADR 0006). While a feature is being built, a ticket runs only the tests it needs: the small unit tests. The big gates, end-to-end tests included, run at the end of the feature. A codebase should have both levels, and decides itself which tests are unit and which are end-to-end. A `gates` stage with no `commands` runs `swarm.ticketChecks`, else `swarm.checks`; commands in the file win over both. Catch-up runs the unit level too (`swarm.ticketChecks`, else `swarm.checks`, with `{e2e}` filled in). A split ticket's final merge and the end of a `ticket` run always run `swarm.checks`. `{e2e}` in a ticket gate command holds the files matching `swarm.e2e` that the ticket added or changed.

### 3.2 What a pipeline can say

A pipeline is a **line of stages with one loop back**. It is not a free graph.

| Stage kind | Count     | Editable                                                                                                           |
| ---------- | --------- | ------------------------------------------------------------------------------------------------------------------ |
| `work`     | 1, first  | The agents that run in parallel (1 to 4): role name, agent definition, the files the role owns, when it is skipped |
| `merge`    | 1, second | The merge order, the rule for a conflict (the owner of the file wins), the agent that settles the rest             |
| `gates`    | 0 or more | The commands, the ones that run again once alone, soft or hard FAIL                                                |
| `review`   | 1 or more | The reviewers that run in parallel, the size above which a diff is split, soft or hard FAIL                        |
| `land`     | 1, last   | Squash and close. Not editable in this scope                                                                       |

- `gates` and `review` stages can be in any order between `merge` and `land`. Example: gates, review, then a second review by a UI reviewer.
- A FAIL in any stage goes back to the `work` stage. The pipeline says who works again (`back.who`): `roles-in-findings` or `all-workers`. A finding that names no worker of the pipeline goes to all workers. A `gates` or `review` stage can have its own `back`: `who` (`roles-in-findings`, `all-workers`, or a list of worker roles) replaces the `who` of the pipeline when that stage fails, and `recheck` (`all`, the default, or `from-failed`) says which check stages run in the next round: all, or those from the one that failed. The round history records the skipped stages (`skipped`).
- The ladder is part of the file: the models, the efforts, the soft fails per tier, the pinned model of a role.
- **Profiles**: a pipeline can have named variants, chosen by a ticket label or a line of the ticket text. `Tests: none` becomes the built-in profile with no tester. Example: a `docs` profile with one worker and a cheap reviewer.
  - A profile has `when`, and `remove` (roles), `stages` (by stage id, the settings that replace those of the stage; not `id` or `kind`), or both: `"docs": { "when": "docs", "remove": ["tester"], "stages": { "review": { "agents": [{ "role": "reviewer", "agent": "swarm-docs-reviewer" }] } } }`.
  - Only the first profile that matches applies, in the order of the file. The built-in `no-tests` comes last when the file does not name it. The resolved pipeline names it in `profile`, and so do the events.

Rules of the check: stage ids are unique; roles are unique over all stages and are not `base` or `merge`; each agent has a file in `.claude/agents/`; the merge order names `base` and each worker; `back.to` is the `work` stage; the roles in a stage `back.who` list are workers; a profile removes known roles and leaves an agent in each stage. A worker can have `skipWhen`. A profile or `skipWhen` matches a ticket label or the start of a line of its text.

Example:

```json
{
  "version": 1,
  "stages": [
    {
      "id": "build",
      "kind": "work",
      "agents": [
        { "role": "coder", "agent": "swarm-coder", "owns": "source" },
        { "role": "tester", "agent": "swarm-tester", "owns": "tests" }
      ]
    },
    { "id": "merge", "kind": "merge", "order": ["base", "coder", "tester"], "resolver": "swarm-merger" },
    { "id": "gates", "kind": "gates", "commands": ["npm run check", "npm run test:fast"], "fail": "soft" },
    { "id": "review", "kind": "review", "agents": [{ "role": "reviewer", "agent": "swarm-reviewer" }], "fail": "hard" },
    { "id": "land", "kind": "land" }
  ],
  "back": { "to": "build", "who": "roles-in-findings" },
  "ladder": { "softFailsPerTier": 2, "pin": { "merger": "haiku" } },
  "profiles": { "no-tests": { "when": "Tests: none", "remove": ["tester"] } }
}
```

### 3.3 The runner

- The runner builds its rounds from the pipeline: the work stage, the merge, each check stage in order, the land.
- A run copies its pipeline into its state file when it starts. A resume, a retry and a restart use that copy. A change to the file applies to runs that start after it.
- Each stage keeps what the fixed loop has today: its step name in the state, its pause point, its timeout, its cost records, its events.
- The round history records the stage that failed, so the Web UI can draw the arrow back.

### 3.4 The Web UI

- The round flow (SPEC 4.10), the phase track (4.4) and the agents of a step come from the pipeline of the run. `STEP_ROLES` goes away.
- Agents view, "How a ticket runs": the round flow at full width is the editor.
  - Select a stage: its settings open in the inspector.
  - Add or remove an agent in a `work` or `review` stage. Add, remove or move a `gates` or `review` stage.
  - Each change validates at once. An invalid pipeline cannot be saved, and the field with the error is marked.
  - Save shows the diff of the file first, then writes it. The status bar and a Health row say that the pipeline changed and is not committed.
  - A unit picker (Default, each unit, New unit) is above the flow. With a unit picked, the flow shows its stages, marks what it adds and strikes through what it drops (both can be restored), and each change is saved as that unit's diff (`add`, `drop`, `agents`, `remove`, `stages`, `ladder`). The base stages do not change.
  - The inspector sets `model` and `effort` of an agent (blank: the ladder), `back` of a check stage, and the `ladder` keys of a unit.
- A unit select (Default and the units, with `about` as the hint) is on a draft ticket, the quick ticket form and the Brief tab of a Todo ticket; a pick on a ticket saves at once as its `Unit:` line. A ticket card names a unit that is not the default.
- Health check: the pipeline file is valid, and each agent definition it names exists.
- Insights: the "Why rounds fail" chart can group by stage.

### 3.5 Execution units

A unit is a named variant of the pipeline: an entry of `profiles` (see 3.2). A ticket runs with one unit. The unit changes the stages and roles of the pipeline for that ticket only; the file keeps the rest.

**Keys of a unit.** `about` is the hint of the Web UI unit picker. `when` picks the unit from a label or the start of a line of the text, when the ticket has no `Unit:` line; it is optional. The other keys change the pipeline:

| Key      | What it does                                                                                                                                   |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `remove` | Roles that the unit removes (for example `tester`).                                                                                            |
| `drop`   | Ids of `gates` or `review` stages that the unit removes. `work`, `merge` and `land` cannot be dropped.                                         |
| `add`    | `{ "after": <stage id>, "stage": { ... } }`: a `gates` or `review` stage, inserted after a stage between `merge` and `land`.                   |
| `agents` | `{ <stage id>: [ ... ] }`: agents appended to a `work` or `review` stage. A worker appended this way is merged after the others.               |
| `stages` | `{ <stage id>: { ... } }`: settings that replace those of a stage. Not `id` or `kind`.                                                         |
| `ladder` | Keys of the pipeline `ladder` that the unit replaces (`models`, `efforts`, `softFailsPerTier`, `pin`). Each key replaces the file's key whole. |

**The `Unit:` line and the match order.** A ticket names its unit with a line `Unit: <name>`. The first such line counts. The unit of a ticket is the first of these that applies:

1. The unit named by its `Unit:` line. A name that the file does not have sets an unknown unit: the runner asks a `NEED unit` decision and changes nothing else.
2. The first unit, in the order of the file, whose `when` matches a label or the start of a line of the text.
3. The built-in `no-tests` unit (`when: Tests: none`, `remove: ["tester"]`), which comes last, unless the file names a unit `no-tests`.
4. None: the pipeline as written.

A worker with `skipWhen` is then removed from a ticket whose text or labels match it.

**Agent `model` and `effort`.** A `worker` or `reviewer` entry can set `model` (`haiku`, `sonnet`, `opus`) and `effort` (`medium`, `high`, `xhigh`). The model of an agent is the first of: its entry's `model`, the `ladder.pin` of its role, the model of the ticket's tier. Its effort is the first of: its entry's `effort`, the effort of the tier. An entry's `model` is fixed: that agent does not climb the ladder. The `model:` in the frontmatter of the agent file does not fix a model; only the pipeline entry does (#206).

**Stage `back`.** A `gates` or `review` stage can set `back`. `who` (`roles-in-findings`, `all-workers`, or a list of worker roles) replaces the pipeline's `who` when that stage fails. `recheck` (`all`, the default, or `from-failed`) sets which check stages run in the next round: all of them, or those from the stage that failed.

**The blocked verdict.** A reviewer answers `FAIL` with `kind: "blocked"` and a `reason` when it cannot do the review, for example when a UI reviewer cannot take its screenshots. A blocked FAIL sends no findings back and takes no ladder step. The ticket stops as `blocked` with the reason. `retry` runs the checks again from this stage.

**Example: `light`.** One worker, no gates, one Haiku reviewer. For small text changes. A ticket with the line `Unit: light` gets it.

```json
"light": {
  "about": "One worker, no gates, one Haiku reviewer. For small text changes.",
  "remove": ["tester"],
  "drop": ["gates"],
  "stages": {
    "review": { "agents": [{ "role": "reviewer", "agent": "swarm-reviewer", "model": "haiku" }] }
  }
}
```

**Example: `ui`.** Adds a UI review after the review. It runs only when the review passes. Its agent is `swarm-ui-reviewer`, fixed to Opus by its entry. A FAIL of the UI review sends the findings back to the coder, and the next round checks again only from the UI review on. A ticket with the line `Unit: ui` gets it.

```json
"ui": {
  "about": "Adds a UI review of screenshots after the review, on Opus.",
  "add": [
    {
      "after": "review",
      "stage": {
        "id": "ui-review",
        "kind": "review",
        "agents": [{ "role": "ui-reviewer", "agent": "swarm-ui-reviewer", "model": "opus" }],
        "fail": "hard",
        "back": { "who": ["coder"], "recheck": "from-failed" }
      }
    }
  ]
}
```

These examples go in `profiles` of a pipeline file that has the default stages (`build`, `merge`, `gates`, `review`, `land`; workers `coder` and `tester`).

## 4. Out of scope

- A free graph: branches, more than one loop, stages that run in parallel with other stages.
- Conditions other than the choice of a profile.
- Stages that run custom code. A stage is one of the 5 kinds.
- Changes to what an agent may do: the deny list, the worktree isolation, the lock and the board writes stay in the runner.
- The `land` stage, the optimizer triggers, the pause and the slots: they stay parameters.
- Agents that are not Claude Code agents.
- A change to a run that is live.
- A pipeline shared by many repos. Each repo has its file. Copy is by hand.

## 5. Rules that do not change

- Each worker has its own worktree and branch. Workers meet only at the round merge.
- Only the runner writes to the board, closes issues and lands commits.
- A run can stop at any stage and resume with no lost round.
- With the default pipeline, the events, the log rows, the costs and the board states are the same as today.

## 6. Done when

1. With no pipeline file, every test of the skill passes with no change.
2. `pipeline show` on a repo with no file prints a pipeline that describes the loop of today.
3. A pipeline with no tester gives the same run as `Tests: none`.
4. A pipeline with two reviewers runs them at the same time. A FAIL of one fails the round, and the findings of both go back.
5. A pipeline with a second `review` stage runs it only after the first one passes.
6. An invalid file stops `run` before any agent starts, with the name of the field.
7. A run that started before a change of the file finishes with the old pipeline, also after a restart.
8. The Web UI draws the round flow of a run from its pipeline, with 1, 2 and 3 workers.
9. In the Web UI, a user adds a reviewer and saves. The file changes, and the next run uses it.

## 7. Tickets

| #   | Ticket                                                                | Planned |
| --- | --------------------------------------------------------------------- | ------- |
| 1   | Pipeline model: schema, default pipeline, `pipeline show` and `check` | Sonnet  |
| 2   | Runner: the `work` stage and its worktrees come from the pipeline     | Opus    |
| 3   | Runner: `merge`, `gates` and `review` stages in pipeline order        | Opus    |
| 4   | Runner: the way back and the ladder come from the pipeline            | Sonnet  |
| 5   | Runner: the pipeline copy in the state, resume and retry              | Sonnet  |
| 6   | Profiles, with `Tests: none` as the built-in one                      | Sonnet  |
| 7   | Web UI: round flow, phase track and step agents from the pipeline     | Sonnet  |
| 8   | Web UI: the editor in the Agents view, validation and save            | Sonnet  |
| 9   | Health check, and the stage that failed in the round history          | Haiku   |

Tickets 2 and 3 change the shared core of the runner: they are the risk. Ticket 1 blocks all. Tickets 7 and 8 need the Feature and Agents views of the Web UI.

## 8. Open questions

1. The place of the file: `docs/agents/pipeline.json`, or a `pipeline` key in `board.json`. Recommended: its own file. It has its own schema, and the Web UI writes it.
2. Does the Web UI commit the file after a save, or only write it? Recommended: only write it. A commit on the user's branch is the user's act.
3. Is a second `work` stage needed (for example a docs writer after the review)? Recommended: no for this scope. It is a second loop.
4. Does the ladder stay one per repo, or one per profile? Recommended: one per repo first.
