import { h } from '../../shell/dom.mjs';
import { failureOf, refusalWords } from '../../shell/failure.mjs';
import { sameName } from '../ui/ui-seat.mjs';
import { named, picturesFor } from './plan-gallery.mjs';
import { markOfFigure } from './plan-parts.mjs';

const VIEWPORT = 900;
const PAD = 6;
const SCHEMES = new Set(['light', 'dark']);
const GUARD =
  '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:">';
const kept = new Map();

const words = (el) => (el?.textContent ?? '').replaceAll(/\s+/gu, ' ').trim();

const guarded = (html) =>
  /<head[^>]*>/iu.test(html) ? html.replace(/<head[^>]*>/iu, (tag) => `${tag}${GUARD}`) : GUARD + html;

function boundsOf(els) {
  const rects = els.map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0);
  if (rects.length === 0) {
    return null;
  }
  const x = Math.max(0, Math.floor(Math.min(...rects.map((r) => r.left)) - PAD));
  const y = Math.max(0, Math.floor(Math.min(...rects.map((r) => r.top)) - PAD));
  return {
    x,
    y,
    width: Math.ceil(Math.max(...rects.map((r) => r.right)) + PAD) - x,
    height: Math.ceil(Math.max(...rects.map((r) => r.bottom)) + PAD) - y,
  };
}

const isChip = (el) => /^new$/iu.test(words(el));

function stateOf(figure, fresh) {
  const caption = figure.querySelector('figcaption');
  const picture = [...figure.children].filter((el) => el !== caption && !isChip(el));
  const box = boundsOf(picture);
  const title = words(caption?.querySelector('b, strong')) || words(caption);
  if (!title || !box) {
    return [];
  }
  const section = figure.closest('section');
  const small = [...figure.querySelectorAll('span, small, i, em')].filter(
    (el) => caption?.contains(el) || el.parentElement === figure,
  );
  const said = {
    said: figure.dataset.change,
    words: small.map(words),
    heading: words(section?.querySelector('h2, h3')),
    tag: figure.classList.contains('new') || Boolean(section?.classList.contains('new')),
  };
  const note = words(caption)
    .slice(title.length)
    .trim()
    .replace(/^new\s*(?=[A-Z])/u, '');
  return [
    {
      title,
      note,
      group: said.heading,
      state: figure.dataset.state ?? '',
      change: markOfFigure(said, fresh),
      markup: picture.map((el) => el.outerHTML).join(''),
      ...box,
    },
  ];
}

const loaded = (page) =>
  new Promise((resolve) => {
    page.addEventListener('load', resolve, { once: true });
  });

async function measured(html, { width, fresh }) {
  const page = h('iframe', {
    class: 'pg-read',
    sandbox: 'allow-same-origin',
    tabindex: -1,
    'aria-hidden': 'true',
    style: `width: ${width}px; height: ${VIEWPORT}px`,
  });
  const ready = loaded(page);
  page.srcdoc = html;
  document.body.append(page);
  try {
    await ready;
    const doc = page.contentDocument;
    const root = doc.documentElement;
    const states = named([...doc.querySelectorAll('figure')].flatMap((figure) => stateOf(figure, fresh)));
    const whole = boundsOf([doc.querySelector('[data-sheet]') ?? doc.body]);
    return {
      states,
      whole,
      schemes: getComputedStyle(root)
        .colorScheme.split(' ')
        .filter((one) => SCHEMES.has(one)),
      scripted: doc.querySelector('script') !== null,
      style: [...doc.querySelectorAll('style')].map((el) => el.textContent).join('\n'),
      width: Math.max(width, root.scrollWidth),
      height: Math.max(VIEWPORT, root.scrollHeight),
    };
  } finally {
    page.remove();
  }
}

