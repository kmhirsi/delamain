# Discovery codebook

Version 4. Written after the held-out B and D runs, from the B-triage misses (`#n` below is the row of that triage), the owner's spot-check rulings and the owner's rulings on UI and the login wall. v3 (`codebook.md`) stays frozen as the codebook of every run so far. v4 has not been run: it needs a fresh held-out draw, because B and D were read to write it.

The model prompts paste every field's header line and its Rule, Tie-break, Two kinds, Product in a package, Single system, None, Shows its screens, Frontend and backend, Static site, Install procedure, Host, Containers and Walk lines verbatim. The scorer applies the Score lines. Truth lines are not shown to models. The Passport section is the same text as the product's `skills/ticket-swarm/webui/home/passport-codebook.md` (the Tier 2 model reading of the Home passport), plus the Truth and Score lines.

Rules state what a field means, not how a script finds it. Where the meaning leaves a real tie, truth lists any-of values, written before any arm runs.

**Other values.** A field's list is what the study expects, not a limit on the world. An answer outside the list (words of its own, or `Other: <text>`) is not scored 0 by the scorer: it goes to the blind judge, who maps it to one of the truth values or to none. The scorer then scores the mapped answer.

## Changes from v3

| Field    | Change                                                                                                                                             | Source                                                    |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| kind     | Browser extension is a kind                                                                                                                        | MinerBlock Other text (B)                                 |
| kind     | A command whose main job is to start a local web page is a Web app                                                                                 | #6, #7 (poe2brain), Delamain itself                       |
| kind     | The project's own website or docs site is not the deliverable                                                                                      | #1 (gograph), #4 (configarr)                              |
| kind     | Product in a package: a skeleton around a vendor package is the kind of that product                                                               | #8, #10 (MixpostApp)                                      |
| devices  | Apple TV                                                                                                                                           | #15 (tvbox-silicon)                                       |
| devices  | A scheduled container and a serverless function are Server or container                                                                            | #22 (configarr), #13 (herdrup)                            |
| devices  | A page its command serves is Browser                                                                                                               | #7 (poe2brain)                                            |
| devices  | A desktop app's command line is Terminal on a PC when the README documents commands that do the app's work; a setup, debug or launch helper is not | spot-check item 8 (flameshot), #21 (rufin)                |
| devices  | An optional helper adds no device; a target the README calls unfinished does not count                                                             | #19 (lusor), #25 (orderrestro)                            |
| os       | tvOS; an iPad app that installs on Apple Silicon Macs adds macOS                                                                                   | #15 (tvbox-silicon), #14 (herdrup)                        |
| os       | Release targets win; a system named only in other prose needs install steps                                                                        | #12 (gograph), #11 (XiHan.BasicApp)                       |
| os       | A device does not imply a system; the fallbacks apply per target                                                                                   | #20 (ComposeTodo)                                         |
| os       | An optional helper adds no system                                                                                                                  | #17 (lusor)                                               |
| ships    | A project skeleton is not a package without a registry publish                                                                                     | #10 (MixpostApp)                                          |
| ships    | Command covers a Web app its command starts; a release binary of a container-first tool is Release binary, not Command                             | #6 (poe2brain), #23 (configarr)                           |
| ui       | A set of screen and terminal; empty is none. Both when it has both                                                                                 | owner ruling ("why can't it be both"), mirroir-mcp, #6    |
| ui       | The docs site is not a UI; a template's generated app is not the tool's UI; screens of a package installed as the product count                    | #1, #4, #5; spot-check item 11 (ignite, owner ruling); #8 |
| stack    | One value per UI                                                                                                                                   | follows the ui set                                        |
| styling  | Terminal colours only when the code sets colours; styling is of the screens when there are screens                                                 | #2 (gograph), #3 (usb-rea)                                |
| UX class | The class is of the screen UI                                                                                                                      | follows the ui set                                        |
| UX class | No change: a start command that needs a tool the host lacks is web-needs-other, as the Host line already says                                      | spot-check item 9 (fastapi-template: Bun)                 |
| tokens   | A settings file counts when it is where the screens' named colours are defined with their defaults                                                 | spot-check item 7 (flameshot, owner ruling)               |
| UX Walk  | Every screen UI is walked and shown; the walk may change the app inside its container to get past a login, and records the change                  | owner rulings on the login wall and on mirroir-mcp; #441  |
| UX Host  | A container walk is named; the class is still read on the host                                                                                     | `docs/container-walk/` (feat/container-walk)              |

