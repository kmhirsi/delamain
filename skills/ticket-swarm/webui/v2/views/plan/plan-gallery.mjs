import { h } from '../../shell/dom.mjs';
import { orb } from '../../shell/marks.mjs';
import { oldChip, oldOf, oldWords } from './plan-fresh.mjs';
import { undoButton } from './plan-part-view.mjs';
import { glyph, kindChip, mark } from './plan-rail.mjs';
import { pictureMade } from './plan-shot.mjs';
import { openTakes, vLabel } from './plan-takes.mjs';

const list = (value) => (Array.isArray(value) ? value : []);
const MARGIN = 16;
const VIEWPORT = 900;
const ENLARGE = 2.5;
const cache = new Map();
const chosen = new Map();

function button(item, click, props, ...kids) {
  const el = h('button', { type: 'button', 'data-item': item, ...props }, ...kids);
  el.addEventListener('click', click);
  return el;
}

const loaded = (el) =>
  new Promise((resolve, reject) => {
    el.addEventListener('load', () => resolve(el), { once: true });
    el.addEventListener('error', () => reject(new Error('The picture did not load.')), { once: true });
  });

const words = (el) => (el?.textContent ?? '').replaceAll(/\s+/gu, ' ').trim();

function boxOf(doc) {
  const sheet = doc.querySelector('[data-sheet]');
  const rects = (sheet ? [sheet] : [...doc.body.children])
    .map((el) => el.getBoundingClientRect())
    .filter((r) => r.width > 0 && r.height > 0);
  return {
    x: Math.max(0, Math.floor(Math.min(...rects.map((r) => r.left)) - MARGIN)),
    y: Math.max(0, Math.floor(Math.min(...rects.map((r) => r.top)) - MARGIN)),
  };
}

function readStates(doc) {
  return [...doc.querySelectorAll('figure')].flatMap((figure) => {
    const caption = figure.querySelector('figcaption');
    const title = words(caption?.querySelector('b, strong')) || words(caption);
    const r = figure.getBoundingClientRect();
    const top = caption?.getBoundingClientRect();
    if (!title || r.width === 0 || r.height === 0) {
      return [];
    }
    const under = top && top.top > r.top + r.height / 2;
    const y = top && !under ? top.bottom : r.top;
    const bottom = under ? top.top : r.bottom;
    return [
      {
        title,
        note: words(caption).slice(title.length).trim(),
        group: words(figure.closest('section')?.querySelector('h2, h3')),
        x: r.left,
        y,
        width: r.width,
        height: bottom - y,
      },
    ];
  });
}

export function named(states) {
  const groups = new Set(states.map((one) => one.group)).size;
  const seen = new Map();
  const total = new Map();
  for (const one of states) {
    const key = `${one.group}\u0000${one.title}`;
    total.set(key, (total.get(key) ?? 0) + 1);
  }
  return states.map((one) => {
    const key = `${one.group}\u0000${one.title}`;
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    const title = total.get(key) > 1 ? `${one.title} ${n}` : one.title;
    return { ...one, title, full: one.group && groups > 1 ? `${one.group}: ${title}` : title };
  });
}

