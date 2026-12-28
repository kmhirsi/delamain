import { h } from './dom.mjs';

const VIEWS_OF = { codebase: 'map', design: 'stories', ui: 'ui', map: 'board', agents: 'board' };

const QUIET = new Set(['start', 'plan', 'feature', 'remote']);

const WORDS = {
  running: (name) => `${name} is being worked on. It says here when it needs you.`,
  review: (name) => `${name} is ready for you to look at.`,
  failed: (name) => `${name} did not work. Look at why, then try again.`,
  next: (name) => `Next: ${name}.`,
};

export function setupOpen(model) {
  return model?.webui?.setup ?? null;
}

function titleOf({ fresh, repair, n, of }) {
  if (repair) {
    return repair.left > 0
      ? `Setup, ${repair.left} of ${repair.total} repairs left`
      : 'The repair of the setup ends here';
  }
  return fresh ? 'Set this repo up' : `Setup, step ${n} of ${of}`;
}

export function drawSetupBar(strip, model, view, { post }) {
  const setup = setupOpen(model);
  if (!setup || QUIET.has(view)) {
    return false;
  }
  strip.hidden = false;
  strip.dataset.tone = setup.state === 'failed' ? 'red' : 'blue';
  strip.dataset.kind = 'setup';
  const { repair } = setup;
  const share = Math.round((repair ? 1 - repair.left / repair.total : (setup.n - 1) / setup.of) * 100);
  const hide = h('button', { type: 'button', class: 'ghost', title: 'Health still lists what is left' }, 'Hide');
  hide.addEventListener('click', () => void post('/setup', { act: 'close' }));
  strip.replaceChildren(
    h(
      'div',
      { class: 'setup-note-text' },
      h('b', {}, titleOf(setup)),
      h(
        'span',
        {},
        setup.state === 'running' ? h('span', { class: 'spinner' }) : null,
        ' ',
        (WORDS[setup.state] ?? WORDS.next)(setup.name),
      ),
    ),
    h('span', { class: 'progress setup-bar-meter', style: `--used: ${share}%`, 'aria-hidden': 'true' }, h('i')),
    h(
      'div',
      { class: 'setup-note-acts' },
      h('a', { class: 'button primary', href: '#start' }, setup.fresh ? 'Set it up' : 'Go on'),
      hide,
    ),
  );
  return true;
}

export function shutViews(links, model) {
  const setup = setupOpen(model);
  for (const link of links) {
    const step = VIEWS_OF[link.hash.slice(1)];
    link.toggleAttribute('data-shut', Boolean(setup && step && !setup.open.includes(step)));
  }
}

export function startsHere(model, hash) {
  const setup = setupOpen(model);
  return Boolean(setup?.fresh) && (hash === '' || hash === '#');
}
