Set up **Delamain** (`github:kodawari-gh/delamain`) in this repository as our agentic workflow, health monitor, and swarm HUD:

1. **Check prerequisites on this machine** *(the target repo does not need to be a Node.js project)*:
   - **Node.js >= 22** (`node --version`) — required to run `npx`
   - **Git** (`git --version`)
   - **GitHub CLI** (`gh auth status`) — signed in with the `project` scope (if missing: `gh auth login` and `gh auth refresh -s project`)
   - **Claude Code CLI** (`claude --version`, `claude auth status`) — required for swarms, Plan, Retro, and Orchestrator Chat (if missing: `npm install -g @anthropic-ai/claude-code` and `claude auth login`)
   - **Optional**: `ccc` (`cocoindex-code` MCP search)

   If any required prerequisite or auth scope is missing, stop and give the user the exact command to install or sign in before continuing.

2. **Install skills & agents**: Run `npx github:kodawari-gh/delamain init` in the repo root (use `--force` if updating existing skills/agents).
3. **Inspect repo readiness**: Run `npx github:kodawari-gh/delamain health` and review every `FAIL` or `WARN`.
4. **Configure the repo**: Follow `.claude/skills/setup-khalil-skills/SKILL.md` to scaffold:
   - `docs/agents/issue-tracker.md`, `docs/agents/domain.md`, and `docs/agents/triage-labels.md`
   - `docs/agents/board.json` via `npx github:kodawari-gh/delamain board init <owner> <project-number> <owner/repo>` (and configure `swarm.checks`, `swarm.install`, `swarm.allow`, and `swarm.slots`)
   - `.mcp.json` (for `cocoindex-code`, if using `ccc`)
   - An `## Agent skills` section in `CLAUDE.md` (or `AGENTS.md` if that is what the repo uses)
5. **Convenience scripts** *(if `package.json` exists)*: Offer to add `"health": "npx github:kodawari-gh/delamain health"` and `"hud": "npx github:kodawari-gh/delamain hud"` to `scripts`.
6. **Verify**: Re-run `npx github:kodawari-gh/delamain health` until blocking checks pass, then launch `npx github:kodawari-gh/delamain hud` to confirm the dashboard loads.
