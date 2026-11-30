# Delamain

Autonomous agent swarm HUD, repo health monitor, GitHub Projects board integration, and Claude engineering skills. Works on any GitHub repository via `npx`.

## Setup with an AI Agent

Copy this prompt into Claude Code (or your coding agent) inside any repository:

```text
Set up Delamain (github:kodawari-gh/delamain) in this repository as our agentic workflow, health monitor, and swarm HUD:

1. Check prerequisites on this machine (this repo does not need to be a Node.js project):
   - Node.js >= 22 (`node --version`)
   - Git (`git --version`)
   - GitHub CLI (`gh auth status`) with the `project` scope (if missing: `gh auth login` and `gh auth refresh -s project`)
   - Claude Code CLI (`claude --version`, `claude auth status`) for swarms, Plan, Retro, and Orchestrator Chat (if missing: `npm install -g @anthropic-ai/claude-code` and `claude auth login`)
   - Optional: `ccc` (`cocoindex-code` MCP search)
   If any required prerequisite or auth scope is missing, stop and give me the exact command to install or sign in before continuing.

2. Run `npx github:kodawari-gh/delamain init` in the repo root (use `--force` to update existing skills/agents).
3. Run `npx github:kodawari-gh/delamain health` and review every FAIL or WARN.
4. Follow `.claude/skills/setup-khalil-skills/SKILL.md` to scaffold `docs/agents/*`, `docs/agents/board.json` (via `npx github:kodawari-gh/delamain board init <owner> <project-number> <owner/repo>`), `.mcp.json` (if using `ccc`), and the `## Agent skills` section in `CLAUDE.md` (or `AGENTS.md`).
5. If `package.json` exists, offer to add `"health": "npx github:kodawari-gh/delamain health"` and `"hud": "npx github:kodawari-gh/delamain hud"` to `scripts`.
6. Re-run `npx github:kodawari-gh/delamain health` until blocking checks pass, then launch `npx github:kodawari-gh/delamain hud` to verify.
```

## Requirements

- **Machine**: Node.js >= 22, Git, `gh` CLI (with `project` scope), `claude` CLI (for swarms, Plan, Retro, Chat).
- **Optional**: `ccc` (`cocoindex-code` MCP), `playwright-core` + Chrome (only for `hud --shot`).
- **Target repo**: Any language or stack (no `package.json` required).

## Commands

```bash
npx github:kodawari-gh/delamain health [--json] [--only <id|group>] [--strict]
npx github:kodawari-gh/delamain hud [--port 4471] [--no-open]
npx github:kodawari-gh/delamain init [--global] [--link] [--force]
npx github:kodawari-gh/delamain swarm <args...>
npx github:kodawari-gh/delamain board <args...>
npx github:kodawari-gh/delamain check [args...]
```

## Docs

- [HUD Spec](docs/SPEC.md) — Views (`map`, `feature`, `inbox`, `plan`, `agents`, `insights`, `health`), components, and keyboard shortcuts
- [Editable Pipeline](docs/PIPELINE.md) — Customizing `docs/agents/pipeline.json`
- [Skill Reference](skills/ticket-swarm/SKILL.md) — Swarm loop, ladder, pause/resume, optimizer, and health checks
