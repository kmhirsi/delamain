// The in-page probe of the Web UI benchmark. `probe` runs in the page before its scripts (Playwright
// `addInitScript`); the other functions run there through `page.evaluate`, so none of them uses a name of this module.
// Every time is `performance.now()` of the page.

/**
 * Records the stream messages with the time their handler took, every `fetch`, the batches of DOM changes, the
 * long tasks, the clicks and key presses, and when `body[data-ready]` and a filled `#view` first showed.
 * A change is fresh when its node did not change in the 2 s before: a clock that ticks each second is never fresh.
 */
export function probe() {
  const b = {
    sse: [],
    muts: [],
    longtasks: [],
    fetches: [],
    inputs: [],
    filled: [],
    changes: [],
    readies: [],
    ready: null,
    model: null,
  };
  window.benchState = b;
  const NativeSource = window.EventSource;
  window.EventSource = class extends NativeSource {
    addEventListener(type, fn, options) {
      if (type !== 'message') {
        return super.addEventListener(type, fn, options);
      }
      const timed = (event) => {
        const start = performance.now();
        fn.call(this, event);
        b.sse.push({ t: start, bytes: event.data.length, ms: performance.now() - start });
        b.model = event.data;
      };
      return super.addEventListener(type, timed, options);
    }
  };
  const nativeFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = String(input?.url ?? input).replace(location.origin, '');
    const record = { url, method: init?.method ?? 'GET', start: performance.now(), end: null, status: 0 };
    b.fetches.push(record);
    try {
      const response = await nativeFetch(input, init);
      record.status = response.status;
      return response;
    } finally {
      record.end = performance.now();
    }
  };
  window.open = () => null;
  const last = new WeakMap();
  let filled = false;
  const observer = new MutationObserver((records) => {
    const t = performance.now();
    const view = document.getElementById('view');
    let fresh = 0;
    let inView = 0;
    for (const m of records) {
      if (m.type === 'attributes' && m.target === document.body && m.attributeName === 'data-ready') {
        b.readies.push(t);
      }
      if (m.type === 'attributes' && m.attributeName !== 'data-bench-target' && m.attributeName !== 'data-ready') {
        const name = m.attributeName;
        b.changes.push({ t, kind: name === 'class' ? 'class' : name === 'hidden' ? 'hidden' : 'attribute' });
      }
      const prev = last.get(m.target);
      last.set(m.target, t);
      if (prev === undefined || t - prev > 2000) {
        fresh += 1;
      }
      if (view?.contains(m.target)) {
        inView += 1;
      }
    }
    b.muts.push({ t, n: records.length, fresh, inView });
    const full = Boolean(view?.childElementCount);
    if (full && !filled) {
      b.filled.push(t);
    }
    filled = full;
    if (b.ready === null && document.body?.hasAttribute('data-ready')) {
      b.ready = t;
    }
  });
  observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        b.longtasks.push({ t: e.startTime, ms: e.duration });
      }
    }).observe({ type: 'longtask', buffered: true });
  } catch {
    // No long task timing in this browser.
  }
  addEventListener('hashchange', () => b.changes.push({ t: performance.now(), kind: 'hash' }));
  addEventListener('click', (e) => b.inputs.push({ t: e.timeStamp, kind: 'click' }), true);
  addEventListener('keydown', (e) => b.inputs.push({ t: e.timeStamp, kind: e.key }), true);
}

/** Now, the fetches that still run, and the last fresh change in `#view`. */
export function pageState() {
  const b = window.benchState;
  const view = b.muts.filter((m) => m.inView > 0 && m.fresh > 0);
  return {
    now: performance.now(),
    pending: b.fetches.filter((f) => f.end === null).map((f) => f.url),
    lastView: view.at(-1)?.t ?? null,
    filled: b.filled.at(-1) ?? null,
    ready: b.ready,
    readies: b.readies,
    sse: b.sse.length,
  };
}

