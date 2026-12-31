const HIGH = 0.25;
const BY_HAND = ['wheel', 'touchmove', 'pointerdown', 'keydown'];
const held = new WeakMap();
let wired = false;
let due = false;
let byHand = 0;

const linksOf = (rail) => [...rail.querySelectorAll('a')].filter((link) => link.dataset.part);
const sectionIn = (root, view, part) => root.querySelector(`[id="${view}-${part}"]`);

function scrollerOf(root) {
  for (let at = root; at; at = at.parentElement) {
    if (at.scrollHeight > at.clientHeight + 1 && /auto|scroll/u.test(getComputedStyle(at).overflowY)) {
      return at;
    }
  }
  return null;
}

export function partShown(sections, { top, bottom, atEnd = false, pin = null }) {
  const pinned = sections.find(({ part }) => part === pin);
  if (pinned && pinned.top < bottom && pinned.bottom > top) {
    return pin;
  }
  if (atEnd) {
    return sections.at(-1)?.part ?? null;
  }
  const line = top + (bottom - top) * HIGH;
  return (sections.findLast((one) => one.top <= line) ?? sections[0])?.part ?? null;
}

export const settling = (pin, hand) => pin?.since > hand;

export function pinHeld(pin, top, sections) {
  const at = sections.find(({ part }) => part === pin?.part)?.top;
  if (at === undefined || (Math.abs(pin.top - top) >= 2 && Math.abs(pin.at - at) >= 2)) {
    return false;
  }
  Object.assign(pin, { top, at });
  return true;
}

function partNow(root) {
  const { view, pin } = held.get(root);
  const scroller = scrollerOf(root);
  if (!scroller) {
    return null;
  }
  const box = scroller.getBoundingClientRect();
  const { scrollTop, clientHeight, scrollHeight } = scroller;
  const sections = linksOf(root.querySelector('.ui-rail')).flatMap(({ dataset: { part } }) => {
    const rect = sectionIn(root, view, part)?.getBoundingClientRect();
    return rect ? [{ part, top: rect.top, bottom: rect.bottom }] : [];
  });
  return partShown(sections, {
    top: box.top + (root.querySelector('.ui-head')?.offsetHeight ?? 0),
    bottom: box.top + clientHeight,
    atEnd: scrollTop > 0 && scrollTop + clientHeight >= scrollHeight - 2,
    pin: pinHeld(pin, scrollTop, sections) ? pin.part : null,
  });
}

function slideTo(rail, link) {
  if (rail.dataset.at !== link.dataset.part && rail.scrollWidth > rail.clientWidth) {
    rail.dataset.at = link.dataset.part;
    const [box, at] = [rail, link].map((el) => el.getBoundingClientRect());
    rail.scrollLeft += at.left + at.width / 2 - box.left - box.width / 2;
  }
}

function markPart(root, part) {
  const rail = root.querySelector('.ui-rail');
  for (const link of rail.querySelectorAll('a')) {
    if (link.dataset.part === part) {
      slideTo(rail, link);
      link.setAttribute('aria-current', 'true');
    } else {
      link.removeAttribute('aria-current');
    }
  }
}

function followNow() {
  due = false;
  for (const rail of document.querySelectorAll('.ui-rail')) {
    const root = rail.closest('.ui');
    const part = held.has(root) ? partNow(root) : null;
    if (part) {
      markPart(root, part);
    }
  }
}

function settle(root) {
  const pin = held.get(root)?.pin;
  if (settling(pin, byHand)) {
    toPart(root, pin.part, pin.since);
  }
  followSoon();
}

const onResize = ([{ target }]) => settle(target);

function onEntered({ target }) {
  if (held.has(target)) {
    settle(target);
  }
}

function onArrived({ target }) {
  for (const root of target.querySelectorAll('.ui')) {
    onEntered({ target: root });
  }
}

function followSoon({ target } = {}) {
  if (!due && !target?.closest?.('.ui-rail')) {
    due = true;
    requestAnimationFrame(followNow);
  }
}

function onClick({ target }) {
  const link = target.closest?.('.ui-rail a[data-part]');
  const root = link?.closest('.ui');
  if (held.has(root) && link.getAttribute('href') === globalThis.location.hash) {
    toPart(root, link.dataset.part);
  }
}

function wire() {
  wired = true;
  for (const type of BY_HAND) {
    document.addEventListener(type, () => (byHand = performance.now()), { capture: true, passive: true });
  }
  document.addEventListener('scroll', followSoon, { capture: true, passive: true });
  document.addEventListener('load', followSoon, true);
  document.addEventListener('click', onClick);
  document.addEventListener('animationend', onEntered);
  document.addEventListener('view-entered', onArrived);
}

function toPart(root, part, since = performance.now()) {
  const { view } = held.get(root);
  sectionIn(root, view, part)?.scrollIntoView?.({ block: 'start' });
  pinPart(root, part, since);
}

function pinPart(root, part, since = 0) {
  const { view } = held.get(root);
  const at = sectionIn(root, view, part)?.getBoundingClientRect?.().top ?? 0;
  held.get(root).pin = { part, top: scrollerOf(root)?.scrollTop ?? 0, at, since };
  markPart(root, part);
}

export function revealSection(root, view, groups, arg) {
  if (!wired && globalThis.document?.addEventListener) {
    wire();
  }
  if (wired && !held.has(root)) {
    new ResizeObserver(onResize).observe(root);
  }
  const ids = groups.flatMap(([, links]) => links.map(([id]) => id));
  const current = ids.includes(arg) ? arg : ids[0];
  held.set(root, { view, pin: held.get(root)?.pin ?? null });
  if (root.dataset.section === (arg ?? '')) {
    markPart(root, partNow(root) ?? held.get(root).pin?.part ?? current);
    return;
  }
  root.dataset.section = arg ?? '';
  if (arg) {
    toPart(root, current);
  } else {
    root.scrollIntoView?.({ block: 'start' });
    pinPart(root, current);
  }
}
