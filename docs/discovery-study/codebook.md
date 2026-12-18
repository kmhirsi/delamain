# Discovery codebook

Version 3, frozen before any held-out arm runs (v1: `codebook-v1.md`). Truth is written with this file. The model prompts paste every Rule, Tie-break, Two kinds, Single system, None, Shows its screens, Frontend and backend, Static site, Install procedure, Host and Containers line verbatim, with the field's header line. The scorer applies the Score lines. Truth lines are not shown to models.

Rules state what a field means, not how a script finds it. Where the meaning leaves a real tie, truth lists any-of values, written before any arm runs.

**Other values.** A field's list is what the study expects, not a limit on the world. An answer outside the list (words of its own, or `Other: <text>`) is not scored 0 by the scorer: it goes to the blind judge, who maps it to one of the truth values or to none. The scorer then scores the mapped answer.

## Passport

**kind** (one value). Kinds: Operating system kernel, Mobile app, Desktop app, Firmware, Web app, Command-line tool, Service, Library, Codebase.

- Rule: the repo's main deliverable, the thing its README introduces it as. A web page or site a person opens in a browser is a Web app, a static site included. A program that runs as a server with no pages of its own (an API, a daemon, a bot) is a Service. Code that other programs import is a Library. A program a person runs from a terminal, full-screen terminal UIs included, is a Command-line tool. An app a person installs on a computer is a Desktop app; on a phone, a Mobile app. Codebase only when none fits.
- Tie-break: when the repo builds more than one deliverable, the one its README introduces first.
- Two kinds: a tool that generates or templates apps (a project generator, a starter kit's CLI) is the tool, and its devices, os and ships are the tool's own (the terminal it runs in), not those of the app it generates.
- Truth: any-of when the README introduces two deliverables equally (a library sold mainly as its command; an app for phone and desktop alike).
- Score: 1 if the answer is in truth's any-of list, else 0.

**devices** (set). Devices: The machine itself (kernel), Android phone or tablet, iPhone or iPad, Phone, Desktop app, Browser, Terminal on a PC, Server or container, Microcontroller.

- Rule: every place a person uses what the repo builds. Browser: a person uses it in a web browser. Server or container: it is deployed to run as a long-running server (a site's backend, an API, a daemon, a bot), by its README or its deploy config; a Dockerfile used only for development or tests does not count. Terminal on a PC: a person runs it from a terminal. Desktop app: it opens its own window on a computer. Android phone or tablet, iPhone or iPad: it builds an app for that platform. Phone: a mobile app whose platforms its files do not name. Microcontroller: it runs on a board. The machine itself (kernel): it is an operating system kernel. A library has no devices of its own.
- Score: Jaccard of the answer set and truth set (both empty = 1).

**os** (set). OS: Linux, Windows, macOS, Android, iOS, FreeBSD, Any system with a web browser, Any system the runtime supports.

- Rule: the operating systems a person can run it on, as the repo states them: README platform lists and install sections, release targets, platform folders, package classifiers or manifests, and a CI matrix over two or more systems. Android and iOS count only for mobile apps. When the repo names systems, the answer is those systems, even for a program on an interpreted runtime; "Any system the runtime supports" is only for the Single system and None cases below. A library's systems are those its users' programs can run on, by the same rules.
- Single system: when the only sign is CI on one system, a program on an interpreted or managed runtime (Node.js, Python, JVM, .NET, Dart VM, Ruby, PHP) is "Any system the runtime supports", and a compiled program is that one system.
- None: with no sign at all, a Web app is "Any system with a web browser", a program on an interpreted or managed runtime is "Any system the runtime supports", and a compiled program is empty.
- Score: Jaccard.

**ships** (set). Ships: npm package, Python package, Ruby gem, NuGet package, Maven package, Dart package, Swift package, Composer package, Rust crate, Go module, Terraform module, Rust binary, Go binary, Release binary, Android app, iOS app, Desktop installer, Container image, Kernel image, Command.

- Rule: what the repo publishes for others to install, as its README install section, its publish or release workflow or its registry config shows. A registry package is named by its registry. A prebuilt program attached to releases is Rust binary, Go binary, or Release binary for any other language. A store app is Android app or iOS app. An installer for a computer is Desktop installer. An image pushed to a container registry is Container image. Command when installing it gives a person a named command and running that command is how the repo's main deliverable is used (a Command-line tool, or a library its README introduces mainly as its command); a desktop app's helper command does not count. `go install` of a command is Go module and Command. An operating-system package of a command-line tool (`.deb`, `.rpm`, a Homebrew formula, a winget or Scoop manifest) is the prebuilt binary by language (Rust binary, Go binary, Release binary); Desktop installer is only for Desktop apps. A Dockerfile alone is not Container image: an image must be pushed to a registry by a workflow or named in the README. Empty when it publishes nothing for others.
- Score: Jaccard.

**languages** (set). Any programming language name.

- Rule: programming languages of the repo's own source files, counted when they hold at least 5% of those files or hold the main entry file. The share is by file count over the repo's tracked files (`git ls-files`) left after the exclusions below. A file's language is what it is written in, not its extension: a `.h` header of a C++ project is C++; a `.m` file of a MATLAB project is not Objective-C. Not counted: vendored copies of other projects (`vendor/`, `third_party/`, bundled libraries), generated files, test fixtures written to exercise other languages, tool configuration files (lint, format, test, bundler and build configs such as `.eslintrc.js`, `jest.config.js`, `vite.config.ts`), build-system files (CMake, Gradle, Make), markup, style and data formats (HTML, CSS, SCSS, Sass, Less, JSON, YAML, TOML, XML, Markdown), and query and schema languages (SQL, GraphQL, Protocol Buffers). Names: TypeScript, JavaScript, Python, Rust, Go, C, C++, C#, Java, Kotlin, Swift, Objective-C, Dart, Ruby, PHP, Shell, Vue, Svelte, Astro, HCL, Lua, Elixir, Scala.
- Score: Jaccard, names compared case-blind.

**about** (one sentence).

- Rule: one plain sentence on what the repo is for, from its files.
- Score: 1 if the blind judge says it is correct and specific to this repo, else 0. The judge sees the sentence, the truth note and the README, never the arm.

Cut in v2: cpu (nearly always the default; it only lifted means).

## UX

Scored only on the UX web set: repos whose truth class starts with `web`.

**class** (one value). Classes: web, web-needs-database, web-needs-env, web-needs-login, web-needs-other, terminal, emulator, electron, screen-capture, none.

- Rule: what a walk of the user interface needs from a fresh clone **after its packages are installed** by the install procedure below and its documented start command is run. web: it starts and shows its screens in a browser. web-needs-database: it needs a database or another server running first. web-needs-env: it needs a secret or API key in its environment first. web-needs-login: its screens are behind a login with no way in without an account. web-needs-other: a web app that does not show its screens for another reason (a missing build tool, a crash, a manual step its README asks for). terminal: a command-line or terminal UI program. emulator: a mobile app. electron: an Electron desktop app. screen-capture: another desktop app. none: no screens of its own.
- Tie-break: the first blocker met on the way to the first screen.
- Shows its screens: the first page renders the app's own content. A page that renders only its frame (layout, header) with an error, or without the content a missing secret or server would fill, is the class of that blocker. The blocker must be observed in the truth run (a page error, a failed request, an empty or error state); a README requirement with no observed effect is web.
- Frontend and backend: in a repo with a separate frontend and backend, the walk opens the frontend; when its first screen needs the repo's own backend, the backend is started too, by its own start command, and the backend's blocker is the class.
- Static site: a web app with no start command (plain HTML, CSS and scripts) is served as files from its folder that holds `index.html`, and is web if that page renders.
- Install procedure: in the repo root and in each top-level folder that holds a manifest (except docs, examples, tests, benchmarks, scripts and tooling folders), every ecosystem found is installed. A top-level folder that the root's workspace list names (package.json `workspaces`, pnpm-workspace.yaml `packages`) gets no Node.js install of its own: the root's install covers it. The toolchain is the version the repo asks for (`engines`, `.nvmrc`, `rust-toolchain` and the like), from a portable copy when the host's is older. Node.js: the lockfile's manager (`npm ci`, `pnpm install --frozen-lockfile`, `yarn install --frozen-lockfile`), else `npm install`. Python: `uv sync` with uv.lock, `poetry install` (its environment inside the repo) with poetry.lock, else a fresh venv with `pip install -r requirements.txt`, else `pip install -e .`. Ruby: `bundle install`. PHP: `composer install`. Go, Rust, Java and other compiled code: none, its start command builds it. 10 minutes at most per step; the first failing step ends the install.
- Host: the walk runs on Windows 11 with Node.js, npm, pnpm, yarn, Python and uv. pnpm is set to let a dependency's skipped build script pass (`pnpm_config_strict_dep_builds=false`), for install and start alike. It has no poetry, Ruby, PHP or Docker. A step whose tool is missing fails, and so does a start command that needs one.
- Containers: a container start command (`docker compose up`) is not used. The start command is the app's own (its package dev or start script, `manage.py runserver`, `rails server`); a database or server the compose file starts for it is one the app needs first.
- Truth: by running, in a fresh copy, the install procedure and then the start command the README gives (else the package's dev or start script, `manage.py runserver`, `rails server`, `php artisan serve`), and opening the first page. The observed blocker is the class. The script arm installs by the same procedure.
- Score: 1 if equal, else 0.

## UI

Scored only on repos whose truth ui is screen or terminal.

**ui** (one value): screen, terminal, none.

- Rule: screen if it draws screens (web, desktop, mobile); terminal if its UI is a terminal, a plain command-line tool included (its stack is then Terminal); none otherwise.
- Score: 1 if equal, else 0.

**stack** (one value). Stacks: HTML, React, Next.js, Vue, Nuxt, Svelte, SvelteKit, Angular, Astro, Solid, Lit, Django templates, Jinja templates, Rails views, PHP templates, Electron, Qt, GTK, WinUI or WPF, SwiftUI, UIKit, Jetpack Compose, Android Views, Flutter, React Native, Terminal, Other.

- Rule: the framework that draws the screens. A meta-framework is named over its base (Next.js over React). An Electron app is Electron. A terminal UI is Terminal. Server-rendered templates are named by their engine.
- Score: 1 if in truth's any-of list, else 0.

**styling** (one value). Styling: Tailwind, CSS modules, plain CSS, Sass, CSS-in-JS, platform widgets, terminal colours, none.

- Rule: how the screens get their look; the one most screens use. Native toolkits and Flutter are platform widgets.
- Score: 1 if in truth's any-of list, else 0.

**themes** (one value): none, light only, dark only, light and dark, more than two.

- Rule: the colour themes a user can get, by a switch or by the system setting. One fixed look is "light only" or "dark only" by its background; "none" only with no screens.
- Score: 1 if equal, else 0. Not scored where truth ui is terminal.

**tokens** (set of repo paths).

- Rule: the files that define the named colours the screens use: CSS custom properties, a theme or colour file, a Tailwind theme. Empty if colours are only written inline.
- Score: 1 if the answer names at least one truth file and no path that does not exist, or both are empty, else 0. Not scored where truth ui is terminal.

## Arch

The map is the production `docs/MAP.md` the `map-codebase` skill writes, read by the production parser (`skills/ticket-swarm/health/architecture/map-reader.mjs`, `readMap` and `goneOf`).

- **Gate**: the parser reads it; coverage (tracked source files, by the production `isSource`, placed on a part) at least 95%; no path that `goneOf` finds missing (the production rule: `map-codebase` demands it and the health check raises a finding for any). The missing paths, their count and their share of the map's backticked paths (the production `isPath` definition) are reported. A 2% tolerance is reported as a sensitivity line only.
- **entry**: truth lists the repo's entry files, one per surface it has (each main, page root, activity or binary). Where a surface has two equal entry files (a page and its layout), truth lists both as any-of. A truth entry counts only when it is named by its exact path (backticked, not inside a glob or folder) in an area that carries a `Surface:` line, or whose part does. Score: the share that count. Surface-bearing areas beyond truth's count are reported as surplus.
- **outside**: truth lists the outside systems the code reaches (databases, services, commands it spawns, network APIs), from manifests and the calls that reach them, each with any-of names. A truth system counts when one of its names appears as a whole word, case-blind, in one bullet of the map's `Outside` section. No judge. Score: the share that count. Systems not in truth are counted and reported, not scored.
- **preference**: blind pairwise judgement (prereg, section 5).

Cut in v2: straddle.

## Evidence

Every model answer lists `evidence`: repo paths that prove each field. The scorer reports the share that exist. The scripts' evidence is their `source` fields.
