<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/delamain-lockup-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="docs/brand/delamain-lockup-light.svg" />
    <img alt="Delamain" src="docs/brand/delamain-lockup-light.svg" height="44" />
  </picture>
</h1>

Delamain Web UI for autonomous agent swarms, repo health monitor, GitHub Projects board integration, and Claude engineering skills. Run directly via `npx` or install as a dev dependency — works in any repository (Node.js or not).

## Key features

Each reel is a journey of the Web UI on the demo repo, recorded by `skills/ticket-swarm/journeys` and turned into a reel by `journeys/readme-reels.mjs`.

**From an idea to a merged feature.** Write an idea, answer the agent's questions, and hand the tickets to the swarm.

![From an idea to a merged feature](docs/reels/idea-to-merge.webp)

**Steer a run.** Pause or drain, change the slots, talk to the orchestrator, and pick the Provider while the agents work.

![Steer a run](docs/reels/steer.webp)

| Start from Home                                                                    | Repo health for agents                                                    |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| ![Start from Home](docs/reels/home.webp)                                           | ![Check whether the repo is ready](docs/reels/health.webp)                |
| What the repo is, where it runs, a question for the agent, and a look at each view | A blocking check fails: see it on the Map, read it in Health, fix it      |
| **Insights**                                                                       | **Codebase map**                                                          |
| ![Read what the runs cost](docs/reels/insights.webp)                               | ![Read the codebase as a map](docs/reels/codebase.webp)                   |
| Spend and results: tiles, charts, the table view and the retro                     | The repo as its parts: structure, user stories, code quality and security |
| **The UI rules**                                                                   |                                                                           |
| ![Read the rules of the interface](docs/reels/ui.webp)                             |                                                                           |
| The brand, colours, type, every component and the words, checked by a UI census    |                                                                           |

## Install & Update

Run the one-command bootstrap in any repository (no `package.json` required):

```bash
npx github:kmhirsi/delamain setup
```

Or install as a dev dependency in a Node.js repository:

```bash
npm i -D delamain            # or: npm i -D github:kmhirsi/delamain
npx delamain setup
```

`delamain setup` installs `.claude/skills` and `.claude/agents`, ensures canonical triage labels, creates or links the GitHub Projects board (auto-configuring `Status` options, custom fields, and `docs/agents/board.json`), scaffolds `docs/agents/*`, `CLAUDE.md`, `docs/MAP.md`, and `GLOSSARY.md`, sets up `.mcp.json` when `ccc` is available, and runs the readiness health check.

`--target antigravity` (or `all`, for both) gives Antigravity (`agy`) the skills in `.agents/skills/`, the rules in `AGENTS.md` (`agy` does not read `CLAUDE.md`) and the `.mcp.json` servers in `.agents/mcp_config.json`. Git ignores these generated files, and a rerun keeps your edits to `AGENTS.md` and the MCP config.

**Updating:**

```bash
# With npx (any repo)
npx github:kmhirsi/delamain init --force

# With devDependencies (Node.js repo)
npm update delamain && npx delamain init --force
```

## Setup with an AI Agent

Copy this prompt into Claude Code (or your coding agent) inside any repository:

```text
Set up Delamain (https://github.com/kmhirsi/delamain) in this repository:

1. Check prerequisites on this machine (this repo does not need to be a Node.js project):
   - Node.js >= 22 (`node --version`)
   - Git (`git --version`)
   - GitHub CLI (`gh auth status`) with the `project` scope (if missing: `gh auth login` and `gh auth refresh -s project`)
   - Claude Code CLI (`claude --version`, `claude auth status`) for swarms, Plan, Retro, and Orchestrator Chat (if missing: `npm install -g @anthropic-ai/claude-code` and `claude auth login`)
   - Optional: `ccc` (`cocoindex-code` MCP search)
   If any required prerequisite or auth scope is missing, stop and give me the exact command to install or sign in before continuing.

2. Run the one-command bootstrap:
   - Any repo: `npx github:kmhirsi/delamain setup`
   - Or in a Node.js repo (installs in `devDependencies`): `npm i -D delamain && npx delamain setup` (or `npm i -D github:kmhirsi/delamain && npx delamain setup`)
   Pass `--project <number>` to link an existing GitHub Project board, `--skip-board` for non-GitHub trackers, or `--no-search` to skip `ccc`.

3. Review any remaining FAIL or WARN items from the health check output. Only if this repo uses a non-GitHub tracker or needs custom overrides, follow `.claude/skills/setup-khalil-skills/SKILL.md`.
4. If `package.json` exists, offer to add `"health": "delamain health"` and `"webui": "delamain webui"` to `scripts`.
5. Re-run `npx delamain health` (or `npx github:kmhirsi/delamain health`) until blocking checks pass, then launch `npx delamain webui` (or `npx github:kmhirsi/delamain webui`) to verify.
```

## Requirements

- **Machine**: Node.js >= 22, Git, `gh` CLI (with `project` scope), `claude` CLI (for swarms, Plan, Retro, Chat).
- **Optional**: `ccc` (`cocoindex-code` MCP), `playwright-core` + Chrome (only for `webui --shot`).
- **Target repo**: Any language or stack (no `package.json` required).

## Commands

With `delamain` installed in `devDependencies` (or replace `npx delamain` with `npx github:kmhirsi/delamain` in any repo):

```bash
npx delamain setup [--target claude|antigravity|all] [--project <number>] [--skip-board] [--no-search] [--link]
npx delamain health [--json] [--only <id|group>] [--strict]
npx delamain webui [--port 4471] [--no-open]
npx delamain init [--target claude|antigravity|all] [--link] [--force] [--global]
npx delamain swarm <args...>
npx delamain board <args...>
npx delamain check [args...]
```

## Docs

- [Web UI Spec](docs/SPEC.md) — Views (`map`, `feature`, `inbox`, `plan`, `agents`, `insights`, `health`), components, and keyboard shortcuts
- [Editable Pipeline](docs/PIPELINE.md) — Customizing `docs/agents/pipeline.json`
- [Skill Reference](skills/ticket-swarm/SKILL.md) — Swarm loop, ladder, pause/resume, optimizer, and health checks