async function read(id, screen, v, saved) {
  const query = new URLSearchParams({ id, screen: screen.id, v: String(v) });
  const response = await fetch(`/plan/mockup?${query}`, { cache: 'no-store' });
  if (!response.ok) {
    throw new Error(refusalWords((await response.json().catch(() => ({}))).error));
  }
  const html = guarded(await response.text());
  const fresh = screen.exists === false;
  const sheet = await measured(html, { width: Number(screen.width) || 960, fresh });
  const cut = sheet.scripted ? await picturesFor(id, screen, v, saved) : null;
  const states = cut
    ? sheet.states.flatMap((one) => {
        const found = cut.find(({ full }) => full === one.full);
        return found ? [{ ...one, src: found.src, width: found.width, height: found.height }] : [];
      })
    : sheet.states;
  if (states.length > 0) {
    return { ...sheet, html, states };
  }
  const change = fresh ? 'new' : null;
  const whole = cut ? { ...cut[0] } : { ...sheet.whole };
  return {
    ...sheet,
    html,
    states: [
      {
        note: '',
        group: '',
        state: '',
        full: screen.component,
        markup: html,
        ...whole,
        title: screen.component,
        change,
      },
    ],
  };
}

export function sheetFor(id, screen, v, saved = {}) {
  const key = `${id}/${screen.id}/${v}`;
  if (!kept.has(key)) {
    const entry = { value: null, error: null, wait: null };
    entry.wait = read(id, screen, v, saved).then(
      (value) => {
        entry.value = value;
      },
      (error) => {
        entry.error = failureOf(error);
        kept.delete(key);
      },
    );
    kept.set(key, entry);
  }
  return kept.get(key);
}

const fitter = globalThis.ResizeObserver
  ? new ResizeObserver((entries) => {
      for (const { target } of entries) {
        target.style.setProperty('--fit', String(target.clientWidth / Number(target.dataset.w) || 1));
      }
    })
  : null;

function schemeOf(el) {
  const own = getComputedStyle(el)
    .colorScheme.split(' ')
    .filter((one) => SCHEMES.has(one));
  if (own.length === 1) {
    return own[0];
  }
  return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function paint(page) {
  const root = page.contentDocument?.documentElement;
  if (root && page.dataset.both !== undefined) {
    root.style.setProperty('color-scheme', schemeOf(page), 'important');
  }
}

export function repaint(box) {
  for (const page of box.querySelectorAll('.uc-win > iframe')) {
    paint(page);
  }
}

let watched = false;

function watchTheme() {
  if (!watched && globalThis.MutationObserver) {
    watched = true;
    const again = () => repaint(document);
    new MutationObserver(again).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', again);
  }
}

export function pictureOf(sheet, state) {
  if (state.src) {
    return h('img', { class: 'uc-win', src: state.src, alt: state.full ?? state.title, draggable: 'false' });
  }
  const page = h('iframe', {
    srcdoc: sheet.html,
    sandbox: 'allow-same-origin',
    tabindex: -1,
    'aria-hidden': 'true',
    scrolling: 'no',
    'data-both': sheet.schemes.length > 1,
    style: `width: ${sheet.width}px; height: ${sheet.height}px`,
  });
  page.addEventListener('load', () => paint(page));
  watchTheme();
  const el = h(
    'span',
    {
      class: 'uc-win',
      role: 'img',
      'aria-label': state.full ?? state.title,
      'data-w': state.width,
      style: `--w: ${state.width}px; --x: ${-state.x}px; --y: ${-state.y}px; aspect-ratio: ${state.width} / ${state.height}`,
    },
    page,
  );
  fitter?.observe(el);
  return el;
}

export function sampleOf(root, name) {
  const cards = root?.querySelector('[id="ui-components"]')?.querySelectorAll('[data-component]') ?? [];
  const row = [...cards].find((card) => sameName(card.getAttribute('data-component'), name))?.querySelector('.ui-row');
  if (!row) {
    return null;
  }
  const copy = row.cloneNode(true);
  const drawn = [...copy.querySelectorAll('canvas')];
  for (const [i, from] of [...row.querySelectorAll('canvas')].entries()) {
    if (from.width > 0 && from.height > 0) {
      drawn[i].getContext('2d')?.drawImage(from, 0, 0);
    }
  }
  for (const el of copy.querySelectorAll('[id]')) {
    el.removeAttribute('id');
  }
  return h('div', { class: 'uc-live', inert: true, 'aria-hidden': 'true' }, copy);
}
