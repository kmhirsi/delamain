import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { hexOf, parseColor } from './webui-colour.mjs';
import { listMockups, mockupFile, screensFor, shippingOf } from './webui-mockups.mjs';
import { deltaOf } from './webui-ui-delta.mjs';

export const APP_CSS = path.join(import.meta.dirname, '..', 'v2', 'shell', 'shell.css');

const LIGHT_DARK = /^light-dark\(\s*([^,]+?)\s*,\s*([^)]+?)\s*\)$/u;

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

const tokenHexes = (tokens) =>
  new Set(
    [...Object.values(tokens.light), ...Object.values(tokens.dark)].filter((v) => parseColor(v)).map((v) => hexOf(v)),
  );

function add(found, colour, screen) {
  const key = `${colour.kind}|${colour.name}`;
  const had = found.get(key);
  if (had) {
    had.screens = [...new Set([...had.screens, screen])];
  } else {
    found.set(key, { ...colour, screens: [screen] });
  }
}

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
