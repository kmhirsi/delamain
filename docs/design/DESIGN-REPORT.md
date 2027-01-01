# Design report: delamain

> [!TIP]
> **Clean.** delamain: grade **B** (81 / 100).
> Failing: too many or near-duplicate colours; inline styles; raw escape codes.
>
> - Replace raw escape codes with the styling library or one shared helper module.
> - Merge near-identical tokens, starting with --cb-lang-markdown and --ansi-bright-white.
> - Move inline style values into classes that use the tokens.

Generated 2027-01-01 at `3188fd69` by `delamain design`. The full spec is in `design-spec.json` next to this file. The sections below follow the UI view of the Delamain Web UI.

## Summary

|                     |                                                                                  |
| ------------------- | -------------------------------------------------------------------------------- |
| Kind                | mixed                                                                            |
| Surfaces            | Web (CSS and markup) (84), Command line output (11), Canvas or WebGL drawing (9) |
| Files read          | 120 of 1259 (1357 tests, docs, fixtures and other non-product files left out)    |
| Design values found | 8575                                                                             |
| Tokens              | 72 colour, 8 space, 5 radius, 3 size, 0 font                                     |
| Distinct colours    | 76                                                                               |
| Design docs         | -                                                                                |

## Sections

| Group       | Section                                       | State           | Open              |
| ----------- | --------------------------------------------- | --------------- | ----------------- |
| Identity    | [Mark](#mark)                                 | 🟡 Partly found | 1 gap             |
| Identity    | [Wordmark and lockups](#wordmark-and-lockups) | 🟡 Partly found | 1 gap             |
| Foundations | [Colour](#colour)                             | ❌ Failing      | 2 findings        |
| Foundations | [Type](#type)                                 | ✅ Complete     | -                 |
| Foundations | [Space and shape](#space-and-shape)           | ✅ Complete     | -                 |
| Expression  | [Components](#components)                     | 🟡 Partly found | 1 gap             |
| Expression  | [Motion and sound](#motion-and-sound)         | ✅ Complete     | -                 |
| Expression  | [Words](#words)                               | 🟡 Partly found | 1 gap             |
| Files       | [Assets](#assets)                             | ✅ Complete     | -                 |
| Exceptions  | [Exceptions](#exceptions)                     | ❌ Failing      | 2 findings, 1 gap |

## Checks

|     | Check                                         | Weight | Score | Finding                                                                                                       |
| --- | --------------------------------------------- | ------ | ----- | ------------------------------------------------------------------------------------------------------------- |
| ✅  | The UI code can be read                       | 10     | 100   | Read Web (CSS and markup), Command line output, Canvas or WebGL drawing.                                      |
| ⚠️  | Design tokens are declared                    | 20     | 90    | 72 colour tokens, 8 spacing tokens, 5 radius tokens, 3 type-size tokens, 0 font tokens.                       |
| ✅  | Colours come from tokens                      | 25     | 100   | 100% of 3239 colour uses go through a token (1 hand-written colour).                                          |
| ❌  | The palette is small and distinct             | 10     | 25    | 76 distinct colours after merging shades closer than ΔE 2.3; 15 near-duplicate token pairs.                   |
| ✅  | Spacing, radius and type sizes follow a scale | 10     | 84    | 99% of 3918 lengths use a token; 13 hand-written lengths sit off the 4-step grid or the declared scale.       |
| ✅  | No copy-pasted rules or components            | 10     | 99    | 18 duplicates among 5729 style rules and 2224 components.                                                     |
| ❌  | Few inline styles                             | 5      | 10    | 108 inline style values.                                                                                      |
| ✅  | Light and dark themes                         | 5      | 100   | Theme switching found (media-light, media-dark, data-theme, color-scheme); 44 colour tokens change per theme. |
| ✅  | Text colours have enough contrast             | 5      | 100   | 5 text and background pairs checked; 0 under 4.5:1.                                                           |
| ✅  | Few font families                             | 5      | 100   | 2 font families named (Delamain Symbols, Cascadia Code).                                                      |
| ✅  | Coloured output respects NO_COLOR and pipes   | 10     | 100   | Raw escape codes are guarded by a NO_COLOR or TTY check.                                                      |
| ❌  | Styling goes through a library or helper      | 10     | 16    | 3 styled calls, 16 raw escape codes.                                                                          |
| ✅  | Status symbols are consistent                 | 5      | 100   | Symbols used: · (4), ✓ (4), ℹ (1), ▶ (1), ✖ (1), ▸ (1), • (1), ⚠ (1), → (1).                                  |
| ✅  | Output uses a small set of colours            | 5      | 100   | 3 colours in output: blue, green, yellow.                                                                     |

## Next steps

1. Replace raw escape codes with the styling library or one shared helper module. _(up to +7)_
2. Merge near-identical tokens, starting with --cb-lang-markdown and --ansi-bright-white. _(up to +6)_
3. Move inline style values into classes that use the tokens. _(up to +4)_
4. Declare the font families as tokens. _(up to +2)_

## Mark

**🟡 Partly found.** The logo, icon and favicon files the product ships, read from the repo.

<img src="../../skills/ticket-swarm/webui/v2/shell/logos/delamain.svg" alt="skills/ticket-swarm/webui/v2/shell/logos/delamain.svg" height="48"> <img src="../../skills/ticket-swarm/webui/v2/shell/logos/delamain-180.png" alt="skills/ticket-swarm/webui/v2/shell/logos/delamain-180.png" height="48">

- `skills/ticket-swarm/webui/v2/shell/logos/delamain.svg`
- `skills/ticket-swarm/webui/v2/shell/logos/delamain-180.png`

2 mark files found, linked from the HTML.

> [!NOTE]
> **Not found: rules for the mark.** The code holds the mark, not how to use it: clear space, smallest size, where it goes, what not to do.
>
> **Next step:** Write those rules into the design doc, next to the mark.

## Wordmark and lockups

**🟡 Partly found.** The product name, set in its own type, beside its mark.

**@kmhirsi/delamain**, from the package.json, set in Delamain Symbols, the first font the code declares. Mark: `skills/ticket-swarm/webui/v2/shell/logos/delamain.svg`.

> [!NOTE]
> **Not found: lockups.** No mark beside the name, and no rules for how the two sit together, were found in the code.
>
> **Next step:** Draw the lockups the product uses (mark and name side by side, mark alone) and keep them as files next to the mark.

## Colour

**❌ Failing.** Every colour token, the colours used in the code grouped by how close they are, and how text sits on its surfaces.

> [!WARNING]
> **Needs work: design tokens are declared.** 72 colour tokens, 8 spacing tokens, 5 radius tokens, 3 type-size tokens, 0 font tokens.
>
> **Next step:** Declare the font families as tokens.

<!-- -->

> [!CAUTION]
> **Failing: the palette is small and distinct.** 76 distinct colours after merging shades closer than ΔE 2.3; 15 near-duplicate token pairs.
>
> - `--cb-lang-markdown`: --cb-lang-markdown #8b949e ≈ --ansi-bright-white #8c959f (ΔE 0.3)
> - `--cb-lang-python`: --cb-lang-python #a371f7 ≈ --ansi-bright-magenta #a475f9 (ΔE 0.9)
> - `--muted`: --muted #59636e ≈ --ansi-bright-black #57606a (ΔE 1)
> - `--grey`: --grey #636c76 ≈ --faint #676f7a (ΔE 1.2)
> - `--chrome`: --chrome #eaeef2 ≈ --line-soft #e4e8ec (ΔE 1.8)
> - `--brand-tier-2`: --brand-tier-2 #0891b2 ≈ --ansi-bright-cyan #3192aa (ΔE 1.9)
>
> **Next step:** Merge near-identical tokens, starting with --cb-lang-markdown and --ansi-bright-white.

### Tokens

| Token                  | Value             | Uses | Declared in                                                  |
| ---------------------- | ----------------- | ---- | ------------------------------------------------------------ |
| `--muted`              | #59636e / #9198a1 | 591  | skills/ticket-swarm/webui/v2/shell/shell.css:22              |
| `--blue`               | #0969da / #4493f8 | 422  | skills/ticket-swarm/webui/v2/shell/shell.css:5               |
| `--line`               | #d0d7de / #30363d | 349  | skills/ticket-swarm/webui/v2/shell/shell.css:20              |
| `--text`               | #1f2328 / #e6edf3 | 263  | skills/ticket-swarm/webui/v2/shell/shell.css:4               |
| `--panel`              | #ffffff / #161b22 | 241  | skills/ticket-swarm/webui/v2/shell/shell.css:18              |
| `--red`                | #cf222e / #f85149 | 220  | skills/ticket-swarm/webui/v2/shell/shell.css:9               |
| `--amber`              | #976500 / #d29922 | 197  | skills/ticket-swarm/webui/v2/shell/shell.css:8               |
| `--line-soft`          | #e4e8ec / #21262d | 191  | skills/ticket-swarm/webui/v2/shell/shell.css:21              |
| `--green`              | #1a7f37 / #3fb950 | 170  | skills/ticket-swarm/webui/v2/shell/shell.css:7               |
| `--canvas`             | #f6f8fa / #0d1117 | 145  | skills/ticket-swarm/webui/v2/shell/shell.css:17              |
| `--raised`             | #f3f5f8 / #1c2128 | 127  | skills/ticket-swarm/webui/v2/shell/shell.css:19              |
| `--faint`              | #676f7a / #838a93 | 99   | skills/ticket-swarm/webui/v2/shell/shell.css:23              |
| `--grey`               | #636c76 / #858d98 | 48   | skills/ticket-swarm/webui/v2/shell/shell.css:3               |
| `--purple`             | #8250df / #a371f7 | 47   | skills/ticket-swarm/webui/v2/shell/shell.css:6               |
| `--shadow-float`       | #00000040         | 46   | skills/ticket-swarm/webui/v2/shell/shell.css:57              |
| `--on-solid`           | #ffffff / #0d1117 | 23   | skills/ticket-swarm/webui/v2/shell/shell.css:24              |
| `--chrome`             | #eaeef2 / #010409 | 18   | skills/ticket-swarm/webui/v2/shell/shell.css:16              |
| `--scrim`              | #0000004d         | 7    | skills/ticket-swarm/webui/v2/shell/shell.css:27              |
| `--tier-1`             | #477502 / #7dae1e | 5    | skills/ticket-swarm/webui/v2/shell/shell.css:10              |
| `--tier-2`             | #077a9a / #1a9dc7 | 5    | skills/ticket-swarm/webui/v2/shell/shell.css:11              |
| `--tier-3`             | #8b2766 / #f94cb6 | 5    | skills/ticket-swarm/webui/v2/shell/shell.css:12              |
| `--primary`            | #1f883d / #238636 | 3    | skills/ticket-swarm/webui/v2/shell/shell.css:25              |
| `--on-primary`         | #ffffff           | 3    | skills/ticket-swarm/webui/v2/shell/shell.css:26              |
| `--cb-around`          | #bc4c00 / #f0883e | 3    | skills/ticket-swarm/webui/v2/views/codebase/codebase.css:387 |
| `--tm-back`            | #ffffff / #0d1117 | 3    | skills/ticket-swarm/webui/v2/views/terminal/terminal.css:11  |
| `--brand-tier-1`       | #4c8c00 / #82c91e | 1    | skills/ticket-swarm/webui/v2/shell/shell.css:13              |
| `--brand-tier-2`       | #0891b2 / #22b8cf | 1    | skills/ticket-swarm/webui/v2/shell/shell.css:14              |
| `--brand-tier-3`       | #c2255c / #e64980 | 1    | skills/ticket-swarm/webui/v2/shell/shell.css:15              |
| `--scrim-deep`         | #000000d9         | 1    | skills/ticket-swarm/webui/v2/shell/shell.css:28              |
| `--cb-logo-plate`      | #ffffff / #e6edf3 | 1    | skills/ticket-swarm/webui/v2/views/codebase/codebase.css:388 |
| `--dz-tint`            | #000000           | 1    | skills/ticket-swarm/webui/v2/views/design/design.css:312     |
| `--tm-orange`          | #c2410c / #f0883e | 1    | skills/ticket-swarm/webui/v2/views/terminal/terminal.css:12  |
| `--shine`              | #ffffff           | 0    | skills/ticket-swarm/webui/v2/shell/shell.css:2361            |
| `--cb-lang-javascript` | #e3c81f           | 0    | skills/ticket-swarm/webui/v2/views/codebase/codebase.css:389 |
| `--cb-lang-typescript` | #3178c6           | 0    | skills/ticket-swarm/webui/v2/views/codebase/codebase.css:390 |
| `--cb-lang-css`        | #2f81f7           | 0    | skills/ticket-swarm/webui/v2/views/codebase/codebase.css:391 |
| `--cb-lang-html`       | #e44d26           | 0    | skills/ticket-swarm/webui/v2/views/codebase/codebase.css:392 |
| `--cb-lang-markdown`   | #8b949e           | 0    | skills/ticket-swarm/webui/v2/views/codebase/codebase.css:393 |
| `--cb-lang-json`       | #1f9e89           | 0    | skills/ticket-swarm/webui/v2/views/codebase/codebase.css:394 |
| `--cb-lang-shell`      | #4eaa25           | 0    | skills/ticket-swarm/webui/v2/views/codebase/codebase.css:395 |
| `--cb-lang-python`     | #a371f7           | 0    | skills/ticket-swarm/webui/v2/views/codebase/codebase.css:396 |
| `--cb-lang-go`         | #00add8           | 0    | skills/ticket-swarm/webui/v2/views/codebase/codebase.css:397 |
| `--cb-lang-rust`       | #b7410e           | 0    | skills/ticket-swarm/webui/v2/views/codebase/codebase.css:398 |
| `--cb-lang-c`          | #5c6bc0           | 0    | skills/ticket-swarm/webui/v2/views/codebase/codebase.css:399 |
| `--cb-lang-cpp`        | #00599c           | 0    | skills/ticket-swarm/webui/v2/views/codebase/codebase.css:400 |
| `--cb-lang-csharp`     | #68217a           | 0    | skills/ticket-swarm/webui/v2/views/codebase/codebase.css:401 |
| `--cb-lang-java`       | #e76f00           | 0    | skills/ticket-swarm/webui/v2/views/codebase/codebase.css:402 |
| `--cb-lang-kotlin`     | #7f52ff           | 0    | skills/ticket-swarm/webui/v2/views/codebase/codebase.css:403 |

_And 24 more, in design-spec.json._

### Colours in use, grouped by how close they are

| Colour    | Name       | Uses | Hand-written | Members                 | Tokens                                                                      |
| --------- | ---------- | ---- | ------------ | ----------------------- | --------------------------------------------------------------------------- |
| `#ffffff` | grey-50    | 7    | 0            | #ffffff #f6f8fa         | --panel, --on-solid, --on-primary, --shine, --cb-logo-plate, --tm-back      |
| `#000000` | grey-950   | 6    | 1            | #000000                 | --scrim, --scrim-deep, --shadow-float, --dz-tint, theme.overviewRulerBorder |
| `#0969da` | indigo-450 | 3    | 0            | #0969da                 | --blue, --tm-cursor, --ansi-blue                                            |
| `#0d1117` | grey-800   | 3    | 0            | #0d1117                 | --canvas, --on-solid, --tm-back                                             |
| `#e6edf3` | grey-50    | 4    | 0            | #e6edf3 #eaeef2 #e4e8ec | --text, --cb-logo-plate, --chrome, --line-soft                              |
| `#8250df` | violet-450 | 2    | 0            | #8250df                 | --purple, --ansi-magenta                                                    |
| `#a371f7` | violet-350 | 3    | 0            | #a371f7 #a475f9         | --purple, --cb-lang-python, --ansi-bright-magenta                           |
| `#1a7f37` | green-500  | 2    | 0            | #1a7f37                 | --green, --ansi-bright-green                                                |
| `#3fb950` | green-300  | 2    | 0            | #3fb950                 | --green, --ansi-green                                                       |
| `#d29922` | amber-300  | 2    | 0            | #d29922                 | --amber, --ansi-yellow                                                      |
| `#cf222e` | orange-450 | 3    | 0            | #cf222e #cc342d         | --red, --ansi-red, --cb-lang-ruby                                           |
| `#f0883e` | amber-250  | 2    | 0            | #f0883e                 | --cb-around, --tm-orange                                                    |
| `#58a6ff` | blue-300   | 2    | 0            | #58a6ff                 | --tm-cursor, --ansi-blue                                                    |
| `#636c76` | grey-450   | 2    | 0            | #636c76 #676f7a         | --grey, --faint                                                             |
| `#858d98` | grey-350   | 3    | 0            | #858d98 #838a93 #8b949e | --grey, --faint, --cb-lang-markdown                                         |
| `#1f2328` | grey-750   | 3    | 0            | #1f2328 #1c2128 #21262d | --text, --raised, --line-soft                                               |
| `#4493f8` | indigo-350 | 1    | 0            | #4493f8                 | --blue                                                                      |
| `#976500` | amber-450  | 1    | 0            | #976500                 | --amber                                                                     |
| `#f85149` | orange-350 | 2    | 0            | #f85149 #f05138         | --red, --cb-lang-swift                                                      |
| `#477502` | lime-500   | 1    | 0            | #477502                 | --tier-1                                                                    |
| `#7dae1e` | lime-300   | 1    | 0            | #7dae1e                 | --tier-1                                                                    |
| `#077a9a` | blue-450   | 1    | 0            | #077a9a                 | --tier-2                                                                    |
| `#1a9dc7` | blue-350   | 1    | 0            | #1a9dc7                 | --tier-2                                                                    |
| `#8b2766` | pink-550   | 1    | 0            | #8b2766                 | --tier-3                                                                    |
| `#f94cb6` | pink-300   | 1    | 0            | #f94cb6                 | --tier-3                                                                    |
| `#4c8c00` | lime-450   | 1    | 0            | #4c8c00                 | --brand-tier-1                                                              |
| `#82c91e` | lime-250   | 1    | 0            | #82c91e                 | --brand-tier-1                                                              |
| `#0891b2` | blue-400   | 2    | 0            | #0891b2 #3192aa         | --brand-tier-2, --ansi-bright-cyan                                          |
| `#22b8cf` | cyan-300   | 1    | 0            | #22b8cf                 | --brand-tier-2                                                              |
| `#c2255c` | red-450    | 1    | 0            | #c2255c                 | --brand-tier-3                                                              |
| `#e64980` | red-350    | 1    | 0            | #e64980                 | --brand-tier-3                                                              |
| `#010409` | grey-900   | 1    | 0            | #010409                 | --chrome                                                                    |

### Tokens that are nearly the same colour

- `--cb-lang-markdown` #8b949e and `--ansi-bright-white` #8c959f
- `--cb-lang-python` #a371f7 and `--ansi-bright-magenta` #a475f9
- `--muted` #59636e and `--ansi-bright-black` #57606a
- `--grey` #636c76 and `--faint` #676f7a
- `--chrome` #eaeef2 and `--line-soft` #e4e8ec
- `--brand-tier-2` #0891b2 and `--ansi-bright-cyan` #3192aa
- `--red` #cf222e and `--cb-lang-ruby` #cc342d
- `--cb-lang-ruby` #cc342d and `--ansi-red` #cf222e

### Text on surface

| Text                   | Surface             | Ratio  | AA   | Theme |
| ---------------------- | ------------------- | ------ | ---- | ----- |
| `--on-primary` #ffffff | `--primary` #1f883d | 4.5:1  | pass | 0     |
| `--text` #e6edf3       | `--panel` #161b22   | 14.6:1 | pass | 1     |
| `--text` #1f2328       | `--canvas` #f6f8fa  | 14.8:1 | pass | 0     |
| `--text` #1f2328       | `--panel` #ffffff   | 15.8:1 | pass | 0     |
| `--text` #e6edf3       | `--canvas` #0d1117  | 16:1   | pass | 1     |

Themes: light and dark, 44 tokens set per theme.

| Marker       | Files | Example                                                           |
| ------------ | ----- | ----------------------------------------------------------------- |
| media-light  | 1     | skills/ticket-swarm/webui/codebase/webui-codebase-layout-page.mjs |
| media-dark   | 4     | skills/ticket-swarm/webui/codebase/webui-codebase-layout-page.mjs |
| data-theme   | 4     | skills/ticket-swarm/webui/v2/shell/remote.css                     |
| color-scheme | 1     | skills/ticket-swarm/webui/v2/shell/shell.css                      |

## Type

**✅ Complete.** The fonts the code declares and the type sizes it uses.

| Family           | Uses | Declared | First seen                                                   |
| ---------------- | ---- | -------- | ------------------------------------------------------------ |
| Delamain Symbols | 1    | no       | skills/ticket-swarm/webui/v2/views/terminal/terminal.css:2   |
| Cascadia Code    | 1    | no       | skills/ticket-swarm/webui/v2/views/terminal/terminal.css:423 |

### Type sizes, from tokens

| Size  | Uses  |
| ----- | ----- |
| 20 px | token |
| 13 px | token |
| 12 px | token |

## Space and shape

**✅ Complete.** The spacing and corner radii the code uses, as a scale.

| Kind      | Scale                       | From   | Hand-written | Off scale | Most used                    |
| --------- | --------------------------- | ------ | ------------ | --------- | ---------------------------- |
| space     | 2, 4, 8, 12, 16, 20, 24, 32 | tokens | 40           | 12        | 1×12 -1×4 8×4 12×2 56×2 -2×1 |
| radius    | 4, 6, 8, 12, 999            | tokens | 0            | 0         |                              |
| type size | 12, 13, 20                  | tokens | 1            | 1         | 12.8×1                       |

## Components

**🟡 Partly found.** The parts of the interface, read from the code.

5 CLI commands, 2219 components, 5 pages.

| Name             | Kind        | Where                                                                   |
| ---------------- | ----------- | ----------------------------------------------------------------------- |
| skip-board       | CLI command | `bin/setup.mjs:236`                                                     |
| no-agent         | CLI command | `bin/setup.mjs:239`                                                     |
| no-health        | CLI command | `bin/setup.mjs:241`                                                     |
| skills-home      | CLI command | `bin/setup.mjs:242`                                                     |
| dry-run          | CLI command | `bin/setup.mjs:247`                                                     |
| INIT             | component   | `skills/ticket-swarm/health/runtime/tracker.mjs:7`                      |
| board            | page        | `skills/ticket-swarm/journeys/board.html:1`                             |
| ringOn           | component   | `skills/ticket-swarm/journeys/capture.mjs:126`                          |
| keysOn           | component   | `skills/ticket-swarm/journeys/capture.mjs:162`                          |
| handsOf          | component   | `skills/ticket-swarm/journeys/capture.mjs:181`                          |
| index            | page        | `skills/ticket-swarm/journeys/index.html:1`                             |
| directing        | component   | `skills/ticket-swarm/journeys/tape/film.mjs:73`                         |
| HELP             | component   | `skills/ticket-swarm/journeys/tape/pack.mjs:17`                         |
| HELP             | component   | `skills/ticket-swarm/journeys/tape/record.mjs:19`                       |
| HELP             | component   | `skills/ticket-swarm/swarm.mjs:35`                                      |
| box              | component   | `skills/ticket-swarm/webui/codebase/webui-codebase-layout-page.mjs:27`  |
| text             | component   | `skills/ticket-swarm/webui/codebase/webui-codebase-layout-page.mjs:29`  |
| line             | component   | `skills/ticket-swarm/webui/codebase/webui-codebase-layout-page.mjs:30`  |
| partSvg          | component   | `skills/ticket-swarm/webui/codebase/webui-codebase-layout-page.mjs:33`  |
| layoutPage       | component   | `skills/ticket-swarm/webui/codebase/webui-codebase-layout-page.mjs:77`  |
| writeLayoutPage  | component   | `skills/ticket-swarm/webui/codebase/webui-codebase-layout-page.mjs:194` |
| argOf            | component   | `skills/ticket-swarm/webui/codebase/webui-codebase-layout-page.mjs:202` |
| rendererName     | component   | `skills/ticket-swarm/webui/server/webui-shot.mjs:12`                    |
| line             | component   | `skills/ticket-swarm/webui/v2/shell/act-cards.mjs:27`                   |
| warning          | component   | `skills/ticket-swarm/webui/v2/shell/act-cards.mjs:30`                   |
| whyOf            | component   | `skills/ticket-swarm/webui/v2/shell/act-cards.mjs:32`                   |
| undoButton       | component   | `skills/ticket-swarm/webui/v2/shell/act-cards.mjs:43`                   |
| settledAct       | component   | `skills/ticket-swarm/webui/v2/shell/act-cards.mjs:48`                   |
| actCard          | component   | `skills/ticket-swarm/webui/v2/shell/act-cards.mjs:58`                   |
| chip             | component   | `skills/ticket-swarm/webui/v2/shell/act-cards.mjs:104`                  |
| featureCard      | component   | `skills/ticket-swarm/webui/v2/shell/act-cards.mjs:106`                  |
| delamainMark     | component   | `skills/ticket-swarm/webui/v2/shell/agent-button.mjs:7`                 |
| agentButton      | component   | `skills/ticket-swarm/webui/v2/shell/agent-button.mjs:9`                 |
| setupButton      | component   | `skills/ticket-swarm/webui/v2/shell/agent-button.mjs:21`                |
| ringAt           | component   | `skills/ticket-swarm/webui/v2/shell/arrival.mjs:20`                     |
| arrive           | component   | `skills/ticket-swarm/webui/v2/shell/arrival.mjs:41`                     |
| banner           | component   | `skills/ticket-swarm/webui/v2/shell/banner.mjs:3`                       |
| drawBranchButton | component   | `skills/ticket-swarm/webui/v2/shell/branch-menu.mjs:90`                 |
| branchPill       | component   | `skills/ticket-swarm/webui/v2/shell/branch-menu.mjs:101`                |
| drawBranchNote   | component   | `skills/ticket-swarm/webui/v2/shell/branch-menu.mjs:108`                |
| drawBranchMenu   | component   | `skills/ticket-swarm/webui/v2/shell/branch-menu.mjs:141`                |
| branchMenu       | component   | `skills/ticket-swarm/webui/v2/shell/branch-menu.mjs:180`                |
| iconButton       | component   | `skills/ticket-swarm/webui/v2/shell/canvas-kit.mjs:3`                   |
| boxHead          | component   | `skills/ticket-swarm/webui/v2/shell/canvas-kit.mjs:27`                  |
| kitRow           | component   | `skills/ticket-swarm/webui/v2/shell/canvas-kit.mjs:37`                  |
| segOf            | component   | `skills/ticket-swarm/webui/v2/shell/canvas-kit.mjs:39`                  |
| foldEl           | component   | `skills/ticket-swarm/webui/v2/shell/canvas-kit.mjs:58`                  |
| foldOf           | component   | `skills/ticket-swarm/webui/v2/shell/canvas-kit.mjs:61`                  |
| tile             | component   | `skills/ticket-swarm/webui/v2/shell/chat-box.mjs:49`                    |
| tierDot          | component   | `skills/ticket-swarm/webui/v2/shell/chat-box.mjs:50`                    |
| ringEl           | component   | `skills/ticket-swarm/webui/v2/shell/chat-box.mjs:71`                    |
| optRow           | component   | `skills/ticket-swarm/webui/v2/shell/chat-box.mjs:88`                    |
| tool             | component   | `skills/ticket-swarm/webui/v2/shell/chat-box.mjs:107`                   |
| down             | component   | `skills/ticket-swarm/webui/v2/shell/chat-box.mjs:109`                   |
| popTitle         | component   | `skills/ticket-swarm/webui/v2/shell/chat-box.mjs:110`                   |
| popFoot          | component   | `skills/ticket-swarm/webui/v2/shell/chat-box.mjs:111`                   |
| popNote          | component   | `skills/ticket-swarm/webui/v2/shell/chat-box.mjs:112`                   |
| keysFoot         | component   | `skills/ticket-swarm/webui/v2/shell/chat-box.mjs:113`                   |
| emptyState       | component   | `skills/ticket-swarm/webui/v2/shell/chat-box.mjs:162`                   |
| chatBox          | component   | `skills/ticket-swarm/webui/v2/shell/chat-box.mjs:183`                   |

_And 240 more, in design-spec.json._

### Parts that are drawn twice

- `skills/ticket-swarm/journeys/board.html:130` ol.notes: same rule as skills/ticket-swarm/webui/v2/views/inspector/inspector.css:565 .uc-list, .home-diff, .findings, .branches ul, .accept, .streams, .orch-rows, .health-group ul, .health ul, .plan ul, .pf ol, .pf ul, .cb-findings ol, .cb-findings ul, .cb-legend ul, .cb-stories, .cb-panel ul, .cb-ties-of, .th-group ul, .cb-draft-gone, .dz-side ul, .dz-more ul, .vf-list, .pv-list, .su-side ol, .su-run ol, .su-stage ul, .su-welcome ul
- `skills/ticket-swarm/webui/v2/views/inspector/inspector.css:565` .uc-list, .home-diff, .findings, .branches ul, .accept, .streams, .orch-rows, .health-group ul, .health ul, .plan ul, .pf ol, .pf ul, .cb-findings ol, .cb-findings ul, .cb-legend ul, .cb-stories, .cb-panel ul, .cb-ties-of, .th-group ul, .cb-draft-gone, .dz-side ul, .dz-more ul, .vf-list, .pv-list, .su-side ol, .su-run ol, .su-stage ul, .su-welcome ul: same rule as skills/ticket-swarm/journeys/board.html:130 ol.notes
- `skills/ticket-swarm/journeys/board.html:172` #wires: same rule as skills/ticket-swarm/webui/v2/views/design/design.css:898 .dz-groups, .dz-wires
- `skills/ticket-swarm/webui/v2/views/design/design.css:898` .dz-groups, .dz-wires: same rule as skills/ticket-swarm/journeys/board.html:172 #wires
- `skills/ticket-swarm/webui/v2/shell/banner.mjs:3` banner: same component as skills/ticket-swarm/webui/v2/views/guide/guide.mjs:100 banner, skills/ticket-swarm/webui/v2/views/plan/plan-frame.mjs:427 staleBanner
- `skills/ticket-swarm/webui/v2/views/guide/guide.mjs:100` banner: same component as skills/ticket-swarm/webui/v2/shell/banner.mjs:3 banner, skills/ticket-swarm/webui/v2/views/plan/plan-frame.mjs:427 staleBanner
- `skills/ticket-swarm/webui/v2/views/plan/plan-frame.mjs:427` staleBanner: same component as skills/ticket-swarm/webui/v2/shell/banner.mjs:3 banner, skills/ticket-swarm/webui/v2/views/guide/guide.mjs:100 banner
- `skills/ticket-swarm/webui/v2/shell/dom.mjs:16` menuOf: same component as skills/ticket-swarm/webui/v2/views/inspector/orch-tab.mjs:237 settingsOf, skills/ticket-swarm/webui/v2/views/plan/plan-frame.mjs:389 notice

> [!NOTE]
> **Not found: live specimens.** The parts are listed from the code. Drawing them live needs the app running, which the spec does not do.
>
> **Next step:** Add a story or a specimen page per component, so each can be seen on its own.

## Motion and sound

**✅ Complete.** Durations, easings, keyframes and sound.

### Motion tokens

| Token           | Value                             | Declared in                                       |
| --------------- | --------------------------------- | ------------------------------------------------- |
| `--move-quick`  | 120 ms                            | `skills/ticket-swarm/webui/v2/shell/shell.css:59` |
| `--move-base`   | 200 ms                            | `skills/ticket-swarm/webui/v2/shell/shell.css:60` |
| `--move-glide`  | 320 ms                            | `skills/ticket-swarm/webui/v2/shell/shell.css:61` |
| `--move-travel` | 440 ms                            | `skills/ticket-swarm/webui/v2/shell/shell.css:62` |
| `--ease-out`    | cubic-bezier(0.2, 0.8, 0.2, 1)    | `skills/ticket-swarm/webui/v2/shell/shell.css:63` |
| `--ease-in`     | cubic-bezier(0.4, 0, 1, 1)        | `skills/ticket-swarm/webui/v2/shell/shell.css:64` |
| `--ease-both`   | cubic-bezier(0.45, 0, 0.2, 1)     | `skills/ticket-swarm/webui/v2/shell/shell.css:65` |
| `--ease-spring` | cubic-bezier(0.22, 1.25, 0.36, 1) | `skills/ticket-swarm/webui/v2/shell/shell.css:66` |

### Durations

| Duration | Uses |
| -------- | ---- |
| 150 ms   | 13   |
| 300 ms   | 11   |
| 1600 ms  | 7    |
| 450 ms   | 5    |
| 1400 ms  | 5    |
| 350 ms   | 4    |
| 1800 ms  | 4    |
| 600 ms   | 4    |
| 1200 ms  | 3    |
| 1000 ms  | 3    |
| 2100 ms  | 3    |
| 200 ms   | 3    |

### Easings

| Easing                               | Uses |
| ------------------------------------ | ---- |
| `ease`                               | 40   |
| `ease-in-out`                        | 18   |
| `linear`                             | 13   |
| `ease-out`                           | 12   |
| `cubic-bezier(0.45, 0.1, 0.55, 0.9)` | 1    |
| `cubic-bezier(0.3, 0.7, 0.2, 1)`     | 1    |
| `cubic-bezier(0.45, 0, 0.2, 1)`      | 1    |
| `steps(2)`                           | 1    |

- Keyframes: arrival-in, arrival-ring, ck-slide, ck-pulse, pet-float, tn-glow, tn-run, run-beat, spin, brand-pulse….
- 37 animations driven from script.
- Reduced motion is handled in 45 places.

### Sound

No sound files. Most products have none; nothing to do.

## Words

**🟡 Partly found.** The words on buttons, headings and labels, and how they are cased.

### Glyphs in the output

·×4 ✓×4 ℹ×1 ▶×1 ✖×1 ▸×1 •×1 ⚠×1 →×1

### Casing of 38 labels

sentence case 100%

| Text                                | Where      | Casing   | First seen                                                              |
| ----------------------------------- | ---------- | -------- | ----------------------------------------------------------------------- |
| Inbox                               | aria-label | sentence | `skills/ticket-swarm/webui/v2/shell/index.html:113`                     |
| Run app                             | aria-label | sentence | `skills/ticket-swarm/webui/v2/shell/index.html:100`                     |
| New chat with an agent              | aria-label | sentence | `skills/ticket-swarm/webui/v2/shell/index.html:123`                     |
| Home                                | title      | sentence | `skills/ticket-swarm/webui/v2/shell/index.html:132`                     |
| Architecture                        | title      | sentence | `skills/ticket-swarm/webui/v2/shell/index.html:138`                     |
| Planning                            | title      | sentence | `skills/ticket-swarm/webui/v2/shell/index.html:161`                     |
| Execution                           | title      | sentence | `skills/ticket-swarm/webui/v2/shell/index.html:166`                     |
| Agents                              | title      | sentence | `skills/ticket-swarm/webui/v2/shell/index.html:174`                     |
| Git                                 | title      | sentence | `skills/ticket-swarm/webui/v2/shell/index.html:182`                     |
| Health                              | title      | sentence | `skills/ticket-swarm/webui/v2/shell/index.html:192`                     |
| Machines                            | title      | sentence | `skills/ticket-swarm/webui/v2/shell/index.html:198`                     |
| Insights                            | title      | sentence | `skills/ticket-swarm/webui/v2/shell/index.html:203`                     |
| Guide                               | title      | sentence | `skills/ticket-swarm/webui/v2/shell/index.html:208`                     |
| Fit                                 | button     | sentence | `skills/ticket-swarm/journeys/board.html:329`                           |
| Journeys                            | h1         | sentence | `skills/ticket-swarm/journeys/index.html:179`                           |
| Coverage map                        | h1         | sentence | `skills/ticket-swarm/journeys/index.html:183`                           |
| Interactions                        | h1         | sentence | `skills/ticket-swarm/journeys/index.html:187`                           |
| Codebase                            | summary    | sentence | `skills/ticket-swarm/webui/codebase/webui-codebase-layout-page.mjs:169` |
| Delamain: where you are             | aria-label | sentence | `skills/ticket-swarm/webui/v2/shell/index.html:93`                      |
| Switch repo                         | title      | sentence | `skills/ticket-swarm/webui/v2/shell/index.html:98`                      |
| Go to a ticket or run a command     | aria-label | sentence | `skills/ticket-swarm/webui/v2/shell/index.html:102`                     |
| Read GitHub and git again           | aria-label | sentence | `skills/ticket-swarm/webui/v2/shell/index.html:108`                     |
| Remote control, off                 | aria-label | sentence | `skills/ticket-swarm/webui/v2/shell/index.html:112`                     |
| Views                               | aria-label | sentence | `skills/ticket-swarm/webui/v2/shell/index.html:131`                     |
| Connection to your PC               | aria-label | sentence | `skills/ticket-swarm/webui/v2/shell/index.html:214`                     |
| Setup left                          | aria-label | sentence | `skills/ticket-swarm/webui/v2/shell/index.html:217`                     |
| Inspector                           | aria-label | sentence | `skills/ticket-swarm/webui/v2/shell/index.html:219`                     |
| Panel                               | aria-label | sentence | `skills/ticket-swarm/webui/v2/shell/index.html:220`                     |
| Log                                 | button     | sentence | `skills/ticket-swarm/webui/v2/shell/index.html:222`                     |
| Output                              | button     | sentence | `skills/ticket-swarm/webui/v2/shell/index.html:223`                     |
| Close                               | button     | sentence | `skills/ticket-swarm/webui/v2/shell/index.html:224`                     |
| Terminal                            | aria-label | sentence | `skills/ticket-swarm/webui/v2/shell/index.html:228`                     |
| Plan usage and the default Provider | title      | sentence | `skills/ticket-swarm/webui/v2/shell/index.html:236`                     |
| Provider usage                      | aria-label | sentence | `skills/ticket-swarm/webui/v2/shell/index.html:264`                     |
| Change the default Provider         | summary    | sentence | `skills/ticket-swarm/webui/v2/shell/index.html:267`                     |
| Repos                               | aria-label | sentence | `skills/ticket-swarm/webui/v2/shell/index.html:272`                     |
| Branches                            | aria-label | sentence | `skills/ticket-swarm/webui/v2/shell/index.html:273`                     |
| New chat                            | aria-label | sentence | `skills/ticket-swarm/webui/v2/shell/index.html:274`                     |

> [!NOTE]
> **Not found: a voice guide.** The words were read, but no rules for tone, casing or naming were found.
>
> **Next step:** Write a short voice guide: casing, tense, and the words the product never uses.

## Assets

**✅ Complete.** The files the interface draws on.

| Kind   | Count | Examples                                                                                                                                                                                              |
| ------ | ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| image  | 107   | `demo/astro-paper/architecture.webp`, `demo/astro-paper/ui.webp`, `demo/astro-paper/ux.webp`, `demo/bat/architecture.webp`                                                                            |
| vector | 42    | `docs/brand/delamain-lockup-dark.svg`, `docs/brand/delamain-lockup-light.svg`, `skills/ticket-swarm/webui/v2/shell/logos/delamain.svg`, `skills/ticket-swarm/webui/v2/shell/logos/tailscale-dark.svg` |
| font   | 1     | `skills/ticket-swarm/webui/v2/views/terminal/fonts/symbols-nerd-font-mono.woff2`                                                                                                                      |

## Exceptions

**❌ Failing.** Everything that goes around the system: hand-written values, off-scale lengths, inline styles.

> [!CAUTION]
> **Failing: few inline styles.** 108 inline style values.
>
> - `skills/ticket-swarm/journeys/board.html:398`: inline style
> - `skills/ticket-swarm/journeys/board.html:410`: inline style
> - `skills/ticket-swarm/journeys/board.html:413`: inline style
> - `skills/ticket-swarm/journeys/board.html:438`: inline style
> - `skills/ticket-swarm/journeys/board.html:482`: inline style
> - `skills/ticket-swarm/journeys/board.html:495`: inline style
>
> **Next step:** Move inline style values into classes that use the tokens.

<!-- -->

> [!CAUTION]
> **Failing: styling goes through a library or helper.** 3 styled calls, 16 raw escape codes.
>
> - `skills/ticket-swarm/webui/terminal/integration/integration.bash`: 16 raw escape codes
>
> **Next step:** Replace raw escape codes with the styling library or one shared helper module.

### Colours written by hand

| Value     | Uses | Nearest token      | Where                                                            |
| --------- | ---- | ------------------ | ---------------------------------------------------------------- |
| `#000000` | 1    | `--dz-tint` (ΔE 0) | `skills/ticket-swarm/webui/v2/views/execution/execution.css:816` |

### Lengths off the scale

- `skills/ticket-swarm/webui/v2/shell/chat.css:169` `-1px` (space)
- `skills/ticket-swarm/webui/v2/shell/plain-chat.css:66` `-0.125rem` (space)
- `skills/ticket-swarm/webui/v2/shell/shell.css:136` `0.4em` (space)
- `skills/ticket-swarm/webui/v2/shell/touch.css:119` `-0.4375rem` (space)
- `skills/ticket-swarm/webui/v2/views/execution/execution.css:604` `0.375rem` (space)
- `skills/ticket-swarm/webui/v2/views/execution/execution.css:806` `-1.5px` (space)
- `skills/ticket-swarm/webui/v2/views/execution/execution.css:949` `-1px` (space)
- `skills/ticket-swarm/webui/v2/views/execution/execution.css:1597` `-1px` (space)
- `skills/ticket-swarm/webui/v2/views/design/design.css:816` `0.8em` (size)

### Inline styles

- `skills/ticket-swarm/journeys/board.html:398`
- `skills/ticket-swarm/journeys/board.html:410`
- `skills/ticket-swarm/journeys/board.html:413`
- `skills/ticket-swarm/journeys/board.html:438`
- `skills/ticket-swarm/journeys/board.html:482`
- `skills/ticket-swarm/journeys/board.html:495`
- `skills/ticket-swarm/journeys/capture.mjs:134`
- `skills/ticket-swarm/journeys/capture.mjs:167`
- `skills/ticket-swarm/journeys/capture.mjs:172`
- `skills/ticket-swarm/webui/v2/shell/arrival.mjs:28`
- `skills/ticket-swarm/webui/v2/shell/branch-menu.mjs:185`
- `skills/ticket-swarm/webui/v2/shell/chat-box.mjs:841`

16 raw escape codes written by hand, outside the colour library.

### Tokens that do not add up

- `--dz-thin` used 15×, never declared
- `--dz-grow` used 13×, never declared
- `--pet-y` used 8×, never declared
- `--pet-x` used 8×, never declared
- `--seen` used 7×, never declared
- `--r` used 7×, never declared
- `--born` used 5×, never declared
- `--hue` used 5×, never declared
- `--dz-inv` used 4×, never declared
- `--seen-top` used 3×, never declared
- `--side` used 3×, never declared
- `--dz-hue` used 3×, never declared
- `--shine` declared, never used (`skills/ticket-swarm/webui/v2/shell/shell.css:2361`)
- `--cb-lang-javascript` declared, never used (`skills/ticket-swarm/webui/v2/views/codebase/codebase.css:389`)
- `--cb-lang-typescript` declared, never used (`skills/ticket-swarm/webui/v2/views/codebase/codebase.css:390`)
- `--cb-lang-css` declared, never used (`skills/ticket-swarm/webui/v2/views/codebase/codebase.css:391`)
- `--cb-lang-html` declared, never used (`skills/ticket-swarm/webui/v2/views/codebase/codebase.css:392`)
- `--cb-lang-markdown` declared, never used (`skills/ticket-swarm/webui/v2/views/codebase/codebase.css:393`)
- `--cb-lang-json` declared, never used (`skills/ticket-swarm/webui/v2/views/codebase/codebase.css:394`)
- `--cb-lang-shell` declared, never used (`skills/ticket-swarm/webui/v2/views/codebase/codebase.css:395`)
- `--cb-lang-python` declared, never used (`skills/ticket-swarm/webui/v2/views/codebase/codebase.css:396`)
- `--cb-lang-go` declared, never used (`skills/ticket-swarm/webui/v2/views/codebase/codebase.css:397`)
- `--cb-lang-rust` declared, never used (`skills/ticket-swarm/webui/v2/views/codebase/codebase.css:398`)
- `--cb-lang-c` declared, never used (`skills/ticket-swarm/webui/v2/views/codebase/codebase.css:399`)

> [!NOTE]
> **Not found: approved exceptions.** No list says which of these are meant.
>
> **Next step:** Fix the ones that are mistakes, and list the rest with a reason, so the next read can tell them apart.