/** The load numbers of the page: navigation, resources, first stream message, first view and fetches. */
export function loadNumbers() {
  const b = window.benchState;
  const nav = performance.getEntriesByType('navigation')[0];
  const res = performance.getEntriesByType('resource');
  const scripts = res.filter((r) => /\.m?js(?:\?|$)/u.test(r.name));
  return {
    ttfb: nav?.responseStart ?? null,
    domContentLoaded: nav?.domContentLoadedEventEnd ?? null,
    load: nav?.loadEventEnd ?? null,
    requests: res.length + 1,
    kb: Math.round((res.reduce((s, r) => s + (r.encodedBodySize || 0), 0) + (nav?.encodedBodySize ?? 0)) / 1024),
    scripts: scripts.length,
    lastScriptEnd: Math.max(0, ...scripts.map((r) => r.responseEnd)),
    slowestScript: Math.max(0, ...scripts.map((r) => r.duration)),
    firstSse: b.sse[0]?.t ?? null,
    firstSseKb: b.sse[0] ? Math.round(b.sse[0].bytes / 1024) : null,
    firstFilled: b.filled[0] ?? null,
    ready: b.ready,
    longtaskMs: Math.round(b.longtasks.reduce((s, t) => s + t.ms, 0)),
    fetches: b.fetches.map((f) => ({
      url: f.url,
      method: f.method,
      at: f.start,
      ms: f.end === null ? null : f.end - f.start,
    })),
  };
}

/** What happened in the page from `from` on: stream messages, long tasks and DOM change batches. */
export function windowNumbers(from) {
  const b = window.benchState;
  const after = (list) => list.filter((x) => x.t >= from);
  const sse = after(b.sse);
  return {
    ms: performance.now() - from,
    sse: sse.length,
    sseKb: Math.round(sse.reduce((s, m) => s + m.bytes, 0) / 1024),
    sseHandlerMs: Math.round(sse.reduce((s, m) => s + m.ms, 0)),
    maxSseKb: Math.round(Math.max(0, ...sse.map((m) => m.bytes)) / 1024),
    longtaskMs: Math.round(after(b.longtasks).reduce((s, m) => s + m.ms, 0)),
    mutationBatches: after(b.muts).length,
    viewNodesChanged: after(b.muts).reduce((s, m) => s + m.inView, 0),
    fetches: b.fetches.filter((f) => f.start >= from).map((f) => f.url),
  };
}

/** The press of the input after `from`: its first fresh DOM change, the requests it started and stream messages between. */
export function inputNumbers(from) {
  const b = window.benchState;
  const input = b.inputs.find((i) => i.t >= from);
  if (!input) {
    return null;
  }
  const t0 = input.t;
  const first = b.muts.find((m) => m.t >= t0 && m.fresh > 0);
  const requests = b.fetches
    .filter((f) => f.start >= t0 && f.start - t0 < 300)
    .map((f) => ({ url: f.url, method: f.method, ms: f.end === null ? null : f.end - t0 }));
  const firstMs = first ? first.t - t0 : null;
  const changes = [...(first ? [{ t: first.t, kind: 'dom' }] : []), ...b.changes.filter((c) => c.t >= t0)];
  const requestAt = b.fetches.find((f) => f.start >= t0 && f.start - t0 < 300)?.start ?? null;
  const sseAt = b.sse.find((m) => m.t >= t0)?.t ?? null;
  const sseBefore = b.sse.some((m) => m.t >= t0 && (first === undefined || m.t <= first.t));
  const longtask = b.longtasks.filter((l) => l.t >= t0 - 5 && l.t < t0 + 1000).reduce((s, l) => s + l.ms, 0);
  return {
    firstMs,
    changes,
    clickAt: t0,
    requestAt,
    sseAt,
    requests,
    sseBefore,
    longtaskMs: Math.round(longtask),
    hash: location.hash,
  };
}

/** The clickable controls in view, as keys that find them again after a new draw: `role|label|index`.
 * Each number of a label reads 0, since an age or a count changes while a sweep runs. */
