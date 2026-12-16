---
name: update-gh-board
description: Read and update the repo's GitHub Projects board with board.mjs: status, planned model, rounds, cost, and which tickets are unblocked. Use whenever a ticket is created or changes stage, when choosing a ticket's model, or when deciding what is ready to start.
---

# Update the project board

Use `board.mjs` (this folder) for every board read and write. It reads `docs/agents/board.json`, verifies each write by re-reading it, and takes order only from GitHub's blocked-by links.

```text
B=.claude/skills/update-gh-board/board.mjs
node $B show <n>                  # status, planned, rounds, cost, open blockers, children
node $B json <parent>             # parent and children as one JSON document (read only)
node $B status <n> <Status>       # Backlog | Ready | In progress | In review | Done
node $B planned <n> <Model>       # Tier 1 | Tier 2 | Tier 3 | Human | Parent
node $B migrate-tiers [--apply]   # rename old options Haiku/Sonnet/Opus to Tier 1/2/3; dry run by default
node $B rounds <n> <k> / cost <n> <usd>
node $B done <n> [rounds] [msg]   # close with msg, set Rounds and Done
node $B sync <parent> [--dry]     # children: closed->Done, held->Backlog, unblocked->Ready, blocked->Backlog
node $B archive [--dry] [--before <days>]  # finished items to docs/agents/board-history.jsonl, off the board
```

The `ticket-swarm` runner makes all writes during a swarm. Use the CLI for tickets you create, plan, or fix by hand.

## Setup (once per repo)

If `docs/agents/board.json` is missing: either create and link a new project in one command with `node $B init --create <owner> <owner/repo> [--title <name>]`, or pick an existing project (`gh project list --owner <owner>`) and run `node $B init <owner> <number> <owner/repo>`. Init creates the `Planned model`, `Rounds`, and `Cost` fields if missing, automatically adds any missing canonical `Status` options (`Backlog`, `Ready`, `In progress`, `In review`, `Done`) while preserving existing custom options, merges auto-detected default `swarm` settings (without overwriting existing `swarm` keys), and writes `docs/agents/board.json`. Adjust the `swarm` block as needed (keys: log, install, shareDeps, testFile, locked, checks, rerun (timing-sensitive checks rerun once alone on failure), allow, slots, permissionMode (workers and the Web UI orchestrator), autoMode (orchestrator in `auto`; never `bypassPermissions`), agentTimeoutMin, checkTimeoutMin (a gate that runs longer is killed and fails; default 20), coAuthor, modelMap, provider, providers (per-Provider `providers.<id>.modelMap` and `providers.<id>.coAuthor` by tier; flat `modelMap` and `coAuthor` apply only to the default Provider, and a per-Provider key wins over the flat one)). Commit the file.

## Planned model

Every ticket gets a planned model when it is created (`to-tickets`): a tier, so the board names no model of any Provider (each Provider maps a tier to its model). `planned` also reads the old names Haiku, Sonnet and Opus, in any case, as Tier 1, 2 and 3, and writes the tier. `migrate-tiers` renames a board's old options in place, so every item keeps its value, and rewrites `board.json`. The swarm starts its ladder there. Choose by what makes the ticket hard:

| Planned | Pick when                                                                                                                                                               |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tier 1  | One module, logic or wiring. A test seam already exists. Each acceptance item is a unit-test assertion.                                                                 |
| Tier 2  | Visual layout judged by a screenshot or pixel values. Work across process, thread or service boundaries. Persistence or wire format changes. A new test seam is needed. |
| Tier 3  | A change to an interface many modules share. The expand step of a wide refactor. A design choice the ticket leaves open. Performance diagnosis.                         |
| Human   | Needs human sign-off, taste, credentials, or a decision only the user can make. Never swarmed.                                                                          |
| Parent  | The issue only groups sub-issues. Never swarmed.                                                                                                                        |

Then read the swarm log (`swarm.log` in `board.json`) and the repo notes in `docs/agents/board.md`, if present. If a similar past ticket needed 3 or more rounds at a tier, plan one tier higher. A ticket is held only when its planned model is Human or Parent; the user's go-ahead covers everything else.

## Status meaning

Backlog: blocked, held, or stopped. Ready: open with every blocker closed. In progress: a swarm round is running. In review: the reviewer is running, or it passed and the squash is pending. Done: squashed and closed, with `Rounds` (reviewer verdicts, the PASS included) and `Cost`.

`sync` also moves the parent: In progress once a child started, In review once every child is Done (its PR waits on the user), Done once the parent is closed.

## Archive

`archive` keeps the board small: a project holds a limited number of items. An item is finished when its issue is closed and its parent is closed (or it is a closed parent whose children are all closed), at least `--before` days ago (default 14). Each one gets a JSON line in `docs/agents/board-history.jsonl` (number, title, parent, planned, status, rounds, cost, closedAt, and the squash commit its closing comment names), then leaves the project; the issue stays closed. An item the file holds is not written twice, and one whose delete failed stays for the next run. `--dry` lists the items and changes nothing. Commit the history file. The Web UI counts its lines beside the live board, and Health's `board-size` check names the count to archive.

Other sessions share the board. Leave tickets another session has In progress alone.
