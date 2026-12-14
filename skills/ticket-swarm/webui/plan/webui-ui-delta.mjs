// The UI delta of a mockup (SPEC 5.12): what its HTML adds to the rules of the UI view. Pure, with no `node:` module:
// the server compares approved mockups with the stylesheet, and the page (as `/plan/webui-ui-delta.mjs`) reads the token
// values and the classes of the app, and this module compares a mockup with them.
import { NEED, contrast, hexOf, parseColor } from './webui-colour.mjs';

const COLOUR = /#[\da-f]{8}\b|#[\da-f]{6}\b|#[\da-f]{3,4}\b|rgba?\([^)]*\)/giu;
const STYLE = /<style[^>]*>([\s\S]*?)<\/style>/giu;
const STYLE_ATTR = /\sstyle\s*=\s*"([^"]*)"|\sstyle\s*=\s*'([^']*)'/giu;
const CLASS_ATTR = /\sclass\s*=\s*"([^"]*)"|\sclass\s*=\s*'([^']*)'/giu;
const DECLARATION = /--([\w-]+)\s*:\s*([^;}]+)/gu;

/** The CSS of `html`: its style elements and style attributes, without comments. */
export function cssOf(html) {
  const s = String(html ?? '');
  const blocks = [...s.matchAll(STYLE)].map((m) => m[1]);
  const inline = [...s.matchAll(STYLE_ATTR)].map((m) => m[1] ?? m[2]);
  return [...blocks, ...inline].join('\n').replaceAll(/\/\*[\s\S]*?\*\//gu, '');
}

/** The custom properties `html` declares, as `{ name: value }`; the last declaration wins. */
export function propertiesOf(html) {
  const out = {};
  for (const [, name, value] of cssOf(html).matchAll(DECLARATION)) {
    out[name] = value.trim();
  }
  return out;
}

/** The colours `html` writes outside its custom properties, as `{ colour, count }`, the most used first. */
export function coloursOf(html) {
  const css = cssOf(html).replaceAll(DECLARATION, '');
  const counts = new Map();
  for (const [colour] of css.matchAll(COLOUR)) {
    const key = colour.toLowerCase().replaceAll(/\s+/gu, ' ');
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts].map(([colour, count]) => ({ colour, count })).toSorted((a, b) => b.count - a.count);
}

/** The class names `html` uses, once each, in order. */
export function classesOf(html) {
  const names = [...String(html ?? '').matchAll(CLASS_ATTR)].flatMap((m) => (m[1] ?? m[2]).split(/\s+/u));
  return [...new Set(names.filter((n) => /^[a-z_-][\w-]*$/iu.test(n)))];
}

const ratioOn = (colour, canvas) => {
  const ratio = contrast(colour, canvas);
  return ratio === null ? null : Math.round(ratio * 100) / 100;
};

/** Whether CSS value `value` is a colour. */
const isColour = (value) => parseColor(value) !== null;

/**
 * The delta of one mockup against the app: `tokens` holds each token's value in each scheme (`{ light, dark }`, as the
 * UI view reads them), `appClasses` the class names of the app's stylesheets.
 * - `fresh`: the custom properties the mockup adds, each a colour with no light value yet.
 * - `drift`: the tokens it gives another dark value.
 * - `raw`: the colours it writes outside any token, each with its contrast on the canvas of each scheme.
 * - `kept` and `added`: the classes it shares with the app and the ones it adds.
 */
export function deltaOf(html, { tokens, appClasses }) {
  const known = new Set(Object.keys(tokens?.dark ?? {}));
  const props = propertiesOf(html);
  const fresh = [];
  const drift = [];
  for (const [name, value] of Object.entries(props)) {
    if (!isColour(value)) {
      continue;
    }
    if (!known.has(name)) {
      fresh.push({ name, value: hexOf(value), dark: ratioOn(value, tokens?.dark?.canvas) });
    } else if (hexOf(tokens.dark[name]) !== hexOf(value)) {
      drift.push({
        name,
        value: hexOf(value),
        app: hexOf(tokens.dark[name]),
        dark: ratioOn(value, tokens?.dark?.canvas),
      });
    }
  }
  const raw = coloursOf(html).map(({ colour, count }) => {
    const dark = ratioOn(colour, tokens?.dark?.canvas);
    const light = ratioOn(colour, tokens?.light?.canvas);
    return { colour, count, dark, light, ok: [dark, light].every((r) => r === null || r >= NEED.text) };
  });
  const classes = classesOf(html);
  const app = appClasses instanceof Set ? appClasses : new Set(appClasses ?? []);
  return {
    fresh,
    drift,
    raw,
    kept: classes.filter((c) => app.has(c)),
    added: classes.filter((c) => !app.has(c)),
  };
}

/** The class names in the selectors of `selectors`, a list of CSS selector texts. */
export function selectorClasses(selectors) {
  const out = new Set();
  for (const text of selectors) {
    for (const [, name] of String(text).matchAll(/\.(-?[_a-z][\w-]*)/giu)) {
      out.add(name);
    }
  }
  return out;
}
