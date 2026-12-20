import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { readModelPassport } from '../home/webui-passport-model.mjs';

export const FORM = /^[a-z]+(?:-[a-z]+)?$/u;
const PHONE = /browser|phone|iphone|ipad|android|mobile|tablet/iu;
const DESKTOP = /browser|desktop|pc|terminal|mac|windows|linux/iu;
const TWO_THEMES =
  /light-dark\(|prefers-color-scheme|\[data-theme|color-scheme:\s*(?:light dark|dark light)|darkMode|\.dark\b/u;
const STYLE = /\.(?:css|scss|sass|less)$/u;
const SKIP = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', 'vendor', '.next', 'out']);
const MOST_FILES = 400;
const SIZES = {
  desktop: { label: 'Desktop', width: 1440 },
  phone: { label: 'Phone', width: 390 },
};
const THEME_NAME = { dark: 'dark', light: 'light' };
const joined = (items) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : items.join(''));
const seen = new Map();

function staticTargets(root) {
  try {
    const passport = JSON.parse(readFileSync(path.join(root, '.claude', 'swarm', 'passport.json'), 'utf8'));
    const targets = passport?.value?.targets ?? [];
    const values = (id) => (targets.find((t) => t.id === id)?.values ?? []).map((v) => String(v.value));
    return { devices: values('devices'), os: values('os') };
  } catch {
    return { devices: [], os: [] };
  }
}

const strings = (value) => (Array.isArray(value) ? value.map(String).filter(Boolean) : []);

export function targetsOf(root) {
  const model = root ? readModelPassport(root)?.answer : null;
  const fallback = root ? staticTargets(root) : { devices: [], os: [] };
  const devices = strings(model?.devices);
  const os = strings(model?.os);
  return {
    devices: devices.length > 0 ? devices : fallback.devices,
    os: os.length > 0 ? os : fallback.os,
  };
}

function styleFiles(root) {
  const found = [];
  const walk = (dir) => {
    if (found.length >= MOST_FILES) {
      return;
    }
    let entries = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (found.length >= MOST_FILES) {
        return;
      }
      if (entry.isDirectory() && !SKIP.has(entry.name) && !entry.name.startsWith('.')) {
        walk(path.join(dir, entry.name));
      } else if (entry.isFile() && (STYLE.test(entry.name) || entry.name.startsWith('tailwind.config.'))) {
        found.push(path.join(dir, entry.name));
      }
    }
  };
  walk(root);
  return found;
}

export function twoThemes({ root, css }) {
  if (css && TWO_THEMES.test(css)) {
    return true;
  }
  if (!root) {
    return false;
  }
  if (!seen.has(root)) {
    seen.set(
      root,
      styleFiles(root).some((file) => {
        try {
          return TWO_THEMES.test(readFileSync(file, 'utf8'));
        } catch {
          return false;
        }
      }),
    );
  }
  return seen.get(root);
}

export function sizesOf(devices) {
  const phone = devices.some((d) => PHONE.test(d));
  const desktop = devices.some((d) => DESKTOP.test(d)) || !phone;
  return [desktop ? 'desktop' : null, phone ? 'phone' : null].filter(Boolean);
}

const NARROW = 768;
const widthOf = (size, width) => {
  if (!size || (size === 'desktop') === width >= NARROW) {
    return width;
  }
  return SIZES[size].width;
};

export function formsOf({ root, css, screen, component = false }) {
  const { devices, os } = targetsOf(root);
  const main = screen?.theme === 'light' ? 'light' : 'dark';
  const themes = twoThemes({ root, css }) ? [main, main === 'dark' ? 'light' : 'dark'] : [main];
  const width = Number(screen?.width) || SIZES.desktop.width;
  const sizes = component ? [null] : sizesOf(devices);
  const forms = sizes.flatMap((size) =>
    themes.map((theme) => {
      return {
        id: size ? `${size}-${theme}` : theme,
        label: size ? `${SIZES[size].label}, ${THEME_NAME[theme]}` : `${theme[0].toUpperCase()}${theme.slice(1)}`,
        width: widthOf(size, width),
        theme,
      };
    }),
  );
  const mainOne = forms.find((f) => f.width === width && f.theme === main) ?? null;
  return {
    devices,
    os,
    forms: [...(mainOne ? [{ ...mainOne, main: true }] : []), ...forms.filter((f) => f !== mainOne)],
  };
}

export function formsLine({ devices, os, forms }) {
  const lines = [];
  if (devices.length > 0 || os.length > 0) {
    lines.push(
      `THE APP RUNS ON: ${devices.length > 0 ? joined(devices) : 'any device'}` +
        `${os.length > 0 ? `, on ${joined(os)}` : ''}.`,
    );
  }
  if (forms.length > 1) {
    lines.push(
      `Your HTML is drawn in each of these forms: ${forms.map((f) => `${f.label} (${f.width} wide)`).join('; ')}. ` +
        'Make one HTML that suits all of them: follow the light or dark setting with `prefers-color-scheme` or ' +
        '`light-dark()`, and fit narrow widths with media queries, without a sideways scroll.',
    );
  }
  if (os.length > 1) {
    lines.push('Use the system font stack, so it reads right on each operating system.');
  }
  return lines.join(' ');
}

export function targetsPrompt(root) {
  const { devices, os } = targetsOf(root);
  if (devices.length === 0 && os.length === 0) {
    return '';
  }
  const two = twoThemes({ root });
  return [
    'TARGETS (from the repo passport):',
    devices.length > 0 ? `- Used on: ${joined(devices)}` : null,
    os.length > 0 ? `- Operating systems: ${joined(os)}` : null,
    two ? '- Themes: light and dark' : null,
    'Treat these as requirements. The spec says how the feature works on each device' +
      `${two ? ' and in both themes' : ''}, and asks the owner about any the idea leaves open. ` +
      'Each mockup is drawn in every form these give.',
    '',
    '',
  ]
    .filter((line) => line !== null)
    .join('\n');
}
