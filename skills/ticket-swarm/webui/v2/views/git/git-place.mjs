import { S, files, phone } from './git-state.mjs';

const GAP = 4;
const TOP = 50;
const REACH = 46;

const hits = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
const move = (el, x, y) => {
  el.style.transform = `translate(${x}px, ${y}px)`;
};

export function partMarks(marks) {
  for (let n = 0; n < 6; n += 1) {
    for (let i = 0; i < marks.length; i += 1) {
      for (let k = i + 1; k < marks.length; k += 1) {
        const [a, b] = [marks[i], marks[k]];
        const [dx, dy] = [b.cx - a.cx, b.cy - a.cy];
        const want = (a.size + b.size) / 2 + 2;
        const far = Math.hypot(dx, dy);
        if (far < want) {
          const by = (want - far) / 2;
          const [ux, uy] = far > 0.2 ? [dx / far, dy / far] : [1, 0];
          a.cx -= ux * by;
          a.cy -= uy * by;
          b.cx += ux * by;
          b.cy += uy * by;
        }
      }
    }
  }
}

function spotsOf(size, w, h) {
  const g = size / 2 + 3;
  return [
    [g, -h / 2],
    [-g - w, -h / 2],
    [-w / 2, g],
    [-w / 2, -g - h],
    [g - 4, g - 4],
    [g - 4, -g - h + 4],
    [-g - w + 4, g - 4],
    [-g - w + 4, -g - h + 4],
    [g, h * 0.7],
    [g, -h * 1.7],
    [-g - w, h * 0.7],
    [-g - w, -h * 1.7],
    [g + 10, h * 1.7],
    [g + 10, -h * 2.7],
  ];
}

function marksOf(root, M, toScreen) {
  const marks = [...root.querySelectorAll('.g-mk')].flatMap((el) => {
    const rect = M.rects.get(el.dataset.path);
    if (!rect) {
      return [];
    }
    const r = toScreen(rect);
    const size = Number.parseFloat(el.style.getPropertyValue('--r'));
    const inside = r.w > size * 2.2 && r.h > size * 1.6;
    return [
      {
        el,
        size,
        cx: inside ? r.x + size / 2 + GAP : r.x + r.w / 2,
        cy: inside ? r.y + size / 2 + GAP : r.y + r.h / 2,
      },
    ];
  });
  return marks.toSorted((a, b) => Number('on' in b.el.dataset) - Number('on' in a.el.dataset) || b.size - a.size);
}

function placeTags(marks, taken, chrome, v) {
  const free = (q) =>
    q.x > GAP &&
    q.x + q.w < v.width - GAP &&
    q.y > GAP &&
    q.y + q.h < v.height - GAP &&
    ![...taken, ...chrome].some((one) => hits(one, q));
  const tags = marks.map((one) => {
    const tag = one.el.querySelector('.g-mk-tag');
    return { one, tag, w: tag.offsetWidth, h: tag.offsetHeight };
  });
  for (const { one, tag, w, h } of tags) {
    move(one.el, one.cx, one.cy);
    const at = spotsOf(one.size, w, h)
      .map(([x, y]) => ({ x: one.cx + x, y: one.cy + y, w, h }))
      .find(free);
    one.el.toggleAttribute('data-bare', !at);
    one.el.toggleAttribute('data-out', one.cx < -20 || one.cy < -20 || one.cx > v.width + 20 || one.cy > v.height + 20);
    if (at) {
      taken.push(at);
      move(tag, at.x - one.cx, at.y - one.cy);
    }
  }
}

function placeBox({ root, M, viewport: v, toScreen }) {
  const box = root.querySelector('.g-fb');
  const wire = root.querySelector('.g-mp-wire');
  const rect = M.rects.get(S.box);
  wire.toggleAttribute('data-off', !box || !rect || phone());
  if (!box) {
    return;
  }
  if (phone()) {
    box.style.transform = '';
    return;
  }
  const card = root.querySelector('.g-cc')?.offsetWidth;
  const [w, h] = [box.offsetWidth, box.offsetHeight];
  const r = rect ? toScreen(rect) : { x: v.width / 2 - 380, y: 80, w: 0, h: 0 };
  const min = root.querySelector('.g-dw') ? 364 : 10;
  const max = v.width - (card ? card + 20 : 0) - 10;
  let x = r.x + r.w + REACH;
  if (x + w > max) {
    const left = r.x - REACH - w;
    x = left >= min ? left : Math.max(min, Math.min(x, max - w));
  }
  const y = Math.max(TOP, Math.min(r.y + r.h / 2 - 70, v.height - h - 10));
  move(box, x, y);
  const right = x > r.x;
  const from = [right ? r.x + r.w : r.x, r.y + r.h / 2];
  const to = [right ? x : x + w, Math.max(y + 24, Math.min(y + h - 24, r.y + r.h / 2))];
  const mid = (from[0] + to[0]) / 2;
  for (const path of wire.querySelectorAll('path')) {
    path.setAttribute('d', `M${from[0]} ${from[1]}C${mid} ${from[1]} ${mid} ${to[1]} ${to[0]} ${to[1]}`);
  }
}

function placeOrb(root, marks, agentStep) {
  const orb = root.querySelector('.g-mp-orb');
  const all = files();
  const spot = marks.find((one) => one.el.dataset.path === all[agentStep % all.length]?.path) ?? marks[0];
  if (orb) {
    orb.hidden = !spot;
  }
  if (orb && spot) {
    move(orb, spot.cx - 20, spot.cy - spot.size / 2 - 42);
  }
}

export function placeMarks({ root, M, viewport, agentStep }) {
  if (!root) {
    return;
  }
  const { cam } = M;
  const toScreen = (r) => ({
    x: r.x * cam.scale + cam.x,
    y: r.y * cam.scale + cam.y,
    w: r.width * cam.scale,
    h: r.height * cam.scale,
  });
  const o = root.getBoundingClientRect();
  const chrome = [...root.querySelectorAll('.g-cc, .g-dw, .g-zoom, .g-mp-top .g-sc')].map((el) => {
    const r = el.getBoundingClientRect();
    return { x: r.left - o.left, y: r.top - o.top, w: r.width, h: r.height };
  });
  const marks = marksOf(root, M, toScreen);
  partMarks(marks);
  const taken = marks.map((one) => ({
    x: one.cx - one.size / 2,
    y: one.cy - one.size / 2,
    w: one.size,
    h: one.size,
  }));
  for (const el of root.querySelectorAll('.g-pt')) {
    const part = M.world.parts.find((one) => one.name === el.dataset.part);
    const r = toScreen(part.rect);
    const [w, h] = [el.offsetWidth, el.offsetHeight];
    const mine = { x: Math.max(r.x + 60, r.x + r.w - w), y: r.y - h - 3, w, h };
    move(el, mine.x, mine.y);
    const out = mine.y < 0 || chrome.some((one) => hits(one, mine));
    el.toggleAttribute('data-out', out);
    if (!out) {
      taken.push(mine);
    }
  }
  placeTags(marks, taken, chrome, viewport);
  placeOrb(root, marks, agentStep);
  root.querySelector('.g-zoom output').textContent = `${Math.round(cam.scale * 100)}%`;
  placeBox({ root, M, viewport, toScreen });
}
