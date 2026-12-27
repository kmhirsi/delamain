# Distribute Delamain as a zero-build ESM npm package

Target repositories install or invoke Delamain via `npm`/`npx` (e.g. `npx @kmhirsi/delamain setup` or `npm i -D @kmhirsi/delamain`) and run `delamain init` to link or copy `skills/` and `agents/` into `.claude/`. We chose a plain ESM Node.js (>= 22) npm package with zero runtime dependencies and an explicit `package.json` `"files"` allowlist (`bin/`, `skills/`, `agents/`, `README.md`) over a git submodule or compiled CLI so consumers receive clean updates without git submodule friction or leaking Delamain's own `CLAUDE.md`, `docs/agents/`, tests, or linter configs into their repo.

How it is installed changed later: see [ADR 0017](0017-one-install-per-computer.md).
