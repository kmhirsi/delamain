<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/kmhirsi/delamain/HEAD/docs/brand/delamain-lockup-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/kmhirsi/delamain/HEAD/docs/brand/delamain-lockup-light.svg" />
    <img alt="Delamain" src="docs/brand/delamain-lockup-light.svg" height="44" />
  </picture>
</h1>

**Unlock the night shift.** Say what you want in one sentence. Answer a few questions. Approve what it will look like. Then a team of coding agents builds it while you do something else, and you get one pull request to read.

Delamain is a local web app that runs beside your repo, on your own Claude Code login. The agents work in git worktrees of their own. Your tickets and your board stay on GitHub.

![One sentence becomes questions, a scope, screens, an architecture, 24 tickets, agents that build them, a demo to review, and a merge](docs/reels/run.webp)

That is a real run, sped up, with the waiting cut. The feature is in Delamain today: it is how you use Delamain [from your phone](#from-your-phone). Only the last step is staged: we stopped the recording before the end, so the review and the merge are replayed with pictures of the finished feature.

## Play with that run

```bash
git clone https://github.com/kmhirsi/delamain
cd delamain && npm install
npm run demo
```

The demo opens the real app on the recorded run: its questions, its drawings, the steps of every agent, the diffs, the costs, and the review of its pull request. Press **Play** and watch, or press the app's own green buttons and walk it yourself. No agent starts, nothing leaves your computer, and you need no login.

Ready to try it on your own repo?

```bash
npx @kmhirsi/delamain
```

That is all. It opens the app and walks you through the setup, one step at a time: who sees it, a health check, a map of your code, what people do in it, how it looks, your checks, a board, and your first feature. You see each result before the next step, and none of your code changes. No repo yet? Start it in any folder, then open, create or clone a project.

## From one sentence to a pull request

### 1. It reads your code, then asks

Press **Chat**, then **New feature**, and write one sentence. An agent reads the repo and comes back with only what it cannot decide alone, one question at a time. Each has a recommended answer. Accept it with a key, or overrule it in your own words. The scope writes itself beside you.

![Answering questions while the scope fills in](docs/reels/questions.webp)

### 2. You approve the feature before any code exists

The plan is a line of stations: scope, UI, UX, architecture, tickets. You see what each screen will look like, where people will find the feature on a map of your real app, and every file it will touch. Work on the three in any order. Ask for a change in the chat and it appears on the view. What you approve is what the build is checked against.

Nothing changes on screen, as in a refactor? Skip UI and UX, and go straight to the architecture.

![The places, the screens and the files of a feature, before it is built](docs/reels/contract.webp)

### 3. Agents build it, side by side

The plan becomes tickets, drawn in the order they can run. For each one, a coder and a tester work at the same time, each in a git worktree of its own, so your checkout stays as you left it. Then your repo's own checks run, and a reviewer who wrote none of the code reads the result. A round that fails goes back with the reasons, and the next one gets more effort or a stronger model.

![The team of a ticket: coder and tester, merger, gates, reviewer](docs/reels/agents.webp)

Hours of that, in a few seconds:

![Tickets passing one after the other](docs/reels/build.webp)

### 4. You can look inside at any moment

Open a ticket to see what its agents do right now, which points of the brief are met, the diff and the transcripts. Pause the run, change how many agents work at once, or tell them something. When an agent needs you, its question comes to you, whatever page you are on.

![Inside a ticket: the live steps, the brief and the transcripts](docs/reels/ticket.webp)

### 5. You know what it costs

Every agent run is recorded with its tokens, its time and its price. Each ticket gets the cheapest model that should manage it. This is the real bill of the run above, up to where the recording ends.

![What each kind of agent cost](docs/reels/cost.webp)

And you see what stops the work, so you can fix the cause:

![Rounds that passed, and why the others failed](docs/reels/rounds.webp)

### 6. You merge

You are called once, when everything is ready: the pull request with green checks, a demo of each story with before and after, and a verdict on every point you approved. Press **Merge**, or send it back.

![The checks go green, the demo shows each story before and after, and Merge ships it](docs/reels/ship.webp)

<sub>This ending is staged. We stopped the recorded run before its end, then finished and merged the feature by hand. The pictures of the feature are real.</sub>

## From your phone

<img align="right" width="300" alt="Planning and running a feature on a phone" src="docs/reels/phone.webp" />

Everything above works on your phone, with nothing cut: plan, approve, answer, steer, merge.

Turn on **Remote control** in the title bar and scan the QR code. The work still runs on your computer. The connection goes through your own [Tailscale](https://tailscale.com) network, never the public internet, and only your Tailscale account gets in.

[How to set it up, and why it is safe](docs/REMOTE.md)

<br clear="both" />

## It knows the repo first

The questions are only as good as the agent's picture of your code. So Delamain draws that picture, and lets you look at it too: the **architecture**, the **UX** as a map of every screen, and the **UI** as the tokens and components in use.

![The architecture, the UX and the UI of Delamain itself](docs/reels/views.webp)

It works on repos we had no part in, up to the largest. This is [VS Code](https://github.com/microsoft/vscode), 21,770 files, with the pointer on its code editor:

[![The architecture of VS Code, as Delamain draws it](demo/vscode/architecture-part.webp)](demo/README.md)

**[See all nine in the demo folder](demo/README.md)**: VS Code, Grafana, Linux, Excalidraw, AstroPaper, Hextris, lazygit, bat and Requests, with what each view found, what it missed and what it cost.

## Also in the box

<details>
<summary><b>Health</b>: is this repo ready for agents, with a button for each thing that is not</summary>

![What the repo has, and what is left to set up](docs/reels/health.webp)

</details>

<details>
<summary><b>Machines</b>: run the tests on your other computers, in a container, over Tailscale</summary>

![Add a computer that runs the tests](docs/reels/machines.webp)

</details>

<details>
<summary><b>Drafts</b>: ask the chat of a view for a change, see it on the view, then accept and commit</summary>

![Change the map of the code by asking](docs/reels/draft-map.webp)

Nothing is written until you accept. The same works on the [UX view](docs/reels/draft-ux.webp) and the [UI view](docs/reels/draft-ui.webp).

</details>

## Install

You need Node.js 22 or later, Git, the [GitHub CLI](https://cli.github.com) with the `project` scope (`gh auth refresh -s project`), and the `claude` CLI, signed in. Your repo can be in any language and needs no `package.json`.

Install it once for your computer:

```bash
npm install -g @kmhirsi/delamain
```

Then open the app, in a repo or anywhere else:

```bash
delamain
```

In a repo that is new to Delamain, the app starts the guided setup. It puts the skills and agents in your home folder, once for all your projects, and only docs in the repo. In a folder that is no git repo, it lets you open, create or clone a project.

The same setup from the command line, with no map and no stories, is `delamain setup`. When it ends with things left to set up, it offers a Claude Code session that sets them up: it writes the docs, installs the gates and hooks for your language, and asks you before each file and command. Pass `--agent` to start it without the question, or `--no-agent` to skip it. You can start it later with `delamain setup --agent`, or with **Let Delamain set it up** in the web UI.

To update, run `npm install -g @kmhirsi/delamain@latest`. The next `delamain webui` or `delamain setup` brings the skills in your home folder up to date too, and keeps the ones you changed.

> [!NOTE]
> Keep the `@kmhirsi/` in front. The plain `delamain` package on npm is an unrelated project.

<details>
<summary>Without a global install, or with the skills inside the repo</summary>

`npx @kmhirsi/delamain <command>` runs any command with nothing installed. With no skills in your home folder, `setup` copies them into the repo, so your team gets them with the code. `delamain init --global` puts them in your home folder instead. `delamain init` does only that copy, and `delamain init --force` updates it.

In a Node.js repo you can keep Delamain as a dev dependency, which fixes its version for everyone:

```bash
npm i -D @kmhirsi/delamain
npx delamain setup
```

</details>

Delamain uses the Chrome on your computer to walk your app for the UX view and to make the pictures of the drawings in a plan.

<details>
<summary>With Homebrew or Scoop, in place of npm</summary>

On a Mac or on Linux:

```bash
brew tap kmhirsi/delamain https://github.com/kmhirsi/delamain
brew install kmhirsi/delamain/delamain
```

On Windows, with Node.js 22 or later (`scoop install nodejs-lts` if you have none):

```powershell
scoop bucket add delamain https://github.com/kmhirsi/delamain
scoop install delamain/delamain
```

Both give you the `delamain` command, and `brew upgrade` and `scoop update delamain` bring new versions. The first command copies this repo, about 80 MB, once.

</details>

<details>
<summary>What <code>setup</code> changes in your repo</summary>

- Installs `.claude/skills` and `.claude/agents`, unless they are in your home folder already.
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
   - `npm install -g @kmhirsi/delamain`, then `delamain init --global` (once per machine), then `delamain setup` in this repo
   - Or with nothing installed: `npx @kmhirsi/delamain setup`, and `npx @kmhirsi/delamain` in place of `delamain` below
   Never install plain `delamain`: that npm name belongs to an unrelated package.
   Pass `--project <number>` to link an existing GitHub Project board, or `--skip-board` for non-GitHub trackers.

3. Review any remaining FAIL or WARN items from the health check output. Only if this repo uses a non-GitHub tracker or needs custom overrides, follow the skill `setup-khalil-skills`.
4. If `package.json` exists, offer to add `"health": "delamain health"` and `"webui": "delamain webui"` to `scripts`.
5. Re-run `delamain health` until blocking checks pass, then launch `delamain webui` to verify.
```

</details>

## In a repo you share

When only you use Delamain, set it up in private mode. Tickets and the board go to a private repo of yours, your files stay ignored on your machine, and the shared repo gets only the branch and pull request you approve.

```sh
npx @kmhirsi/delamain setup --private --dry-run   # what it would create
npx @kmhirsi/delamain setup --private
```

The web UI has the same setup, under Health. It is no sandbox: check what your company allows you to store in a personal account.

## Commands

Without a global install, write `npx @kmhirsi/delamain` in place of `delamain`.

```bash
delamain webui [--port 4471] [--no-open]
delamain demo                      # play the recorded run, with no agent and no login
delamain health [--json] [--only <id|group>] [--strict]
delamain setup [--target claude|antigravity|all] [--project <number>] [--skip-board] [--link] [--agent|--no-agent]
delamain init [--target claude|antigravity|all] [--link] [--force] [--global]
delamain journeys --repo <dir>     # walk a web app for the UX view
delamain findings                  # the architecture findings, each with its id
delamain findings accept <id> --reason "<why>"   # keep one as an accepted exception
delamain design [repo]             # read the design spec for the UI view
delamain swarm <args...>
delamain board <args...>
delamain check [args...]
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

- [The demo folder](demo/README.md): nine public repos, read by Delamain, from 74 files to 98,370
- [Web UI spec](docs/SPEC.md): every view, component and keyboard shortcut
- [Test machines](docs/MACHINES.md): run the tests on your other computers, and how to set one up
- [Remote control](docs/REMOTE.md): Delamain on your phone, how to set it up and why it is safe
- [Pipeline](docs/PIPELINE.md): change the steps a ticket goes through
- [Ticket swarm](skills/ticket-swarm/SKILL.md): how rounds, models, pause and review work
- [How to read a repo we did not write](docs/studies/discovery-benchmark.md): the study behind the maps

The reels at the top come from one recorded run of Delamain on its own repo, replayed by the app as it is today (`skills/ticket-swarm/journeys/tape`). The build reel ends where we stopped that run, with 15 tickets passed; we finished the rest by hand. The review and the merge are staged on top of it (`samples/remote-run.ending`), with pictures of the app before and after the feature. The pictures of Machines and of Drafts show a small sample repo.

## License

[MIT](LICENSE)
