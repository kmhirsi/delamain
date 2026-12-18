import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { dataDir, install, toolchain, workCopy } from './arms.mjs';

const DELAMAIN = path.resolve(import.meta.dirname, '..', '..', '..');
const { launchBrowser } = await import(
  pathToFileURL(path.join(DELAMAIN, 'skills/ticket-swarm/fixtures/browser.mjs')).href
);

const UP_MS = 4 * 60e3;
const SETTLE_MS = 8e3;

const stop = (child) => {
  if (child.exitCode === null) {
    spawnSync('taskkill', ['/T', '/F', '/PID', String(child.pid)], { shell: true });
  }
};

async function reachable(url) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(5e3) });
    return r.status;
  } catch {
    return null;
  }
}

export async function uxTruth({ repo, start, url }) {
  const root = workCopy(path.join(dataDir(), 'clones', repo), 'ux-truth');
  const out = path.join(dataDir(), 'runs', 'ux-truth');
  mkdirSync(out, { recursive: true });
  const installed = install(root);
  const log = [];
  const child = spawn(start.command, { cwd: path.join(root, start.cwd ?? '.'), shell: true, env: process.env });
  child.stdout.on('data', (chunk) => log.push(String(chunk)));
  child.stderr.on('data', (chunk) => log.push(String(chunk)));
  const t0 = Date.now();
  let status = null;
  while (Date.now() - t0 < UP_MS && child.exitCode === null && status === null) {
    await new Promise((resolve) => setTimeout(resolve, 2e3));
    status = await reachable(url);
  }
  let page = null;
  if (status !== null) {
    const browser = await launchBrowser();
    try {
      const tab = await browser.newPage();
      const errors = [];
      tab.on('pageerror', (error) => errors.push(String(error.message).slice(0, 300)));
      const response = await tab.goto(url, { waitUntil: 'load', timeout: 120e3 }).catch((error) => ({ error }));
      await tab.waitForTimeout(SETTLE_MS);
      await tab.screenshot({ path: path.join(out, `${repo}.png`) });
      page = {
        status: response?.status?.() ?? null,
        error: response?.error ? String(response.error.message).slice(0, 300) : null,
        title: await tab.title(),
        text: (await tab.innerText('body').catch(() => '')).slice(0, 800),
        errors,
      };
    } finally {
      await browser.close();
    }
  }
  const exited = child.exitCode;
  stop(child);
  await new Promise((resolve) => setTimeout(resolve, 2e3));
  rmSync(root, { recursive: true, force: true });
  const result = {
    repo,
    host: toolchain(),
    installed,
    start,
    url,
    upSeconds: Math.round((Date.now() - t0) / 1000),
    exited,
    httpStatus: status,
    page,
    tail: log.join('').slice(-3000),
  };
  writeFileSync(path.join(out, `${repo}.json`), `${JSON.stringify(result, null, 1)}\n`);
  return result;
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const [repo, command, url, cwd] = process.argv.slice(2);
  const r = await uxTruth({ repo, start: { command, cwd }, url });
  console.log(
    JSON.stringify(
      {
        ...r,
        tail: r.tail.slice(-1200),
        installed: r.installed.commands.map((one) => `${one.dir} ${one.command} ${one.ok}`),
      },
      null,
      1,
    ),
  );
}
