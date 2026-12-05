---
name: ticket-swarm
description: Build tracker tickets with a swarm of headless subagents (coder and tester in parallel, round merge, reviewer; repeat until PASS), escalating model and effort from each ticket's planned model, with the board, cost and swarm log kept by a script. Use when the user asks to implement a ticket with a swarm.
---

# Ticket swarm

`swarm.mjs` (this folder) runs the whole loop. You start it, watch its events, and act only on the events listed below. Config: `docs/agents/board.json` (see `update-gh-board`); `swarm.orchestrator.model` is the default model of a Web UI orchestrator (Opus).

```text
node .claude/skills/ticket-swarm/swarm.mjs ticket <n>[,<n>...] [--base <branch>] [--provider <claude>] [--[no-]backup]
node .claude/skills/ticket-swarm/swarm.mjs run <parent> [--base <branch>] [--from <ref>] [--slots <k>] [--provider <claude>] [--[no-]backup]
node .claude/skills/ticket-swarm/swarm.mjs retry <key> <n> [--model <m>]
node .claude/skills/ticket-swarm/swarm.mjs slots <key> <k>
node .claude/skills/ticket-swarm/swarm.mjs drain <key>
node .claude/skills/ticket-swarm/swarm.mjs provider <key> [--priority <id>] [--backup|--no-backup]
node .claude/skills/ticket-swarm/swarm.mjs debug <key> <n> --prompt <text> [--role coder|tester|merger] [--model <m>] [--effort <e>]
node .claude/skills/ticket-swarm/swarm.mjs pause <key>|--all [--now] [--until <ISO time>] [--reason <text>]
node .claude/skills/ticket-swarm/swarm.mjs resume <key>|--all
node .claude/skills/ticket-swarm/swarm.mjs restart <key>
node .claude/skills/ticket-swarm/swarm.mjs ask --key <key> --question <text> [--option <label>]... [--default <label>] [--timeout <min>] [--ticket <n>]
node .claude/skills/ticket-swarm/swarm.mjs allow <rule>
node .claude/skills/ticket-swarm/swarm.mjs status | gc [--dry] [--only <name>] | deps | usage | peers [--json] | lock -- <cmd>
```

`run` base defaults to `parent/<parent>`, which the script makes when missing from `--from`, else from the default branch it fetches from origin (never from the checkout, which can be stale); with no origin to fetch it refuses and asks for `--from`. One runner per run key: a second `run` of the same parent refuses and names the live runner (pid, command), also when both start at the same moment (`<key>.claim` makes the check and the first beat one step). No swarm step moves the local default branch: `ticket` refuses it as base and a squash onto it stops the ticket. A git call meant for a ticket worktree (`.claude/worktrees/<name>`) fails when that worktree is missing or has no `.git`, instead of acting on the main checkout. At the end of a run it removes the worktrees and branches of closed tickets. `ticket` base defaults to the current branch: confirm it with the user before the first run.

`--provider` picks the agent CLI of every agent of a run. With no flag the run uses its saved Provider, else the repo default (`swarm.provider`, else `claude`), and saves it in its state. The saved one wins over a changed default on restart, retry, resume and debug. Another `--provider` is refused until every ticket of the run is `done` or `closed`. Catch-up and automerge use the Provider of the parent's run (`p<parent>`). The run's Provider is its priority Provider: each ticket attempt records the Provider it starts on (`provider` in the ticket state) and every agent of that attempt, a resume after a restart included, uses it. Binary, permissions, model and co-author overrides and cost records (`provider` in `usage.jsonl`) follow the attempt's Provider; the flat `swarm.modelMap` and `swarm.coAuthor` apply to the repo default only.

