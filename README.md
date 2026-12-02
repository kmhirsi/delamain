# Delamain

Autonomous agent swarm HUD, repo health monitor, GitHub Projects board integration, and Claude engineering skills. Add as a `.delamain/` git submodule (recommended) or run directly via `npx`.

## Views

| Map (all features)            | Health (repo readiness)             |
| ----------------------------- | ----------------------------------- |
| ![Map](docs/mocks/01-map.png) | ![Health](docs/mocks/08-health.png) |

| Feature graph & inspector             | Inbox (permissions, questions, stops) |
| ------------------------------------- | ------------------------------------- |
| ![Feature](docs/mocks/02-feature.png) | ![Inbox](docs/mocks/04-inbox.png)     |

| Plan (grill → spec → tickets)   | Insights (cost, pass rate, retro)       |
| ------------------------------- | --------------------------------------- |
| ![Plan](docs/mocks/05-plan.png) | ![Insights](docs/mocks/07-insights.png) |

## Setup with an AI Agent

Copy this prompt into Claude Code (or your coding agent) inside any repository:

```text
Set up Delamain (https://github.com/kodawari-gh/delamain.git) in this repository as a git submodule at `.delamain`:

1. Check prerequisites on this machine (this repo does not need to be a Node.js project):
   - Node.js >= 22 (`node --version`)
   - Git (`git --version`)
   - GitHub CLI (`gh auth status`) with the `project` scope (if missing: `gh auth login` and `gh auth refresh -s project`)
   - Claude Code CLI (`claude --version`, `claude auth status`) for swarms, Plan, Retro, and Orchestrator Chat (if missing: `npm install -g @anthropic-ai/claude-code` and `claude auth login`)
   - Optional: `ccc` (`cocoindex-code` MCP search)
   If any required prerequisite or auth scope is missing, stop and give me the exact command to install or sign in before continuing.

2. Add the submodule and link `.claude/skills` and `.claude/agents`:
   - `git submodule add https://github.com/kodawari-gh/delamain.git .delamain`
   - `node .delamain/bin/cli.mjs init --link --force`
3. Run `node .delamain/bin/cli.mjs health` and review every FAIL or WARN.
4. Follow `.claude/skills/setup-khalil-skills/SKILL.md` to scaffold `docs/agents/*`, `docs/agents/board.json` (via `node .delamain/bin/cli.mjs board init <owner> <project-number> <owner/repo>`), `.mcp.json` (if using `ccc`), and the `## Agent skills` section in `CLAUDE.md` (or `AGENTS.md`).
5. If `package.json` exists, offer to add `"health": "node .delamain/bin/cli.mjs health"` and `"hud": "node .delamain/bin/cli.mjs hud"` to `scripts`.
6. Re-run `node .delamain/bin/cli.mjs health` until blocking checks pass, then launch `node .delamain/bin/cli.mjs hud` to verify.
```

## Requirements

- **Machine**: Node.js >= 22, Git, `gh` CLI (with `project` scope), `claude` CLI (for swarms, Plan, Retro, Chat).
- **Optional**: `ccc` (`cocoindex-code` MCP), `playwright-core` + Chrome (only for `hud --shot`).
- **Target repo**: Any language or stack (no `package.json` required).

## Commands

With `.delamain/` submodule:

```bash
git submodule update --remote .delamain         # update Delamain
node .delamain/bin/cli.mjs health [--json] [--only <id|group>] [--strict]
node .delamain/bin/cli.mjs hud [--port 4471] [--no-open]
node .delamain/bin/cli.mjs init --link [--force]
node .delamain/bin/cli.mjs swarm <args...>
node .delamain/bin/cli.mjs board <args...>
node .delamain/bin/cli.mjs check [args...]
```

Or one-off via `npx` (no submodule):

```bash
npx github:kodawari-gh/delamain health
npx github:kodawari-gh/delamain hud
```

## Docs

- [HUD Spec](docs/SPEC.md) — Views (`map`, `feature`, `inbox`, `plan`, `agents`, `insights`, `health`), components, and keyboard shortcuts
- [Editable Pipeline](docs/PIPELINE.md) — Customizing `docs/agents/pipeline.json`
- [Skill Reference](skills/ticket-swarm/SKILL.md) — Swarm loop, ladder, pause/resume, optimizer, and health checks
