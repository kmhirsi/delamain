import { dark, emptyLens } from './lens-parts.mjs';

const SMALL = { width: 160, height: 100 };
const APART = 24;
const LEAST = 0.002;
const measured = new Map();

function pixelsOf(image) {
  const canvas = Object.assign(document.createElement('canvas'), SMALL);
  const brush = canvas.getContext('2d', { willReadFrequently: true });
  brush.drawImage(image, 0, 0, SMALL.width, SMALL.height);
  return brush.getImageData(0, 0, SMALL.width, SMALL.height).data;
}

async function imageOf(url) {
  const image = new Image();
  image.src = url;
  await image.decode();
  return image;
}

export function apart(a, b) {
  let n = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])) > APART) {
      n += 1;
    }
  }
  return n / (a.length / 4);
}

async function compare(before, after) {
  const [a, b] = await Promise.all([imageOf(before), imageOf(after)]);
  const taller = Math.abs(a.naturalHeight / a.naturalWidth - b.naturalHeight / b.naturalWidth) > 0.02;
  return taller || apart(pixelsOf(a), pixelsOf(b)) > LEAST;
}

function changed({ before, after, same }, again) {
  if (same || !before) {
    return !same;
  }
  const key = `${before}\n${after}`;
  if (!measured.has(key)) {
    measured.set(key, true);
    void compare(before, after).then(
      (value) => {
        measured.set(key, value);
        if (!value) {
          again();
        }
      },
      () => {},
    );
  }
  return measured.get(key);
}

function agreedRows(screens) {
  return screens.map(({ id, name, target, agreed, built, failed }) => {
    const state = failed > 0 ? `${failed} off` : 'Built';
    return {
      id: `screen/${id}`,
      name,
      target,
      before: agreed,
      after: built,
      words: ['Agreed', 'Built'],
      say: built ? state : 'Not built yet',
      tone: failed > 0 ? 'red' : null,
    };
  });
}

function shotRows(shots, again) {
  const scheme = dark() ? 'dark' : 'light';
  const own = shots.filter((row) => row.scheme === scheme);
  return (own.length > 0 ? own : shots).map((row) => {
    const moved = changed(row, again);
    const say = moved ? 'Changed' : 'Same';
    return Object.assign({}, row, { words: ['Before', 'After'], say: row.before ? say : 'New', moved });
  });
}

export function uiRows({ screens, shots }, again) {
  const walked = shotRows(shots?.rows ?? [], again);
  return [...agreedRows(screens), ...walked.filter((row) => row.moved), ...walked.filter((row) => !row.moved)];
}

export function uiEmpty({ feature, phase }) {
  const { state } = feature.landing?.shots ?? {};
  if (state === 'run') {
    return emptyLens('image', 'The screens are walked now', 'Each changed screen shows here, before and after.');
  }
  if (state === 'failed') {
    return emptyLens('image', 'The screens could not be walked', 'The demo shows what the feature does.');
  }
  return phase
    ? emptyLens('image', 'No screen changed', 'The stories that this feature touches look as they did.')
    : emptyLens(
        'image',
        'No agreed screen in this folder',
        'The changed screens show here once the tickets have landed.',
      );
}
