# Discovery codebook

Version 1, frozen before any held-out arm runs. Truth is written with this file. The model prompts paste the "Rule" lines verbatim. The scorer applies the "Score" lines. A field's value set is closed: an answer outside it scores 0 for that field.

## Passport

**kind** (one value). Kinds: Operating system kernel, Mobile app, Desktop app, Firmware, Web app, Command-line tool, Service, Library, Codebase.

- Rule: what the repo's main deliverable is, the thing its README and build put first. A web page or site a person opens in a browser is a Web app, a static site included. A server with no pages of its own (an API, a daemon, a bot) is a Service. Code other programs import is a Library, even if it also ships a small command. A program run from a terminal, full-screen terminal UIs included, is a Command-line tool. An app a person installs on a computer is a Desktop app; on a phone, a Mobile app. Codebase only when none fits.
- Tie-break: a cross-platform app with mobile and desktop or web targets is the first in this order whose folder or build target exists: Mobile app, Desktop app, Web app.
- Truth may list any-of kinds for a hybrid, written before any arm runs.
- Score: 1 if the answer is in truth's any-of list, else 0.

**devices** (set). Devices: The machine itself (kernel), Android phone or tablet, iPhone or iPad, Phone, Desktop app, Browser, Terminal on a PC, Server or container, Microcontroller.

- Rule: every place a person uses what the repo builds. Browser: it renders pages in a browser. Server or container: it runs as a server or ships a Dockerfile or deploy config for one. Terminal on a PC: it is run from a terminal. Desktop app: it opens its own window on a computer. Android phone or tablet / iPhone or iPad: an android/ or ios/ folder or a store target exists. Phone: a mobile framework (Flutter, React Native, Expo) with no android/ or ios/ folder. A library has no devices.
- Score: Jaccard of the answer set and truth set (both empty = 1).

**os** (set). OS: Linux, Windows, macOS, Android, iOS, FreeBSD, Any system with a web browser, Any system the runtime supports.

- Rule: the operating systems the repo builds, tests or releases for, named by its CI runners, release targets, platform folders or manifests. With none named: a Web app is "Any system with a web browser"; anything on an interpreted or managed runtime (Node.js, Python, JVM, .NET, Dart VM, Ruby, PHP) is "Any system the runtime supports". Android and iOS count only for mobile targets.
- Score: Jaccard.

**cpu** (set). CPU: x86-64, ARM64, ARMv7, x86, RISC-V 64, POWER, s390x, WebAssembly, Any CPU the runtime supports.

- Rule: CPU families named by release targets, CI matrices or build configs. With none named: "Any CPU the runtime supports".
- Score: Jaccard.

**ships** (set). Ships: npm package, Python package, Rust binary, Rust crate, Go binary, Go module, Android app, iOS app, Container image, Kernel image, Command.

- Rule: what the repo publishes or builds for others to install: a registry package (package.json without `"private": true` and with a name; pyproject or setup.py with a name; Cargo package; Go module path), a release binary (release workflow or goreleaser), a store app (Android or iOS app config), a container image (Dockerfile). "Command" when it installs a named command (bin entry, console script, [[bin]]). Empty when it publishes nothing.
- Score: Jaccard.

**languages** (set). Any programming language name.

- Rule: programming languages of the tracked source files, counted when they hold at least 5% of the source files or hold the main entry file. Markup, style and data formats are not counted: HTML, CSS, SCSS, Sass, Less, JSON, YAML, TOML, XML, Markdown. Names: TypeScript, JavaScript, Python, Rust, Go, C, C++, C#, Java, Kotlin, Swift, Objective-C, Dart, Ruby, PHP, Shell, Vue, Svelte, Astro, HCL, Lua, Elixir, Scala.
- Score: Jaccard, names compared case-blind.

**about** (one sentence).

- Rule: one plain sentence on what the repo is for, from its files.
- Score: 1 if the blind judge says it is correct and specific to this repo, else 0. The judge sees the sentence, the truth note and the README, never the arm.

## UX

**class** (one value). Classes: web, web-needs-database, web-needs-env, web-needs-login, terminal, emulator, electron, screen-capture, none.

- Rule: what a walk of the user interface needs from a fresh clone **after its packages are installed** by the install procedure below. web: it starts and shows its screens in a browser. web-needs-database: it needs a database or another server running first. web-needs-env: it needs a secret or API key in its environment first. web-needs-login: its screens are behind a login with no way in without an account. terminal: a command-line or terminal UI program. emulator: a mobile app. electron: an Electron desktop app. screen-capture: another desktop app. none: no screens of its own.
- Tie-break: the first blocker met on the way to the first screen.
- Install procedure: the repo's lockfile manager (`npm ci`, `pnpm install --frozen-lockfile`, `yarn install --frozen-lockfile`, else `npm install`), 10 minutes at most. Other ecosystems: no install.
- Truth for web apps: by running, in a fresh copy, the install procedure and then the repo's documented dev or start command, and opening the first page. The observed blocker is the class.
- Score: 1 if equal, else 0. Reported on two sets apart: **web** (repos whose truth class starts with web) and **routing** (the rest, where the class follows from Passport kind).

## UI

Scored only on repos whose truth ui is screen or terminal.

**ui** (one value): screen, terminal, none.

- Rule: screen if it draws screens (web, desktop, mobile); terminal if its UI is a terminal; none otherwise.

**stack** (one value). Stacks: HTML, React, Next.js, Vue, Nuxt, Svelte, SvelteKit, Angular, Astro, Solid, Lit, Django templates, Jinja templates, Rails views, PHP templates, Electron, Qt, GTK, WinUI or WPF, SwiftUI, UIKit, Jetpack Compose, Android Views, Flutter, React Native, Terminal, Other.

- Rule: the framework that draws the screens. A meta-framework is named over its base (Next.js over React). An Electron app is Electron. A terminal UI is Terminal. Server-rendered templates are named by their engine.
- Score: 1 if in truth's any-of list, else 0.

**styling** (one value). Styling: Tailwind, CSS modules, plain CSS, Sass, CSS-in-JS, platform widgets, terminal colours, none.

- Rule: how the screens get their look; the one most screens use. Native toolkits and Flutter are platform widgets.
- Score: 1 if in truth's any-of list, else 0.

**themes** (one value): none, light only, dark only, light and dark, more than two.

- Rule: the colour themes a user can get, by a switch or by the system setting. One fixed look is "light only" or "dark only" by its background; "none" only with no screens.
- Score: 1 if equal, else 0.

**tokens** (set of repo paths).

- Rule: the files that define the named colours the screens use: CSS custom properties, a theme or colour file, a Tailwind theme. Empty if colours are only written inline.
- Score: 1 if the answer names at least one truth file and no path that does not exist, else 0.

## Arch

The map is the production `docs/MAP.md` the `map-codebase` skill writes.

- **Gate**: the production parser reads it; coverage (source files on a part) at least 95%; no named path that does not exist.
- **entry**: truth lists the repo's entry files (one per surface it declares: each main, page, activity or binary). Score: share of them placed on a part whose part, area or group line carries a `Surface:`.
- **outside**: truth lists the outside systems the code reaches (databases, services, commands it spawns, network APIs), from manifests and the calls that reach them. Score: share named in the map's `Outside` section (any-of names). Entries not in truth are counted and reported, not scored.
- **straddle**: share of parts whose files fall in more than one unit the repo declares (workspace package, crate, module, package folder). Reported, not scored.
- **preference**: blind pairwise judgement, below.

## Evidence

Every model answer lists `evidence`: repo paths that prove it. The scorer reports the share that exist. The scripts' evidence is their `source` fields.
