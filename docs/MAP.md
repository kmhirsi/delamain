# Delamain Codebase Map

## Entry points (`bin/`)

- `bin/cli.mjs` — Main CLI (`health`, `hud`, `swarm`, `board`, `check`, `init`).
- `bin/init.mjs` — Links or copies `skills/` and `agents/` into `.claude/`.

## Swarm & HUD (`skills/ticket-swarm/`)

- **Runner**: `swarm.mjs`, `start.mjs`, `loop.mjs`, `gates.mjs`, `ladder.mjs`, `merge.mjs`, `land.mjs`, `optimizer*.mjs`, `worktrees.mjs`.
- **HUD server & model**: `hud.mjs`, `hud-server.mjs`, `hud-routes.mjs`, `hud-model.mjs`, `hud-features.mjs`, `hud-inbox.mjs`, `hud-insights.mjs`, `hud-plan*.mjs`.
- **HUD v2 UI**: `skills/ticket-swarm/v2/` (`index.html`, `shell.mjs`, `views/*.mjs`, `*.css`).
- **Health checks**: `skills/ticket-swarm/health/` (`index.mjs`, `context.mjs`, `search.mjs`, `standards.mjs`, `tracker.mjs`, `runtime.mjs`, `git.mjs`, `pipeline.mjs`).

## Board & Standards

- `skills/update-gh-board/` — `board.mjs` and `api.mjs` for GitHub Projects v2 state.
- `skills/setup-coding-standards/` — `check.mjs`, `SKILL.md`, `TOOLS.md`.
- `skills/setup-khalil-skills/` — Per-repo scaffolding templates for `docs/agents/*`.

## Agents & Docs

- `agents/` — Prompt definitions for `swarm-coder`, `swarm-tester`, `swarm-reviewer`, `swarm-merger`, `swarm-optimizer`.
- `docs/SPEC.md` — HUD v2 specification.
- `docs/PIPELINE.md` — Editable `docs/agents/pipeline.json` format.
- `docs/agents/` — Per-repo configuration (`board.json`, `issue-tracker.md`, `triage-labels.md`, `domain.md`, `coding-standards.md`).
