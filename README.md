<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/delamain-lockup-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="docs/brand/delamain-lockup-light.svg" />
    <img alt="Delamain" src="docs/brand/delamain-lockup-light.svg" height="44" />
  </picture>
</h1>

You have an idea for a feature. Delamain asks you the questions you would have hit halfway through, cuts the answer into tickets, and lets a small team of coding agents build them. You get one pull request to read.

It is a local web app that runs beside your repo, on your own Claude Code login. Your issues and your board stay on GitHub.

![From an idea to a merged feature](docs/reels/idea-to-merge.webp)

```bash
npx @kmhirsi/delamain setup
npx @kmhirsi/delamain webui
```

It is on npm as [`@kmhirsi/delamain`](https://www.npmjs.com/package/@kmhirsi/delamain).

## One feature, start to finish

Say you have a small notes app, and you want dark mode.

### 1. You write one sentence

Press **New feature** and type "Dark mode for the app". That is the whole brief. An agent reads the code and comes back with what it cannot decide alone.

### 2. It asks, and shows you why it asks

Which theme does a new user get? Where does the switch go? One question at a time, each with a recommended answer you can accept with a key, or overrule in your own words.

The other half of the screen shows what the question is about: the parts of the code that would change, a mock of the Settings page, or the colours in that mock that would be unreadable in dark mode. You find out about the bad grey now, not in review.

![Answering the questions beside the code, the mocks and the colours](docs/reels/grill.webp)

### 3. You see the work before it starts

Two answers later there is a spec and three tickets. They are drawn as the graph that will run: the colours and the switch first, side by side, then remembering the choice, then the pull request. Each ticket says what to build, how it will be checked and which model gets it. Edit one, drop one, or ask for a change.

![Three tickets, drawn in the order they will run](docs/reels/stills/tickets.webp)

### 4. Agents build it, and other agents check it

Press **Delegate**. For each ticket, a coder and a tester work in parallel, each in a git worktree of its own, so your checkout stays as you left it. Then your repo's own checks run, and a reviewer who wrote none of the code reads the result.

Here the reviewer sent the switch back once. The second round went one step up, to more effort, and a ticket that keeps failing moves to a stronger model. Cheap models get the first try, and every round shows what it cost.

![The second round of a ticket, with its agents, checks and cost](docs/reels/stills/inspector.webp)

### 5. You get on with something else

Running agents circle in the corner of the window, whatever page you are on. When one needs you, its question appears there with the answers to press. Click it to read along or to step in.

![Agents in orbit, with a question to answer](docs/reels/orbit.webp)

### 6. You merge

Three tickets, one pull request. Merging is yours unless you turn on **Auto merge**. The feature moves to **Shipped** with its rounds and its cost, and the next idea starts from the same box.

## It knows the repo first

The questions are only as good as the agent's picture of your code, so Delamain draws that picture and lets you look at it too: the **architecture**, the **UX** as a map of every screen, and the **UI** as the tokens and components in use.

[![The architecture of AstroPaper, as Delamain draws it](demo/astro-paper/architecture.webp)](demo/README.md)

That is [AstroPaper](https://github.com/satnaing/astro-paper), a repo we had no part in. **[See all six in the demo folder](demo/README.md)**: Excalidraw, AstroPaper, Hextris, lazygit, bat and Requests, with what each view found, what it missed and what it cost.

## Also in the box

<details>
<summary><b>Steer</b>: pause a run, change how many agents work at once, or switch provider while it goes</summary>

![Steer a run](docs/reels/steer.webp)

</details>

<details>
<summary><b>Health</b>: is this repo ready for agents, and what to fix if not</summary>

![Check whether the repo is ready](docs/reels/health.webp)

</details>

<details>
<summary><b>Machines</b>: run the tests on your other computers, in a container, over Tailscale</summary>

![Add a computer that runs the tests](docs/reels/machines.webp)

</details>

<details>
<summary><b>Insights</b>: what the runs cost, and what they got done</summary>

![Read what the runs cost](docs/reels/insights.webp)

</details>

<details>
<summary><b>Home</b>: what the repo is, where it runs, and a place to ask about it</summary>

![Start from Home](docs/reels/home.webp)

</details>

<details>
<summary><b>Architecture</b>: structure, user stories, code quality and security on one map</summary>

![Read the codebase as a map](docs/reels/codebase.webp)

</details>

<details>
<summary><b>UI</b>: the brand, colours, type, components and words of your app</summary>

![Read the rules of the interface](docs/reels/ui.webp)

</details>

<details>
<summary><b>Drafts</b>: ask the chat of a view for a change, see it on the view, then accept and commit</summary>

![Change the map of the code by asking](docs/reels/draft-map.webp)

Nothing is written until you accept. The same works on the [UX view](docs/reels/draft-ux.webp) and the [UI view](docs/reels/draft-ui.webp).

</details>

## Install

You need Node.js 22 or later, Git, the [GitHub CLI](https://cli.github.com) with the `project` scope (`gh auth refresh -s project`), and the `claude` CLI, signed in. Your repo can be in any language and needs no `package.json`.

```bash
npx @kmhirsi/delamain setup     # skills, agents, labels, board, docs, then a health check
npx @kmhirsi/delamain webui     # open the app
```

When setup ends with things left to set up, it offers a Claude Code session that sets them up: it writes the docs, installs the gates and hooks for your language, and asks you before each file and command. Pass `--agent` to start it without the question, or `--no-agent` to skip it. You can start it later with `npx @kmhirsi/delamain setup --agent`, or with **Let Delamain set it up** in the web UI.

In a Node.js repo you can keep it as a dev dependency, and then plain `npx delamain` works:

```bash
npm i -D @kmhirsi/delamain
npx delamain setup
```

> [!NOTE]
> Keep the `@kmhirsi/` in front. The plain `delamain` package on npm is an unrelated project.

To update, run `npx @kmhirsi/delamain@latest init --force`. As a dev dependency, run `npm i -D @kmhirsi/delamain@latest`, then `npx delamain init --force`.

Optional: Chrome with `playwright-core` lets the UX view walk your app.

<details>
<summary>What <code>setup</code> changes in your repo</summary>

- Installs `.claude/skills` and `.claude/agents`.
- Creates the triage labels, and creates or links a GitHub Projects board with its fields and `docs/agents/board.json`.
- Writes starting versions of `docs/agents/*`, `CLAUDE.md`, `docs/MAP.md` and `GLOSSARY.md`.
- Runs the health check.

`--target antigravity` (or `all`, for both) sets up Antigravity (`agy`) as well: the skills in `.agents/skills/`, the rules in `AGENTS.md` and the MCP servers in `.agents/mcp_config.json`. Git ignores these generated files, and a rerun keeps your edits to `AGENTS.md` and the MCP config.

</details>

<details>
<summary>Let an agent set it up: a prompt to paste into Claude Code</summary>

Run it inside your repo. Other coding agents work too.

```text
Set up Delamain (https://github.com/kmhirsi/delamain) in this repository:

1. Check prerequisites on this machine (this repo does not need to be a Node.js project):
   - Node.js >= 22 (`node --version`)
   - Git (`git --version`)
   - GitHub CLI (`gh auth status`) with the `project` scope (if missing: `gh auth login` and `gh auth refresh -s project`)
   - Claude Code CLI (`claude --version`, `claude auth status`) for swarms, Plan, Retro, and Orchestrator Chat (if missing: `npm install -g @anthropic-ai/claude-code` and `claude auth login`)
   If any required prerequisite or auth scope is missing, stop and give me the exact command to install or sign in before continuing.

2. Run the one-command bootstrap:
   - Any repo: `npx @kmhirsi/delamain setup`
   - Or in a Node.js repo (installs in `devDependencies`): `npm i -D @kmhirsi/delamain && npx delamain setup`
   Never install plain `delamain`: that npm name belongs to an unrelated package.
   Pass `--project <number>` to link an existing GitHub Project board, or `--skip-board` for non-GitHub trackers.

3. Review any remaining FAIL or WARN items from the health check output. Only if this repo uses a non-GitHub tracker or needs custom overrides, follow `.claude/skills/setup-khalil-skills/SKILL.md`.
4. If `package.json` exists, offer to add `"health": "delamain health"` and `"webui": "delamain webui"` to `scripts`.
5. Re-run `npx delamain health` (or `npx @kmhirsi/delamain health`) until blocking checks pass, then launch `npx delamain webui` (or `npx @kmhirsi/delamain webui`) to verify.
```

</details>

## In a repo you share

When only you use Delamain, set it up in private mode. Tickets and the board go to a private repo of yours, your files stay ignored on your machine, and the shared repo gets only the branch and pull request you approve.

```sh
npx @kmhirsi/delamain setup --private --dry-run   # what it would create
npx @kmhirsi/delamain setup --private
```

The web UI has the same setup, under Health. It is no sandbox: check what your company allows you to store in a personal account.

## From your phone

Turn on **Remote control** in the title bar, scan the QR code, and use all of Delamain on your phone. It goes through your own [Tailscale](https://tailscale.com) network, never the public internet, and only your Tailscale account gets in. [How to set it up, and why it is safe](docs/REMOTE.md).

## Commands

Without a dev dependency, write `npx @kmhirsi/delamain` in place of `npx delamain`.

```bash
npx delamain webui [--port 4471] [--no-open]
npx delamain health [--json] [--only <id|group>] [--strict]
npx delamain setup [--target claude|antigravity|all] [--project <number>] [--skip-board] [--link] [--agent|--no-agent]
npx delamain init [--target claude|antigravity|all] [--link] [--force] [--global]
npx delamain journeys --repo <dir>     # walk a web app for the UX view
npx delamain findings                  # the architecture findings, each with its id
npx delamain findings accept <id> --reason "<why>"   # keep one as an accepted exception
npx delamain design [repo]             # read the design spec for the UI view
npx delamain swarm <args...>
npx delamain board <args...>
npx delamain check [args...]
```

## Stacks

Any git repo works. Delamain also keeps checked coding standards for TypeScript, JavaScript, Python, Go, Rust, C, C++ and Protocol Buffers. A repo is **Supported** when each language with at least 10% of its code is on that list, and **Best effort** otherwise. [Stacks and support](docs/STACKS.md) has the details, and [ADR 0011](docs/adr/0011-one-stack-for-every-target.md) the reasons.

<details>
<summary>The stack Delamain suggests for each target</summary>

| Target                             | Language                         | Framework or shell                                    | Tests                     | Build            |
| ---------------------------------- | -------------------------------- | ----------------------------------------------------- | ------------------------- | ---------------- |
| Web, on a PC and a phone           | TypeScript                       | React with Vite, React Router 7, connect-query        | Vitest, Playwright        | Vite, pnpm       |
| Web server and APIs                | Go                               | net/http with Connect RPC                             | go test                   | go build         |
| Server rendering, only when needed | TypeScript                       | Node 24 LTS with React Router 7                       | Vitest                    | Vite             |
| Hot-path services                  | Rust                             | axum                                                  | cargo nextest             | cargo            |
| Desktop, by default                | TypeScript UI, Rust              | Tauri 2                                               | Playwright, `tauri build` | cargo, Vite      |
| Desktop, same Chromium everywhere  | TypeScript                       | Electron                                              | Playwright                | electron-builder |
| Phone                              | TypeScript                       | installable web app, then Tauri 2 mobile or Capacitor | Playwright, simulators    | —                |
| Command-line tools                 | Go; Rust where speed is critical | cobra, clap                                           | go test, cargo nextest    | static binaries  |
| Native libraries                   | Rust; C++ only to wrap a library | —                                                     | cargo test, GoogleTest    | cargo, CMake     |
| Contracts                          | protobuf                         | Buf                                                   | buf breaking              | Buf              |

</details>

## Docs

- [The demo folder](demo/README.md): six public repos, read by Delamain
- [Web UI spec](docs/SPEC.md): every view, component and keyboard shortcut
- [Test machines](docs/MACHINES.md): run the tests on your other computers, and how to set one up
- [Remote control](docs/REMOTE.md): Delamain on your phone, how to set it up and why it is safe
- [Pipeline](docs/PIPELINE.md): change the steps a ticket goes through
- [Ticket swarm](skills/ticket-swarm/SKILL.md): how rounds, models, pause and review work
- [How to read a repo we did not write](docs/studies/discovery-benchmark.md): the study behind the maps

The reels are recordings of the app on a sample repo, made by `skills/ticket-swarm/journeys`.

## License

[MIT](LICENSE)
