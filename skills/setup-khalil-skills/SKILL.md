---
name: setup-khalil-skills
description: 'Configure this repo for the engineering skills: issue tracker, triage labels, domain docs, project board, and code search. Run once before first use of the other engineering skills.'
disable-model-invocation: true
---

# Setup Khalil's Skills

Scaffold the per-repo configuration that the engineering skills assume:

- **Issue tracker**: where issues live (GitHub by default; local markdown is also supported out of the box)
- **Triage labels**: the strings used for the five canonical triage roles
- **Project board**: the GitHub Projects board the swarm skills write to
- **Code search**: the cocoindex-code MCP server for semantic search
- **Coding standards**: hand off to `setup-coding-standards` at the end
- **Domain docs**: where `GLOSSARY.md` and ADRs live, and the consumer rules for reading them

This skill supports two paths:

1. **Primary path (standard GitHub repos)**: run `delamain setup` to automate everything in one command.
2. **Manual walkthrough (fallback)**: use the interactive process below only for non-GitHub trackers (GitLab, local markdown, Jira/Linear) or custom overrides (custom triage labels, multi-context domain docs, custom `board.json` swarm settings).

## Primary Path: `delamain setup`

For a standard GitHub repository, run:

```bash
npx github:kmhirsi/delamain setup
# or, after npm i -D github:kmhirsi/delamain (the npm package named delamain is someone else's):
npx delamain setup
```

`delamain setup` automatically:

- Installs `.claude/skills` and `.claude/agents`
- Creates the canonical triage labels (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`) on GitHub
- Creates or links the GitHub Projects board (pass `--project <number>` to link an existing board), automatically configures its `Status` options (`Backlog`, `Ready`, `In progress`, `In review`, `Done`) plus `Planned model`, `Rounds`, and `Cost` fields, and writes `docs/agents/board.json` with default `swarm` settings
- Non-destructively scaffolds `docs/agents/issue-tracker.md`, `docs/agents/triage-labels.md`, `docs/agents/domain.md`, `CLAUDE.md`, `docs/MAP.md`, and `GLOSSARY.md`
- Configures `.mcp.json` and runs `ccc index` when `ccc` is installed (skip with `--no-search`)
- Runs the readiness health check (`delamain health`)

After `delamain setup` finishes, review any remaining health warnings and offer `setup-coding-standards` if the repo has no `check` script. You only need the manual walkthrough below for non-GitHub trackers (`--skip-board`) or custom overrides.

`delamain setup` does not choose the test levels. For a repo with a board, always ask Section F below and write its keys to `docs/agents/board.json`.

## Manual Walkthrough (Non-GitHub Trackers & Custom Overrides)

When the repo uses a non-GitHub tracker or needs custom overrides, explore, present what you found, confirm with the user, then write.

### 1. Explore

Look at the current repo to understand its starting state. Read whatever exists; don't assume:

- `git remote -v` and `.git/config`: is this a GitHub repo? Which one?
- `AGENTS.md` and `CLAUDE.md` at the repo root: does either exist? Is there already an `## Agent skills` section in either?
- `GLOSSARY.md` and `GLOSSARY-MAP.md` at the repo root, and the legacy `CONTEXT.md` / `CONTEXT-MAP.md`. If a legacy file exists, offer to `git mv` it to its `GLOSSARY` name and rewrite those names in `docs/agents/domain.md`.
- `docs/adr/` and any `src/*/docs/adr/` directories
- `docs/agents/`: does this skill's prior output already exist?
- `.scratch/`: a sign that a local-markdown issue tracker convention is already in use
- `docs/agents/board.json`: is a board already configured? `gh project list --owner <owner>`: which boards exist?
- `.mcp.json`: is `cocoindex-code` configured? Is `ccc` on PATH (`ccc --help`)?
- Is the `triage` skill installed? (a `triage` skill folder alongside this one, or `triage` in your available skills.) This decides whether Section B runs at all.
- Monorepo signals: a `pnpm-workspace.yaml`, a `workspaces` field in `package.json`, or a populated `packages/*` with its own `src/`. These are present only in a genuinely large multi-package repo; their absence means single-context, which is almost every repo.

### 2. Present findings and ask

Summarise what's present and what's missing. Then take the sections in order. One section, one answer, then the next.

Lead each section with the recommended answer so the user can accept it in a word. Give a one-line explainer only when the choice genuinely branches; skip the section entirely when exploration already settled it (Section B when `triage` isn't installed, Section C when there's no monorepo).

**Section A: Issue tracker.**

> Explainer: The "issue tracker" is where issues live for this repo. Skills like `to-tickets`, `triage`, and `to-spec` read from and write to it. They need to know whether to call `gh issue create`, write a markdown file under `.scratch/`, or follow some other workflow you describe. Pick the place you actually track work for this repo.

Default posture: these skills were designed for GitHub. If a `git remote` points at GitHub, propose that. If a `git remote` points at GitLab (`gitlab.com` or a self-hosted host), propose GitLab. Otherwise (or if the user prefers), offer:

- **GitHub**: issues live in the repo's GitHub Issues (uses the `gh` CLI)
- **GitLab**: issues live in the repo's GitLab Issues (uses the [`glab`](https://gitlab.com/gitlab-org/cli) CLI)
- **Local markdown**: issues live as files under `.scratch/<feature>/` in this repo (good for solo projects or repos without a remote)
- **Other** (Jira, Linear, etc.): ask the user to describe the workflow in one paragraph; the skill will record it as freeform prose

Record the choice in `docs/agents/issue-tracker.md`. The GitHub and GitLab templates carry a "PRs as a request surface" flag, defaulted **off**. Leave it off and don't raise it: a user who wants external PRs in the triage queue can flip the flag in the file later.

A GitHub or GitLab tracker needs a reachable repo. When the user picks one and no `git remote` points at that host, get the repo URL from them and wire it up (`git init` if needed, `git remote add origin <url>`) before going further. Done when `gh repo view` / `glab repo view` prints the project from inside this directory; if it can't, stop and tell the user what's missing.

**Section B: Triage label vocabulary.** Skip this section entirely if the `triage` skill isn't installed (exploration told you), since an uninstalled skill needs no labels.

If it is installed, ask exactly one question:

> Do you want to keep the default triage labels? (recommended: **yes**)

The defaults are the five canonical roles, each label string equal to its name: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. On **yes**, write them as-is. Only if the user says no, usually because their tracker already uses other names (e.g. `bug:triage` for `needs-triage`), collect the overrides so `triage` applies existing labels instead of creating duplicates.

**Section C: Domain docs.** Default to **single-context** (one `GLOSSARY.md` + `docs/adr/` at the repo root). This fits almost every repo; write it without asking.

Offer **multi-context** (a root `GLOSSARY-MAP.md` pointing to per-context `GLOSSARY.md` files) only when exploration found monorepo signals. Then confirm which layout they want.

**Section D: Project board.** Only for a GitHub tracker. Recommend one GitHub Projects board per repo. For standard setups, `delamain setup` (or `npx github:kmhirsi/delamain board init <owner> <owner/repo> --create`, or `npx github:kmhirsi/delamain board init <owner> <number> <owner/repo>` for an existing board) automatically creates/links the board, adds any missing `Status` options (`Backlog`, `Ready`, `In progress`, `In review`, `Done`) via GraphQL, creates the `Planned model`, `Rounds`, and `Cost` fields, and writes `docs/agents/board.json` with default `swarm` settings. Only edit the `swarm` block in `docs/agents/board.json` if you need custom overrides (install command, test-file pattern, machine-lock commands, slots, or co-author names), and only add `Status` options manually in the board UI if the GraphQL update is blocked by token permissions. Done when `npx github:kmhirsi/delamain board show <any issue>` (or `node .claude/skills/update-gh-board/board.mjs show <any issue>`) prints its status.

**Section E: Code search.** Recommend the cocoindex-code MCP server. If `ccc` is missing, give the user its install command and wait. Write `.mcp.json` at the repo root (project scope, committed, so every clone gets it):

```json
{ "mcpServers": { "cocoindex-code": { "command": "ccc", "args": ["mcp"] } } }
```

Add `.cocoindex_code/` (the local index) to `.gitignore`. Headless swarm agents load project MCP servers only once they are approved: add `"enableAllProjectMcpServers": true` to `.claude/settings.json` after the user agrees. Done when a search through the MCP tool returns results.

**Section F: Test levels.** Only when `docs/agents/board.json` exists. The swarm has two gate levels: while a feature is being built, a ticket runs only the tests it needs (the small unit tests); the big gates, end-to-end tests included, run at the end of the feature. A codebase should have both levels. Delamain defines the levels and when each runs; the repo decides which tests are unit and which are end-to-end.

Ask for both levels:

- The full gates: the commands that run everything (`swarm.checks`).
- The ticket gates: the commands of each ticket round, with the unit tests only (`swarm.ticketChecks`).
- The rule that tells an end-to-end test file by its path, as a regular expression (`swarm.e2e`). `{e2e}` in a ticket gate command becomes the quoted paths of the end-to-end files the ticket added or changed.

Propose them from what exists (test scripts, folder and file names). Write `checks`, `ticketChecks` and `e2e` in the `swarm` block, and record the naming rule in the agent instructions file so every agent follows it. When the repo has only one level, say so and leave `ticketChecks` and `e2e` out: ticket rounds then run `checks`.

### 3. Confirm and edit

Show the user a draft of:

- The `## Agent skills` block to add to whichever of `CLAUDE.md` / `AGENTS.md` is being edited (see step 4 for selection rules)
- The contents of `docs/agents/issue-tracker.md`, `docs/agents/domain.md`, and `docs/agents/triage-labels.md` (the last only when `triage` is installed)

Let them edit before writing.

### 4. Write

**Pick the file to edit:**

- If `CLAUDE.md` exists, edit it.
- Else if `AGENTS.md` exists, edit it.
- If neither exists, ask the user which one to create; don't pick for them.

Never create `AGENTS.md` when `CLAUDE.md` already exists (or vice versa); always edit the one that's already there.

If an `## Agent skills` block already exists in the chosen file, update its contents in-place rather than appending a duplicate. Don't overwrite user edits to the surrounding sections.

The block:

```markdown
## Agent skills

### Issue tracker

[one-line summary of where issues are tracked]. See `docs/agents/issue-tracker.md`.

### Triage labels

[one-line summary of the label vocabulary]. See `docs/agents/triage-labels.md`.

### Domain docs

[one-line summary of layout: "single-context" or "multi-context"]. See `docs/agents/domain.md`.

### Project board

GitHub Projects board <number>. Read and write it with `board.mjs` (`update-gh-board`); swarms run through `swarm.mjs` (`ticket-swarm`). Config: `docs/agents/board.json`.

### Code search

Use the `cocoindex-code` MCP search before Grep or Glob.
```

Include `### Project board` only when Section D ran, and `### Code search` only when Section E ran.

Include the `### Triage labels` sub-block, and write `docs/agents/triage-labels.md`, only when `triage` is installed and Section B ran. When it isn't, both are omitted.

When Section B ran on GitHub or GitLab, create each configured label the tracker lacks (`gh label create` / `glab label create`).

Then write the docs files using the seed templates in this skill folder as a starting point:

- [issue-tracker-github.md](./issue-tracker-github.md): GitHub issue tracker
- [issue-tracker-gitlab.md](./issue-tracker-gitlab.md): GitLab issue tracker
- [issue-tracker-local.md](./issue-tracker-local.md): local-markdown issue tracker
- [triage-labels.md](./triage-labels.md): label mapping (only if `triage` is installed)
- [domain.md](./domain.md): domain doc consumer rules + layout

For "other" issue trackers, write `docs/agents/issue-tracker.md` from scratch using the user's description.

### 5. Done

Tell the user the setup is complete and which engineering skills will now read from these files. Mention they can edit `docs/agents/*.md` directly later; re-running this skill is only necessary if they want to switch issue trackers or restart from scratch.

Then offer `setup-coding-standards` if the repo has no `check` script that runs a linter, a formatter check and a type checker.
