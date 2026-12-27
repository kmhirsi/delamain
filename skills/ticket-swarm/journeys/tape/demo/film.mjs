const BEAT_MS = 1150;
const IN_MS = 420;
const waitFor = (ms) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
const RISE = [
  { opacity: 0, translate: '0 18px' },
  { opacity: 1, translate: '0 0' },
];

async function cover(title, text) {
  title.textContent = text;
  document.body.toggleAttribute('data-told', true);
  await waitFor(BEAT_MS);
}

async function uncover() {
  document.body.toggleAttribute('data-told', false);
  await waitFor(IN_MS);
}

const part = (tag, text) => Object.assign(document.createElement(tag), { textContent: text });

function cardOf({ title, line, foot }) {
  const card = document.createElement('section');
  card.id = 'card';
  const mark = Object.assign(document.createElement('img'), { src: '/v2/shell/logos/delamain.svg', alt: '' });
  card.append(mark, part('h2', title), part('p', line), part('code', foot));
  return card;
}

const POINTER =
  '<svg viewBox="0 0 24 24" width="26" height="26"><path d="M5 2l14 11-6.6.9 3.7 7-3 1.5-3.6-7L5 20z" /></svg>';

export function stage({ chapters, open, seek }) {
  const sheet = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/demo/film.css' });
  const title = document.createElement('h1');
  const pointer = Object.assign(document.createElement('div'), { id: 'pointer', innerHTML: POINTER });
  const main = document.querySelector('main');
  document.head.append(sheet);
  document.body.prepend(title);
  document.body.append(pointer);
  document.body.dataset.film = '';
  const placeOf = (name) => chapters.findIndex((one) => one.name === name);
  addEventListener('demo-load', () => void globalThis.filmCut(true));
  addEventListener('demo-show', () => void globalThis.filmCut(false));
  globalThis.film = {
    size: ({ width, height, phone }) => {
      main.style.setProperty('--app-width', `${width}px`);
      main.style.setProperty('--app-height', `${height}px`);
      document.body.toggleAttribute('data-phone', phone);
    },
    say: async (text) => {
      await cover(title, text);
      await uncover();
    },
    hold: (on) => pointer.toggleAttribute('data-held', on),
    point: ([x, y]) => pointer.style.setProperty('translate', `${x}px ${y}px`),
    press: () => pointer.animate({ scale: [1, 0.78, 1] }, { duration: 260 }),
    look: ({ x = 0.5, y = 0.5, zoom = 1 }) => {
      const app = document.querySelector('#app');
      app.style.setProperty('transform-origin', '0 0');
      const shift = (at, side) => `calc(${-Math.min(Math.max(at * zoom - 0.5, 0), zoom - 1)} * var(--app-${side}))`;
      app.style.setProperty('transform', `translate(${shift(x, 'width')}, ${shift(y, 'height')}) scale(${zoom})`);
    },
    chapter: async (name, { at = 0, hash, says } = {}) => {
      if (says) {
        await cover(title, says);
      }
      await open(placeOf(name), { from: at, hash, fresh: true });
      if (says) {
        await uncover();
      }
    },
    moment: seek,
    card: async (words) => {
      const card = cardOf(words);
      document.body.append(card);
      const parts = [...card.querySelectorAll('img, h2, p, code')];
      const easing = 'cubic-bezier(0.2, 0.8, 0.2, 1)';
      await Promise.all([
        card.animate({ opacity: [0, 1] }, { duration: 420 }).finished,
        ...parts.map(
          (one, i) => one.animate(RISE, { duration: 620, delay: 200 + i * 130, easing, fill: 'backwards' }).finished,
        ),
      ]);
    },
  };
}
