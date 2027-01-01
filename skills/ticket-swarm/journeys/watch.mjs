import {
  appKey,
  apiRequest,
  areaOf,
  commandKind,
  controlKey,
  effectOf,
  hashPattern,
  keyLabel,
  surfaceKey,
  viewOf,
} from './interactions.mjs';
import path from 'node:path';
import { keyAction } from '../webui/v2/shell/commands.mjs';

const LATE_MS = 150;

const PROBE = path.join(import.meta.dirname, 'probe.js');

async function describeLocator(locator) {
  try {
    return await locator.first().evaluate((el) => window.journeyProbe.describe(el), null, { timeout: 2000 });
  } catch {
    return null;
  }
}

function controlOf(raw, hash) {
  return raw && { key: controlKey(raw), label: raw.name, area: areaOf(raw, hashPattern(hash)) };
}

export function codeOf(entries) {
  const code = {};
  for (const { url, source = '', functions } of entries) {
    if (!URL.canParse(url)) {
      continue;
    }
    const { pathname } = new URL(url);
    if (!/^\/(?:v2|runner)\/.+\.m?js$/u.test(pathname)) {
      continue;
    }
    const file = pathname.slice(1);
    const lines = [0];
    for (let i = source.indexOf('\n'); i !== -1; i = source.indexOf('\n', i + 1)) {
      lines.push(i + 1);
    }
    const lineOf = (offset) => lines.findLastIndex((start) => start <= offset) + 1;
    const fns = code[file] ?? [];
    for (const { functionName, ranges } of functions) {
      const [{ startOffset, endOffset, count }] = ranges;
      if (startOffset === 0 && endOffset >= source.length - 1) {
        continue;
      }
      fns.push([startOffset, functionName, lineOf(startOffset), count > 0]);
    }
    code[file] = fns;
  }
  return code;
}

