// The part of the DOM that the tests of the agent inspector and of the assistant canvas use, for Node. A test
// imports it before the module it tests. It also holds the fake `fetch` of those tests.
import { register } from 'node:module';
import { TreeElement, installPage, nothing } from './attr-test-dom.mjs';

/** True when the element `el` matches one simple selector: a tag, `.class`, `[name]` or `[name="value"]`, joined. */
function matches(el, selector) {
  const parts = selector.match(/\[[^\]]+\]|\.[\w-]+|^[\w-]+/gu) ?? [];
  return parts.every((part) => {
    if (part.startsWith('.')) {
      return el.className.split(/\s+/u).includes(part.slice(1));
    }
    if (part.startsWith('[')) {
      const { name, value } = /^\[(?<name>[\w-]+)(?:=["']?(?<value>[^"'\]]*)["']?)?\]$/u.exec(part).groups;
      return value === undefined ? el.attrs.has(name) : el.attrs.get(name) === value;
    }
    return el.tagName === part.toUpperCase();
  });
}

export class FakeEl extends TreeElement {
  get value() {
    return this.held ?? this.attrs.get('value') ?? '';
  }

  set value(value) {
    this.held = String(value);
  }

  get checked() {
    return this.ticked ?? this.attrs.has('checked');
  }

  set checked(value) {
    this.ticked = Boolean(value);
  }

  get disabled() {
    return this.attrs.has('disabled');
  }

  set disabled(value) {
    this.toggleAttribute('disabled', Boolean(value));
  }

  get isConnected() {
    return true;
  }

  get classList() {
    return { contains: (name) => this.className.split(/\s+/u).includes(name) };
  }

  append(...kids) {
    for (const kid of kids) {
      if (kid instanceof FakeEl) {
        kid.parentElement = this;
      }
      this.childNodes.push(kid instanceof FakeEl ? kid : String(kid));
    }
  }

  replaceChildren(...kids) {
    this.childNodes = [];
    this.append(...kids);
  }

  remove() {
    const parent = this.parentElement;
    if (parent) {
      parent.childNodes = parent.childNodes.filter((c) => c !== this);
      this.parentElement = null;
    }
  }

  querySelectorAll(selector) {
    return this.all().filter((c) => matches(c, selector));
  }

  /** Calls the listeners of `type` with an event that has the fields of `more`. */
  fire(type, more = {}) {
    const event = { type, target: this, preventDefault: nothing, stopPropagation: nothing, ...more };
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event);
    }
  }
}

installPage((tag) => new FakeEl(tag), { body: new FakeEl('body') });

// The Web UI server serves the orb engine at `/orbs.js`: here it is an empty module.
const hooks = `export const resolve = (name, context, next) =>
  name === '/orbs.js' ? { url: 'data:text/javascript,', shortCircuit: true } : next(name, context);`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

/**
 * Puts a fake `fetch` in place. `routes` maps `METHOD path` to a function of the request body (or of the query
 * for a GET) that returns the answer, or `{ status, body }` for a refusal. Returns the list of the calls, each
 * `{ key, body }`.
 */
export function fakeFetch(routes) {
  const calls = [];
  globalThis.fetch = (url, options = {}) => {
    const { pathname, searchParams } = new URL(url, 'http://127.0.0.1');
    const key = `${options.method ?? 'GET'} ${pathname}`;
    const body = options.body ? JSON.parse(options.body) : Object.fromEntries(searchParams);
    calls.push({ key, body });
    if (!Object.hasOwn(routes, key)) {
      return Promise.reject(new Error(`No route ${key}`));
    }
    const answer = routes[key](body);
    const refused = typeof answer?.status === 'number' && 'body' in answer;
    return Promise.resolve({
      ok: !refused,
      status: refused ? answer.status : 200,
      json: () => Promise.resolve(structuredClone(refused ? answer.body : answer)),
    });
  };
  return calls;
}

/** Waits until the promises that are ready have run. */
export const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** The first descendant of `el` that `test` accepts. */
export const find = (el, test) => el.all().find((c) => test(c));

/** The descendant button of `el` with the text `text`. */
export const buttonOf = (el, text) => find(el, (c) => c.tagName === 'BUTTON' && c.textContent.trim() === text);

/** The descendant of `el` with the field path `path`. */
export const fieldOf = (el, path) => find(el, (c) => c.getAttribute('data-field') === path);

/** Types `text` in the input `input`. */
export function typeIn(input, text) {
  input.value = text;
  input.fire('input');
}
