// The colours the mockups that ship of a plan add to the app (SPEC 5.12), read on the server so that Create can ask for
// them: the map ticket "Update the UI view" lists each one. The same comparison as the UI lens of the page
// (`webui-ui-delta.mjs`), against the tokens of the app stylesheet instead of the styles the page computed.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { hexOf, parseColor } from './webui-colour.mjs';
import { listMockups, mockupFile, screensFor, shippingOf } from './webui-mockups.mjs';
import { deltaOf } from './webui-ui-delta.mjs';

/** The stylesheet whose first `:root` block declares the tokens (SPEC section 2). */
export const APP_CSS = path.join(import.meta.dirname, '..', 'v2', 'shell', 'shell.css');

const LIGHT_DARK = /^light-dark\(\s*([^,]+?)\s*,\s*([^)]+?)\s*\)$/u;

/**
 * The value of each token in each scheme, `{ light: { name: colour }, dark: … }`, from the first `:root` block of
 * `css`. A `light-dark(a, b)` value gives `a` and `b`; any other value is the same in both schemes.
 */
export function tokensOf(css) {
  const root = /:root\s*\{([^}]*)\}/u.exec(String(css ?? ''))?.[1] ?? '';
  const values = { light: {}, dark: {} };
  for (const [, name, value] of root.matchAll(/--([\w-]+)\s*:\s*([^;]+);/gu)) {
    const pair = LIGHT_DARK.exec(value.trim());
    values.light[name] = pair ? pair[1] : value.trim();
    values.dark[name] = pair ? pair[2] : value.trim();
  }
  return values;
}

/** The hex of every colour token, in either scheme. */
const tokenHexes = (tokens) =>
  new Set(
    [...Object.values(tokens.light), ...Object.values(tokens.dark)].filter((v) => parseColor(v)).map((v) => hexOf(v)),
  );

/** Adds `colour` seen on `screen` to `found`, keyed by kind and name. */
function add(found, colour, screen) {
  const key = `${colour.kind}|${colour.name}`;
  const had = found.get(key);
  if (had) {
    had.screens = [...new Set([...had.screens, screen])];
  } else {
    found.set(key, { ...colour, screens: [screen] });
  }
}

/**
 * The colours the mockups of `session` that ship add, once each, with the titles of the screens that use them. A
 * screen ships its approved version, or, while none is approved, the newest version of each take that is not folded
 * (`shippingOf`):
 * - `new`: a custom property the app has no token for (`name` is `--x`, `value` its hex);
 * - `redrawn`: a token the mockup gives another dark value (`value`, and `app`, the value in the app);
 * - `raw`: a colour written outside any token whose hex is no token's value (`name` and `value` the colour).
 * A raw colour that is a token's value is left out: the agent can name that token. None while no mockup is drawn.
 * @returns {{ kind: 'new'|'redrawn'|'raw', name: string, value: string, app?: string, screens: string[] }[]}
 */
export function mockupColours({ home = homedir(), session, css }) {
  const saved = Array.isArray(session?.decisions) ? listMockups({ home, id: session.id }) : [];
  const numbers = (screen) => (saved.find((m) => m.screen === screen)?.versions ?? []).map((v) => v.version);
  const screens = saved.length > 0 ? screensFor(session).filter((s) => numbers(s.id).length > 0) : [];
  if (screens.length === 0) {
    return [];
  }
  const tokens = tokensOf(css ?? readFileSync(APP_CSS, 'utf8'));
  const known = tokenHexes(tokens);
  const found = new Map();
  const files = screens.flatMap((screen) =>
    shippingOf(session, screen.id, numbers(screen.id)).flatMap((v) => {
      const file = mockupFile({ home, id: session.id, screen: screen.id, v });
      return file ? [{ screen, file }] : [];
    }),
  );
  for (const { screen, file } of files) {
    const { fresh, drift, raw } = deltaOf(readFileSync(file, 'utf8'), { tokens, appClasses: [] });
    const title = screen.title ?? screen.id;
    for (const t of fresh) {
      add(found, { kind: 'new', name: `--${t.name}`, value: t.value }, title);
    }
    for (const t of drift) {
      add(found, { kind: 'redrawn', name: `--${t.name}`, value: t.value, app: t.app }, title);
    }
    for (const c of raw.filter((r) => parseColor(r.colour) && !known.has(hexOf(r.colour)))) {
      add(found, { kind: 'raw', name: c.colour, value: hexOf(c.colour) }, title);
    }
  }
  return [...found.values()];
}
