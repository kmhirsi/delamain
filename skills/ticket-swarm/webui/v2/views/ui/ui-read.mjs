// What the page reads of the app's own styles (SPEC 5.15): the value of each token in each scheme, and the class names
// of its stylesheets. The UI view and the UI lens of the Mockups step (SPEC 5.12) read the same values.
import { h } from '../../shell/dom.mjs';
import { SCALE, SCHEMES, allTokens } from './ui-tokens.mjs';

/**
 * The value of each token in each scheme, read from the stylesheet: `light-dark()` resolves only as the style of an
 * element, so each one is the colour of a hidden probe in that scheme. `el` must be in the document.
 */
export function readTokens(el) {
  const names = [...new Set([...allTokens(), 'canvas', 'text'])];
  const values = {};
  for (const scheme of SCHEMES) {
    const probes = names.map((name) => h('i', { style: `color: var(--${name})` }));
    const box = h('span', { hidden: true, style: `color-scheme: ${scheme}` }, ...probes);
    el.append(box);
    values[scheme] = Object.fromEntries(names.map((name, at) => [name, getComputedStyle(probes[at]).color]));
    box.remove();
  }
  return values;
}

/** The value of each token of `SCALE` as the stylesheet writes it: `{ token: '0.375rem', … }`. */
export function readScale(doc = document) {
  const style = getComputedStyle(doc.documentElement);
  const tokens = Object.values(SCALE).flatMap((list) => list.map(([token]) => token));
  return Object.fromEntries(tokens.map((token) => [token, style.getPropertyValue(`--${token}`).trim()]));
}

/** The selector texts of the app's stylesheets, nested rules and media blocks included. */
export function selectorTexts(doc = document) {
  const out = [];
  const walk = (rules) => {
    for (const rule of rules) {
      if (rule.selectorText) {
        out.push(rule.selectorText);
      }
      if (rule.cssRules) {
        walk(rule.cssRules);
      }
    }
  };
  for (const sheet of doc.styleSheets) {
    try {
      walk(sheet.cssRules);
    } catch {
      // A sheet of another origin cannot be read.
    }
  }
  return out;
}
