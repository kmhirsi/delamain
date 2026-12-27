# Nine repos, read by Delamain

Delamain opens on any git repo and draws three pictures of it before you change a line:

- **Architecture**: the parts of the code, what each one offers the others, and where they reach around each other.
- **UX**: the real app, walked in a browser. Every place it has, and the control that leads there.
- **UI**: the colours, type, spacing and components found in the code, and how closely the code follows its own tokens.

These are nine public repos we had no part in. Three are among the largest there are, and one of those, Linux, has no screen to open at all. Four things are hidden in the shots: the usage meter, the assistant, the time of the last look at GitHub, and the question a new repo gets about how to set Delamain up.

| Repo                                                   | What it is               | Size                           | Cost of the map | Views                               |
| ------------------------------------------------------ | ------------------------ | ------------------------------ | --------------- | ----------------------------------- |
| [VS Code](https://github.com/microsoft/vscode)         | Code editor, TypeScript  | 21,770 files, 7,579,272 lines  | $3.26           | [Architecture, UX, UI](#vs-code)    |
| [Grafana](https://github.com/grafana/grafana)          | Dashboards, Go and React | 25,599 files, 5,688,560 lines  | $3.29           | [Architecture, UX, UI](#grafana)    |
| [Linux](https://github.com/torvalds/linux)             | Kernel, C                | 98,370 files, 45,246,680 lines | $4.64           | [Architecture](#linux)              |
| [Excalidraw](https://github.com/excalidraw/excalidraw) | Whiteboard, React        | 1,263 files, 347,076 lines     | $3.18           | [Architecture, UX, UI](#excalidraw) |
| [AstroPaper](https://github.com/satnaing/astro-paper)  | Blog theme, Astro        | 153 files, 15,243 lines        | $1.27           | [Architecture, UX, UI](#astropaper) |
| [Hextris](https://github.com/Hextris/hextris)          | Browser game, no build   | 74 files, 6,115 lines          | $0.63           | [Architecture, UX, UI](#hextris)    |
| [lazygit](https://github.com/jesseduffield/lazygit)    | Terminal app, Go         | 2,835 files, 667,966 lines     | $3.02           | [Architecture](#lazygit)            |
| [bat](https://github.com/sharkdp/bat)                  | Command-line tool, Rust  | 1,018 files, 124,401 lines     | $1.83           | [Architecture](#bat)                |
| [Requests](https://github.com/psf/requests)            | Library, Python          | 130 files, 28,183 lines        | $0.76           | [Architecture](#requests)           |

Only the map costs money: an agent reads the repo once and names its parts in a `MAP.md`, linked under each repo. The maps of the three large repos are too long for GitHub to show as a page; it offers the raw file. The lines, counts and findings are then computed from the code. The UX walk and the UI reading use no model at all.

The cost barely follows the size. Past 4,000 source files the agents place folders instead of files, so the map of Linux, with over 600 times the files of AstroPaper, costs under four times as much.

**How to read an architecture.** The columns go from what the user touches, on the left, to what everything rests on, and then to what is not in the repo. A grey block is a file, as large as its lines. The map opens without lines; pointing at a part draws its own, with the number of uses on each. A grey line goes through the interface of a part, an orange one goes around it, and a dashed amber one leads to a part that declares no interface.

## VS Code

Commit [`8234b3c`](https://github.com/microsoft/vscode/commit/8234b3c8), MIT. [MAP.md](vscode/MAP.md)

![The architecture of VS Code](vscode/architecture.webp)

**Architecture.** 24 parts over 1,699 areas, 17 of them in front of the user. The two parts with the most users are the base library and the code editor. The tall grey blocks in "Copilot platform layer" are two data files for counting prompt tokens.

![What the code editor of VS Code uses and who uses it](vscode/architecture-part.webp)

The same map with the pointer on "Code editor".

![The places of VS Code](vscode/ux.webp)

**UX.** The walk opened VS Code in a browser and found 63 places: the views of the side bar, the menus, the pickers, the profile dialog and the first steps. All of it lives at one address and keeps the title of the side bar, so the map draws one group, "Explorer". Time ran out before the light theme on a phone.

![The colours of VS Code](vscode/ui.webp)

**UI.** 1,165 tokens and 26,491 values in 2,289 files, read in 17 seconds. Its colour themes ship in the same repo, so 8,170 pairs of tokens are nearly the same colour.

## Grafana

Commit [`fe71560`](https://github.com/grafana/grafana/commit/fe71560c), release 13.4.1, AGPL-3.0. [MAP.md](grafana/MAP.md)

![The architecture of Grafana](grafana/architecture.webp)

**Architecture.** 23 parts in two languages: a React front, and Go services behind it. Nearly every service rests on "Server core, database and infrastructure".

![What the data queries of Grafana use and who uses them](grafana/architecture-part.webp)

The same map with the pointer on "Data queries and data source backends".

![The places of Grafana](grafana/ux.webp)

**UX.** The walk found 106 places in a running Grafana with a sample dashboard, and 215 ways it pressed. It held back 383 requests that could have saved something. Some names are poor: a page that has no heading yet is called "- Grafana". Time ran out before the phone sizes.

![The colours of Grafana](grafana/ui.webp)

**UI.** 460 tokens and 9,929 values in 3,343 files, read in 13 seconds. The low grade measures colours and sizes written by hand beside the tokens.

## Linux

Commit [`a79543c`](https://github.com/torvalds/linux/commit/a79543c10), GPL-2.0. [MAP.md](linux/MAP.md)

![The architecture of Linux](linux/architecture.webp)

**Architecture.** 24 parts over 2,541 areas. "Shared headers, library and Rust support" carries all the rest: each of the 23 other parts uses it. 51 cycles run between the parts. None of them declares an interface in the map, so every line that crosses from one part to another is dashed amber.

![What the networking stack of Linux uses and who uses it](linux/architecture-part.webp)

The same map with the pointer on "Networking stack".

A kernel has no screen to open, so there is nothing to walk and no UX or UI view to show. The reading takes several minutes and about 9 GB of memory the first time; after that the map is saved.

We also tried Chromium, with 526,620 files. The agents wrote its map for $4.21, but the reading of its code did not fit in the memory of our PC, so it is not here.

## Excalidraw

Commit [`339dc59`](https://github.com/excalidraw/excalidraw/commit/339dc59), MIT. [MAP.md](excalidraw/MAP.md)

![The architecture of Excalidraw](excalidraw/architecture.webp)

**Architecture.** The pointer is on "Editor". It leans on a wide `Element` package 1,420 times, and that package rests on `Common` and `Math`. Eight of the 13 parts declare an interface, and 12 cycles run between them. The orange lines are the uses that go around an interface, from the editor into `Element` and `Math`.

![The places of Excalidraw](excalidraw/ux.webp)

**UX.** The walk found 17 places: the tools, the help, and the dialog that starts a shared room. Excalidraw gives most of these states no title of their own, so many cards carry the same name.

![The colours of Excalidraw](excalidraw/ui.webp)

**UI.** 164 tokens and 3,123 values in 342 files, read in 1.8 seconds. The reading flags 114 near duplicates.

## AstroPaper

Commit [`217c4e3`](https://github.com/satnaing/astro-paper/commit/217c4e3), MIT. [MAP.md](astro-paper/MAP.md)

![The architecture of AstroPaper](astro-paper/architecture.webp)

**Architecture.** Eight parts and no cycles, with the pointer on "Posts". Three of the parts declare an interface. Pagefind, Google Fonts and GitHub are drawn as what they are: things the site needs that are not in the repo.

![The places of AstroPaper](astro-paper/ux.webp)

**UX.** The walk pressed 45 controls and found 23 places. It met no script error. Time ran out before the phone sizes.

![The colours of AstroPaper](astro-paper/ui.webp)

**UI.** Nine tokens cover nearly every colour. Out of 662 pieces of text measured on the real pages, 17 are too faint to read comfortably.

## Hextris

Commit [`3f4847d`](https://github.com/Hextris/hextris/commit/3f4847d), GPL-3.0. [MAP.md](hextris/MAP.md)

![The architecture of Hextris](hextris/architecture.webp)

**Architecture.** The pointer is on "Game rules". The scripts never import each other. `index.html` loads them in order and they share globals, so the map follows those globals instead. The larger half of the picture is outside the repo: fonts, analytics, ads, app stores and a score server.

![The places of Hextris](hextris/ux.webp)

**UX.** One place. The game is drawn on a canvas, and the only two controls the walk could see lead out of the app, so it stopped at the start screen. The walk also noticed that this screen is wider than a phone.

![The colours of Hextris](hextris/ui.webp)

**UI.** Fifteen colours and two tokens: the palette lives in the code as plain values. That is what the low grade measures. It says nothing about how good the game looks.

## lazygit

Commit [`94f5b54`](https://github.com/jesseduffield/lazygit/commit/94f5b54), MIT. [MAP.md](lazygit/MAP.md)

![The architecture of lazygit](lazygit/architecture.webp)

**Architecture.** The pointer is on "UI workings". It rests on four parts that declare no interface, so nearly all its lines are dashed amber, and the terminal UI alone uses it 4,063 times.

**UX.** There is no web app to walk, and the view says so. Walking a terminal app is not built yet.

## bat

Commit [`b6818f5`](https://github.com/sharkdp/bat/commit/b6818f5), MIT or Apache-2.0. [MAP.md](bat/MAP.md)

![The architecture of bat](bat/architecture.webp)

**Architecture.** A command line and a library over the same core; the pointer is on the library. Most of the files are syntaxes and test data, which the map keeps apart from the code that runs.

**UX.** No web app to walk.

## Requests

Commit [`76dfda3`](https://github.com/psf/requests/commit/76dfda3), Apache-2.0. [MAP.md](requests/MAP.md)

![The architecture of Requests](requests/architecture.webp)

**Architecture.** The public API opens a session, the session goes through a transport adapter, and everything rests on a few shared foundations. The pointer is on "Sessions". Three cycles run between those layers.

**UX and UI.** A library has no screens, so both views stay empty and say why.

## Make your own

```bash
git clone https://github.com/Hextris/hextris
cd hextris
npx @kmhirsi/delamain webui
```

Open **Architecture** and let the agent write the map. Open **UX** and press **Capture the screens**; the walk starts the app on your machine, so only do this with a repo you trust. **UI** fills in on its own.

An app that needs more than one command to start, as VS Code and Grafana do, you start yourself. Then give the walk its address:

```bash
npx @kmhirsi/delamain journeys --url http://localhost:3000 --reads /api/ds/query
```

The walk holds back every request that could save something. `--reads` lets one path through, for an app that reads its data by POST. In an app you started yourself it also leaves out the controls whose words could change data, such as "Delete" or "Restart". An app that saves when a page is only opened still saves, so give it one you can lose.

To take the same shots from a checkout of Delamain, with Chrome installed:

```bash
node demo/shoot.mjs <clone> <out dir> [part to point at]
```

The maps of AstroPaper, Hextris, lazygit, bat and Requests come from [our study of how to read a repo we did not write](../docs/studies/discovery-benchmark.md), which also covers where the reading still goes wrong.
