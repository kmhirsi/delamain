import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';

const BASE = process.env.BASE ?? 'http://mixpost-web:8000';
const OUT = '/out';
const MAX_PAGES = Number(process.env.MAX_PAGES ?? 25);
const SHOTS = Number(process.env.SHOTS ?? 12);
const EMAIL = process.env.WALK_EMAIL;
const PASSWORD = process.env.WALK_PASSWORD;
let phase = 'guest';
mkdirSync(`${OUT}/shots`, { recursive: true });
mkdirSync(`${OUT}/video`, { recursive: true });

const perfScript = () => {
  window.walkLcp = 0;
  window.walkCls = 0;
  new PerformanceObserver((l) => {
    for (const e of l.getEntries()) window.walkLcp = e.startTime;
  }).observe({ type: 'largest-contentful-paint', buffered: true });
  new PerformanceObserver((l) => {
    for (const e of l.getEntries()) if (!e.hadRecentInput) window.walkCls += e.value;
  }).observe({ type: 'layout-shift', buffered: true });
};
const readPerf = () => {
  const nav = performance.getEntriesByType('navigation')[0];
  return {
    ttfb: nav ? nav.responseStart - nav.requestStart : null,
    domContentLoaded: nav ? nav.domContentLoadedEventEnd : null,
    load: nav ? nav.loadEventEnd : null,
    transferBytes: performance
      .getEntriesByType('resource')
      .reduce((s, r) => s + (r.transferSize || 0), nav?.transferSize || 0),
    resources: performance.getEntriesByType('resource').length,
    lcp: window.walkLcp,
    cls: window.walkCls,
  };
};

const browser = await chromium.launch();
const views = [
  {
    name: 'pc-light',
    viewport: { width: 1440, height: 900 },
    colorScheme: 'light',
  },
  {
    name: 'pc-dark',
    viewport: { width: 1440, height: 900 },
    colorScheme: 'dark',
  },
  {
    name: 'phone-light',
    viewport: { width: 390, height: 844 },
    colorScheme: 'light',
    isMobile: true,
    hasTouch: true,
  },
  {
    name: 'phone-dark',
    viewport: { width: 390, height: 844 },
    colorScheme: 'dark',
    isMobile: true,
    hasTouch: true,
  },
];

const network = [];
const consoleLog = [];
const pages = [];
const seen = new Set();
const queue = ['/'];

const main = await browser.newContext({
  ...views[0],
  recordVideo: { dir: `${OUT}/video`, size: { width: 1440, height: 900 } },
});
await main.addInitScript(perfScript);
const page = await main.newPage();
page.on('request', (r) =>
  network.push({
    at: Date.now(),
    method: r.method(),
    url: r.url(),
    type: r.resourceType(),
  }),
);
page.on('response', (r) => {
  const row = network.findLast((n) => n.url === r.url() && n.status === undefined);
  if (row) row.status = r.status();
});
page.on('requestfailed', (r) => {
  const row = network.findLast((n) => n.url === r.url() && n.status === undefined);
  if (row) row.failed = r.failure()?.errorText;
});
page.on('console', (m) =>
  consoleLog.push({
    type: m.type(),
    text: m.text().slice(0, 500),
    url: page.url(),
  }),
);
page.on('pageerror', (e) =>
  consoleLog.push({
    type: 'pageerror',
    text: String(e).slice(0, 500),
    url: page.url(),
  }),
);
await page.coverage.startJSCoverage({ resetOnNavigation: false });
await page.coverage.startCSSCoverage({ resetOnNavigation: false });

const sameOrigin = (href) => {
  try {
    const u = new URL(href, BASE);
    return u.origin === new URL(BASE).origin ? u.pathname + u.search : null;
  } catch {
    return null;
  }
};
const slug = (p) => (p.replace(/[^a-z0-9]+/giu, '-').replace(/^-|-$/gu, '') || 'root').slice(0, 60);

