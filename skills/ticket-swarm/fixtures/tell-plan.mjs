import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const FROZEN_MS = 5000;

const ago = (at) => `${Math.round((Date.now() - at) / 100) / 10} s ago`;

async function toldServer(url) {
  const { sessions } = await (await fetch(`${url}/plan`)).json();
  const plan = await (await fetch(`${url}/plan?id=${sessions[0]?.id}`)).json();
  const mockups = (plan.mockups ?? []).map(
    ({ screen, running, versions }) => `${screen}: ${running ? 'drawing' : `${(versions ?? []).length} drawn`}`,
  );
  const { state, error, impactRunning, impact, views } = plan;
  return JSON.stringify({ state, error, impactRunning, waits: impact?.waits ?? 'no impact', mockups, views });
}

function toldFiles(home) {
  const dir = path.join(home, '.claude', 'swarm-plan');
  return readdirSync(dir, { recursive: true })
    .map(String)
    .filter((file) => /mockups.*\.(?:html|png)$/u.test(file))
    .map((file) => `${path.basename(path.dirname(file))}/${path.basename(file)} ${ago(statSync(path.join(dir, file)).mtimeMs)}`)
    .join(', ');
}

const gateOf = () => ({
  hidden: document.hidden,
  gate: [...document.querySelectorAll('.pf-go')].map((el) => ({
    kind: el.dataset.kind,
    item: el.dataset.item,
    off: el.disabled,
    shown: el.checkVisibility(),
    words: el.textContent.slice(0, 80),
  })),
  toasts: [...document.querySelectorAll('.toast')].map((el) => el.textContent.slice(0, 200)),
});

const toldPage = (page) =>
  Promise.race([
    page.evaluate(gateOf).then(JSON.stringify),
    sleep(FROZEN_MS, `no answer in ${FROZEN_MS / 1000} s: the page is frozen`, { ref: false }),
  ]);

export function watchPlan(t, { url, home, turns }, page) {
  const open = new Map();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => open.set(request, Date.now()));
  page.on('response', (response) => open.delete(response.request()));
  page.on('requestfailed', (request) => {
    open.delete(request);
    errors.push(`${new URL(request.url()).pathname} ${request.failure()?.errorText}`);
  });
  const parts = {
    page: () => toldPage(page),
    'page errors': () => errors.join(' | '),
    'requests with no answer': () =>
      [...open].map(([request, at]) => `${request.method()} ${new URL(request.url()).pathname} ${ago(at)}`).join(', '),
    server: () => toldServer(url),
    drawings: () => toldFiles(home),
    turns: () => turns.map(({ name, at }) => `${name} ${ago(at)}`).join(', '),
  };
  return async () => {
    if (t.passed) {
      return;
    }
    for await (const [name, tell] of Object.entries(parts)) {
      try {
        t.diagnostic(`When the test failed, ${name}: ${await tell()}`);
      } catch (error) {
        t.diagnostic(`When the test failed, ${name} could not be read: ${error.message}`);
      }
    }
  };
}
