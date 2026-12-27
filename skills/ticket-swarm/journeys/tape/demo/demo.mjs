const HOLD_MS = 7000;
const TICK_MS = 50;
const FADE_MS = 250;
const NOTE_MS = 5000;
const READ_MS = 2600;
const SETTLE_MS = 400;
const FILMED = new URLSearchParams(location.search).has('film');
const HIDDEN_MS = FILMED ? 2000 : SETTLE_MS;
const NOTE = 'This is a recording, so that button does nothing here.';

const [play, nav, says, time, at, clock] = ['play', 'chapters', 'says', 'time', 'at', 'clock'].map((id) =>
  document.querySelector(`#${id}`),
);
const { chapters, away } = await (await fetch('/demo/state')).json();

for (const [key, value] of Object.entries(away ?? {})) {
  localStorage.setItem(key, value);
}

let app = document.querySelector('#app');
let shown = 0;
let now = 0;
let moment = 0;
let playing = false;
let loading = false;
let spent = 0;
let turn = 0;
let noted = 0;
let passing = 0;
let opening = Promise.resolve();

const afterPress = () => {
  const { to } = chapters[now];
  return to ? chapters.findIndex(({ name }) => name === to) : now + 1;
};

const momentsIn = () => chapters[now].moments?.length ?? 0;

function drawClock() {
  const { moments } = chapters[now];
  const minutes = Math.round((moments[moment].t - moments[0].t) / 60e3);
  at.max = moments.length - 1;
  at.value = moment;
  clock.textContent = `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} m`;
}

function partOf(i) {
  if (i !== now) {
    return i < now ? 1 : 0;
  }
  return momentsIn() > 0 ? moment / (momentsIn() - 1) : Math.min(1, spent / HOLD_MS);
}

function draw() {
  play.toggleAttribute('data-on', playing);
  play.setAttribute('aria-label', playing ? 'Pause' : 'Play');
  const told = Date.now() < noted;
  says.textContent = told ? NOTE : chapters[now].says;
  says.toggleAttribute('data-note', told);
  time.hidden = momentsIn() === 0;
  if (momentsIn() > 0) {
    drawClock();
  }
  for (const [i, button] of [...nav.children].entries()) {
    if (i === now) {
      button.setAttribute('aria-current', 'step');
    } else {
      button.removeAttribute('aria-current');
    }
    button.style.setProperty('--done', partOf(i));
  }
}

async function goTo(name, quiet = false) {
  const answer = await fetch('/demo/scene', { method: 'POST', body: JSON.stringify({ name, quiet }) });
  return (await answer.json()).at;
}

const waitFor = (ms) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

const drawn = (frame) =>
  new Promise((resolve) => {
    const look = setInterval(() => {
      if (frame.contentDocument?.body?.hasAttribute('data-ready')) {
        clearInterval(look);
        resolve();
      }
    }, TICK_MS);
  });

const placeOf = (hash) => hash.split('?')[0];

async function follow(moved, hash) {
  const inside = app.contentWindow;
  inside.demoClock(moved);
  if (placeOf(inside.location.hash) === placeOf(`#${hash}`)) {
    inside.dispatchEvent(new Event('hashchange'));
    await waitFor(SETTLE_MS);
  }
  if (inside.location.hash !== `#${hash}`) {
    inside.location.hash = hash;
  }
}

async function swap(hash) {
  const before = app;
  const next = before.cloneNode();
  next.removeAttribute('id');
  next.toggleAttribute('data-loading', true);
  next.src = `/v2?${turn}#${hash}`;
  before.after(next);
  dispatchEvent(new Event('demo-load'));
  await new Promise((resolve) => {
    next.addEventListener('load', resolve, { once: true });
  });
  await drawn(next);
  await waitFor(HIDDEN_MS);
  before.removeAttribute('id');
  next.id = 'app';
  app = next;
  dispatchEvent(new Event('demo-show'));
  next.removeAttribute('data-loading');
  await waitFor(FADE_MS);
  before.remove();
}

async function show({ name, t }, hash, fresh) {
  const onward = Boolean(app.contentWindow.demoClock) && t >= shown && !fresh;
  shown = t;
  const moved = await goTo(name, !onward);
  await (onward ? follow(moved, hash) : swap(hash));
}

async function open(next, { from = 0, hash = chapters[next].hash, fresh = chapters[next].fresh } = {}) {
  turn += 1;
  const own = turn;
  now = next;
  moment = from;
  spent = 0;
  loading = true;
  draw();
  opening = opening.then(() =>
    own === turn ? show(chapters[now].scene ?? chapters[now].moments[moment], hash, fresh) : null,
  );
  await opening;
  if (own === turn) {
    loading = false;
    document.documentElement.dataset.theme = app.contentDocument.documentElement.dataset.theme ?? '';
  }
}

async function seek(next) {
  moment = next;
  draw();
  shown = chapters[now].moments[moment].t;
  app.contentWindow.demoClock?.(await goTo(chapters[now].moments[moment].name));
}

function forward() {
  const button = chapters[now].button && app.contentDocument.querySelector(chapters[now].button);
  if (button) {
    button.click();
  } else {
    void seek(moment + 1);
  }
}

function step() {
  if (!playing || loading) {
    return;
  }
  spent += TICK_MS;
  if (momentsIn() > 0 && moment < momentsIn() - 1) {
    if (spent >= chapters[now].pace) {
      spent = 0;
      forward();
    }
    return;
  }
  if (spent >= HOLD_MS) {
    playing = now < chapters.length - 1;
    if (playing) {
      void open(now + 1);
      return;
    }
  }
  draw();
}

async function answered() {
  moment += 1;
  spent = 0;
  shown = chapters[now].moments[moment].t;
  await goTo(chapters[now].moments[moment].name);
  draw();
  if (moment === momentsIn() - 1) {
    const own = turn;
    await waitFor(READ_MS);
    if (own === turn && !playing) {
      void open(now + 1);
    }
  }
}

globalThis.demoPressed = async (path, action) => {
  const pressed = path === '/action' ? `${path} ${action}` : path;
  const answer = path.startsWith('/plan') ? 'plan' : 'moment';
  if (pressed !== chapters[now].press) {
    if (Date.now() < passing) {
      return 'plan';
    }
    noted = Date.now() + NOTE_MS;
    draw();
    setTimeout(draw, NOTE_MS);
    return null;
  }
  if (chapters[now].button && moment < momentsIn() - 1) {
    await answered();
    return 'moment';
  }
  passing = Date.now() + READ_MS;
  await open(afterPress());
  return answer;
};

nav.append(
  ...chapters.map(({ name }, i) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = name;
    button.addEventListener('click', () => void open(i));
    return button;
  }),
);
play.addEventListener('click', () => {
  playing = !playing;
  draw();
});
at.addEventListener('input', () => {
  moment = Number(at.value);
  drawClock();
});
at.addEventListener('change', () => void open(now, { from: Number(at.value) }));
setInterval(step, TICK_MS);
if (FILMED) {
  const { stage } = await import('/demo/film.mjs');
  stage({ chapters, open, seek });
} else {
  await open(0);
}
