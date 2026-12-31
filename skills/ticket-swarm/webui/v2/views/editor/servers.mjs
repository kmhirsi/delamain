import { banner } from '../../shell/banner.mjs';
import { h, icon } from '../../shell/dom.mjs';
import { sizeText } from '../../shell/file-viewer.mjs';
import { call, wordsOf } from './api.mjs';

const POLL_MS = 400;
const PHASES = {
  downloading: 'Downloading',
  unpacking: 'Unpacking',
  building: 'Building with your Go',
  starting: 'Trying it',
};
const FACES = {
  inside: ['green', 'Comes with the editor'],
  delamain: ['green', 'Comes with Delamain'],
  path: ['green', 'Installed by you'],
  installed: ['green', 'Installed by Delamain'],
  broken: ['red', 'Does not start'],
  missing: ['grey', 'Not installed'],
};
const now = {
  begun: new Set(),
  rows: null,
  here: '',
  timer: 0,
  failed: new Map(),
  heard: new Set(),
  settled: new Set(),
};

export const rowOf = (id) => now.rows?.find((one) => one.id === id) ?? null;
export const onServers = (listener) => now.heard.add(listener);
export const onSettled = (listener) => now.settled.add(listener);

const jobOf = (id, offer) =>
  now.begun.has(id) ? { phase: 'downloading', done: 0, total: offer.bytes ?? 0, error: null } : offer.job;
const busy = (row) => Boolean(row?.offer?.job && !row.offer.job.error);

const tell = () => {
  for (const listener of now.heard) {
    listener();
  }
};

function take({ languages, here }) {
  const done = (now.rows ?? []).filter((row) => busy(row) && !busy(languages.find((one) => one.id === row.id)));
  Object.assign(now, { rows: languages, here });
  clearTimeout(now.timer);
  if (languages.some(busy)) {
    now.timer = setTimeout(() => void read(), POLL_MS);
  }
  for (const { id } of done) {
    settle(id);
  }
  tell();
}

function settle(id) {
  for (const listener of now.settled) {
    listener(id);
  }
}

async function read(again = false) {
  try {
    take(await call('languages', { again }));
  } catch (error) {
    now.lost = wordsOf(error);
    tell();
  }
}

const act =
  (name, id, more = {}) =>
  async () => {
    now.failed.delete(id);
    if (name === 'install') {
      now.begun.add(id);
      tell();
    }
    try {
      const answer = await call(`languages/${name}`, { id, ...more });
      now.begun.delete(id);
      take(answer);
      if (name !== 'install') {
        settle(id);
      }
    } catch (error) {
      now.begun.delete(id);
      now.failed.set(id, wordsOf(error));
      tell();
    }
  };

const button = (words, title, run, props = {}) => {
  const el = h('button', { type: 'button', title, ...props }, words);
  el.addEventListener('click', run);
  return el;
};

const link = (href, words) => h('a', { href, target: '_blank', rel: 'noreferrer' }, words);

const factsOf = ({ version, bytes, licence, from }) =>
  [version, bytes ? `${sizeText(bytes)} to download` : null, licence, `from ${from}`].filter(Boolean).join(' · ');

function progressOf({ phase, done, total }) {
  const share = total > 0 ? Math.min(1, done / total) : 0;
  const words = phase === 'downloading' ? `${sizeText(done)} of ${sizeText(total)}` : '';
  const bar = h('div', {
    class: 'progress',
    role: 'progressbar',
    'aria-label': PHASES[phase],
    'aria-valuenow': Math.round(share * 100),
  });
  bar.append(h('i', {}));
  bar.style.setProperty('--used', `${phase === 'downloading' ? share * 100 : 100}%`);
  return h('div', { class: 'ed-going' }, h('span', {}, `${PHASES[phase]} ${words}`), bar);
}

const goingOf = (id, job) => [progressOf(job), button('Cancel', 'Stop. Nothing stays behind', act('cancel', id))];

const needsFirst = ({ needs }) => (needs && !needs.met ? needs : null);

function offerActs({ id, name, offer, wrong, need }) {
  const later = button(
    'Not now',
    'You find it later in the settings of the editor',
    act('answer', id, { answer: 'later' }),
  );
  const never = button(
    `Never for ${name}`,
    `Do not offer help for ${name} again`,
    act('answer', id, { answer: 'never' }),
  );
  const acts = h('span', { class: 'ed-note-acts' });
  if (!need) {
    acts.append(
      button(wrong ? 'Try again' : 'Install', `Install ${offer.server}`, act('install', id), { class: 'primary' }),
    );
  }
  acts.append(later, never);
  return acts;
}

