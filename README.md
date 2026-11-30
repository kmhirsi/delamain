# Delamain

Autonomous agent swarm HUD, repo health monitor, GitHub Projects board integration, and Claude engineering skills.

## Quick start

Run directly in any GitHub repository (no install required):

```bash
npx github:kodawari-gh/delamain health
npx github:kodawari-gh/delamain hud
```

Or link locally during development:

```bash
npm link
delamain health
delamain hud
```

## Commands

- `delamain hud [args...]` — Launch the Swarm HUD (`map`, `feature`, `inbox`, `plan`, `agents`, `insights`, `health`)
- `delamain health [--json] [--only <id|group>]` — Check repo readiness for autonomous agents
- `delamain swarm <args...>` — Run and manage ticket swarms (`run`, `ticket`, `status`, `pause`, `resume`, `gc`, `pipeline`)
- `delamain board <args...>` — Manage the GitHub Projects board (`show`, `status`, `planned`, `init`, `sync`)
- `delamain check [args...]` — Run repo coding-standards gates (`check.mjs`)
- `delamain init [--skills-only] [--force]` — Install `.claude/skills` and `.claude/agents` into the current repo