async function cut(img, one, off) {
  const canvas = document.createElement('canvas');
  const x = Math.max(0, Math.round(one.x - off.x));
  const y = Math.max(0, Math.round(one.y - off.y));
  canvas.width = Math.min(Math.round(one.width), img.naturalWidth - x);
  canvas.height = Math.min(Math.round(one.height), img.naturalHeight - y);
  if (canvas.width < 8 || canvas.height < 8) {
    return null;
  }
  const pen = canvas.getContext('2d');
  pen.drawImage(img, x, y, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
  const [red, green, blue] = pen.getImageData(0, 0, 1, 1).data;
  const blob = await new Promise((resolve) => {
    canvas.toBlob(resolve);
  });
  return blob
    ? {
        ...one,
        ground: `rgb(${red} ${green} ${blue})`,
        src: URL.createObjectURL(blob),
        width: canvas.width,
        height: canvas.height,
      }
    : null;
}

async function picturesOf(id, screen, v, cropped, form) {
  const query = new URLSearchParams({ id, screen: screen.id, v: String(v) });
  const shot = new URLSearchParams(query);
  if (form && !form.main) {
    shot.set('form', form.id);
  }
  const src = `/plan/mockup.png?${shot}`;
  const width = form?.width ?? screen.width ?? 1440;
  const theme = form?.theme ?? screen.theme ?? 'dark';
  const first = h('img', { src, alt: '' });
  const page = h('iframe', {
    class: 'pg-read',
    sandbox: 'allow-same-origin',
    tabindex: -1,
    'aria-hidden': 'true',
    src: `/plan/mockup?${query}`,
    style: `width: ${width}px; height: ${VIEWPORT}px; color-scheme: ${theme}`,
  });
  const again = async () => {
    const img = h('img', { alt: '' });
    const there = loaded(img);
    img.setAttribute('src', await pictureMade(src));
    return there;
  };
  const both = Promise.all([loaded(first).catch(again), loaded(page)]);
  document.body.append(page);
  try {
    const [img] = await both;
    const doc = page.contentDocument;
    const tight = cropped || (Boolean(screen.component) && img.naturalWidth !== width);
    const off = tight ? boxOf(doc) : { x: 0, y: 0 };
    const states = named(readStates(doc));
    const right = Math.max(0, ...states.map((one) => one.x + one.width));
    const low = Math.max(0, ...states.map((one) => one.y + one.height));
    const fits = right - off.x <= img.naturalWidth + 4 && low - off.y <= img.naturalHeight + 4;
    const cuts = fits ? await Promise.all(states.map((one) => cut(img, one, off))) : [];
    const good = cuts.filter(Boolean);
    return good.length > 0
      ? good
      : [{ title: screen.title, note: '', group: '', src, width: img.naturalWidth, height: img.naturalHeight }];
  } finally {
    page.remove();
  }
}

function pictures(id, screen, v, cropped, form) {
  const key = `${id}/${screen.id}/${v}/${form?.id ?? ''}`;
  if (!cache.has(key)) {
    const entry = { value: null };
    entry.wait = picturesOf(id, screen, v, cropped, form).then(
      (value) => {
        entry.value = value;
        return value;
      },
      () => {
        cache.delete(key);
        return [];
      },
    );
    cache.set(key, entry);
  }
  return cache.get(key);
}

export function picturesFor(id, screen, v, { cropped, forms = [] } = {}) {
  const form = forms.find((one) => one.main) ?? forms[0] ?? null;
  return pictures(id, screen, v, Boolean(cropped), form).wait;
}

function approveButton(fx, screen, mockup, v, done) {
  if (mockup.approved === v) {
    return undoButton(fx, screen, mockup, screen.title, { words: 'Undo the approval', done });
  }
  if (fx.published) {
    return null;
  }
  return button(
    `approve:${screen.id}:${v}`,
    () => {
      fx.approve?.(screen.id, v);
      done?.();
    },
    { class: 'primary', disabled: fx.saving || mockup.running ? true : null },
    glyph('check'),
    mockup.approved ? `Approve ${vLabel(mockup, v)} instead` : 'Approve',
  );
}

const enlarged = ({ width, height }) =>
  Math.round(
    width * Math.max(1, Math.min(ENLARGE, (window.innerWidth * 0.8) / width, (window.innerHeight * 0.7) / height)),
  );

export function openViewer(fx, { screen, mockup, v, items, at, form }) {
  let now = at;
  const dialog = h('dialog', { class: 'pg-viewer', 'aria-label': screen.title });
  const close = () => {
    dialog.close?.();
    dialog.remove();
  };
  const old = oldOf(mockup, v);
  const img = h('img', { alt: '' });
  const title = h('b', {});
  const note = h('span', { class: 'pg-viewer-note' });
  const count = h('span', { class: 'pg-viewer-count' });
  const show = (to) => {
    now = (to + items.length) % items.length;
    const one = items[now];
    img.src = one.src;
    img.alt = one.full ?? one.title;
    img.width = enlarged(one);
    title.textContent = one.full ?? one.title;
    note.textContent = one.note;
    count.textContent = [form?.label, items.length > 1 ? `${now + 1} of ${items.length}` : '']
      .filter(Boolean)
      .join(' · ');
  };
  const step = (by, name, text) =>
    items.length > 1
      ? button(
          `viewer-${name}`,
          () => show(now + by),
          { class: `pg-step pg-${name}`, 'aria-label': text },
          by < 0 ? '‹' : '›',
        )
      : null;
  const input = h('input', {
    type: 'text',
    'aria-label': 'Ask for a change to this picture',
    placeholder: 'Ask for a change to this picture…',
  });
  const ask = h('form', { class: 'pg-viewer-ask' }, input, h('button', { type: 'submit' }, 'Send'));
  ask.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (text) {
      const where = [
        items.length > 1 ? `the picture “${items[now].full ?? items[now].title}”` : '',
        form ? `drawn ${form.label.toLowerCase()}, ${form.width} wide` : '',
      ].filter(Boolean);
      fx.redraw?.(screen.id, v, where.length > 0 ? `On ${where.join(', ')}: ${text}` : text);
      close();
    }
  });
  dialog.append(
    h(
      'header',
      {},
      h('div', { class: 'pg-viewer-text' }, title, note),
      old ? oldChip(mockup, v, `Drawn on ${oldWords(old)}`) : null,
      count,
      button('viewer-close', close, { class: 'ghost', 'aria-label': 'Close' }, '✕'),
    ),
    h('div', { class: 'pg-viewer-stage' }, step(-1, 'prev', 'Previous picture'), img, step(1, 'next', 'Next picture')),
    h('footer', {}, fx.published || mockup.running ? null : ask, approveButton(fx, screen, mockup, v, close)),
  );
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog || e.target.classList.contains('pg-viewer-stage')) {
      close();
    }
  });
  dialog.addEventListener('cancel', (e) => {
    e.preventDefault();
    close();
  });
  dialog.addEventListener('keydown', (e) => {
    e.stopPropagation();
    const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (by && e.target !== input) {
      e.preventDefault();
      show(now + by);
    }
  });
  show(at);
  document.body.append(dialog);
  dialog.showModal?.();
}

