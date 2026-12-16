# Every length and colour of the Web UI is a token

Until #402 a ratchet in `views/ui/ui-rules.test.mjs` only stopped the count of hand-written values from growing: 628 radii, shadows, font sizes, spaces, colours and borders were still written out in the stylesheets of the views. Each view had grown its own 10 px padding, 14 px radius or 2 px accent, so two cards or two chips of two views did not match, and no other repo could take the system over as files. We paid the 628 values down to 0. Every approved count of `BASELINE` in `views/ui/ui-exceptions.mjs` is 0, so the first hand-written value fails the rule test.

## The scale

`shell/shell.css` holds every token, and the UI view (`#ui/space`) reads each one from there:

- **Space:** a grid of 4 px, `--space-1` to `--space-6` and `--space-8`, and `--space-half` (2 px) inside a small control. A length between two steps is a `calc()` of tokens.
- **Radius:** one per kind of thing: mark (4 px), control (6 px), node (8 px), card (12 px) and pill.
- **Lines:** 1 px, and `--bar` (3 px) for an accent edge.
- **Shadow:** one, `--shadow-float`, for what floats over the page. A ring is a 0-blur shadow of a token colour.
- **Type:** seven sizes, from `--text-label` (11 px) to `--text-display` (24 px).

## How the values were mapped

Each value went to the nearest token. A space went to the nearest step. A font size went to the nearest size, so the 16 px headings are 15 px now. A radius of 4 px or less became mark, up to 7 px control, up to 10 px node, and anything larger card, unless the shape is a pill. A border of 2 to 4 px became `--bar`. Any other drop shadow became `--shadow-float`, or none when the thing does not float. A value that had to stay exact became a `calc()` of tokens, or a custom property of the view built from tokens, such as a ring colour.

## Consequences

- Some views move by 1 to 4 px, and a few shadows are gone. The screenshots of the views before and after are on PR #420.
- The pieces a view keeps of its own (`KEPT`) are unchanged. They are named, approved exceptions, each with its reason.
- The Assets section of the UI view gives the tokens as `delamain-tokens.css` and `delamain-tokens.json`, colours and scale together. A new repo takes these two files and the rule test, `ui-ratchet.mjs` with its baseline at 0, to start from the same system.
- A new kind of value needs a token in `shell/shell.css`, its row in `SCALE` of `views/ui/ui-tokens.mjs`, and its line in SPEC 5.15, all in the same change.
- The UI view is complete per variant, not per component. One sample of the orb hid eight patterns, two motions, six sizes and a mode of the gate mark; the section Orbs and the gate shows them all, and a test fails when the engine has a pattern the page does not show.
