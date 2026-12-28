# Delamain

> Scope: This file applies only when working directly in the `kmhirsi/delamain` repository root. Ignore it if loaded from a nested `.delamain/` submodule or `node_modules/@kmhirsi/delamain/`.

Delamain Web UI for autonomous agent swarms, repo health monitor, GitHub Projects board integration, and engineering skills toolkit.

## Layout

- `bin/cli.mjs`, `bin/init.mjs`: CLI entry point (`delamain demo`, `health`, `webui`, `swarm`, `board`, `check`, `init`)
- `skills/`: Engineering skills and `ticket-swarm` (`skills/ticket-swarm/`: `swarm.mjs` and `webui.mjs` entrypoints; `runner/`, `webui/`, `mcp/`, `health/`, `providers/`, `fixtures/`, `journeys/`; see `docs/MAP.md`)
- `agents/`: Swarm agent definitions (`swarm-coder`, `swarm-tester`, `swarm-reviewer`, `swarm-ui-reviewer`, `swarm-design-reviewer`, `swarm-merger`, `swarm-optimizer`, `swarm-demonstrator`)
- `docs/`: Specifications (`docs/SPEC.md`, `docs/PIPELINE.md`) and per-repo agent configuration (`docs/agents/`)

## Commands

- `npm test`: Run the `node --test` suite across `bin/**/*.test.mjs` and `skills/**/*.test.mjs`
- `npm run test:unit -- [files...]`: Run the unit tests, plus the test files given
- `npm run check`: Run formatting and lint gates (`docs/agents/coding-standards.md`)
- `npm run health`: Run Delamain repo readiness checks
- `npm run webui`: Launch the Delamain Web UI

A test file that runs the whole runner or app, or takes over 60 s, is end-to-end and is named `*.e2e.test.mjs`; every other test is a unit test (`docs/agents/coding-standards.md`).

## Agent skills

### Issue tracker

GitHub Issues in `kmhirsi/delamain` (`gh` CLI). See `docs/agents/issue-tracker.md`.

### Triage labels

Default five-role triage vocabulary (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout (`GLOSSARY.md` and `docs/adr/` at repo root, created lazily). See `docs/agents/domain.md`.

### Project board

GitHub Projects board 5 (`Delamain`). Read and write it with `delamain board` (`update-gh-board`); swarms run through `delamain swarm` (`ticket-swarm`). Config: `docs/agents/board.json`. In this repo `delamain` is `node bin/cli.mjs`: run `npm link` once to have the command.
