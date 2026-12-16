#!/usr/bin/env node
// The runtime crawl of a UI census (docs/UI-CENSUS.md): a headless browser visits each route of the running app in
// light and dark, keeps a screenshot of each, and records every class that renders. Set against the classes the
// stylesheets define, it finds what reading the source cannot: pieces the app places by itself, and rules that no
// page renders. No model.
//
//   node skills/ui-census/crawl.mjs <repo> <base-url> <route>... [--out <dir>]
//
// The app must already run. A route is a path or a hash (`/settings`, `#ui/assets`). The browser is the one at
// CHROME_PATH, or the installed Chrome; it needs `playwright-core`.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { census } from './census.mjs';
import { configOf, excludeOf } from './config.mjs';

/** The class names a selector of the census names. */
export const classesOf = (selector) => [...selector.matchAll(/\.(-?[_a-z][\w-]*)/giu)].map(([, name]) => name);

/** Every class on the page now, the open shadow roots included. */
function renderedClasses() {
  const seen = new Set();
  const visit = (root) => {
    for (const element of root.querySelectorAll('*')) {
      for (const name of element.classList) {
        seen.add(name);
      }
      if (element.shadowRoot) {
        visit(element.shadowRoot);
      }
    }
  };
  visit(document);
  return [...seen];
}

const slug = (route) => route.replaceAll(/[^\w-]+/gu, '-').replaceAll(/^-|-$/gu, '') || 'home';

/**
 * Crawl `routes` of the app at `base` in each scheme: `{ pages, rendered }`, each page `{ route, scheme, classes, shot }`.
 * @param {{ base: string, routes: string[], out: string, schemes?: ('light'|'dark')[], width?: number, height?: number }} options
 */
export async function crawl({ base, routes, out, schemes = ['light', 'dark'], width = 1440, height = 900 }) {
  const { chromium } = await import('playwright-core');
  const executablePath = process.env.CHROME_PATH;
  const browser = await chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : { channel: 'chrome' }),
  });
  mkdirSync(out, { recursive: true });
  const visits = schemes.flatMap((scheme) => routes.map((route) => ({ scheme, route })));
  try {
    const pages = await Promise.all(
      visits.map(async ({ scheme, route }) => {
        const context = await browser.newContext({ colorScheme: scheme, viewport: { width, height } });
        const page = await context.newPage();
        await page
          .goto(new URL(route, base).href, { waitUntil: 'networkidle' })
          .catch(() => page.waitForLoadState('load'));
        await page.waitForTimeout(500);
        const classes = await page.evaluate(renderedClasses);
        const shot = path.join(out, `${slug(route)}-${scheme}.png`);
        await page.screenshot({ path: shot, fullPage: true });
        await context.close();
        return { route, scheme, classes, shot };
      }),
    );
    return { pages, rendered: new Set(pages.flatMap((page) => page.classes)) };
  } finally {
    await browser.close();
  }
}

/** The classes the stylesheets define that no page rendered, and those rendered that no stylesheet defines. */
export function compare(inventory, rendered) {
  const defined = new Map();
  for (const item of inventory.items.filter((one) => one.kind === 'rule')) {
    for (const name of classesOf(item.name)) {
      if (!defined.has(name)) {
        defined.set(name, item.id);
      }
    }
  }
  return {
    neverRendered: [...defined].filter(([name]) => !rendered.has(name)).map(([name, id]) => ({ name, id })),
    notDefined: [...rendered].filter((name) => !defined.has(name)).toSorted(),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const args = process.argv.slice(2);
  const outAt = args.indexOf('--out');
  const out = outAt === -1 ? '.ui-census/crawl' : args[outAt + 1];
  const [root, base, ...routes] = outAt === -1 ? args : args.slice(0, outAt);
  const { pages, rendered } = await crawl({ base, routes, out });
  const result = compare(census(root, { exclude: excludeOf(configOf(root)) }), rendered);
  writeFileSync(
    path.join(out, 'crawl.json'),
    `${JSON.stringify({ pages: pages.map(({ route, scheme, shot }) => ({ route, scheme, shot })), ...result }, null, 2)}\n`,
  );
  console.log(
    JSON.stringify({
      pages: pages.length,
      rendered: rendered.size,
      neverRendered: result.neverRendered.length,
      notDefined: result.notDefined.length,
    }),
  );
}