function grid(fx, screen, mockup, v, items, form) {
  const groups = [];
  for (const [i, one] of items.entries()) {
    if (groups.at(-1)?.name !== one.group) {
      groups.push({ name: one.group, cards: [] });
    }
    const card = button(
      `picture:${screen.id}:${i}`,
      () => openViewer(fx, { screen, mockup, v, items, at: i, form }),
      { class: 'pg-card', title: one.note || one.title },
      h(
        'span',
        { class: 'pg-thumb', style: one.ground ? `background: ${one.ground}` : null },
        h('img', { src: one.src, alt: '', draggable: 'false' }),
      ),
      h('span', { class: 'pg-title' }, one.title),
    );
    groups.at(-1).cards.push(card);
  }
  return groups.flatMap(({ name, cards }) => [
    name && groups.length > 1 ? h('h4', {}, name) : null,
    h('div', { class: 'pg-grid' }, ...cards),
  ]);
}

export function screenSection(session, fx, { screen, mockup, v, state, notes, after = [], extra = null }) {
  const versions = list(mockup.versions);
  const body = h('div', { class: 'pg-body' });
  const kept = session.mockupVersions?.[screen.id]?.[v] ?? {};
  const forms = v > 0 ? list(kept.forms) : [];
  const key = `${fx.id ?? session.id}/${screen.id}`;
  let form = forms.find((f) => f.id === chosen.get(key)) ?? forms.find((f) => f.main) ?? forms[0] ?? null;
  const load = () => {
    const held = pictures(fx.id ?? session.id, screen, v, Boolean(kept.cropped), form);
    const shown = form;
    const fill = (items) => {
      if (shown !== form) {
        return;
      }
      body.replaceChildren(
        ...(items.length > 0
          ? grid(fx, screen, mockup, v, items, form).filter(Boolean)
          : [h('p', { class: 'empty pf-note', 'data-size': 'line' }, 'No picture was made of this mockup.')]),
      );
    };
    if (held.value) {
      fill(held.value);
    } else {
      body.replaceChildren(h('p', { class: 'empty pf-note', 'data-size': 'line' }, 'Loading the pictures…'));
      void held.wait.then(fill);
    }
  };
  const switcher =
    forms.length > 1
      ? h(
          'div',
          { class: 'seg pg-forms', role: 'group', 'aria-label': `Show ${screen.title} as` },
          ...forms.map((f) =>
            button(
              `form:${screen.id}:${f.id}`,
              (e) => {
                chosen.set(key, f.id);
                form = f;
                for (const one of e.currentTarget.parentElement.children) {
                  one.setAttribute('aria-pressed', String(one === e.currentTarget));
                }
                load();
              },
              { 'aria-pressed': String(f === form), title: `${f.width} wide, ${f.theme}` },
              f.label,
            ),
          ),
        )
      : null;
  if (v > 0) {
    load();
  } else {
    body.append(
      h(
        'p',
        { class: 'empty pf-note', 'data-size': 'line' },
        mockup.running ? orb({ role: 'designer', model: 'tier3', size: 20, act: 'writing' }) : null,
        mockup.running ? 'The designer is drawing it.' : 'Not drawn yet.',
      ),
    );
  }
  const other = versions.findLast((one) => one.version !== v)?.version;
  return h(
    'section',
    { class: 'pg-screen', 'data-screen': screen.id, 'aria-label': `${screen.title}: ${state.word}` },
    h(
      'header',
      {},
      h('h3', {}, screen.title),
      kindChip(state.kind, mark(state.kind), state.word),
      oldChip(mockup, v),
      switcher,
      h(
        'div',
        { class: 'pg-acts' },
        extra,
        other
          ? button(
              'compare',
              () => fx.compareTo?.(screen.id, other),
              { class: 'ghost' },
              `Compare with ${vLabel(mockup, other)}`,
            )
          : null,
        openTakes(mockup).length > 1
          ? button(
              'compare-takes',
              () => fx.takesTo?.(screen.id, { off: false, mode: 'side' }),
              { class: 'ghost' },
              'Compare the takes',
            )
          : null,
        v > 0 ? approveButton(fx, screen, mockup, v) : null,
      ),
    ),
    ...notes,
    body,
    ...after,
  );
}
