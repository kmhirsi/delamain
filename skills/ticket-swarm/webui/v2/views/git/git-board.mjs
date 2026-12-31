import { phone } from './git-state.mjs';

const LEAST = 0.35;
const MOST = 2.2;
const B = { key: '', x: 0, y: 0, s: 1, size: null };
let root = null;
const board = () => root?.querySelector('.g-bd') ?? null;
const px = (n) => `${n}px`;

function apply() {
  const bd = board();
  if (bd) {
    bd.querySelector('.g-bd-in').style.transform = `translate(${px(B.x)}, ${px(B.y)}) scale(${B.s})`;
    bd.querySelector('.g-zoom output').textContent = `${Math.round(B.s * 100)}%`;
  }
}

function home() {
  const bd = board();
  const [w, high] = [bd.clientWidth, bd.clientHeight];
  const { wide, high: tall, y0 } = B.size;
  B.s = phone() ? 0.9 : Math.max(0.86, Math.min(1.15, w / wide, high / tall));
  B.x = wide * B.s > w ? w - wide * B.s : (w - wide * B.s) / 2;
  const room = high - tall * B.s;
  B.y = room < 0 ? Math.min(0, Math.max(room, high * 0.42 - y0 * B.s)) : room / 2;
}

function zoomAt(x, y, by) {
  const scale = Math.min(MOST, Math.max(LEAST, B.s * by));
  const k = scale / B.s;
  Object.assign(B, { x: x - (x - B.x) * k, y: y - (y - B.y) * k, s: scale });
  apply();
}

export function seatBoard(el, place, size) {
  root = el;
  const bd = board();
  if (!bd) {
    return;
  }
  B.size = size;
  const key = `${place}|${phone()}|${bd.clientWidth}x${bd.clientHeight}`;
  if (key !== B.key && bd.clientWidth > 0) {
    B.key = key;
    home();
  }
  apply();
}

export function zoomBoard(how) {
  const bd = board();
  if (how === 'fit') {
    home();
    apply();
  } else {
    zoomAt(bd.clientWidth / 2, bd.clientHeight / 2, how === 'in' ? 1.3 : 1 / 1.3);
  }
}

export function panBoard(dx, dy) {
  B.x += dx;
  B.y += dy;
  apply();
}

const local = (event) => {
  const r = board().getBoundingClientRect();
  return { x: event.clientX - r.left, y: event.clientY - r.top };
};
const farOf = ([a, b]) => Math.hypot(a.x - b.x, a.y - b.y);
const touches = new Map();
let pull = null;
let pan = null;
let swallow = false;

const swallowNext = () => {
  swallow = true;
  setTimeout(() => {
    swallow = false;
  }, 0);
};

export function boardDown(event) {
  const bd = event.target.closest('.g-bd');
  if (!bd || event.button || event.target.closest('.g-dk, .g-zoom')) {
    return;
  }
  const card = event.target.closest('.g-ln');
  const at = local(event);
  touches.set(event.pointerId, at);
  if (card && event.target.closest('.g-ln-main') && event.pointerType !== 'touch') {
    pull = { name: card.dataset.line, at, on: null, moved: false };
    return;
  }
  const all = [...touches.values()];
  pan = { at, x: B.x, y: B.y, moved: false, far: all.length === 2 ? farOf(all) || 1 : null };
}

function pullTo(event) {
  const at = local(event);
  if (!pull.moved && Math.hypot(at.x - pull.at.x, at.y - pull.at.y) < 6) {
    return;
  }
  pull.moved = true;
  const bd = board();
  bd.dataset.pull = '';
  const mid = (pull.at.x + at.x) / 2;
  bd.querySelector('.g-bd-drag path').setAttribute(
    'd',
    `M${pull.at.x} ${pull.at.y}C${mid} ${pull.at.y} ${mid} ${at.y} ${at.x} ${at.y}`,
  );
  const over = document.elementFromPoint(event.clientX, event.clientY)?.closest('.g-ln');
  const fits = over && over.dataset.line !== pull.name && over.dataset.kind !== 'loose';
  pull.on = fits ? over.dataset.line : null;
  for (const el of bd.querySelectorAll('.g-ln')) {
    el.toggleAttribute('data-target', el.dataset.line === pull.on);
  }
}

function panTo(event) {
  const all = [...touches.values()];
  if (pan.far && all.length === 2) {
    const [a, b] = all;
    const far = farOf(all);
    zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, far / pan.far);
    Object.assign(pan, { far, moved: true });
    return;
  }
  const at = local(event);
  const [dx, dy] = [at.x - pan.at.x, at.y - pan.at.y];
  if (pan.moved || Math.hypot(dx, dy) >= 5) {
    pan.moved = true;
    Object.assign(B, { x: pan.x + dx, y: pan.y + dy });
    apply();
  }
}

export function boardMove(event) {
  if (!board()) {
    return;
  }
  if (touches.has(event.pointerId)) {
    touches.set(event.pointerId, local(event));
  }
  if (pull) {
    pullTo(event);
  } else if (pan && touches.has(event.pointerId)) {
    panTo(event);
  }
}

export function boardUp(event) {
  if (!touches.delete(event.pointerId)) {
    return null;
  }
  let dropped = null;
  if (pull) {
    const held = pull;
    pull = null;
    const bd = board();
    if (bd) {
      Reflect.deleteProperty(bd.dataset, 'pull');
      bd.querySelector('.g-bd-drag path').removeAttribute('d');
      bd.querySelectorAll('[data-target]').forEach((el) => el.removeAttribute('data-target'));
    }
    if (held.moved) {
      swallowNext();
      dropped = held.on && event.type === 'pointerup' ? [held.name, held.on] : null;
    }
  }
  if (pan?.moved) {
    swallowNext();
  }
  if (touches.size === 0) {
    pan = null;
  }
  return dropped;
}

export function boardClick(event) {
  if (swallow && event.target.closest('.g-bd')) {
    event.stopImmediatePropagation();
    event.preventDefault();
  }
}

export function boardWheel(event) {
  if (!event.target.closest('.g-bd') || event.target.closest('.g-dk')) {
    return;
  }
  event.preventDefault();
  if (event.shiftKey) {
    panBoard(-event.deltaY, 0);
  } else {
    const { x, y } = local(event);
    zoomAt(x, y, Math.exp(-event.deltaY * 0.0012));
  }
}
