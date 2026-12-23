# The uses between parts go one way, from the front to the back

ADR-0002 says only that `runner/` never imports from `webui/`. The architecture record of the Codebase view (ADR-0007) still finds three rings between the parts of `docs/MAP.md`. We extend ADR-0002: for each pair of parts in a ring, one part is under the other. The upper part may import the lower one. The lower part never imports the upper one, and never imports a file that is not on the map. Code that both need goes to the lower part, or to a part under both.

## Order of the parts

From the top down. A part may import only the parts below it:

1. Command line
2. Web UI pages
3. Web UI server
4. Health checks
5. MCP servers
6. Runner
7. Providers, Agent streams, Board

Pairs with no import today keep that order too. For example, Health checks take nothing from the Web UI server, and the Runner takes nothing from the MCP servers.

## Tests are exempt

A rule is for what the product runs. A test, a fixture and what the tests share may import any part, for a test often has to reach inside another part to set it up or to look at it. So `health.architecture.rules` is not held against the files of the tests (`isDevFile`), and no rule has to name them.

## Direction of each pair

- **Web UI pages over Web UI server.** A page may import server modules that need no `node:` module, served to the browser by the static route. `webui-ready.mjs` is served this way today. The server never imports a file under `webui/v2/`.
- **Health checks over Runner.** Health checks import the Runner's process helper, run files, pipeline, deps, lock and clean-up. The Runner never imports `health/`. This is already true. The ring comes only from files missing from the map.
- **MCP servers over Runner.** An MCP server may import the Runner's ask store and run files. The Runner reaches an MCP server only as a command, through the Providers and `agent-streams/ask-server.mjs`. It never imports `mcp/`.
- **Web UI server over MCP servers.** The server may import the names of an MCP server (`SERVER`, `TOOL`, `PLAN_TOOL`). An MCP server never imports `webui/`, including `webui/v2/`.
- **Web UI pages over Runner.** Pages may import Runner modules that need no `node:` module. `runner/ladder.mjs` and `runner/pipeline-shape.mjs` are imported this way today.

## Home of the shared code

| Module                                                | Used by                                          | Home                                                                                                                                                                                                               |
| ----------------------------------------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Process helper `runner/proc.mjs`                      | Runner, Health checks, Web UI server             | Stays in the Runner, area "Run files and processes". It is under every part that uses it.                                                                                                                          |
| Ask store (the `ask/` files)                          | Runner, MCP servers, Web UI server               | `runner/decisions.mjs`, area "Pause, peers and decisions". `createRequest`, `waitForAnswer` and `interactiveSession` move there from `runner/ask.mjs`, and `takenFile` and `deliveredFile` from `mcp/ask-mcp.mjs`. |
| `webui/v2/fix.mjs`                                    | Web UI server (`webui-actions.mjs`), Health view | Moves to the Web UI server as `webui/webui-fix.mjs`. It joins `webui-ready.mjs` in the static route.                                                                                                               |
| `webui/webui-ready.mjs`                               | Web UI pages, Web UI server                      | Stays in the Web UI server, area "Server and actions". Pages import it, which is the allowed direction.                                                                                                            |
| `runner/gate-progress.mjs`                            | Runner (`lock.mjs`, `gates.mjs`)                 | Stays in place, mapped into the Runner, area "Merge, gates and landing". The Web UI reads its file through `webui/webui-gate-progress.mjs` and never imports it.                                                   |
| `webui/v2/rubric.mjs`                                 | Web UI pages, Web UI server, MCP servers         | Moves to the Runner as `runner/rubric.mjs`, area "Ladder". It is served to the page like `runner/ladder.mjs`.                                                                                                      |
| `webui/v2/stages.mjs`, `landing.mjs`, `orch-feed.mjs` | Web UI pages, Web UI server                      | Move to the Web UI server as `webui/webui-stages.mjs`, `webui/webui-landing.mjs` and `webui/webui-orch-feed-text.mjs`, served by the static route.                                                                 |

A module that moves into the Web UI server for the page to load imports no `node:` module, and imports only other modules that the static route serves.

## The rings and the imports that break them

Each ring is broken by one ticket. A ring is broken when every import listed for it below is gone or has become a use of a part that is lower.

### Ring 1: Web UI pages ↔ Web UI server

Pages to server (allowed, stays): `webui/v2/shell.mjs`, `webui/v2/pending.mjs`, `webui/v2/views/map.mjs` and `webui/v2/views/feature.mjs` import `webui/webui-ready.mjs`.

Server to pages (wrong, each one goes):

