// The stages of the plan frame (SPEC 5.5): what the middle of a plan session shows for each part. The Interview as
// a thread of questions (or the design tree as its Graph), Story as its lens, Code on the real map of the Codebase
// view zoomed to each area the plan changes, and UI as its lens with the mockups. `fx` is what the frame reads and
// does (`plan.mjs`); every part of it is optional.
import { h } from '../../shell/dom.mjs';
import { chip, codeMap, codeMapNote, extrasCard, fileSays, legend, lensView, sign, unread } from './plan-lenses.mjs';
import { uiStage } from './plan-ui.mjs';
import { answerText, asking, card, label, thinking, writing } from './plan-session.mjs';

export { answerText } from './plan-session.mjs';
import { mark } from './plan-rail.mjs';

const list = (value) => (Array.isArray(value) ? value : []);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** A button of a stage. */
function button(item, click, props, ...kids) {
  const el = h('button', { type: 'button', 'data-item': item, ...props }, ...kids);
  el.addEventListener('click', click);
  return el;
}

/** A segmented switch: one button per `[key, text]`, the one at `now` pressed. */
export function seg(name, choices, now, pick, extra = {}) {
  return h(
    'div',
    { class: 'seg', role: 'group', 'aria-label': name, ...extra },
    ...choices.map(([key, ...text]) =>
      button(`${name.toLowerCase()}:${key}`, () => pick(key), { 'aria-pressed': String(now === key) }, ...text),
    ),
  );
}

// ---- Interview

/** The questions of the Interview, without the facts an agent looks up. */
export const questionsOf = (session) => list(session.decisions).filter((d) => !d.lookup);

/** The summary of the Interview: `7 questions: 5 settled, 1 open, 1 waits`. */
export function interviewSummary(session) {
  const questions = questionsOf(session);
  const settled = questions.filter((d) => d.status === 'settled').length;
  const open = asking(session).length;
  const waits = questions.length - settled - open;
  const rest = [open > 0 ? `${open} open` : null, waits > 0 ? `${waits} wait${waits === 1 ? 's' : ''}` : null];
  return [`${plural(questions.length, 'question')}: ${settled} settled`, ...rest.filter(Boolean)].join(', ');
}

/** A settled question on one line: its mark, its number, the question and the answer. */
const settledLine = (session, d) =>
  h(
    'li',
    { class: 'pf-q', 'data-status': 'settled', 'data-question': d.id },
    mark('done'),
    h('span', { class: 'pf-qn' }, label(session, d)),
    h('span', { class: 'pf-qtext' }, d.question),
    h('b', { class: 'pf-qanswer' }, answerText(d.answer)),
  );

/** A question that waits for another one: dashed, with its number and the question. */
const waitingLine = (session, d) =>
  h(
    'li',
    { class: 'pf-q', 'data-status': 'waiting', 'data-question': d.id },
    mark('blocked'),
    h('span', { class: 'pf-qn' }, label(session, d)),
    h('span', { class: 'pf-qtext' }, d.question),
    h('span', { class: 'pf-word' }, 'waits'),
  );

/**
 * The Interview as a thread: a settled question takes one line, the open question is a card to answer (or the ask bar
 * answers it in the owner's words), and a question that waits is dashed. The Graph shows the design tree instead.
 */
export function interviewStage(session, fx) {
  if (fx.iview === 'graph') {
    return h('div', { class: 'pf-graph' }, fx.tree?.() ?? null);
  }
  const lines = questionsOf(session).map((d) => {
    if (d.status === 'settled') {
      return settledLine(session, d);
    }
    if (d.status === 'asking') {
      return h(
        'li',
        { class: 'pf-q', 'data-status': 'asking', 'data-question': d.id },
        // The card names the question itself: no mark or label beside it.
        ...(fx.ui
          ? [card(fx.ui, session, d)]
          : [
              mark('asking'),
              h('span', { class: 'pf-qn' }, label(session, d)),
              h('span', { class: 'pf-qtext' }, d.question),
            ]),
      );
    }
    return waitingLine(session, d);
  });
  return h(
    'div',
    { class: 'pf-thread-stage' },
    h('ol', { class: 'pf-questions', 'aria-label': 'Questions' }, ...lines),
    thinking(session)
      ? writing(session.rewriting?.length ? 'Claude rewrites the draft.' : 'Claude writes the next round.')
      : null,
    session.state === 'done' && asking(session).length === 0
      ? h('p', { class: 'plan-note' }, 'No question is left. Ask the planner below to change the draft.')
      : null,
  );
}

// ---- Code

/** The counts of the Code part: files, lines added and taken away, parts, interfaces, assets and files not read. */
export function codeCounts(impact) {
  const files = list(impact?.files);
  return {
    files: files.length,
    added: files.reduce((n, f) => n + (f.change !== 'remove' && f.delta > 0 ? f.delta : 0), 0),
    removed: files.reduce((n, f) => n + (f.delta < 0 ? -f.delta : 0), 0),
    parts: new Set(files.map((f) => f.part ?? 'Outside the map')).size,
    interfaces: list(impact?.interfaces).length,
    assets: list(impact?.assets).length,
    unread: files.filter(unread).length,
  };
}

