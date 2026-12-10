// The fake elements the tests of the v2 views share, with no globals: the tree of the nodes (their children,
// their text and their moves), and the class names, attributes, queries and listeners an element adds to it. Each
// test DOM extends FakeElement with its own attributes and selectors, which set `attrs`, `className` and `listeners`.
export class FakeNode {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.childNodes = [];
    this.parentElement = null;
  }

  get children() {
    return this.childNodes.filter((c) => c instanceof FakeNode);
  }

  get firstElementChild() {
    return this.children[0] ?? null;
  }

  get lastElementChild() {
    return this.children.at(-1) ?? null;
  }

  get textContent() {
    return this.childNodes.map((c) => (c instanceof FakeNode ? c.textContent : c)).join('');
  }

  set textContent(text) {
    this.replaceChildren(...(text === null || text === undefined || text === '' ? [] : [String(text)]));
  }

  detach(child) {
    const i = this.childNodes.indexOf(child);
    if (i !== -1) {
      this.childNodes.splice(i, 1);
      if (child instanceof FakeNode) {
        child.parentElement = null;
      }
    }
  }

  insert(at, kids) {
    const nodes = kids.map((kid) => (kid instanceof FakeNode ? kid : String(kid)));
    for (const kid of nodes) {
      if (kid instanceof FakeNode) {
        kid.parentElement?.detach(kid);
        kid.parentElement = this;
      }
    }
    const i = at === null ? this.childNodes.length : this.childNodes.indexOf(at);
    this.childNodes.splice(i, 0, ...nodes);
  }

  append(...kids) {
    this.insert(null, kids);
  }

  appendChild(kid) {
    this.insert(null, [kid]);
    return kid;
  }

  prepend(...kids) {
    this.insert(this.childNodes[0] ?? null, kids);
  }

  insertBefore(kid, ref) {
    this.insert(ref ?? null, [kid]);
    return kid;
  }

  before(...kids) {
    this.parentElement.insert(this, kids);
  }

  after(...kids) {
    const next = this.parentElement.childNodes[this.parentElement.childNodes.indexOf(this) + 1];
    this.parentElement.insert(next ?? null, kids);
  }

  replaceWith(...kids) {
    if (kids.length === 1 && kids[0] === this) {
      return;
    }
    this.before(...kids);
    this.remove();
  }

  replaceChild(kid, old) {
    old.replaceWith(kid);
    return old;
  }

  removeChild(kid) {
    this.detach(kid);
    return kid;
  }

  remove() {
    this.parentElement?.detach(this);
  }

  replaceChildren(...kids) {
    while (this.childNodes.length > 0) {
      this.detach(this.childNodes[0]);
    }
    this.append(...kids);
  }
}

export class FakeElement extends FakeNode {
  get classList() {
    const names = () => this.className.split(/\s+/u).filter(Boolean);
    const set = (list) => {
      this.className = list.join(' ');
    };
    return {
      contains: (n) => names().includes(n),
      add: (...n) => set([...new Set([...names(), ...n])]),
      remove: (...n) => set(names().filter((x) => !n.includes(x))),
      toggle: (n, force = !names().includes(n)) => {
        set(force ? [...new Set([...names(), n])] : names().filter((x) => x !== n));
        return force;
      },
    };
  }

  removeAttribute(name) {
    this.attrs.delete(name);
    if (name === 'disabled' || name === 'hidden') {
      this[name] = false;
    }
  }

  toggleAttribute(name, force = !this.attrs.has(name)) {
    if (force) {
      this.setAttribute(name, '');
    } else {
      this.removeAttribute(name);
    }
    return force;
  }

  contains(node) {
    return node === this || this.children.some((c) => c.contains(node));
  }

  querySelectorAll(selector) {
    const scoped = /^:scope\s*>\s*/u;
    if (scoped.test(selector)) {
      return this.children.filter((c) => c.matches(selector.replace(scoped, '')));
    }
    const last = selector
      .trim()
      .split(/\s+(?![^[]*\])/u)
      .at(-1);
    return this.children.flatMap((c) => [...(c.matches(last) ? [c] : []), ...c.querySelectorAll(last)]);
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  closest(selector) {
    return this.matches(selector) ? this : (this.parentElement?.closest(selector) ?? null);
  }

  addEventListener(type, fn) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
}
