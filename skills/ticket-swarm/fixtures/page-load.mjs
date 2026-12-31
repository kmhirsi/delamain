import { monitorEventLoopDelay } from 'node:perf_hooks';

const SLOW_MS = 8000;
const LOAD_MS = 30_000;
const SHOWN = 12;

export async function loadPage(t, page, url, { slowMs = SLOW_MS, loadMs = LOAD_MS } = {}) {
  const open = new Map();
  const asked = (request) => open.set(request, Date.now());
  const answered = (request) => open.delete(request);
  const blocked = monitorEventLoopDelay();
  blocked.enable();
  page.on('request', asked);
  page.on('requestfinished', answered);
  page.on('requestfailed', answered);
  const began = Date.now();
  const tell = (words) => {
    const waits = [...open].map(([request, at]) => `${new URL(request.url()).pathname} ${Date.now() - at} ms`);
    const frozen = Math.round(blocked.max / 1e6);
    t.diagnostic(
      `${words} ${Date.now() - began} ms; this process was blocked for up to ${frozen} ms; ${waits.length} requests with no answer: ${waits.slice(0, SHOWN).join(', ')}`,
    );
  };
  const timer = setTimeout(() => tell('The page still loads after'), slowMs);
  try {
    await page.goto(url, { timeout: loadMs });
    if (Date.now() - began >= slowMs) {
      tell('The page loaded after');
    }
  } finally {
    clearTimeout(timer);
    blocked.disable();
    page.off('request', asked);
    page.off('requestfinished', answered);
    page.off('requestfailed', answered);
  }
}
