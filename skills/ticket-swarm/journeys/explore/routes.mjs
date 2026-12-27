import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

const SKIP = new Set(['node_modules', 'dist', 'build', 'out', 'coverage', '.git', '.next', '.nuxt', '.svelte-kit']);
const CODE = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|py|html)$/u;
const TESTS = /\.(?:test|spec|stories)\.|__tests__|__mocks__/u;
const DYNAMIC = /[:[*(]|\{/u;
const FILE_ROUTES = [
  { dir: 'pages', strip: /\.(?:[jt]sx?|vue|astro|md|mdx)$/u },
  { dir: 'src/pages', strip: /\.(?:[jt]sx?|vue|astro|md|mdx)$/u },
  { dir: 'app', page: /^page\.[jt]sx?$/u },
  { dir: 'src/app', page: /^page\.[jt]sx?$/u },
  { dir: 'src/routes', page: /^\+page\.(?:svelte|[jt]s)$/u },
];
const LITERALS = [
  /\bpath\s*:\s*['"`](\/[^'"`\s]*)['"`]/gu,
  /<Route\b[^>]*?\bpath\s*=\s*\{?\s*['"`](\/?[^'"`\s]*)['"`]/gu,
  /\bcreate(?:File)?Route\(\s*['"`](\/[^'"`\s]*)['"`]/gu,
  /\b(?:to|href)\s*=\s*\{?\s*['"`](\/[\w\-/]*)['"`]/gu,
  /\b(?:navigate|push|replace)\(\s*['"`](\/[\w\-/]*)['"`]/gu,
  /['"`](#\/[\w\-/]*)['"`]/gu,
  /@\w+\.(?:route|get)\(\s*['"](\/[^'"]*)['"]/gu,
  /\bpath\(\s*['"]([^'"]*)['"]/gu,
];

export function filesOf(dir, found = []) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return found;
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.') || SKIP.has(entry.name)) {
      continue;
    }
    const at = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      filesOf(at, found);
    } else if (CODE.test(entry.name) && !TESTS.test(at)) {
      found.push(at);
    }
  }
  return found;
}

export function cleanRoute(raw) {
  if (typeof raw !== 'string') {
    return null;
  }
  const hash = raw.startsWith('#');
  let route = raw.trim().replace(/[?].*$/u, '');
  if (!hash) {
    route = `/${route.replace(/^\/+/u, '')}`.replace(/\/+$/u, '') || '/';
  }
  if (DYNAMIC.test(route) || /\.\w{2,5}$/u.test(route) || route.length > 80) {
    return null;
  }
  if (/^\/(?:api|static|assets|_next|admin\/api)(?:\/|$)/u.test(route)) {
    return null;
  }
  return route;
}

function fileRoute(rel, rule) {
  const parts = rel.split(/[\\/]/u);
  const name = parts.pop();
  if (rule.page) {
    if (!rule.page.test(name)) {
      return null;
    }
  } else {
    if (!rule.strip.test(name) || name.startsWith('_')) {
      return null;
    }
    const stem = name.replace(rule.strip, '');
    if (stem !== 'index') {
      parts.push(stem);
    }
  }
  if (parts.some((part) => part === 'api' || part.startsWith('_') || part.startsWith('@'))) {
    return null;
  }
  return cleanRoute(`/${parts.filter((part) => !/^\(.*\)$/u.test(part)).join('/')}`);
}

export function routesIn(text) {
  const found = [];
  for (const pattern of LITERALS) {
    for (const match of text.matchAll(pattern)) {
      const route = cleanRoute(match[1]);
      if (route) {
        found.push(route);
      }
    }
  }
  return found;
}

export function routesOf(dir) {
  const files = filesOf(dir);
  const routes = new Set();
  for (const rule of FILE_ROUTES) {
    const base = path.join(dir, rule.dir);
    for (const file of files.filter((one) => one.startsWith(base + path.sep))) {
      const route = fileRoute(path.relative(base, file), rule);
      if (route) {
        routes.add(route);
      }
    }
  }
  for (const file of files) {
    let text;
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    if (text.length < 400_000) {
      for (const route of routesIn(text)) {
        routes.add(route);
      }
    }
  }
  routes.delete('/');
  routes.delete('#/');
  return { routes: [...routes].toSorted().slice(0, 40), files: files.length };
}

const clamp = (value, low, high) => Math.min(high, Math.max(low, Math.round(value)));

export const depthOf = (roots) => (roots > 8 ? 2 : 3);

export function budgetOf({ routes, files, slow = 1 }) {
  const states = clamp(16 + 8 * routes + files / 25, 24, 200);
  return {
    states,
    seconds: clamp((90 + 30 * routes + files / 4) * slow, 150, 1200),
    perRoot: Math.max(4, Math.floor(states / Math.max(1, routes + 1))),
    controls: 60,
    danger: Math.max(1, Math.round(states * 0.15)),
  };
}