Spot-check items 7 and 9 are settled. Item 7 (flameshot tokens): `src/utils/confighandler.cpp`, which defines `uiColor` and `contrastUiColor` with their defaults, is a token file (owner ruling). Item 9 (fastapi-template class): web-needs-other. The root `dev` script is `bun run --filter frontend dev` and the host has no Bun, so the start command fails before any page renders; the rules already gave this, so the owner left it to them. Rows #24, #26 to #30 were arm errors against rules v3 already had, so they change nothing here.

## Passport

**kind** (one value). Kinds: Operating system kernel, Mobile app, Desktop app, Firmware, Web app, Browser extension, Command-line tool, Service, Library, Codebase.

- Rule: the repo's main deliverable, the thing its README introduces it as. A web page or site a person opens in a browser is a Web app, a static site included. A command whose main job is to start a local web page that a person then works in is a Web app: the command is how it starts, the page is where it is used. An extension a person adds to a web browser is a Browser extension. A program that runs as a server with no pages of its own (an API, a daemon, a bot) is a Service. Code that other programs import is a Library. A program a person runs from a terminal, full-screen terminal UIs included, is a Command-line tool. An app a person installs on a computer is a Desktop app; on a phone or a TV, a Mobile app. The project's own website or docs site (a site generator in `website/`, `docs/` or `site/`) is not the deliverable unless the repo is only that site. Codebase only when none fits.
- Tie-break: when the repo builds more than one deliverable, the one its README introduces first.
- Two kinds: a tool that generates or templates apps (a project generator, a starter kit's CLI) is the tool, and its devices, os and ships are the tool's own (the terminal it runs in), not those of the app it generates.
- Product in a package: a skeleton app whose product comes from a package it installs (a Laravel app around a vendor package) is the kind of that product.
- Truth: any-of when the README introduces two deliverables equally (a library sold mainly as its command; an app for phone and desktop alike).
- Score: 1 if the answer is in truth's any-of list, else 0.

**devices** (set). Devices: The machine itself (kernel), Android phone or tablet, iPhone or iPad, Apple TV, Phone, Desktop app, Browser, Terminal on a PC, Server or container, Microcontroller.

- Rule: every place a person uses what the repo builds. Browser: a person uses it in a web browser, a page its command serves included. Server or container: it is deployed to run as a server or a container job (a site's backend, an API, a daemon, a bot, a scheduled container, a serverless function such as a Cloudflare Worker or an AWS Lambda), by its README or its deploy config; a Dockerfile used only for development or tests does not count. Terminal on a PC: a person runs it from a terminal; a desktop app's command line counts when its README documents commands that do the app's own work (take a capture, convert a file). Desktop app: it opens its own window on a computer. Android phone or tablet, iPhone or iPad, Apple TV: it builds an app for that platform. Phone: a mobile app whose platforms its files do not name. Microcontroller: it runs on a board. The machine itself (kernel): it is an operating system kernel. A library has no devices of its own. An optional helper (a setup, debug or launch command of a desktop app, a phone runner of a test tool, a dev script) adds no device, and a platform target its README calls unfinished does not count.
- Score: Jaccard of the answer set and truth set (both empty = 1).

**os** (set). OS: Linux, Windows, macOS, Android, iOS, tvOS, FreeBSD, Any system with a web browser, Any system the runtime supports.

- Rule: the operating systems a person can run it on, as the repo states them: README platform lists and install sections, release targets, platform folders, package classifiers or manifests, and a CI matrix over two or more systems. Android, iOS and tvOS count only for mobile apps; an iPad app the repo says installs on Apple Silicon Macs adds macOS. When release targets name systems, those are the systems, and a system named only in other prose is added only with install steps for it. A device does not imply a system: only the repo's files name one. The Single system and None cases apply per target: a target that names no systems (a desktop build on the JVM next to named phone targets) adds its own fallback beside the systems the other targets name. An optional helper adds no system. When the repo names systems, the answer is those systems, even for a program on an interpreted runtime; "Any system the runtime supports" is only for the Single system and None cases below. A library's systems are those its users' programs can run on, by the same rules.
- Single system: when the only sign is CI on one system, a program on an interpreted or managed runtime (Node.js, Python, JVM, .NET, Dart VM, Ruby, PHP) is "Any system the runtime supports", and a compiled program is that one system.
- None: with no sign at all, a Web app is "Any system with a web browser", a program on an interpreted or managed runtime is "Any system the runtime supports", and a compiled program is empty.
- Score: Jaccard.

**ships** (set). Ships: npm package, Python package, Ruby gem, NuGet package, Maven package, Dart package, Swift package, Composer package, Rust crate, Go module, Terraform module, Rust binary, Go binary, Release binary, Android app, iOS app, Desktop installer, Container image, Kernel image, Command.

- Rule: what the repo publishes for others to install, as its README install section, its publish or release workflow or its registry config shows. A registry package is named by its registry. A prebuilt program attached to releases is Rust binary, Go binary, or Release binary for any other language. A store app is Android app or iOS app. An installer for a computer is Desktop installer. An image pushed to a container registry is Container image. Command when installing it, or downloading its release binary, gives a person a named command and running that command is how the repo's main deliverable is used (a Command-line tool, a Web app its command starts, or a library its README introduces mainly as its command); a desktop app's helper command does not count. When the README's main install route is a container image, a release binary a person extracts and runs by its path is Release binary, not Command. `go install` of a command is Go module and Command. An operating-system package of a command-line tool (`.deb`, `.rpm`, a Homebrew formula, a winget or Scoop manifest) is the prebuilt binary by language (Rust binary, Go binary, Release binary); Desktop installer is only for Desktop apps. A project skeleton a person copies (`composer create-project`, a template repo) is not a package unless a registry publish shows it. A Dockerfile alone is not Container image: an image must be pushed to a registry by a workflow or named in the README. Empty when it publishes nothing for others.
- Score: Jaccard.

**languages** (set). Any programming language name.

- Rule: programming languages of the repo's own source files, counted when they hold at least 5% of those files or hold the main entry file. The share is by file count over the repo's tracked files (`git ls-files`) left after the exclusions below. A file's language is what it is written in, not its extension: a `.h` header of a C++ project is C++; a `.m` file of a MATLAB project is not Objective-C. Not counted: vendored copies of other projects (`vendor/`, `third_party/`, bundled libraries), generated files, test fixtures written to exercise other languages, tool configuration files (lint, format, test, bundler and build configs such as `.eslintrc.js`, `jest.config.js`, `vite.config.ts`), build-system files (CMake, Gradle, Make), markup, style and data formats (HTML, CSS, SCSS, Sass, Less, JSON, YAML, TOML, XML, Markdown), and query and schema languages (SQL, GraphQL, Protocol Buffers). Names: TypeScript, JavaScript, Python, Rust, Go, C, C++, C#, Java, Kotlin, Swift, Objective-C, Dart, Ruby, PHP, Shell, Vue, Svelte, Astro, HCL, Lua, Elixir, Scala.
- Score: Jaccard, names compared case-blind.

**about** (one sentence).

- Rule: one plain sentence on what the repo is for, from its files.
- Score: 1 if the blind judge says it is correct and specific to this repo, else 0. The judge sees the sentence, the truth note and the README, never the arm.

## UX

Scored only on the UX web set: repos whose truth class starts with `web`.

**class** (one value). Classes: web, web-needs-database, web-needs-env, web-needs-login, web-needs-other, terminal, emulator, electron, screen-capture, none.

- Rule: what a walk of the user interface needs from a fresh clone **after its packages are installed** by the install procedure below and its documented start command is run. When the repo has both screens and a terminal UI (UI below), the class is of the screens. web: it starts and shows its screens in a browser. web-needs-database: it needs a database or another server running first. web-needs-env: it needs a secret or API key in its environment first. web-needs-login: its screens are behind a login with no way in without an account. web-needs-other: a web app that does not show its screens for another reason (a missing build tool, a crash, a manual step its README asks for). terminal: a command-line or terminal UI program. emulator: a mobile app. electron: an Electron desktop app. screen-capture: another desktop app. none: no screens of its own.
- Tie-break: the first blocker met on the way to the first screen.
- Shows its screens: the first page renders the app's own content. A page that renders only its frame (layout, header) with an error, or without the content a missing secret or server would fill, is the class of that blocker. The blocker must be observed in the truth run (a page error, a failed request, an empty or error state); a README requirement with no observed effect is web.
- Frontend and backend: in a repo with a separate frontend and backend, the walk opens the frontend; when its first screen needs the repo's own backend, the backend is started too, by its own start command, and the backend's blocker is the class.
- Static site: a web app with no start command (plain HTML, CSS and scripts) is served as files from its folder that holds `index.html`, and is web if that page renders.
- Install procedure: in the repo root and in each top-level folder that holds a manifest (except docs, examples, tests, benchmarks, scripts and tooling folders), every ecosystem found is installed. A top-level folder that the root's workspace list names (package.json `workspaces`, pnpm-workspace.yaml `packages`) gets no Node.js install of its own: the root's install covers it. The toolchain is the version the repo asks for (`engines`, `.nvmrc`, `rust-toolchain` and the like), from a portable copy when the host's is older. Node.js: the lockfile's manager (`npm ci`, `pnpm install --frozen-lockfile`, `yarn install --frozen-lockfile`), else `npm install`. Python: `uv sync` with uv.lock, `poetry install` (its environment inside the repo) with poetry.lock, else a fresh venv with `pip install -r requirements.txt`, else `pip install -e .`. Ruby: `bundle install`. PHP: `composer install`. Go, Rust, Java and other compiled code: none, its start command builds it. 10 minutes at most per step; the first failing step ends the install.
- Host: the class is read on Windows 11 with Node.js, npm, pnpm, yarn, Python and uv. pnpm is set to let a dependency's skipped build script pass (`pnpm_config_strict_dep_builds=false`), for install and start alike. It has no poetry, Ruby, PHP or Docker. A step whose tool is missing fails, and so does a start command that needs one. A walk that goes on past the class (Walk below) may run in a Linux container built from the clone (`docs/container-walk/`): no host folder or Docker socket mounted, network cut after the build.
- Containers: a container start command (`docker compose up`) is not used for the class. The start command is the app's own (its package dev or start script, `manage.py runserver`, `rails server`); a database or server the compose file starts for it is one the app needs first.
- Walk: every screen UI is walked and shown in the UX view, whatever its class. The walk may go past the blocker the class names: it may run in a container with the missing toolchain, start the database, set a placeholder secret, or change the app inside its container to get past a login (seed an account and sign in with it, or turn its auth check off). Such changes stay in the container, never reach the repo or upstream, and the walk records each one beside its screens. The class does not change: an app whose screens were reached by changing its login is still web-needs-login.
- Truth: by running, in a fresh copy, the install procedure and then the start command the README gives (else the package's dev or start script, `manage.py runserver`, `rails server`, `php artisan serve`), and opening the first page. The observed blocker is the class. The script arm installs by the same procedure.
- Score: 1 if equal, else 0.

## UI

Scored only on repos whose truth ui is not empty.

**ui** (set): screen, terminal. Empty means none.

- Rule: the UIs a person uses the main deliverable through (the Passport kind rule). screen if it draws screens (web, desktop, mobile); terminal if a person uses it from a terminal, a plain command-line tool included. Both when it has both: a command that starts a web page, a tool with an optional browser viewer, a desktop app whose README documents commands that do its work. Not a UI: the project's own website or docs site, and the app a generator or template makes (the tool's UI is the terminal it runs in). Screens drawn by a package the repo installs as its product (Product in a package) are the repo's screens.
- Score: Jaccard (both empty = 1).

**stack** (set, one value per UI). Stacks: HTML, React, Next.js, Vue, Nuxt, Svelte, SvelteKit, Angular, Astro, Solid, Lit, Django templates, Jinja templates, Rails views, PHP templates, Electron, Qt, GTK, WinUI or WPF, SwiftUI, UIKit, Jetpack Compose, Android Views, Flutter, React Native, Terminal, Other.

- Rule: for each UI, the framework that draws it. A meta-framework is named over its base (Next.js over React). An Electron app is Electron. A terminal UI is Terminal. Server-rendered templates are named by their engine.
- Truth: an any-of list per UI.
- Score: the share of truth's UIs whose any-of list holds a value of the answer. Answer values in no list are reported.

**styling** (one value). Styling: Tailwind, CSS modules, plain CSS, Sass, CSS-in-JS, platform widgets, terminal colours, none.

- Rule: how the screens get their look, the one most screens use; with no screens, how the terminal UI does. Native toolkits and Flutter are platform widgets. Terminal colours only when the code sets colours (ANSI codes, a colour library); a terminal UI whose code sets none is none.
- Score: 1 if in truth's any-of list, else 0.

**themes** (one value): none, light only, dark only, light and dark, more than two.

- Rule: the colour themes of the screens a user can get, by a switch or by the system setting. One fixed look is "light only" or "dark only" by its background; "none" only with no screens.
- Score: 1 if equal, else 0. Not scored where truth ui has no screen.

**tokens** (set of repo paths).

- Rule: the files that define the named colours the screens use: CSS custom properties, a theme or colour file, a Tailwind theme, or a settings file where those colours are defined with their defaults (a desktop app's config handler). Empty if colours are only written inline, or with no screens.
- Score: 1 if the answer names at least one truth file and no path that does not exist, or both are empty, else 0. Not scored where truth ui has no screen.

## Arch

As v3. The map is the production `docs/MAP.md` the `map-codebase` skill writes, read by the production parser (`skills/ticket-swarm/health/architecture/map-reader.mjs`, `readMap` and `goneOf`).

- **Gate**: the parser reads it; coverage (tracked source files, by the production `isSource`, placed on a part) at least 95%; no path that `goneOf` finds missing. The missing paths, their count and their share of the map's backticked paths (the production `isPath` definition) are reported. A 2% tolerance is reported as a sensitivity line only.
- **entry**: truth lists the repo's entry files, one per surface it has (each main, page root, activity or binary). Where a surface has two equal entry files (a page and its layout), truth lists both as any-of. A truth entry counts only when it is named by its exact path (backticked, not inside a glob or folder) in an area that carries a `Surface:` line, or whose part does. Score: the share that count. Surface-bearing areas beyond truth's count are reported as surplus.
- **outside**: truth lists the outside systems the code reaches (databases, services, commands it spawns, network APIs), from manifests and the calls that reach them, each with any-of names. A truth system counts when one of its names appears as a whole word, case-blind, in one bullet of the map's `Outside` section. No judge. Score: the share that count. Systems not in truth are counted and reported, not scored.
- **preference**: blind pairwise judgement (prereg, section 5).

## Evidence

As v3. Every model answer lists `evidence`: repo paths that prove each field. The scorer reports the share that exist. The scripts' evidence is their `source` fields.

## Open

- Spot-check items 7 and 9 (above) wait on the owner.
- #441: a walk that gets past a login by changing the app. Open: does that walk count as showing the screens in all four views (UX, UI, Arch, Passport evidence), or only in the UX view.
- v4 is untested. Running it needs a fresh held-out draw of repos neither B nor D saw, truth written with this file before any arm runs, and the harness reading this file (its SHOWN line list gains Product in a package and Walk; ui and stack become sets).