const visit = async (want) => {
  seen.add(want);
  const started = Date.now();
  let status = null;
  try {
    const res = await page.goto(BASE + want, {
      waitUntil: 'networkidle',
      timeout: 30000,
    });
    status = res?.status() ?? null;
  } catch (e) {
    pages.push({ want, phase, error: String(e).slice(0, 300) });
    return;
  }
  await page.waitForTimeout(800);
  const landed = sameOrigin(page.url());
  seen.add(landed);
  const perf = await page.evaluate(readPerf);
  const title = await page.title();
  const forms = await page.$$eval('form', (fs) =>
    fs.map((f) => ({
      action: f.getAttribute('action'),
      method: f.getAttribute('method'),
      fields: [...f.querySelectorAll('input,select,textarea')].map((i) => ({
        name: i.name,
        type: i.type,
      })),
    })),
  );
  const links = await page.$$eval('a[href]', (as) => as.map((a) => a.getAttribute('href')));
  const loginWall = forms.some((f) => f.fields.some((i) => i.type === 'password'));
  pages.push({
    want,
    phase,
    landed,
    status,
    title,
    ms: Date.now() - started,
    perf,
    forms,
    loginWall,
    links: links.length,
  });
  for (const href of links) {
    const p = sameOrigin(href);
    if (p && !seen.has(p) && !/logout|delete|destroy/iu.test(p)) queue.push(p);
  }
};
const crawl = async () => {
  if (!queue.length || pages.filter((p) => p.phase === phase).length >= MAX_PAGES) return;
  const want = queue.shift();
  if (!seen.has(want)) await visit(want);
  await crawl();
};
await crawl();

const signInAt = async (at) => {
  await page.goto(BASE + at, { waitUntil: 'networkidle', timeout: 30000 });
  const form = page
    .locator('form')
    .filter({ has: page.locator('input[type=password]') })
    .first();
  await form.locator('input[type=email], input[name=email]').first().fill(EMAIL);
  await form.locator('input[type=password]').first().fill(PASSWORD);
  await Promise.all([
    page.waitForURL((u) => sameOrigin(u.href) !== at, { timeout: 30000 }).catch(() => null),
    form.locator('button[type=submit], button:not([type]), input[type=submit]').first().click(),
  ]);
  await page.waitForLoadState('networkidle').catch(() => null);
  const landed = sameOrigin(page.url());
  const stillWall = (await page.$('input[type=password]')) !== null;
  return { at, landed, ok: landed !== at && !stillWall };
};

const wall = pages.find((p) => p.loginWall);
let signIn = null;
if (wall && EMAIL && PASSWORD) {
  signIn = await signInAt(wall.landed);
  if (signIn.ok) {
    phase = 'signed-in';
    seen.clear();
    queue.length = 0;
    queue.push(signIn.landed);
    await crawl();
  }
}

const js = await page.coverage.stopJSCoverage();
const css = await page.coverage.stopCSSCoverage();
const jsCov = js.map((e) => {
  const total = e.source?.length ?? 0;
  const used = new Set();
  for (const f of e.functions)
    for (const r of f.ranges)
      if (r.count > 0) for (let i = r.startOffset; i < r.endOffset && i < total; i += 1) used.add(i);
  return { url: e.url, bytes: total, usedBytes: used.size };
});
const cssCov = css.map((e) => ({
  url: e.url,
  bytes: e.text.length,
  usedBytes: e.ranges.reduce((s, r) => s + r.end - r.start, 0),
}));
const signedState = await main.storageState();
await main.close();

const shoot = async (view, rows, state) => {
  const ctx = await browser.newContext({ ...view, storageState: state });
  const p = await ctx.newPage();
  for await (const row of rows) {
    try {
      await p.goto(BASE + row.landed, {
        waitUntil: 'networkidle',
        timeout: 30000,
      });
      await p.screenshot({
        path: `${OUT}/shots/${row.phase}--${slug(row.landed)}--${view.name}.png`,
        fullPage: true,
      });
    } catch (e) {
      consoleLog.push({
        type: 'shot-error',
        text: String(e).slice(0, 300),
        url: row.landed,
      });
    }
  }
  await ctx.close();
};
const landedIn = (want) => pages.filter((r) => r.landed && r.phase === want).slice(0, SHOTS);
for await (const view of views) {
  await shoot(view, landedIn('guest'), undefined);
  if (signIn?.ok) await shoot(view, landedIn('signed-in'), signedState);
}
await browser.close();

writeFileSync(
  `${OUT}/walk.json`,
  JSON.stringify(
    {
      base: BASE,
      at: new Date().toISOString(),
      signIn,
      pages,
      jsCov,
      cssCov,
      console: consoleLog,
    },
    null,
    1,
  ),
);
writeFileSync(`${OUT}/network.json`, JSON.stringify(network, null, 1));
console.log(
  JSON.stringify({
    pages: pages.length,
    signedIn: signIn?.ok ?? false,
    signedInPages: pages.filter((p) => p.phase === 'signed-in').length,
    loginWall: pages.filter((p) => p.loginWall).map((p) => p.landed),
    requests: network.length,
    errors: consoleLog.filter((c) => c.type === 'error' || c.type === 'pageerror').length,
  }),
);
