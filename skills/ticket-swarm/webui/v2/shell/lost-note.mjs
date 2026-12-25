import { h, icon } from './dom.mjs';
import { eventTime } from './status.mjs';

const LONG_MS = 5 * 60e3;
const BACK_MS = 3e3;
const REFUSALS = [
  [/control is off/u, 'Remote control is off', 'Turn it on again at your PC.'],
  [/only the owner/iu, 'This login may not enter', 'Only the owner of this PC can open Delamain on it.'],
];
const REFUSED = ['', 'Your PC refused this page', 'Open the address that Remote control shows at your PC.'];

const goneTitle = (away) => (away ? 'Your PC cannot be reached' : 'Delamain is not running');

function nextTry({ trying, tryAt, now }) {
  return trying || tryAt === null
    ? 'Trying again now.'
    : `Next try in ${Math.max(1, Math.ceil((tryAt - now) / 1000))} s.`;
}

export function lostWords(facts) {
  const { state, heard, words, trying, away, offline, now } = facts;
  if (state === 'live') {
    const title = away ? 'Your PC is back' : 'Delamain is back';
    return {
      tone: 'blue',
      mark: 'pc-back',
      title,
      lines: [['The page is live and its buttons work again.']],
      act: null,
    };
  }
  const asOf = `Read only, as of ${eventTime(heard)}.`;
  if (state === 'refused') {
    const [, title, why] = REFUSALS.find(([says]) => says.test(words)) ?? REFUSED;
    const next = trying ? ['Trying again now.', asOf] : [asOf];
    return { tone: 'red', mark: trying ? 'trying' : 'pc-lost', title, lines: [[why], next], act: 'Try again' };
  }
  if (away && offline) {
    const lines = [['Delamain tries again once it is online.', asOf]];
    return { tone: 'amber', mark: 'phone-lost', title: 'This phone is offline', lines, act: null };
  }
  const busy = trying || facts.tryAt === null;
  const next = [nextTry(facts), asOf];
  const mark = busy ? 'trying' : 'pc-lost';
  if (now - heard < LONG_MS) {
    return { tone: 'amber', mark, title: goneTitle(away), lines: [next], act: 'Try now' };
  }
  const why = away
    ? 'Your PC may be off or asleep, or Remote control is off there.'
    : 'Delamain is not running. Start it again on this PC.';
  const title = `No answer for ${Math.floor((now - heard) / 60e3)} minutes`;
  return { tone: 'red', mark, title, lines: [[why], next], act: 'Try now' };
}

function iconOf(name) {
  const el = icon(name);
  el.setAttribute('class', 'icon');
  return el;
}

const lineOf = (parts) => h('p', {}, ...parts.flatMap((part) => [h('span', {}, part), ' ']));

export function lostNote(el, { again, away }) {
  const mark = h('span', { class: 'lost-mark' });
  const title = h('b', { role: 'status' });
  const text = h('div', { class: 'lost-text' }, title);
  const button = h('button', { type: 'button' });
  const drawn = {};
  let rows = [];
  let facts = null;
  let timer = null;
  button.addEventListener('click', again);
  el.append(mark, text, button);

  const redraw = (part, value, fill) => {
    const key = JSON.stringify(value);
    if (drawn[part] !== key) {
      drawn[part] = key;
      fill(value);
    }
  };

  const wordsNow = () =>
    lostWords({ ...facts, away: away(), offline: globalThis.navigator?.onLine === false, now: Date.now() });

  function draw() {
    const { tone, mark: shape, title: head, lines, act } = wordsNow();
    el.setAttribute('data-tone', tone);
    redraw('mark', shape, () => {
      mark.replaceChildren(shape === 'trying' ? h('i', { class: 'spinner' }) : iconOf(shape));
    });
    redraw('title', head, () => {
      title.textContent = head;
    });
    redraw('lines', lines, () => {
      for (const row of rows) {
        row.remove();
      }
      rows = lines.map(lineOf);
      text.append(...rows);
    });
    button.hidden = act === null;
    button.disabled = shape === 'trying';
    button.textContent = act ?? '';
  }

  function show(state, found) {
    facts = { state, ...found };
    clearInterval(timer);
    document.documentElement.toggleAttribute('data-away', state !== 'live');
    draw();
    el.hidden = false;
    timer =
      state === 'live'
        ? setTimeout(() => {
            el.hidden = true;
          }, BACK_MS)
        : setInterval(draw, 1000);
  }

  return { show, reason: () => (facts && facts.state !== 'live' ? `${wordsNow().title}.` : null) };
}