`--backup` / `--no-backup` turn the backup Provider on or off for a run and save the choice; without either the run uses its saved one, else `swarm.backup` (off by default; `true` takes the other Provider, a Provider id names it, or the other one when it is the priority). With the backup on, a Provider out of usage (a usage-limit error, or no quota left in a usage reading) counts as out until its reset (one hour when none is named), and only that Provider pauses: each ticket running on it starts again on the other one, from its base branch with a fresh ladder, its old branches kept on `refs/swarm/switched/<n>-<provider>-<ms>/<role>` (named in the `SWITCH` log line), its cost summing both attempts and its earlier attempt kept in `switches` of the ticket state. A reset at most `swarm.backupWaitMin` minutes away (default 30) is waited for instead of switching: only the tickets that need that Provider wait. New attempts take the priority Provider while it has usage, else the backup; tickets on the backup finish there. The priority's usage is read before the first attempt, so a run starts on the backup when it is empty. Only with both out the swarm pauses, until the first reset and resumes by itself. With the backup off it pauses as before. A crash, a sign-in error or a failed ticket never switches.

## Before a run

Every ticket needs a planned model on the board (Haiku, Sonnet or Opus). Set a missing one with the rubric in `update-gh-board`: `node .claude/skills/update-gh-board/board.mjs planned <n> <Model>`.

## What the script does

Per ticket, per round:

1. Coder and tester run in parallel, each a headless `claude -p` with the `swarm-*` agent from `.claude/agents/`, in its own worktree and branch (`ticket/<n>-coder`, `ticket/<n>-tester`). The prompt holds the ticket text. From round 2, only the role named in the findings reruns, from the integration tip. A ticket whose body has the line `Tests: none` gets no tester: the coder takes every finding, and its branch is the integration branch (no merge worktree).
2. Round merge into `ticket/<n>`: base first, then coder, then tester. On a conflict, the coder wins source files and the tester wins test files. A conflict with the base (or with a file the base changed after the role branch left it), or a commit hook refusal, goes to `swarm-merger` once.
3. The runner runs the repo gates (`swarm.checks`) on the integration branch. A failure is a FAIL round and no reviewer runs. When the output names only one worker's files, it goes back to that worker; else (files of several, or none) to the coder alone, or to every worker when the pipeline has no `coder`. When the same gate fails again after a one-worker round, every worker reruns.
4. The board shows In review while the reviewer runs. The reviewer runs the ticket's other checks, judges the diff against the acceptance items and the scope, and returns PASS or FAIL with findings tagged by role.
5. PASS: one squash commit on the base (swarm log rows included), issue closed, Done with `Rounds` and `Cost`, worktrees and branches removed. FAIL: In progress again, next round one step up the ladder.

**Ladder**: start at the planned model, effort `medium`. Each hard FAIL raises effort (`medium` → `high` → `xhigh`), then the model (`haiku` → `sonnet` → `opus`) at `medium`. A FAIL at `opus xhigh` stops the ticket. A soft FAIL (a repo gate failure, or a review whose findings are all `small` and new) climbs only every `swarm.gateFailsPerTier`-th time in a row (default 2). `swarm.roleModels` (for example `{"merger": "haiku"}`) pins a role's model; its effort still follows the ladder. The `ladder` of the pipeline file (`models`, `efforts`, `softFailsPerTier`, `pin`) replaces these defaults and `board.json` keys; `back.who` says who works after a FAIL: `roles-in-findings` (a finding with an unknown role goes to all workers) or `all-workers`.

**Pipeline file**: `swarm.mjs pipeline show` prints the loop as data (`docs/agents/pipeline.json`, else the built-in default); `pipeline check` names each wrong field. `run` and `ticket` refuse an invalid file. A run copies it into its state when it starts: resume, retry and restart use the copy, a change applies to later runs (`docs/PIPELINE.md`).

**Agent context**: each agent gets only the tools in `AGENT_TOOLS`, the MCP servers in the repo's `.mcp.json`, and no skills. A fixed rule tells it to write no text: its output is tool calls and the structured result.

**Test seam**: coder and tester run at the same time and meet only through the ticket's "Test seam" section (names, signatures, test paths). Most gate failures are a seam the ticket left vague: fix the ticket, not the ladder.

**Cost**: the sum of `total_cost_usd` of every agent run on the ticket (API-equivalent USD), written to the board on Done or stop.