export function controls() {
  const sel =
    'button, [role="button"], [role="tab"], [role="radio"], summary, a[href^="#"], .node, .mini, input[type="checkbox"], select';
  const seen = new Map();
  const out = [];
  for (const el of document.querySelectorAll(sel)) {
    const box = el.getBoundingClientRect();
    if (box.width === 0 || box.height === 0 || el.disabled || el.closest('[hidden], [inert]')) {
      continue;
    }
    // A closed menu and a closed `details` keep a box: what they hold is not drawn, and cannot be pressed.
    if (!el.checkVisibility({ visibilityProperty: true, contentVisibilityAuto: true })) {
      continue;
    }
    const said = (el.getAttribute('aria-label') || el.title || el.textContent || el.className || el.tagName)
      .replaceAll(/\s+/gu, ' ')
      .trim()
      .slice(0, 50);
    const label = said.replaceAll(/\d+/gu, '0');
    const role = el.tagName.toLowerCase();
    const base = `${role}|${label}`;
    const index = seen.get(base) ?? 0;
    seen.set(base, index + 1);
    const zone = el.closest('#view') ? 'view' : el.closest('#inspector') ? 'inspector' : 'shell';
    out.push({ key: `${base}|${index}`, zone, label: said });
  }
  return out;
}

/** Marks the control of `key` (see `controls`) with `data-bench-target`; false when it is gone. */
export function markControl(key) {
  document.querySelector('[data-bench-target]')?.removeAttribute('data-bench-target');
  const sel =
    'button, [role="button"], [role="tab"], [role="radio"], summary, a[href^="#"], .node, .mini, input[type="checkbox"], select';
  const [role, label, index] = key.split('|');
  let found = 0;
  for (const el of document.querySelectorAll(sel)) {
    const box = el.getBoundingClientRect();
    if (box.width === 0 || box.height === 0 || el.disabled || el.closest('[hidden], [inert]')) {
      continue;
    }
    // A closed menu and a closed `details` keep a box: what they hold is not drawn, and cannot be pressed.
    if (!el.checkVisibility({ visibilityProperty: true, contentVisibilityAuto: true })) {
      continue;
    }
    const own = (el.getAttribute('aria-label') || el.title || el.textContent || el.className || el.tagName)
      .replaceAll(/\s+/gu, ' ')
      .trim()
      .slice(0, 50)
      .replaceAll(/\d+/gu, '0');
    if (el.tagName.toLowerCase() === role && own === label) {
      if (found === Number(index)) {
        el.setAttribute('data-bench-target', '');
        return true;
      }
      found += 1;
    }
  }
  return false;
}

/** Closes what a press opened: dialogs, popovers and the command box. */
export function closeAll() {
  for (const d of document.querySelectorAll('dialog[open]')) {
    d.close();
  }
  for (const p of document.querySelectorAll(':popover-open')) {
    p.hidePopover();
  }
}

/** Starts a record of the frames of the page: the time between each two, until `framesStop`. Gives the time now. */
export function framesStart() {
  const record = { on: true, deltas: [], last: null };
  window.benchFrames = record;
  const tick = (t) => {
    if (!record.on) {
      return;
    }
    if (record.last !== null) {
      record.deltas.push(t - record.last);
    }
    record.last = t;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  return performance.now();
}

/** Ends the record of `framesStart`: the times between the frames, in ms. */
export function framesStop() {
  window.benchFrames.on = false;
  return window.benchFrames.deltas;
}

/**
 * Paints the canvas of the Codebase view once where it is, and gives the ms its script took: a wheel event that
 * zooms by nothing runs the same paint as a real one.
 */
export function paintOnce() {
  const canvas = document.querySelector('.cb-canvas');
  const box = canvas.getBoundingClientRect();
  const at = { clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 };
  const start = performance.now();
  canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: 0, cancelable: true, ...at }));
  return performance.now() - start;
}