/** The strip over the map: `4 files +256 −0 · 2 parts · 3 interfaces · 1 asset ⚠ 2 files not read`. */
function strip(impact) {
  const n = codeCounts(impact);
  return h(
    'p',
    { class: 'pf-strip' },
    h('b', {}, plural(n.files, 'file')),
    ' ',
    h('span', { class: 'lens-plus' }, `+${n.added}`),
    ' ',
    h('span', { class: 'lens-minus' }, `−${n.removed}`),
    ` · ${plural(n.parts, 'part')} · ${plural(n.interfaces, 'interface')} · ${plural(n.assets, 'asset')}`,
    n.unread > 0 ? ' ' : null,
    n.unread > 0
      ? h('span', { class: 'banner pf-warn', 'data-size': 'line' }, `▲ ${plural(n.unread, 'file')} not read`)
      : null,
  );
}

/** The change of file `path` since the signature of Code, if any. */
const changeOf = (session, path) =>
  list(session.signatures?.code?.changes).find((c) => c.kind === 'file' && c.key === path) ?? null;

/** One row of the file list; a row outside the area shown is dimmed. */
function fileRow(session, f, area) {
  const since = changeOf(session, f.path);
  const at = session.signatures?.code?.signedAt;
  const was = since?.was?.delta;
  return h(
    'li',
    {
      class: 'pf-file',
      'data-ok': String(f.ok !== false),
      'data-dim': area && !area.paths.includes(f.path) ? 'true' : null,
      'data-changed': since ? 'true' : null,
    },
    chip(f.change),
    h('code', { class: 'pf-path', title: f.path }, f.path.split('/').pop()),
    h(
      'span',
      { class: 'pf-where' },
      [f.part, f.area].filter(Boolean).join(' · ') || 'outside the map',
      f.note ? ` · ${f.note}` : '',
      unread(f) ? h('span', { class: 'chip lens-guess', 'data-tone': 'amber' }, 'not read') : null,
      f.ok === false ? h('span', { class: 'lens-why fail' }, ` ▲ ${f.why}`) : null,
    ),
    since && typeof was === 'number' && at
      ? h('span', { class: 'pf-was' }, mark('changed'), `${sign(was)} at r${at}`)
      : since
        ? mark('changed')
        : null,
    h('span', { class: 'lens-num' }, f.delta === null || f.delta === undefined ? '' : sign(f.delta)),
  );
}

/**
 * The Code stage: the strip, the switch from the whole change to each area it touches, the map of the Codebase view
 * with the marks of the plan (the camera moves to the area picked), its legend, and the files, the ones outside the
 * area dimmed. While the map reads, or when it cannot, the files stand alone.
 */
export function codeStage(session, fx) {
  if (!session.impact || session.impactRunning || fx.impacting) {
    return lensView(session, { ...fx, headless: true }, 'code');
  }
  const drawn = codeMap(session, fx);
  const areas = drawn?.areas ?? [];
  const area = areas.find((a) => a.key === fx.area) ?? null;
  if (drawn) {
    const want = area?.key ?? '';
    if (drawn.shown !== want) {
      drawn.shown = want;
      globalThis.requestAnimationFrame?.(() => drawn.show(area?.rect ?? null));
    }
  }
  const choices = [['', 'Overview'], ...areas.map((a) => [a.key, a.label])];
  const outside = drawn?.outside ?? [];
  return h(
    'div',
    { class: 'pf-code' },
    h(
      'div',
      { class: 'pf-code-top' },
      strip(session.impact),
      areas.length > 1 ? seg('Area', choices, area?.key ?? '', (key) => fx.areaTo?.(key || null)) : null,
    ),
    h(
      'div',
      { class: 'pf-code-map', 'data-anchor': 'map' },
      drawn ? drawn.el : h('p', { class: 'plan-note' }, codeMapNote()),
    ),
    drawn ? legend() : null,
    h(
      'ul',
      { class: 'pf-files', 'aria-label': 'Files', 'data-anchor': 'files' },
      ...list(session.impact.files).map((f) => fileRow(session, f, area)),
    ),
    list(session.impact.interfaces).length > 0
      ? h(
          'ul',
          { class: 'pf-files pf-faces', 'aria-label': 'Interfaces', 'data-anchor': 'interfaces' },
          ...session.impact.interfaces.map((i) =>
            h(
              'li',
              { class: 'pf-file', 'data-ok': String(i.ok !== false) },
              chip(i.change),
              h('code', { class: 'pf-path' }, i.name),
              h('span', { class: 'pf-where' }, i.note ?? '', i.ok === false ? ` ▲ ${i.why}` : ''),
            ),
          ),
        )
      : null,
    h('div', { 'data-anchor': 'assets' }, extrasCard(session.impact)),
    outside.length > 0
      ? h(
          'div',
          { class: 'lens-card lens-outside' },
          h('h3', {}, `Outside the map · ${outside.length}`),
          h(
            'ul',
            {},
            ...outside.map((f) => h('li', {}, chip(f.change), ' ', h('code', { title: fileSays(f) }, f.path))),
          ),
        )
      : null,
  );
}

// ---- The stage of each part

/** The middle of the frame for part `part`. */
export function stageOf(session, fx, part) {
  const headless = { ...fx, headless: true };
  if (part === 'interview') {
    return interviewStage(session, fx);
  }
  if (part === 'code') {
    return codeStage(session, headless);
  }
  if (part === 'ui') {
    return uiStage(session, headless);
  }
  return lensView(session, headless, part);
}