**Dependencies**: `swarm.install` runs in new worktrees. With `swarm.shareDeps` (`keys`: the lockfiles; `dirs`: the install folders), it runs once per hash of the key files, in a detached worktree `.claude/worktrees/deps-<hash>`, and each ticket worktree links its `dirs` there. A ticket that changes a key file gets its own shared install on the next round. An agent that must change dependencies runs `swarm.mjs deps` first: it swaps the links for a private install. `gc` removes shared installs that nothing links to; the one the main checkout links to stays. Never remove a swarm worktree with `git worktree remove --force` or `rm -rf`: on Windows the link is a junction, and both delete through it into the shared install that every checkout uses. Let the runner or `gc` remove it (they unlink first). By hand, unlink the `dirs` first (on Windows `cmd /c rmdir <worktree>\<dir>`), then remove the folder. Tool caches that live in an install folder must move to a per-worktree path in the repo's config.

**Lock**: agents wrap the commands in `swarm.locked` with `swarm.mjs lock`, so only one runs on the machine at a time. The runner does the same for its gates.

**Permissions**: every agent gets git rules for its own worktree (status, diff, add, commit, restore, and so on) plus `swarm.allow` (the repo's build, test and lint commands). Push, rebase, branch and worktree changes, and issue, project and PR writes are denied. An agent that needs a refused command stops and names it in `permission`: the ticket stops with `NEED permission`, keeps its worktrees, and a rerun resumes it. `allow <rule>` adds a rule (for example `Bash(npm run build:*)`) to `swarm.allow`; a live run reads the list again when it takes a retry. Add a rule only on the owner's approval.

**Ask**: `ask` puts a question in the Web UI Inbox and waits. It writes `.claude/swarm/ask/<id>.json`, waits for `<id>.answer.json`, and prints only the answer. With no answer after `--timeout` minutes (default 30), it prints `--default` (or the first option, or `OK`). With no `--option`, the one option is the default. The command blocks, so run it with a time limit longer than `--timeout`. A question from an interactive session cannot be answered in the Web UI: its card says "answer in your terminal".

**Pause**: `pause <key>|--all` writes `.claude/swarm/<key>.pause.json` (`_all.pause.json` for `--all`) as `{ mode, until, reason, by, t }`; `resume <key>` removes it, `resume --all` removes every pause file. The runner looks when it starts a ticket or a role, and with each heartbeat (10 s).

- Soft (default): no new ticket, round or role starts. Running agents finish their run. Each ticket waits at its step.
- Hard (`--now`): the runner also kills the agent process trees, saves their uncommitted work under `refs/swarm/wip/<n>-<role>` and keeps the worktrees. The cut run is no failure, attempt, round or ladder step. Its cost is added only when its stream reported one. The next run is told to keep and commit the edits.
- The paused runner stays alive. A pause outlives a restart: a run that starts while its pause file exists starts paused. Paused time does not count toward `agentTimeoutMin`.
- `--until <ISO time>` ends the pause at that time; without it, only `resume` does. `--reason <text>` shows in the log and the Web UI.
- The log shows `PAUSED <soft|hard> (<reason>) until <time|manual>` and `RESUMED (<why>)`; `watch` prints both.

**Auto pause**: `"swarm": { "autoPause": { "atPercent": 95, "mode": "soft" } }` in the board config; omit it to turn it off. Each agent's stream carries the plan usage per window and its reset time (`swarm.mjs usage` reads it with `claude -p /usage`: no model call, no cost; the runner does the same before an agent when its reading is over 10 minutes old). The 5-hour window at `atPercent`, or any other (weekly) window at 100%, writes `_all.pause.json` (`by: "auto"`, reason `usage <p>% of <window>`, `until` its reset), so every live run pauses. A usage-limit error does the same with a hard pause and is no failure. With no reset time, the runner tries a minimal `claude -p` call every 15 min and resumes when it succeeds. At `until` the log shows `RESUMED (limit reset)`. Without `autoPause`, a usage-limit error waits 10 min and runs again. On Antigravity the reading is `agy usage` (Gemini group only), and a failed run followed by a reading with no quota left counts as a usage-limit error: it pauses in the configured mode until the reset.

**Stops**: before a stop, the runner saves each worktree's uncommitted work as a commit under `refs/swarm/wip/<n>-<role>` (no hooks run). `gc` deletes these refs when the ticket is closed, unless the ref alone holds commits that no base has.

**Stale** (`runner/stale.mjs`; `gc` and the Web UI use the same rules): a `t<n>-<role>` worktree or `ticket/*` branch is stale when its ticket is closed, its branch is in a base (as an ancestor, or its changes), or no runner of its run is live and the ticket is open in no run. A `p<n>-catchup` worktree is stale with no merge in progress and its HEAD in a base. Uncommitted work, or a commit in no base and no wip ref, keeps the item (`keep: unsaved work`). `gc` skips what a live runner or a `debug` agent may use.

**Agent failures**: a failed or timed-out agent run gets one retry, then the ticket stops as critical. A timeout that made a new commit costs no retry (at most 3 per agent call). The retry is told to keep the work in its worktree.

**Agent end**: an agent whose process stays silent for `swarm.resultGraceSec` (default 30) after its successful result has its whole process tree ended, and the run counts as successful. Output that shows more work after a result calls this off. After every agent run, the processes it left behind are ended too, also those a tree walk misses (a Git Bash `tail | grep`): they are found by the run id in `SWARM_RUN_ID` (Windows and Linux). The log says when processes were ended this way. The Web UI shows the agent until its process has exited (`<stream>.open`).

**Too big or too weak**: split a ticket whose agents time out or leave work undone because of its size. Do not raise its model for that. A higher model helps only when the work that was done is wrong, forgotten or poor. With `swarm.optimizer`, the runner does this.

**Optimizer**: the `swarm-optimizer` agent role writes no product code. It returns a split into sub-tickets, one new planned model, or "keep", with the reason. The runner checks the answer, applies it to the tracker and comments the reason and the numbers on the issue. An invalid answer changes nothing.

- Config: `"swarm": { "optimizer": { "compactions": 3, "failRounds": 3, "cost": 15 } }`. Omit `optimizer` to turn it off. `{}` keeps only the triggers with no limit: `timeout` and `size`.
- Triggers: `timeout` (an agent run timed out), `size` (a review FAIL for work left undone because of the ticket size: `unfinished` in its result), `compactions` (one agent run compacted more than that many times), `failRounds` (that many FAIL rounds), `cost` (that many USD). Each trigger starts the optimizer at most once per ticket. Running agents are not cut.
- When: a timed-out coder, tester or reviewer starts it in place of the retry, after the other agents of the round finish. Else it starts after a round that did not pass. A `size` FAIL takes no ladder step before it.
- Model: `sonnet` at effort `medium`; `swarm.roleModels.optimizer` pins another model.
- Before it runs, the runner commits the uncommitted work of a timed-out coder or tester on its branch (no hooks run) and merges the role branches into the integration branch.
- `keep`: the ticket goes on (a cut round resumes). `replan`: the ladder starts again at the new model.
- `split`: the source waits (phase `split`). The run takes the sub-tickets in blocked-by order, with the source integration branch as their base: they squash onto it. When all of them are closed, the runner merges the run base into that branch, runs the gates, squashes it onto the run base and closes the source.
- A tracker failure stops the ticket as critical; the rerun applies the same answer.
- By hand: `swarm.mjs split <key> <n>` (Web UI: "Ask for a split") runs it on a stopped ticket, also with no `optimizer` config. A run with no live runner restarts.

**Big diff**: a review of more than `swarm.reviewMaxLines` changed lines (default 4000) is split by file into parts, one reviewer per part, 3 at a time. A FAIL in any part fails the review.

**Provider change**: `provider <key> [--priority <id>] [--backup|--no-backup]` writes `<key>.provider.json`. The runner takes it within a few seconds and applies it from the next ticket attempt; a running attempt keeps its Provider. A run that is not live takes it when it starts. With no flag it prints the choice. `status <key>` shows the priority, the backup, the Provider of each attempt, and each switch with its time and reason. The Web UI does the same: a "use backup" switch beside Start swarm and beside a live feature run, and the attempts in the ticket inspector.

**Drain**: `drain <key>` writes `<key>.drain.json`. The live run takes it at its next queue scan: it starts no new ticket, finishes the running ones, and ends with `FINISHED`. A new run ignores an old request.

**Debug**: `debug <key> <n> --prompt <text>` runs one agent (default role `coder`, at the ticket's ladder step) in that ticket's worktree. It gets the ticket text, your text as "Guidance from the owner", and the permissions of its role. The command logs `#<n> debug <role>: <summary>` and adds the cost to the ticket (a live run takes it at its next scan). It never squashes or closes: a later `retry` takes the work in. It refuses a done or closed ticket and one that a live run works on; no run starts the ticket while the agent works.

**Uncommitted work**: what a coder or tester leaves uncommitted at the end of its run, new files included, the runner commits on its branch (no hooks run), so the round merge, gates and review take it.

**Resume**: after a cut-off run, a role worktree keeps its uncommitted work when the round tip fast-forwards over it, and the agent is told to finish it. The wip ref holds a copy. The runner does not run a ticket whose issue is closed.

State and events live in `.claude/swarm/<key>.{json,log}`. A rerun of the same command resumes from the state file. Each agent run writes its stream to `.claude/swarm/<key>/<n>-<role>.jsonl` as the lines arrive (a split review adds `-<part>`); the next run of that role resets the file. `runner/stream.mjs` reads it.

Live data for a Web UI: each ticket in the state file has `step` (`code`, `test`, `code+test`, `merge`, `merger`, `gates`, `review`, `squash` or `null`) and `stepAt`. A runner writes `.claude/swarm/<key>.alive` (`{ pid, t, cmd }`) every 10 s and removes it on a normal exit; a crash leaves it stale. Each agent run appends one line to `.claude/swarm/usage.jsonl`; its `tools` counts the run's main-thread tool calls by name, and is left out when there are none. `webui/webui-model.mjs` (`snapshot`) reads these files into the Web UI's view model.

**Health**: `health/` holds the checks that say whether the repo is ready for agents (agent context, code search, standards on main, tracker and board, swarm runtime, git hygiene); the Web UI runs them at its start, each 5 min and after a fix, its Health view shows them (Fix shows the command and runs it after a confirm; one with a `<value>` runs only in a terminal), and `node health/index.mjs <root>` prints the result. The Web UI also runs `swarm.checks` once for each new HEAD of main, in the worktree `.claude/worktrees/health-gates`, under the `gates` lock. Once for each new HEAD of main it also probes each Provider (`search-reachable`): a cheap agent run with that Provider's MCP config must call the cocoindex search tool and get a hit; the verdict is cached by Provider, HEAD and MCP config hash, **Run** on the row probes again, and the check skips with no cocoindex server configured. A fix is a command or a skill that the check only names and never runs. A repo adds its own in the board config: `"swarm": { "health": [{ "id": "db", "title": "Database up", "command": "npm run db:ping", "blocking": true }] }`. The command runs in the repo root and passes when it exits 0.

**Peers**: several runs can be live at once, one per parent. `swarm.mjs peers` lists those with a fresh heartbeat and a live process: key, base, pid, running tickets, and the files the base and the ticket branches change against the default branch. A starting run logs `PEERS` and writes `PEER live` into each other live run's log; both sides get `PEER overlap` when files overlap. A finishing run writes `PEER done`.

## Web UI

```text
node .claude/skills/ticket-swarm/webui.mjs [--port 4471] [--no-open] [--root <dir>] [--shot <out.png> [--view <name>] [--width N] [--theme light|dark]]
```

It serves one live page on 127.0.0.1 and opens the browser (design: `docs/SPEC.md`). The page is the files of `v2/`, one module per view in `v2/views/`, with no build step.

- `--port`: the port. It falls back to `swarm.webuiPort` of `docs/agents/board.json`, then 4471.
- `--no-open`: do not open the browser.
- `--root`: the repo root. Use `--root .claude/skills/ticket-swarm/fixtures/webui` without a live run.
- `--shot`: save a screenshot (real GPU) and exit. `--width` and `--theme` set its width and theme. `--view <name>` shoots `/v2#<name>`; with no view, the shot is of the Map.

It reads the run files in `.claude/swarm/`, the git worktrees, the live runs (`peers`) and the parent's board. A root that is no git checkout takes its worktrees, live runs and boards from `<root>/webui-data.json`. It is read-only apart from `POST /action`.

The page has a title bar (command box `Ctrl K`, New feature), an activity bar (Map, Inbox, Plan, Agents, Insights, Health), the view, the inspector, the bottom Panel (`Ctrl J`: the run log and the action output) and a status bar (lead segment, branch, live runs, free slots, plan usage, spend, last event). Plan, Agents and Insights are not built yet.

- **Map**: one lane per feature (state chip, `needs you` chip, child states, graph, and Start swarm, Restart runner or Review PR), then the loose and the shipped tickets.
- **Feature** (`#feature/<n>`): the ticket graph, with Pause (now or drain), Resume, Catch up and the orchestrator Chat. A node opens the inspector: actions, branches (with Clean up for a stale one), Timeline, Brief, Diff and Transcripts. The agents, branches, slots and log are those of the run of the feature.
- **Inbox**: all that waits for the owner. **Health**: what finished work left behind.
- **Insights** Retro: `POST /retro { range }` runs `claude -p` (schema, prompt on stdin) on the rounds, findings, stops, usage and optimizer counts of the range. A bad result stores nothing. Lessons for all repos: `~/.claude/swarm/lessons.jsonl`; repo lessons: the Lessons section of `docs/agents/board.md`. `POST /lesson { id, status }`: Apply (`applied`, `preview: true` first shows the line) or Dismiss. `GET /lessons` marks an applied lesson Verified when its tile improves.
- Below 900 px the activity bar is at the bottom with the Inbox first, the inspector is a full sheet, and the Map is a list of lanes.

A closed issue (`gh issue list`) asks for nothing: it has no decision and no alert. A run with no runner and a closed parent, or with no parent and all its tickets done or closed, is old: it asks for nothing.

The Health view names what is left behind, with the command that removes it: the stale items of `gc`, and each local or GitHub branch that the default branch holds and no worktree uses. A `parent/<n>` branch counts only when issue `<n>` is closed; the base of a live run does not count. The check reads the default branch as the last `git fetch` left it.

`vendor/thinking-orbs/` holds the `thinking-orbs` 0.3.1 engine (MIT): do not edit it.

Slots: the hive bar (bottom of Map and Feature) has a stepper (`−` count `+`) for a live run, from 1 to `swarm.slotsMax`. One click on `−` or `+` writes the same request file as `swarm.mjs slots` (`<key>.slots.json`) and shows the new count, marked `pending: <now> → <k>` until the runner logs `slots now <k>`. The runner takes the request within a few seconds and starts Ready tickets for the new slots. Lowering slots stops no agent: the extra agents finish their round first.

Manual mode: the inspector of a ticket has Retry (also on a model), Debug…, Ask for a split and Hold, and the Feature head has Pause, Drain and Catch up. Clean up is an Inbox item and a Health row, and a stale branch of a ticket has its own button. They send `POST /action` `{ key, action, args }`: `retry` `{ n, model? }`, `slots` `{ k }` (1 to `swarm.slotsMax`, default 8), `drain`, `catchup` `{ note? }`, `gc` `{ dry?, only? }`, `debug` `{ n, prompt, role?, model?, effort? }`, `pause` `{ now? }`, `resume` `{ all? }`, `restart` `{}` (a run with no live runner: `swarm.mjs restart <key>` starts its rerun command detached, with the output in `<key>.out`), `answer` `{ id, label }`. The Pause menu of a live feature has "Pause now" and "Drain"; a paused run shows Resume and a paused chip, and its held agents have a still orb. The server takes only same-origin JSON, checks each argument (`webui-actions.mjs`), runs `swarm.mjs` with no shell, sends the output as `action` events on `/events`, and appends each action to `<key>.actions.jsonl`. One action per run and kind runs at a time.

Auto mode: Chat on a feature opens the orchestrator chat in the inspector; "Show orchestrator chats" there turns it on (off by default). "Start orchestrator" runs `claude -p "/orchestrate-parent <n>"` (stream-json) detached from the repo root (no terminal window on Windows, see below), with the stream in `.claude/swarm/orch/p<n>-<stamp>.jsonl` and its record in `p<n>.json`; one per parent. A start that names no model uses `swarm.orchestrator.model`, else Opus. Each `result` event of such a session adds a record to `usage.jsonl` (`role: "orchestrator"`, `parent`, `sessionId`, no ticket) with the cost and tokens since the session's previous `result`. A message resumes the session between turns; during a turn it waits in the server's queue (lost when the Web UI stops). Stop ends that process only; Drain stops its runner. The panel can also follow, read-only, an interactive session of this repo changed in the last 24 h. Routes (`webui-orch.mjs`): `POST /orch` `{ action: start|send|stop, parent, model?, text? }`, `POST /settings` `{ chats }`, `{ permissionMode }` or `{ autoMerge }`, `GET /sessions`, `GET /transcript?chat=p<n>|s:<session>`, and `chat` events on `/events?chat=`. While the setting is off, no transcript text leaves the server (403). A headless orchestrator gets `--permission-prompt-tool` and the MCP server `ask-mcp.mjs`: each permission prompt becomes a decision ("Allow once", "Always allow", which also adds the rule to `swarm.allow`, or "Deny"), and with no answer after 30 min it is denied. A prompt whose rule `swarm.allow` already holds is allowed without asking. A command with a `*` or a line break has no rule, so no "Always allow". Questions go through the `ask` tool of the same server on both Providers (`agy` gets it in `.agents/mcp_config.json`): a pop-up and an Inbox item; the first turn (Orchestrator) takes the safe default after 30 min, a turn of the owner's message (chat) waits, and an answer that no tool call took goes to the session as the next message. Claude Code's `AskUserQuestion` is refused; swarm agents cannot ask and stop with the question as the reason.

Permission mode (Claude only): start and resume pass `--permission-mode` and the `swarm.allow` rules (`--settings`). The mode is `auto` when `swarm.autoMode` is true, else `swarm.permissionMode`, else `auto` (the workers' default); any other mode counts as `default`. The chat shows it and the owner can change it to `default`, `acceptEdits` or `auto`; that choice is kept in `.claude/swarm/orch/settings.json`, wins over `board.json` and counts from the next turn. An orchestrator never runs in `bypassPermissions`, and with `swarm.autoMode` on the workers do not either.

Auto merge (`runner/automerge.mjs`): `swarm.autoMerge` in `board.json`, off by default; the Auto merge checkbox of the chat writes it. While it is off, `swarm.mjs automerge <parent>` prints `OFF` and the PR stays for the owner. `automerge <parent> --on` turns it on for that call only: it changes no setting and keeps every check. Swarm worker agents are denied `automerge`. While it is on (setting or `--on`), it fetches origin and checks, in order: an open PR from `parent/<parent>` whose base is the default branch; every child closed (`Human` ones too); every blocker of the parent on the default branch (`origin/parent/<b>` merged into it, or, with no such branch, the issue closed). Open children or blockers print `WAIT`. A PR head behind the default branch is caught up (`swarm.mjs catchup <parent> --from origin/<default>`) and pushed, so CI reruns; it waits (5 min) until the PR reads at the pushed head, so the old head's checks are never used. Then it waits for CI (`--ci-timeout`, 60 min; 5 min for checks to show up), checks that the PR is `MERGEABLE` at the same head, merges with `gh pr merge --merge --match-head-commit`, fetches, confirms the head is on the default branch and closes the parent (Done). Failing or missing CI, a conflict, a moved head or a failed merge prints `HELD`, leaves the PR open and raises a decision in the Web UI.

Landing record (`runner/landing.mjs`): `catchup` and `automerge` write where the parent stands to `.claude/swarm/p<parent>-landing.json`: `{ parent, step, state, since, beat, checks, reason }`, with `step` `catchup|tests|ci|merged` and `state` `run|done|failed|held`. `beat` is refreshed at least every 30 s while a step runs, so an old `beat` on a `run` step means its process died. A failed write is ignored.

Windows: no child process of the Web UI, runner, health scheduler or board scripts shows a terminal window (`windowsHide`). A detached runner (`restart`) or orchestrator has no console of its own, so `runner/hidden-host.mjs` is the detached process and runs it on a hidden console that its tool calls inherit (`runner/hidden.mjs`). The pid in the orchestrator record is the host's: Stop ends the host and with it the orchestrator, not the runner it started. Both still survive a Web UI restart. On Windows a program that does not start is reported in the `.err` file of the stream (or `<key>.out`).

Decisions: each open decision is an Inbox item with its run, ticket, age, question and answer buttons. An answered or timed-out decision leaves the inbox, and each answer goes to `<key>.actions.jsonl`. Runner events become decisions from the log:

| Event                | Buttons (what they run)                                                            |
| -------------------- | ---------------------------------------------------------------------------------- |
| `NEED planned model` | Haiku, Sonnet, Opus (`board.mjs planned`)                                          |
| `NEED permission`    | Always allow (`swarm.mjs allow <rule>`, then `retry`); Deny (ticket stays stopped) |
| `STOP exhausted`     | Retry, Retry on model (`retry`, `retry --model`); Hold (nothing runs)              |
| `STOP blocked`       | The coder's reason, with Edit ticket (opens the issue), Retry and Hold             |

`retry` only writes the request: with no live runner, rerun the run command.

The view model's `inbox` (`webui/webui-inbox.mjs`) lists all that waits for the owner. A `STOP critical`, and a stopped ticket that the log says nothing of, is no decision. Its Hold sends `answer` too: nothing runs, and the item leaves the inbox until the ticket is retried or stops again. "Restart runner" of a dead run sends `restart`. In the Inbox view, `J` `K` move, the letter of a button answers, `O` opens the ticket. Only a new item plays a sound and a desktop notice.

## Events to act on

The owner can answer `NEED planned model`, `NEED permission`, `STOP blocked` and `STOP exhausted` in the Web UI Inbox. Check that the event is still open before you act.

| Event line                          | Action                                                                                                                                                                                                                                                              |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NEED planned model`                | Set the planned model. The run picks it up within 2 minutes.                                                                                                                                                                                                        |
| `NEED permission: ...`              | Ask the user to allow the command. Add the rule to `swarm.allow`, then rerun to resume.                                                                                                                                                                             |
| `STOP blocked: ...`                 | The coder cannot build the ticket as written. (A blocker that names a file another worker owns, such as a test file, goes to that worker as a finding instead, twice at most per ticket.) Fix the ticket with the user, then `swarm.mjs retry <key> <n>` and rerun. |
| `uncommitted work saved`            | Read the ref named in the issue comment before you rerun.                                                                                                                                                                                                           |
| `STOP exhausted`                    | Every tier failed. Report the findings (on the issue) to the user. On their go, `retry` gives one more top-tier round; `retry --model <m>` restarts the ladder at that model.                                                                                       |
| `STOP critical: ...`                | A git or tool failure. Worktrees are kept. Diagnose, fix, rerun to resume.                                                                                                                                                                                          |
| `permission denial(s)`              | An agent was refused a tool. If it repeats, report it to the user.                                                                                                                                                                                                  |
| `check not run: ...`                | The reviewer could not run a check of the ticket; the ticket can still pass. Run it yourself before the PR, or say in the PR that it was not run.                                                                                                                   |
| `PAUSED ...`                        | No action: wait for `RESUMED` (an auto pause ends by itself). Do not restart or kill the run. With `until manual` and your own pause, `resume` when ready.                                                                                                          |
| `RESUMED (...)`                     | No action: the run goes on.                                                                                                                                                                                                                                         |
| `PEER live: ...`                    | No action: another run started.                                                                                                                                                                                                                                     |
| `PEER overlap: ...`                 | Report the overlap to the user. The parent that merges second runs `catchup` before its PR.                                                                                                                                                                         |
| `PEER done: ...`                    | No action. After an overlap, run `catchup` before your PR if that parent merged first.                                                                                                                                                                              |
| `optimizer starts (...)`            | No action: the optimizer looks at the ticket.                                                                                                                                                                                                                       |
| `optimizer <action>: ...`           | No action. After a split, `all sub-tickets done` later lands the source.                                                                                                                                                                                            |
| `optimizer failed: ...`             | No action: the ticket goes on as it is. Report it if it repeats.                                                                                                                                                                                                    |
| `optimizer answer not applied: ...` | An invalid answer: the ticket goes on. Report it if it repeats.                                                                                                                                                                                                     |
| `FINISHED`                          | Report each ticket's result, rounds and cost.                                                                                                                                                                                                                       |
