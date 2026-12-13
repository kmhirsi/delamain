// Runs in the page of a journey before the app's own scripts (`watch.mjs`): `window.journeyProbe` describes an
// element as a control, lists the controls on the screen, and counts the changes of the DOM. The rings and key caps
// that the clips draw do not count. A plain script, in a block of its own: none of its names reach the page.
{
  const CONTROL = [
    'button',
    'a[href]',
    'input:not([type=hidden])',
    'select',
    'textarea',
    'summary',
    '[role=button]',
    '[role=link]',
    '[role=tab]',
    '[role=menuitem]',
    '[role=option]',
    '[role=switch]',
    '[role=checkbox]',
    '[role=radio]',
    '[role=combobox]',
    '[role=slider]',
    '[tabindex]:not([tabindex="-1"])',
    '[data-act]',
    '[onclick]',
    '[contenteditable=""]',
    '[contenteditable=true]',
  ].join(', ');
  const LANDMARK =
    'dialog, nav, header, footer, aside, form, table, details, [popover], [role=toolbar], [role=tablist], [role=listbox], [role=menu], [role=dialog], [role=group]';
  const SURFACE = 'dialog, [popover], [role=dialog], #inspector, #panel';
  const NOT_TEXT = new Set(['button', 'checkbox', 'radio', 'range', 'submit', 'reset', 'color', 'file']);
  /** What reads the DOM alone, kept on an object so the block keeps it to itself. */
  const dom = {};
  dom.overlay = (node) => node.parentNode === document.body && node.style?.zIndex === '99999';
  let mutations = 0;
  new MutationObserver((list) => {
    for (const m of list) {
      if (dom.overlay(m.target)) {
        continue;
      }
      // A text that changes (a clock, a count) is no change of the page's shape.
      if (
        m.type === 'childList' &&
        [...m.addedNodes, ...m.removedNodes].every((n) => n.nodeType !== 1 || dom.overlay(n))
      ) {
        continue;
      }
      mutations += 1;
    }
  }).observe(document, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: [
      'open',
      'hidden',
      'aria-expanded',
      'aria-selected',
      'aria-pressed',
      'aria-hidden',
      'checked',
      'disabled',
      'class',
      // A drag that pans a canvas moves it by its style.
      'style',
    ],
  });

  dom.info = (el) => ({
    tag: el.localName,
    id: el.id || null,
    cls: [...el.classList].filter((c) => !/\d/u.test(c)),
    data: { ...el.dataset },
  });
  /** The text of an element, a space between the texts of its children. */
  dom.text = (el) => {
    if (!el) {
      return '';
    }
    const parts = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node && parts.join(' ').length < 120; node = walker.nextNode()) {
      parts.push(node.data);
    }
    return parts.join(' ').replaceAll(/\s+/gu, ' ').trim().slice(0, 80);
  };
  const nameOf = (el) => {
    const labelled = el.getAttribute('aria-labelledby');
    return (
      el.getAttribute('aria-label') ||
      (labelled && dom.text(document.getElementById(labelled.split(' ')[0]))) ||
      (el.labels?.[0] && dom.text(el.labels[0])) ||
      el.getAttribute('placeholder') ||
      dom.text(el) ||
      el.getAttribute('title') ||
      el.querySelector?.('[alt]')?.getAttribute('alt') ||
      (['button', 'submit'].includes(el.type) ? el.value : '') ||
      ''
    );
  };
  /** The place of a control: the surface it sits on, the view, or the shell around it. */
  const placeOf = (el) => {
    const surface = el.closest(SURFACE);
    if (surface) {
      return dom.info(surface);
    }
    return el.closest('#view') ? 'view' : 'shell';
  };
  dom.telling = (el) => [...el.classList].some((c) => !/\d|^is-|^has-/u.test(c));
  /** The nearest container with a name: an id, a landmark, or a class that says what it is. */
  const scopeOf = (el) => {
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      if (p.id === 'view') {
        return null;
      }
      if ((p.id && !/\d/u.test(p.id)) || p.matches(LANDMARK) || dom.telling(p)) {
        return dom.info(p);
      }
    }
    return null;
  };
  const describe = (target) => {
    const el = target.closest?.(CONTROL) ?? target;
    return {
      ...dom.info(el),
      role: el.getAttribute('role'),
      type: el.getAttribute('type'),
      href: el.getAttribute('href'),
      name: nameOf(el),
      area: placeOf(el),
      scope: scopeOf(el),
    };
  };
  dom.visible = (el) => {
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) {
      return false;
    }
    const box = el.getBoundingClientRect();
    return box.width > 0 && box.height > 0;
  };
  dom.pointing = (el) =>
    getComputedStyle(el).cursor === 'pointer' && getComputedStyle(el.parentElement).cursor !== 'pointer';
  /** Every control on the screen, and the boxes with a hand cursor that are no control of the page's markup. */
  const onScreen = () => {
    const found = [...document.querySelectorAll(CONTROL)].filter(dom.visible);
    const inside = new Set(found);
    for (const el of document.querySelectorAll('#view *, #inspector *, #panel *, dialog[open] *')) {
      const markup = el instanceof HTMLElement || el instanceof SVGElement;
      if (markup && !inside.has(el) && !el.closest(CONTROL) && dom.pointing(el) && dom.visible(el)) {
        found.push(el);
      }
    }
    return found;
  };
  const inventory = () => ({ hash: location.hash, controls: onScreen().map(describe) });
  /** Every control on the screen with its box, as shares of the width and the height of the screen. */
  const spots = () =>
    onScreen().map((el) => {
      const box = el.getBoundingClientRect();
      return Object.assign(describe(el), {
        box: { x: box.x / innerWidth, y: box.y / innerHeight, w: box.width / innerWidth, h: box.height / innerHeight },
      });
    });
  const focusOf = () => {
    const el = document.activeElement;
    if (!el || el === document.body) {
      return null;
    }
    return JSON.stringify([
      el.localName,
      el.id,
      el.className?.baseVal ?? el.className,
      el.dataset,
      dom.text(el).slice(0, 30),
    ]);
  };
  /** A surface, with the title of a details and what a docked panel shows (its first child): a ticket, a stage. */
  const surfaceOf = (el) =>
    Object.assign(dom.info(el), {
      summary: el.localName === 'details' ? dom.text(el.querySelector('summary')) : null,
      shows: el.matches('#inspector, #panel') && el.firstElementChild ? dom.info(el.firstElementChild) : null,
      // One dialog element can ask many things: its heading tells them apart.
      title: el.matches('dialog:not([id])')
        ? el.getAttribute('aria-label') || dom.text(el.querySelector('h1, h2, h3, legend')) || null
        : null,
    });
  /** The hash, the open dialogs, menus, panels and details, the focus, and the count of changes so far. */
  const snapshot = () => {
    const open = [
      ...document.querySelectorAll(
        'dialog[open], :popover-open, [role=dialog], #inspector, #panel, details[open], [role=menu], [role=listbox]',
      ),
    ]
      .filter((el) => !el.hidden && dom.visible(el))
      .filter((el) => !el.parentElement?.closest('dialog[open], :popover-open') || el.matches('details'))
      .map(surfaceOf);
    return { hash: location.hash, surfaces: open, focus: focusOf(), mutations };
  };
  const inTextField = (el) =>
    el instanceof HTMLElement &&
    (el.isContentEditable ||
      el.matches('textarea, select') ||
      (el instanceof HTMLInputElement && !NOT_TEXT.has(el.type)));
  /** What a key meets: a text field, a focused link or button, the chosen entry of the command box. */
  const keyContext = () => {
    const el = document.activeElement;
    const option = document.querySelector('dialog.command-box[open] [role=option][aria-selected=true]');
    return {
      inText: inTextField(el),
      field: el && el !== document.body ? describe(el) : null,
      native: Boolean(el?.matches?.('a[href], button, summary')),
      box: option ? { id: option.dataset.id, label: nameOf(option) } : null,
    };
  };
  const at = (x, y) => {
    const el = document.elementFromPoint(x, y);
    return el ? describe(el) : null;
  };
  window.journeyProbe = { describe, inventory, spots, snapshot, keyContext, at };
}
