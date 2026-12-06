# Delamain Codebase Map

## Entry points (`bin/`)

- `bin/cli.mjs` — Main CLI (`health`, `webui`, `swarm`, `board`, `check`, `init`).
- `bin/init.mjs` — Links or copies `skills/` and `agents/` into `.claude/`.
- `bin/test-unit.mjs` — `npm run test:unit`: every test file that is not end-to-end (`*.e2e.test.mjs`), plus the files given.

## Swarm & Web UI (`skills/ticket-swarm/`)

Domain layout and dependency rules are defined in [ADR-0002](adr/0002-ticket-swarm-domain-layout.md).

- **Root entrypoints**: `SKILL.md`, `swarm.mjs` (thin CLI over `runner/`), `webui.mjs`.
- **Runner** (`runner/`): `start.mjs`, `loop.mjs`, `ticket.mjs`, `gates.mjs`, `ladder.mjs`, `merge.mjs`, `land.mjs`, `landing.mjs`, `pipeline*.mjs`, `pipeline.schema.json`, `optimizer*.mjs`, `worktrees.mjs`; `files.mjs`, `runlog.mjs`, `gitparse.mjs`, `loop-while.mjs` are shared with `webui/`.
- **Web UI server & model** (`webui/`): `webui-server.mjs`, `webui-routes.mjs`, `webui-docs.mjs` (the context docs), `webui-model.mjs`, `webui-features.mjs`, `webui-catchup.mjs` (the catch-up row of a parent), `webui-inbox.mjs`, `webui-insights.mjs`, `webui-plan*.mjs`, `webui-quality.mjs` (the code quality history for the page).
- **Plan session and draft** (`webui/`): `webui-plan.mjs` (sessions, answers, change, fix, edit and publish), `webui-plan-turn.mjs` (one Claude turn and the merged draft), `webui-plan-edit.mjs` (direct edits, drops and undo), `webui-plan-fields.mjs` (field checks), `webui-plan-routes.mjs` (plan routes and `POST /ticket/warnings`), `webui-draft.mjs` (publishing a draft and the quick ticket), `webui-draft-routes.mjs` (`POST /plan/publish`, `POST /ticket/quick`), `webui-draft-hints.mjs` (the warnings and the estimate of a ticket).
- **New agent** (`webui/`): `webui-agent-new.mjs` (`newAgent` for `POST /agents/new`), its templates in `agent-templates/` (`worker.md`, `reviewer.md`), the form in `v2/agent-new.mjs`.
- **Ticket edit and fix** (`webui/`): `webui-ticket.mjs` (`editTicket` for `POST /ticket/edit`, `fixTicket` for `POST /ticket/fix`).
- **Web UI v2 UI** (`webui/v2/`): `index.html`, `shell.mjs`, `views/*.mjs`, `docs.mjs` (docs reader), `health-quality.mjs` (the Code quality tab), `markdown.mjs` (sanitising renderer), `ticket-markdown.mjs` (ticket text renderer for the Plan view), `*.css`.
- **Plan and ticket UI** (`webui/v2/`): `plan-session.mjs`, `plan-tree.mjs`, `plan-draft.mjs`, `plan-ticket.mjs`, `plan-edit.mjs`, `plan-index.mjs` (the list of sessions), `views/plan.mjs` (the Plan view), `ticket-tabs.mjs` (the Brief tab edit), `ticket-fix.mjs` (the Fix of a ticket).
- **Orchestrator feed**: `webui/webui-orch-feed.mjs` (the session records, `GET /orch/feed`), `webui/v2/orch-feed.mjs` (the pure feed model), `webui/v2/orch-tab.mjs` (the "Orchestrator #n" tab of the inspector).
- **Routes**: `/plan/edit` (`POST`, saves an edit or a drop, keep or discard of a draft ticket), `/plan/change` (`POST`, a change request as one session turn), `/plan/fix` (`POST`, a fix turn for the warnings of a ticket or of all tickets), `/ticket/edit` and `/ticket/fix` (`POST`, the Brief tab of a Todo ticket), `/ticket/warnings` (`POST`, the live warnings of the quick ticket form).
- **Health checks** (`health/`): `index.mjs`, `context.mjs`, `search.mjs`, `search-reachable.mjs`, `model-check.mjs` (on-request run per ladder tier), `review.mjs` (context doc review), `standards.mjs`, `cheating.mjs` (gate cover, lint strictness, suppressions, standards doc), `suppressions.mjs` (the scanner: lint, type, test-skip, coverage and script bypasses in the tracked files), `probe.mjs` (the cheap read-only agent run and its verdict cache, used by the search probe and Review), `tracker.mjs`, `runtime.mjs`, `pipeline.mjs`, `quality.mjs` (the A-F maintainability grade on `oxc-parser` and `jscpd`), `quality-history.mjs` (one record per main HEAD in `.claude/swarm/quality.jsonl`: churn, hotspots, `node --test` line coverage).
- **MCP servers** (`mcp/`): `ask-mcp.mjs`, `plan-mcp.mjs`.
- **Providers** (`providers/`): `index.mjs`, `claude.mjs`, `antigravity-plan.mjs` (the read-only Plan session on `agy`; registers the plan MCP server in `.agents/mcp_config.json`), `antigravity.mjs` (`agy`: role definitions generated into the worktree's `.agents/agents/`, never committed).
- **Test data and third-party code**: `fixtures/` (with `*-harness.mjs`: the fakes and repos one end-to-end suite shares across its split files), `vendor/`.

Domain boundaries:

- `webui/` may import from `runner/`, `providers/`, `health/`, `mcp/`.
- `runner/` never imports from `webui/`.
- Tests are co-located in each domain folder as `*.test.mjs`; `node --test "bin/**/*.test.mjs" "skills/**/*.test.mjs"` finds them.

## Board & Standards

- `skills/update-gh-board/` — `board.mjs` and `api.mjs` for GitHub Projects v2 state.
- `skills/setup-coding-standards/` — `check.mjs`, `SKILL.md`, `TOOLS.md`.
- `skills/setup-khalil-skills/` — Per-repo scaffolding templates for `docs/agents/*`.

## Agents & Docs

- `agents/` — Prompt definitions for `swarm-coder`, `swarm-tester`, `swarm-reviewer`, `swarm-ui-reviewer` (Opus, screenshots, `blocked` when it cannot review), `swarm-merger`, `swarm-optimizer`.
- `docs/SPEC.md` — Web UI v2 specification.
- `docs/PIPELINE.md` — Editable `docs/agents/pipeline.json` format.
- `docs/agents/` — Per-repo configuration (`board.json`, `issue-tracker.md`, `triage-labels.md`, `domain.md`, `coding-standards.md`).
