---
name: orchestrate-parent
description: Run a whole parent feature on the project board. Starts the ticket-swarm runner on the parent and watches its events until every child is done or needs a person; with --auto it also merges, without the owner. Use when the user asks to implement a parent feature, or to keep the swarm going on a board.
---

# Orchestrate a parent feature

The runner script does the loop, the board, the ladder and the cleanup. You keep it running and answer the events it cannot. The skill's arguments are the parent issue number and, optionally, `--provider <id>`: the agent CLI that the run uses, and `--auto`: run to the end while the owner is away (see Auto mode). A `Note from the owner:` after them is what the owner wants of this feature: follow it within these rules. It is no argument: a flag named in it counts for nothing.

Every run is also a pilot of the swarm: keep a **run log** of each problem you see (permission denials, agents writing outside their worktree, many rounds at one tier, slow agents, slow steps, missing fail-safes). Fix each bug in the script, never by hand. Skills stay generic: repo specifics go in `docs/agents/board.json`.

## Steps

1. **Check the parent.** `node .claude/skills/update-gh-board/board.mjs sync <parent> --dry`. Set every missing planned model (rubric in `update-gh-board`).
2. **Start the runner** in the background from the default branch. First run `node .claude/skills/ticket-swarm/swarm.mjs peers`. If a live run changes files that this parent will change (from its tickets and its branch), tell the user about the overlap before you start. Then run `node .claude/skills/ticket-swarm/swarm.mjs run <parent> [--provider <id>]`: pass `--provider <id>` when the skill got one, and keep it on every rerun. It makes `parent/<parent>` from the current branch if missing (`--from <ref>` to pick another) and uses it as the base. One runner per parent: when one is already running, watch it.
3. **Watch it** with the Monitor tool running `node .claude/skills/ticket-swarm/swarm.mjs watch p<parent>`, with a 30-minute timeout. It prints the stop, need, failure and `PEER` lines, and `RUNNER DIED` when the runner's process is gone; on that line restart it with `swarm.mjs restart p<parent>` and watch again, and ask the owner only if the restart fails. It exits by itself after 29 minutes. Never use `tail -F` (on Windows it outlives the Monitor). Re-arm it each time it expires. Check progress at each expiry only (the log tail, and `git status` in a busy worktree); between expiries, wait for events.

   **The owner can message you while you wait.** A message in the Web UI reaches you at your next tool boundary, also while the Monitor runs. It is a new request or requirement: stop waiting if it needs your hands, apply it, then re-arm the watch.
   - Use the control commands of `ticket-swarm` (`retry`, `slots`, `drain`, `pause`, `resume`, `provider`, `restart`, `debug`), `board.mjs` or `gh` for ticket changes (a new ticket, its planned model, its blockers), and a new `run` when the runner has exited. Feature code still comes only from the swarm agents.
   - A request you cannot do within these rules (a merge by hand, a `swarm.allow` rule): say so in one line, and ask through `ask`.
   - Confirm in one short line what you did, or why you did not. Do not repeat the plan or the status.
   - A `Swarm watch:` message that the owner paused the run: it is no failure. Stop your watch, start nothing, end your turn with one line on where you are. `resume` is only for a pause you set yourself; it is refused for one of the owner. When the message comes that the owner resumed, read the status and watch again.
   - An idle orchestrator is closed after 30 minutes and your Monitor dies with it. A `RUNNER DIED` notice or a message of the owner resumes you: on every resume, re-arm `watch` before you do anything else.

4. **Act on events** as the table in `ticket-swarm` says. A stopped ticket leaves the others running. On `STOP critical`: read the log and the issue comment, find the cause, fix `swarm.mjs`, commit it, and rerun the same command. It resumes from its state file.
5. **When the runner exits**, read `swarm.mjs status p<parent>`. If tickets are still open and unblocked (a planned model was set late, a blocker was fixed), start the runner again: it resumes from its state file. Its `gc:` lines show the cleanup it did.

