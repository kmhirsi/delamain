Set up **Delamain** (`github:kodawari-gh/delamain`) in this repository as our agentic workflow, health monitor, and swarm HUD:

1. **Install skills & agents**: Run `npx github:kodawari-gh/delamain init` in the repo root (use `--force` if updating existing skills/agents). Verify `git`, `gh` (with `project` scope), `claude`, and optionally `ccc` (`cocoindex-code`) are available.
2. **Inspect repo readiness**: Run `npx github:kodawari-gh/delamain health` and review every `FAIL` or `WARN`.
3. **Configure the repo**: Follow `.claude/skills/setup-khalil-skills/SKILL.md` to scaffold:
   - `docs/agents/issue-tracker.md`, `docs/agents/domain.md`, and `docs/agents/triage-labels.md`
   - `docs/agents/board.json` via `npx github:kodawari-gh/delamain board init <owner> <project-number> <owner/repo>` (and configure `swarm.checks`, `swarm.install`, `swarm.allow`, and `swarm.slots`)
   - `.mcp.json` (for `cocoindex-code`, if using `ccc`)
   - An `## Agent skills` section in `CLAUDE.md` (or `AGENTS.md` if that is what the repo uses)
4. **Convenience scripts** *(if `package.json` exists)*: Offer to add `"health": "npx github:kodawari-gh/delamain health"` and `"hud": "npx github:kodawari-gh/delamain hud"` to `scripts`.
5. **Verify**: Re-run `npx github:kodawari-gh/delamain health` until blocking checks pass, then launch `npx github:kodawari-gh/delamain hud` to confirm the dashboard loads.