export function serverNote(doc) {
  const { language, offer: first } = doc;
  const row = rowOf(language?.id);
  const offer = row?.offer ?? first;
  if (!offer || offer.kept || !offer.fits || doc.trust === 'no') {
    return null;
  }
  const { id, name } = language;
  const job = jobOf(id, offer);
  const props = { class: 'banner ed-note', role: 'status' };
  if (job && !job.error) {
    return banner(
      'blue',
      `Installing ${offer.server}`,
      [],
      h('span', { class: 'ed-note-acts' }, ...goingOf(id, job)),
      props,
    );
  }
  if (offer.answer) {
    return null;
  }
  const wrong = job?.error ?? now.failed.get(id);
  const need = needsFirst(offer);
  const lines = [
    wrong ?? (language.why ? `${offer.server} on your PATH does not start: ${language.why}` : `${offer.gives}.`),
    need
      ? h('span', {}, `${offer.server} needs `, link(need.href, need.name), ' first. Delamain does not install that.')
      : `${offer.server} ${factsOf(offer)}. It goes into ${offer.into}, not into this repo.`,
  ];
  const title = wrong ? `${offer.server} was not installed` : `Install help for ${name}?`;
  return banner(wrong ? 'red' : 'blue', title, lines, offerActs({ id, name, offer, wrong, need }), props);
}

function actsOf(row) {
  const { id, offer, state } = row;
  if (!offer) {
    return [];
  }
  const job = jobOf(id, offer);
  if (job && !job.error) {
    return goingOf(id, job);
  }
  const install = (words) =>
    needsFirst(offer) || !offer.fits
      ? null
      : button(words, `${offer.server} ${factsOf(offer)}`, act('install', id), {
          class: words === 'Install' ? '' : 'primary',
        });
  const remove = button('Remove', `Delete ${offer.server} from the folder of Delamain`, act('remove', id));
  if (offer.kept) {
    return [offer.kept.old ? install('Update') : null, state === 'broken' ? install('Install again') : null, remove];
  }
  return [state === 'broken' ? install('Repair') : state === 'path' ? null : install('Install')];
}

function linesOf(row) {
  const { offer, state, why, at, program, without, sick } = row;
  const lines = [];
  if (state === 'path') {
    lines.push(`${program}, at ${at}`);
  } else if (state === 'inside' && !offer?.kept) {
    lines.push(offer ? `${offer.server} ${factsOf(offer)}. ${offer.gives}` : 'Suggestions, docs and checks');
  } else if (offer?.kept) {
    lines.push(`${offer.server} ${offer.kept.version} · ${sizeText(offer.kept.size)} on disk · ${offer.licence}`);
  } else if (offer) {
    lines.push(`${offer.server} ${factsOf(offer)}`);
  }
  if (sick) {
    lines.push(`${sick} on your PATH does not start: ${why}`);
    if (!offer?.kept && offer) {
      lines.push(`Repair puts a working ${offer.server} into the folder of Delamain. Yours stays as it is.`);
    }
  } else if (state === 'broken') {
    lines.push(why);
  }
  const need = offer && !offer.kept ? needsFirst(offer) : null;
  if (need) {
    lines.push(h('span', {}, 'Needs ', link(need.href, need.name), ' first'));
  }
  if (offer && !offer.fits) {
    lines.push('There is no build for this computer.');
  }
  if (without && state === 'missing') {
    lines.push(without);
  }
  const wrong = offer?.job?.error ?? now.failed.get(row.id);
  return { lines, wrong };
}

function drawRow(row) {
  const { lines, wrong } = linesOf(row);
  const [tone, words] = FACES[row.state];
  return h(
    'li',
    { class: 'ed-server', 'data-id': row.id },
    h('b', {}, row.name),
    h('span', { class: 'ed-lang', 'data-tone': tone }, words),
    h('span', { class: 'ed-note-acts' }, ...actsOf(row).filter(Boolean)),
    h(
      'div',
      {},
      ...lines.map((line) => h('p', {}, line)),
      wrong ? h('p', { class: 'ed-wrong', role: 'alert' }, wrong) : null,
    ),
  );
}

export async function openServers(focus = null) {
  const list = h('ul', { class: 'ed-servers' }, h('li', {}, 'Looking for language servers…'));
  const where = h('p', { class: 'ed-server-foot' });
  const dialog = h(
    'dialog',
    { class: 'fv ed-server-box', 'aria-label': 'Help for languages' },
    h(
      'header',
      { class: 'fv-head' },
      h('span', { class: 'ed-server-mark' }, icon('plug')),
      h(
        'div',
        { class: 'fv-name' },
        h('strong', {}, 'Help for languages'),
        h(
          'p',
          { class: 'talk-note' },
          'A server on your PATH is used first. Nothing downloads before you press Install.',
        ),
      ),
      button('Look again', 'Look for servers on this computer again', () => void read(true)),
      button(icon('close'), 'Close (Esc)', () => dialog.close(), { class: 'ghost', 'aria-label': 'Close' }),
    ),
    list,
    where,
  );
  const draw = () => {
    if (now.rows) {
      list.replaceChildren(...now.rows.map(drawRow));
      where.textContent = `Delamain installs into ${now.here}. Versions are fixed, and each download is checked.`;
    } else if (now.lost) {
      list.replaceChildren(h('li', {}, now.lost));
    }
  };
  now.heard.add(draw);
  dialog.addEventListener('close', () => {
    now.heard.delete(draw);
    dialog.remove();
  });
  document.body.append(dialog);
  dialog.showModal();
  draw();
  await read();
  if (focus) {
    list.querySelector(`[data-id="${focus}"]`)?.scrollIntoView({ block: 'center' });
  }
}
