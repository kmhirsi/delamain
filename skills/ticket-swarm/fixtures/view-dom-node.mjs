// The tree of the elements of fixtures/view-dom.mjs: their children, their text, and the moves of the nodes.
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