export async function watchOf(page) {
  await page.addInitScript({ path: PROBE });
  await page.coverage.startJSCoverage({ resetOnNavigation: false });
  const acts = [];
  const requests = [];
  const hashes = [];
  const controls = new Map();
  let step = 'load';
  let open = null;
  let mouse = { x: 0, y: 0 };
  let ctrl = false;

  page.on('request', (request) => {
    const api = apiRequest({ method: request.method(), url: request.url() });
    if (api) {
      requests.push({ ...api, step });
    }
  });
  const call = (name, ...args) => page.evaluate(([fn, list]) => window.journeyProbe[fn](...list), [name, args]);
  const snapshot = async () => {
    const snap = await call('snapshot');
    hashes.push({ hash: snap.hash, step });
    return { ...snap, surfaces: snap.surfaces.map(surfaceKey) };
  };

  async function close() {
    if (!open) {
      return;
    }
    const act = open;
    open = null;
    if (act.simulated) {
      acts.push(act.record);
      return;
    }
    const measure = async () => effectOf(act.before, await snapshot(), requests.slice(act.from));
    let effect = await measure();
    const quiet =
      !effect.route &&
      effect.requests.length === 0 &&
      !effect.dom &&
      effect.opened.length === 0 &&
      effect.closed.length === 0;
    if (quiet) {
      await page.waitForTimeout(LATE_MS);
      effect = await measure();
    }
    acts.push({ ...act.record, effect });
  }

  async function begin(record, simulated = false) {
    await close();
    const before = await snapshot();
    open = {
      before,
      from: requests.length,
      simulated,
      record: { ...record, step, view: viewOf(hashPattern(before.hash)), simulated },
    };
    return before;
  }

  async function pointer(locator, kind, run, simulated = false) {
    await close();
    const raw = await describeLocator(locator);
    const hash = await page.evaluate(() => location.hash);
    const control = controlOf(raw, hash);
    const option = raw?.role === 'option' && control?.area === 'dialog.command-box' ? raw.data.id : null;
    const record = option
      ? { kind: 'command', command: commandKind(option), label: raw.name, control }
      : { kind, control, label: control?.label ?? '' };
    await begin(record, simulated);
    return run();
  }

  async function key(name, run) {
    const pressed = appKey(name);
    if (['control', 'shift', 'alt', 'meta'].includes(pressed)) {
      return run();
    }
    const chord = open?.record.chord ? keyAction(['g', pressed], open.record.view) : null;
    if (chord) {
      Object.assign(open.record, {
        keys: `g ${pressed}`,
        action: chord,
        label: keyLabel(`g ${pressed}`),
        chord: false,
      });
      return run();
    }
    await close();
    const context = await call('keyContext');
    const hash = await page.evaluate(() => location.hash);
    const view = viewOf(hashPattern(hash));
    let record;
    if (context.box && pressed === 'enter') {
      record = { kind: 'command', command: commandKind(context.box.id), label: context.box.label };
    } else if (context.inText) {
      const field = controlOf(context.field, hash);
      record = {
        kind: 'key',
        keys: pressed,
        action: null,
        field: field?.key,
        label: `${keyLabel(pressed)} in ${field?.label || 'a field'}`,
        area: field?.area,
      };
    } else {
      const letter = view === 'inbox' && /^[a-z]$/u.test(pressed) ? `answer:${pressed.toUpperCase()}` : null;
      const action = pressed === 'g' ? null : (keyAction([pressed], view) ?? letter);
      const native = action === 'open' && context.native;
      const on = native ? controlOf(context.field, hash) : null;
      record = {
        kind: 'key',
        keys: pressed,
        action: native ? null : action,
        on: on?.key,
        label: native ? `${keyLabel(pressed)} on ${on.label}` : keyLabel(pressed),
        chord: pressed === 'g' && !action,
      };
    }
    await begin(record);
    return run();
  }

  async function at(kind, run) {
    await close();
    const raw = await call('at', mouse.x, mouse.y);
    const hash = await page.evaluate(() => location.hash);
    const control = controlOf(raw, hash);
    const label = `${kind === 'wheel' && ctrl ? 'Ctrl+wheel' : kind} on ${control?.label || control?.key || 'the page'}`;
    await begin({ kind, control, label });
    return run();
  }

  async function boundary(run) {
    await close();
    const result = await run();
    await snapshot();
    return result;
  }

  async function inventory(seenAt) {
    const { hash, controls: list } = await call('inventory');
    hashes.push({ hash, step: seenAt });
    const view = viewOf(hashPattern(hash));
    for (const raw of list) {
      const control = controlOf(raw, hash);
      const id = `${control.area}\n${control.key}`;
      const known = controls.get(id) ?? { ...control, view, at: seenAt, seen: 0 };
      known.seen += 1;
      controls.set(id, known);
    }
  }

  const wrapLocator = (locator) =>
    new Proxy(locator, {
      get(target, prop) {
        const value = Reflect.get(target, prop);
        if (typeof value !== 'function') {
          return value;
        }
        if (['click', 'dblclick', 'check', 'uncheck'].includes(prop)) {
          return (...args) => pointer(target, 'pointer', () => value.apply(target, args));
        }
        if (['fill', 'pressSequentially', 'type', 'selectOption'].includes(prop)) {
          return (...args) => pointer(target, 'type', () => value.apply(target, args));
        }
        if (['first', 'last', 'nth', 'locator', 'filter', 'getByRole', 'getByText', 'getByLabel'].includes(prop)) {
          return (...args) => wrapLocator(value.apply(target, args));
        }
        return value.bind(target);
      },
    });
  const keyboard = new Proxy(page.keyboard, {
    get(target, prop) {
      const value = Reflect.get(target, prop);
      if (prop === 'press') {
        return (name, options) => key(name, () => value.call(target, name, options));
      }
      if (prop === 'down' || prop === 'up') {
        return (name) => {
          if (name === 'Control') {
            ctrl = prop === 'down';
          }
          return value.call(target, name);
        };
      }
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const mouseProxy = new Proxy(page.mouse, {
    get(target, prop) {
      const value = Reflect.get(target, prop);
      if (prop === 'move') {
        return (x, y, options) => {
          mouse = { x, y };
          return value.call(target, x, y, options);
        };
      }
      if (prop === 'down') {
        return (options) => at('drag', () => value.call(target, options));
      }
      if (prop === 'wheel') {
        return (dx, dy) => at('wheel', () => value.call(target, dx, dy));
      }
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const pageProxy = new Proxy(page, {
    get(target, prop) {
      if (prop === 'keyboard') {
        return keyboard;
      }
      if (prop === 'mouse') {
        return mouseProxy;
      }
      const value = Reflect.get(target, prop);
      if (prop === 'locator') {
        return (...args) => wrapLocator(value.apply(target, args));
      }
      if (prop === 'fill') {
        return (selector, ...args) =>
          pointer(target.locator(selector), 'type', () => value.call(target, selector, ...args));
      }
      if (prop === 'click') {
        return (selector, ...args) =>
          pointer(target.locator(selector), 'pointer', () => value.call(target, selector, ...args));
      }
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });

  return {
    hands(hands) {
      return {
        ...hands,
        page: pageProxy,
        keys: async (...keys) => {
          for await (const name of keys) {
            await key(name, () => hands.keys(name));
          }
        },
        tap: (selector, how) => pointer(page.locator(selector), 'pointer', () => hands.tap(selector, how)),
        press: (selector) => pointer(page.locator(selector), 'press', () => hands.press(selector), true),
        type: (selector, text) => pointer(page.locator(selector), 'type', () => hands.type(selector, text)),
        open: (hash) => boundary(() => hands.open(hash)),
        scene: (name) => boundary(() => hands.scene(name)),
      };
    },
    journey(journey) {
      let previous = null;
      const steps = journey.steps.map((s) => ({
        ...s,
        go: async (hands) => {
          await close();
          await inventory(previous ?? s.id);
          previous = s.id;
          step = s.id;
          await s.go?.(hands);
        },
      }));
      return { ...journey, steps };
    },
    async spots() {
      const hash = await page.evaluate(() => location.hash);
      const list = await call('spots');
      return list.map((raw) => Object.assign(controlOf(raw, hash), { box: raw.box }));
    },
    async finish() {
      await close();
      await inventory(step);
      const code = codeOf(await page.coverage.stopJSCoverage());
      return { acts, requests, hashes, controls: [...controls.values()], code };
    },
  };
}
