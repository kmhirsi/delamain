// The Health view links the CI run that `repo-gates` read (ticket #182). The health result comes from the real
// scheduler with a fake `gh`, so the test does not depend on how the check carries the url.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { scheduleChecks } from '../health/schedule.mjs';
import { startServer } from './webui-server.mjs';

const SHA = 'a1b2c3d4'.repeat(5);
const RUN_URL = 'https://github.com/acme/widget/actions/runs/4242';
const JOB = 'check (windows-latest)';

let chrome;

async function launch() {
  const { chromium } = await import('playwright-core');
  const executablePath = process.env.CHROME_PATH;
  return chromium.launch({ headless: true, ...(executablePath ? { executablePath } : { channel: 'chrome' }) });
}

const HAS_PLAYWRIGHT = (() => {
  try {
    createRequire(import.meta.url).resolve('playwright-core');
    return true;
  } catch {
    return false;
  }
})();

// The reason to skip the browser tests, or false.
const SKIP = HAS_PLAYWRIGHT
  ? await (chrome = launch()).then(
      () => false,
      (error) => `no browser can start: ${error.message.split('\n')[0]}`,
    )
  : 'playwright-core not installed';

after(async () => {
  const browser = await chrome?.catch(() => null);
  await browser?.close();
});

function tempDir(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'webui-ci-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  return dir;
}

function fakeExec(conclusion) {
  const run = { databaseId: 4242, url: RUN_URL, headSha: SHA, status: 'completed', conclusion };
  const jobs = [{ name: JOB, conclusion, status: 'completed', url: `${RUN_URL}/job/1`, steps: [] }];
  return (command, args) => {
    const line = [command, ...(Array.isArray(args) ? args : [])].join(' ');
    if (/\/jobs\b/u.test(line)) {
      return JSON.stringify({ jobs });
    }
    if (/\brun view\b/u.test(line)) {
      return JSON.stringify({ ...run, jobs });
    }
    if (/\brun list\b/u.test(line)) {
      return JSON.stringify([run]);
    }
    if (/\bsymbolic-ref\b/u.test(line)) {
      return 'origin/main\n';
    }
    if (/\bls-remote\b/u.test(line)) {
      return `${SHA}\trefs/heads/main\n`;
    }
    return /\brev-parse\b/u.test(line) ? `${SHA}\n` : '';
  };
}

/** The health result of a repo with a CI workflow whose latest run ended with `conclusion`. */
async function healthOf(t, conclusion) {
  const root = tempDir(t);
  const config = { owner: 'acme', number: 9, repo: 'acme/widget', swarm: { checks: ['gate-one'] } };
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  mkdirSync(path.join(root, '.github', 'workflows'), { recursive: true });
  writeFileSync(path.join(root, 'docs', 'agents', 'board.json'), JSON.stringify(config));
  writeFileSync(path.join(root, '.github', 'workflows', 'ci.yml'), 'name: CI\non: [push]\n');
  const schedule = scheduleChecks({ root, exec: fakeExec(conclusion), lock: async (_name, run) => run() });
  schedule.tick();
  await sleep(300);
  return schedule.result();
}

const noop = async () => ({ code: 0, out: '' });
const noSpawn = () => assert.fail('the view starts a process');

async function healthPage(t, health) {
  const root = tempDir(t);
  writeFileSync(path.join(root, 'webui-data.json'), JSON.stringify({ health }));
  const server = await startServer({ root, port: 0, exec: noop, spawn: noSpawn, home: root });
  t.after(() => server.close());
  await server.loaded();
  const browser = await chrome;
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(8e3);
  await page.goto(`${server.url.replace(/\/$/u, '')}/#health`);
  await page.waitForSelector('[data-check="repo-gates"]');
  return page;
}

for (const conclusion of ['success', 'failure']) {
  void test(`the Health view links the CI run after ${conclusion}`, { timeout: 60e3, skip: SKIP }, async (t) => {
    const page = await healthPage(t, await healthOf(t, conclusion));
    const link = page.locator(`[data-check="repo-gates"] a[href="${RUN_URL}"]`);
    await link.first().waitFor({ state: 'visible' });
    if (conclusion === 'failure') {
      const text = await page.locator('[data-check="repo-gates"]').textContent();
      assert.ok(text.includes(JOB), text);
    }
  });
}