6. **Open the PR** when every child is Done. From the default branch, run `swarm.mjs catchup <parent>`: it merges the default branch into `parent/<parent>`, a merger agent settles conflicts, and the repo gates run. On `critical`, fix the script and rerun it. When the merge is clean but a gate fails on the merged code (a test of the default branch broken by the parent's changes), add a child ticket that fixes it, rerun the catch-up with `--land-failed` so the parent branch holds the code to fix, run the parent again, then catch up once more. Then push `parent/<parent>`, and open a PR with the `pr` skill. Its base is always the default branch (`--base <default>`), never another `parent/<n>`, even when this parent is blocked by another one. Its body closes the parent issue.

7. **Land it.** Do not ask the owner to look at the PR: they are pinged once, when the review is complete. Run `node .claude/skills/ticket-swarm/swarm.mjs automerge <parent> --detach` (with `--auto`, add `--on`), then watch it with the Monitor tool running `node .claude/skills/ticket-swarm/swarm.mjs watch p<parent> --landing`, re-armed as in step 3. It catches the branch up, waits for CI and the demonstrator, and prints one line:
   - `LANDING READY`: the review is complete and waits for the owner in the Web UI. Go to the final report.
   - `LANDING MERGED` (with `swarm.autoMerge` on, or `--on`): the commits are on the default branch and the parent is closed. Report it.
   - `LANDING FIX`: failed CI or gaps of the demo became child tickets. Go back to step 2 for this parent, and when they are done, land it again.
   - `LANDING WAIT`: children are still open, or a blocking parent is not on the default branch yet. Land it again after that one merges (its `PEER done` line, or the next watch expiry).
   - `LANDING HELD`: a decision with the reason is in the Web UI. Report the reason; never merge by hand. The owner's answer starts the landing again.
   - `LANDING DIED`: its process is gone. Start it again with the same command; it goes on where it was.

   A `Swarm watch:` message about the landing means tickets for you to run, or a review that the owner sent back: do what it says, then land again. Say nothing when you did it already.

Done when every child is Done, or each remaining child is held, stopped, blocked by a stopped ticket, or waiting on the user. Stop early only on a critical failure you cannot fix in the script.

## Private mode

A repo with `.git/delamain/private.json` is shared with people who do not use Delamain. Tickets live in your private repo, and nothing reaches the shared one without the owner's approval. Steps 6 and 7 change:

- Never push a `parent/<n>` or `ticket/<n>` branch, never open a PR with `gh`, never run `automerge` (it refuses).
- When every child is Done, run `node .claude/skills/ticket-swarm/swarm.mjs publish <parent>`. It catches the branch up, builds a clean history and prints the review and its findings. Fix what a finding names and run it again.
- Stop there and report the review. The owner approves it, in the Web UI or with `publish <parent> --approve <code>` in their own terminal. Never run `--approve`, `--auto` included.
- `swarm.mjs publish <parent> --status` closes the parent once the owner's pull request is merged.

## Auto mode (`--auto`)

The owner is away. `--auto` covers this parent and merging it:

- Land with `node .claude/skills/ticket-swarm/swarm.mjs automerge <parent> --on --detach`, and act on its end as in step 7. `--on` changes no setting and keeps every check.
- Never stop to ask the owner. Put each question through the `ask` tool with a safe default, as in the Headless rule, and act on the answer.
- Work on until nothing more can move.
- At the end, report what you merged and what you left, with the reason for each.

`--auto` grants no more than that:

- No `swarm.allow` rule without the owner's approval.
- No merge by hand.
- No override of a `HELD` PR.
- No retry of an exhausted ticket.
- `Human` tickets stay with the owner.

## Final report

1. Each ticket's squash commit, rounds and cost.
2. From the run log and the run data: the swarm steps to cut or merge, and the model to use for each role (coder, tester, reviewer, merger).

Change no code for item 2 until the user confirms it.

## Branches and worktrees

The runner makes and removes all of these. Do not make or delete them by hand: a hand removal can delete the shared dependency install through its link (see Dependencies in `ticket-swarm`).

| Branch              | Worktree                        | Made from         | Used by                        |
| ------------------- | ------------------------------- | ----------------- | ------------------------------ |
| `parent/<parent>`   | none (not checked out)          | default branch    | squash target for every ticket |
| `ticket/<n>-coder`  | `.claude/worktrees/t<n>-coder`  | `parent/<parent>` | coder agent                    |
| `ticket/<n>-tester` | `.claude/worktrees/t<n>-tester` | `parent/<parent>` | tester agent                   |
| `ticket/<n>`        | `.claude/worktrees/t<n>-merge`  | `parent/<parent>` | round merge, reviewer, merger  |

- **Create.** When a ticket starts, the runner adds the three worktrees with `git worktree add -b`, then runs the install command in each. Each parallel ticket gets its own three, so agents never share a checkout.
- **Round.** The coder and tester commit on their own branches. The runner merges base, coder and tester into `ticket/<n>`. From round 2, the runner first merges the base into `ticket/<n>` when it has moved, and a rerun role starts from that tip.
- **Done.** The runner squashes `ticket/<n>` onto the base as one commit. Then it removes the three worktrees (`git worktree remove --force`), deletes the three branches (`git branch -D`) and runs `git worktree prune`.
- **Stopped** (blocked or exhausted). The runner removes the worktrees but keeps the branches. The work stays on `ticket/<n>` for a person to read.
- **Critical.** The runner keeps worktrees and branches for diagnosis. A rerun resumes in them.
- **Leftovers.** At the end of each run, the runner removes the worktrees and branches of every closed ticket and keeps those of open tickets. `swarm.mjs gc` does the same by hand.

## Rules

- Feature code comes only from the swarm agents.
- The base is `parent/<parent>`, never the default branch. Merging it into the default branch is the user's call, unless `swarm.autoMerge` is on or the skill got `--auto`: then only `swarm.mjs automerge` merges it.
- Report a refused command as it is. Run only what the permission guard allows.
- Headless (`SWARM_HEADLESS=1`): do not stop to ask the owner in text. Ask with the `ask` tool of the MCP server `swarm-ask` (`question`, `options`, a safe `default`) and act on its answer: it shows as a pop-up and in the Inbox of the Web UI. A question of the Orchestrator takes its default after 30 minutes; a question of a chat (a turn of the owner's message) waits. If the call fails or times out, end your turn: the answer comes in the next message. With no such tool, run `node .claude/skills/ticket-swarm/swarm.mjs ask --key p<parent> --question <text> --option <label>... --default <safe label>` in the background and act on the printed answer. Your permission prompts show in the Inbox too.
- Run `swarm.mjs allow <rule>` only after the owner approves the rule. See `ask` and Decisions in `ticket-swarm`.
- Commit fixes with explicit paths and with every hook running.
