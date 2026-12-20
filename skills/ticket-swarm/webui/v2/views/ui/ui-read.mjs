import { h } from '../../shell/dom.mjs';
import { SCALE, SCHEMES, allTokens } from './ui-tokens.mjs';

export function declaredTokens(doc = document) {
  const names = [];
  for (const sheet of doc.styleSheets) {
    try {
      for (const rule of sheet.cssRules) {
        if (rule.selectorText === ':root') {
          names.push(...[...rule.style].filter((name) => name.startsWith('--')).map((name) => name.slice(2)));
        }
      }
    } catch {
      continue;
    }
  }
  return names;
}

export function readTokens(el, more = []) {
  const names = [...new Set([...allTokens(), ...more, 'canvas', 'text'])];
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

export function readScale(doc = document) {
  const style = getComputedStyle(doc.documentElement);
  const tokens = Object.values(SCALE).flatMap((list) => list.map(([token]) => token));
  return Object.fromEntries(tokens.map((token) => [token, style.getPropertyValue(`--${token}`).trim()]));
}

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
    } catch {}
  }
  return out;
}
