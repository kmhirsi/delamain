# Six repos, read by Delamain

Delamain opens on any git repo and draws three pictures of it before you change a line:

- **Architecture**: the parts of the code, what each one offers the others, and where they reach around each other.
- **UX**: the real app, walked in a browser. Every place it has, and the control that leads there.
- **UI**: the colours, type, spacing and components found in the code, and how closely the code follows its own tokens.

These are six public repos we had no part in. The shots are the app as it opens, with two things hidden: the usage meter and the assistant.

| Repo                                                   | What it is              | Size                       | Cost of the map | Views                               |
| ------------------------------------------------------ | ----------------------- | -------------------------- | --------------- | ----------------------------------- |
| [Excalidraw](https://github.com/excalidraw/excalidraw) | Whiteboard, React       | 1,263 files, 347,076 lines | $3.18           | [Architecture, UX, UI](#excalidraw) |
| [AstroPaper](https://github.com/satnaing/astro-paper)  | Blog theme, Astro       | 153 files, 15,243 lines    | $1.27           | [Architecture, UX, UI](#astropaper) |
| [Hextris](https://github.com/Hextris/hextris)          | Browser game, no build  | 74 files, 6,115 lines      | $0.63           | [Architecture, UX, UI](#hextris)    |
| [lazygit](https://github.com/jesseduffield/lazygit)    | Terminal app, Go        | 2,835 files, 667,966 lines | $3.02           | [Architecture](#lazygit)            |
| [bat](https://github.com/sharkdp/bat)                  | Command-line tool, Rust | 1,018 files, 124,401 lines | $1.83           | [Architecture](#bat)                |
| [Requests](https://github.com/psf/requests)            | Library, Python         | 130 files, 28,183 lines    | $0.76           | [Architecture](#requests)           |

Only the map costs money: an agent reads the repo once and names its parts in a `MAP.md`, linked under each repo. The lines, counts and findings are then computed from the code. The UX walk and the UI reading use no model at all.

## Excalidraw

Commit [`339dc59`](https://github.com/excalidraw/excalidraw/commit/339dc59), MIT. [MAP.md](excalidraw/MAP.md)

![The architecture of Excalidraw](excalidraw/architecture.webp)

**Architecture.** The editor sits in front of a wide `Element` package that nearly everything uses. Five of the 13 parts have clear contracts. There are 12 cycles, and 22 uses go around an interface, for example from the editor into `Element` and `Math`. Those are the orange lines.

![The places of Excalidraw](excalidraw/ux.webp)

**UX.** The walk found 23 places and 22 ways between them: the tools, the colour pickers, the help, and the dialog that starts a shared room. Excalidraw gives most of these states no title of their own, so many cards carry the same name.

![The colours of Excalidraw](excalidraw/ui.webp)

**UI.** 164 tokens and 3,123 values in 342 files, read in 1.3 seconds. The reading flags 114 near duplicates.

## AstroPaper

Commit [`217c4e3`](https://github.com/satnaing/astro-paper/commit/217c4e3), MIT. [MAP.md](astro-paper/MAP.md)

![The architecture of AstroPaper](astro-paper/architecture.webp)

**Architecture.** Eight parts, six with clear contracts, and no cycles. Pagefind, Google Fonts and GitHub are drawn as what they are: things the site needs that are not in the repo.

![The places of AstroPaper](astro-paper/ux.webp)

**UX.** The walk found 31 places and 25 ways between them, and met one script error on the way.

![The colours of AstroPaper](astro-paper/ui.webp)

**UI.** Nine tokens cover nearly every colour. Out of 1,015 pieces of text measured on the real pages, three are too faint to read comfortably.

## Hextris

Commit [`3f4847d`](https://github.com/Hextris/hextris/commit/3f4847d), GPL-3.0. [MAP.md](hextris/MAP.md)

![The architecture of Hextris](hextris/architecture.webp)

**Architecture.** The scripts never import each other. `index.html` loads them in order and they share globals, so the map follows those globals instead. The larger half of the picture is outside the repo: fonts, analytics, ads, app stores and a score server.

![The places of Hextris](hextris/ux.webp)

**UX.** One place. The game is drawn on a canvas, and the only two controls the walk could see lead out of the app, so it stopped at the start screen. The walk also noticed that this screen is wider than a phone.

![The colours of Hextris](hextris/ui.webp)

**UI.** Fifteen colours and two tokens: the palette lives in the code as plain values. That is what the low grade measures. It says nothing about how good the game looks.

## lazygit

Commit [`94f5b54`](https://github.com/jesseduffield/lazygit/commit/94f5b54), MIT. [MAP.md](lazygit/MAP.md)

![The architecture of lazygit](lazygit/architecture.webp)

**Architecture.** The largest of the six. 148 uses go around an interface, drawn in orange. The dashed amber lines lead to the five parts that declare no interface.

**UX.** There is no web app to walk, and the view says so. Walking a terminal app is not built yet.

## bat

Commit [`b6818f5`](https://github.com/sharkdp/bat/commit/b6818f5), MIT or Apache-2.0. [MAP.md](bat/MAP.md)

![The architecture of bat](bat/architecture.webp)

**Architecture.** A command line and a library over the same core. Most of the files are syntaxes and test data, which the map keeps apart from the code that runs.

**UX.** No web app to walk.

## Requests

Commit [`76dfda3`](https://github.com/psf/requests/commit/76dfda3), Apache-2.0. [MAP.md](requests/MAP.md)

![The architecture of Requests](requests/architecture.webp)

**Architecture.** The public API opens a session, the session goes through a transport adapter, and everything rests on a few shared foundations. Three cycles run between those layers.

**UX and UI.** A library has no screens, so both views stay empty and say why.

## Make your own

```bash
git clone https://github.com/Hextris/hextris
cd hextris
npx github:kmhirsi/delamain webui
```

Open **Architecture** and let the agent write the map. Open **UX** and press **Capture the screens**; the walk starts the app on your machine, so only do this with a repo you trust. **UI** fills in on its own.

To take the same shots from a checkout of Delamain, with Chrome installed:

```bash
node demo/shoot.mjs <clone> <out dir>
```

The maps, all but Excalidraw's, come from [our study of how to read a repo we did not write](../docs/studies/discovery-benchmark.md), which also covers where the reading still goes wrong.
