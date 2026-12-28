# Group ticket-swarm files by domain under `skills/ticket-swarm/`

`skills/ticket-swarm/` today holds the runner, the Web UI server and model, the v2 UI, and the health checks in one flat folder with a mix of prefixes (`webui-*.mjs`, `optimizer*.mjs`, `health/`). We chose a domain-grouped layout so each refactor ticket moves files into the same boundaries and the import graph points one way. Domain folders sit under `skills/ticket-swarm/`, and only three entrypoints stay at the root.

## Target layout

- `runner/` — the swarm runner: loop, start, gates, ladder, merge, land, optimizer, worktrees.
- `webui/` — the Web UI server, routes, model, features, inbox, insights, plan, and the v2 UI (`v2/`).
- `mcp/` — MCP server and tool code used by the swarm and the Web UI.
- `health/` — repo readiness checks (`index.mjs`, `context.mjs`, `search.mjs`, `standards.mjs`, `tracker.mjs`, `runtime.mjs`, `git.mjs`, `pipeline.mjs`).
- `providers/` — adapters to external services (tracker, model, and board providers).
- `attacks/`: runs an attack on a guard of the threat model, on a copy of the project, and checks that it counts. It may import from `runner/`, `providers/` and `health/`; `webui/` and `mcp/` import from it.
- `fixtures/` — test and demo fixture data. Not shipped code.
- `vendor/` — third-party code copied in verbatim. Not edited in place. (Now empty: its one tenant, the orb engine, moved to `docs/vendor/` when the app got its own.)

Thin root entrypoints stay at `skills/ticket-swarm/`:

- `SKILL.md` — the skill definition.
- `swarm.mjs` — the CLI entry for `delamain swarm`. It only parses arguments and calls into `runner/`.
- `webui.mjs` — the CLI entry for `delamain webui`. It only starts the server from `webui/`.

No other `.mjs` source file lives at the root after the refactor. Root files contain no logic beyond wiring.

## Dependency direction

Imports flow one way, from `webui/` down toward shared code:

- `webui/` may import from `runner/`, `providers/`, `health/`, and `mcp/`.
- `runner/` must never import from `webui/`. Code that both need moves down into a shared folder, never up into `webui/`.
- Root entrypoints (`swarm.mjs`, `webui.mjs`) import from domain folders. No domain folder imports from a root entrypoint.
- `vendor/` is imported as-is and never edited in place.

Each refactor ticket checks these rules against the import graph before it merges.

## Test co-location

Tests sit next to the code they cover, inside the same domain folder, named `<module>.test.mjs`. Example: `runner/loop.test.mjs` tests `runner/loop/loop.mjs`. No top-level `test/` folder is added for ticket-swarm.

The existing test command already discovers these files without change:

```
node --test "bin/**/*.test.mjs" "skills/**/*.test.mjs"
```

Because the pattern is recursive over `skills/**`, a test in any domain folder is picked up automatically. Moving a file must move its test with it.

## Consequences

- Each refactor ticket moves one domain at a time and follows this table. A move that breaks a rule above is a blocker, not a judgment call.
- Entrypoint paths `skills/ticket-swarm/swarm.mjs` and `skills/ticket-swarm/webui.mjs` do not change, so `bin/cli.mjs` and the `SKILL.md` instructions keep working.
- `docs/MAP.md` lists the domains and points here. Update it when the layout changes.