- `webui/webui-actions.mjs` imports `webui/v2/fix.mjs`. Fix: move `fix.mjs` to `webui/webui-fix.mjs`.
- `webui/webui-agents.mjs` imports `webui/v2/stages.mjs`. Fix: move it to `webui/webui-stages.mjs`.
- `webui/webui-inbox.mjs` imports `webui/v2/landing.mjs`. Fix: move it to `webui/webui-landing.mjs`.
- `webui/webui-plan.mjs` and `webui/webui-plan-fields.mjs` import `webui/v2/rubric.mjs`. Fix: move it to `runner/rubric.mjs`.
- `webui/webui-orch-feed.mjs` and `webui/webui-orch-model.mjs` import `webui/v2/orch-feed.mjs`. Fix: move its text helpers to `webui/webui-orch-feed-text.mjs`.
- `webui/webui-codebase-layout-page.mjs` imports `webui/v2/codebase-layout.mjs`. It is a standalone command that writes a page, not server code. Fix: map it in the Command line part, as the Web UI benchmark is mapped. No file moves.

### Ring 2: Health checks → Runner → files not on the map → Health checks

- Health checks to Runner (allowed, stays): for example `health/index.mjs`, `health/shared.mjs` and `health/probe.mjs` import `runner/proc.mjs`, and `health/coverage-run.mjs` imports `runner/lock.mjs`.
- Runner to files not on the map: `runner/lock.mjs` and `runner/gates.mjs` import `runner/gate-progress.mjs`, and `runner/gates.mjs` imports `runner/ui-review.mjs`. Fix: map `gate-progress.mjs` and `ui-review.mjs` into the Runner, area "Merge, gates and landing".
- Files not on the map to Health checks: `health/ui-check.mjs` imports `health/shared.mjs`, and `health/pipeline.mjs` imports `health/ui-check.mjs`. Fix: map `ui-check.mjs` into Health checks, area "Runtime, tracker and pipeline".

No file moves. The ring exists only because unmapped files from `runner/` and `health/` count as one part.

### Ring 3: MCP servers → Runner → files not on the map → Web UI pages → Web UI server → MCP servers

- MCP servers to Runner (allowed, stays): `mcp/ask-mcp.mjs` imports `runner/ask.mjs`, `runner/decisions.mjs` and `runner/files.mjs`. Fix: once the ask store moves, `ask-mcp.mjs` imports it from `runner/decisions.mjs` instead of `runner/ask.mjs`, the Run command.
- Runner to files not on the map: `runner/lock.mjs` imports `runner/gate-progress.mjs`. This is fixed by the mapping in ring 2.
- Files not on the map to Web UI pages: `webui/v2/ui-check-shot.mjs`, `webui/v2/ui-check-tab.mjs` and `webui/v2/usage-panel.mjs` import `webui/v2/dom.mjs`. Fix: map them into Web UI pages: `ui-check-shot.mjs` and `ui-check-tab.mjs` into "Ticket inspector", and `usage-panel.mjs` into "Shell". Also map `webui/v2/chat-pending.mjs` into "Ticket inspector" and `webui/v2/health-actions.mjs` into "Health view".
- Web UI pages to Web UI server: this is broken in ring 1.
- Web UI server to MCP servers (allowed, stays): `webui/webui-plan.mjs` and `webui/webui-plan-turn.mjs` import `mcp/plan-mcp.mjs`, and `webui/webui-assist.mjs` imports `mcp/agent-mcp.mjs`. `webui/webui-orch-answers.mjs` imports `mcp/ask-mcp.mjs`. Fix: it takes `takenFile` and `deliveredFile` from `runner/decisions.mjs` instead.
- MCP servers to Web UI pages (wrong, outward): `mcp/plan-mcp.mjs` imports `webui/v2/rubric.mjs`. Fix: it imports `runner/rubric.mjs`.

Files on the Web UI server side that are not on the map, mapped into "Server and actions" as part of this ring: `webui/webui-mockup-create.mjs` and `webui/webui-ui-accept.mjs`. Both import `runner/proc.mjs`.

## Consequences

- When a module moves, the "Interface" line of Web UI pages in `docs/MAP.md` drops `stages.mjs`, `landing.mjs`, `fix.mjs`, `orch-feed.mjs` and `rubric.mjs`. Nothing outside the pages imports them any more.
- After the three rings break, the order above becomes `health.architecture.rules` in `docs/agents/board.json`, so a new ring shows as a broken rule in the Codebase view.
- Rings between the areas of one part, such as the Providers, are out of scope here.
