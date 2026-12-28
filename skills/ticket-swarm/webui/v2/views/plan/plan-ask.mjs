import { h, icon } from '../../shell/dom.mjs';
import { sayBlock, workingLine, youBubble } from '../../shell/talk.mjs';
import { answerParts, withRemark } from '../../../plan/plan-answer.mjs';
import { mark } from './plan-rail.mjs';
import { answerText, asking, focused, label, questionsOf, roundWords, thinking } from './plan-session.mjs';

const list = (value) => (Array.isArray(value) ? value : []);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const names = (all) => (all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all.at(-1)}` : all[0]);
const roundOf = (d) => d.round ?? 1;
const RECENT = 3;

export const freshDeck = () => ({
  at: null,
  sel: 0,
  field: null,
  changing: null,
  early: false,
  held: null,
  wants: null,
});

const EMPTY = Object.freeze(freshDeck());
const deckOf = (ui) => ui?.state?.deck ?? EMPTY;
const settledOf = (session) => questionsOf(session).filter((d) => d.status === 'settled');
const locks = (ui, session) => thinking(session) || Boolean(session.published) || Boolean(ui?.state?.sending);

export const choicesOf = (d) => [...new Set([d.recommended, ...list(d.options)])].filter(Boolean);

export function followsOf(session, id) {
  const found = new Set([id]);
  for (const from of found) {
    for (const d of session.decisions) {
      if (list(d.after).includes(from)) {
        found.add(d.id);
      }
    }
  }
  return settledOf(session).filter((d) => d.id !== id && found.has(d.id));
}

export function cardOf(ui, session) {
  const changing = settledOf(session).find((d) => d.id === deckOf(ui).changing);
  if (changing && !locks(ui, session)) {
    return changing;
  }
  return thinking(session) ? null : focused(ui, session);
}

function startOf(d) {
  if (d.status !== 'settled') {
    return 0;
  }
  const all = choicesOf(d);
  const at = all.indexOf(answerParts(d.answer).text);
  return at === -1 ? all.length : at;
}

const pickedOf = (ui, d) => {
  const deck = deckOf(ui);
  return deck.at === d.id ? deck.sel : startOf(d);
};
const fieldOf = (ui, d) => (deckOf(ui).at === d.id ? deckOf(ui).field : null);

export function movesOf(ui, session) {
  const { state } = ui;
  const put = (d, patch) => {
    Object.assign(state.deck, { at: d.id, sel: pickedOf(ui, d), field: fieldOf(ui, d), held: null }, patch);
    ui.redraw();
  };
  const aim = (id) => {
    const d = session.decisions.find((one) => one.id === id);
    const settled = d.status === 'settled';
    if (settled) {
      state.deck.changing = id;
    } else {
      Object.assign(state, { target: id });
      state.deck.changing = null;
    }
    put(d, { sel: startOf(d), field: null, wants: 'card', early: state.deck.early });
  };
  const step = (by) => {
    const open = asking(session);
    if (open.length > 1) {
      aim(open[(open.indexOf(focused(ui, session)) + by + open.length) % open.length].id);
    }
  };
  const leave = () => {
    Object.assign(state.deck, { changing: null, field: null, at: null, held: null });
    ui.redraw();
    return true;
  };
  const open = (d, kind, at = pickedOf(ui, d)) => {
    const all = choicesOf(d);
    const own = kind === 'own' || at >= all.length;
    const { text, remark } = d.status === 'settled' ? answerParts(d.answer) : {};
    const box = ui.field(d, own ? 'own' : 'remark', at);
    const before = own ? (all.includes(text) ? '' : answerText(text)) : all[at] === text ? remark : '';
    if (box?.blank() && before) {
      box.input.value = before;
    }
    put(d, { sel: own ? all.length : at, field: own ? 'own' : 'remark', wants: 'field' });
  };
  const commit = (d, text, files = null) => {
    const changes = d.status === 'settled';
    if (changes && text === d.answer && !files) {
      leave();
      return true;
    }
    const left = asking(session).filter((one) => one !== d);
    const next = left.find((one) => questionsOf(session).indexOf(one) > questionsOf(session).indexOf(d)) ?? left[0];
    Object.assign(state.deck, { changing: null, field: null, at: null, held: null });
    return ui.send({ [d.id]: text }, { next: changes ? null : next?.id, attached: files && { [d.id]: files } });
  };
  const take = (d, at) => {
    const all = choicesOf(d);
    return at < all.length ? commit(d, all[at]) : open(d, 'own');
  };
  const written = (d, kind, at, { text }, files) => {
    if (kind === 'own') {
      return text || files ? commit(d, text || 'See the attached files.', files) : false;
    }
    return commit(d, withRemark(choicesOf(d)[at], text), files);
  };
  const enter = (d) => {
    const field = fieldOf(ui, d);
    return field ? ui.field(d, field, pickedOf(ui, d)).send() : take(d, pickedOf(ui, d));
  };
  const write = (d, text) => {
    const { input } = ui.field(d, fieldOf(ui, d) ?? 'own', pickedOf(ui, d));
    input.value += text;
    open(d, fieldOf(ui, d) ?? 'own');
  };
  return { put, aim, step, leave, open, commit, take, written, enter, write };
}

export function keyCard(ui, session) {
  const d = cardOf(ui, session);
  if (!d || ui.state.sending) {
    return null;
  }
  const moves = movesOf(ui, session);
  return {
    at: pickedOf(ui, d),
    count: choicesOf(d).length,
    field: fieldOf(ui, d),
    opening: ui.state.deck.wants === 'field',
    take: (at) => {
      if (cardOf(ui, ui.now?.() ?? session)?.id === d.id) {
        void moves.take(d, at);
      }
    },
    mark: (at) => moves.put(d, at === null ? { held: null } : { sel: at, held: at }),
    enter: () => void moves.enter(d),
    select: (sel) => moves.put(d, { sel, wants: 'card' }),
    step: (by) => (d.status === 'settled' ? null : moves.step(by)),
    ask: () => ui.askPlanner?.(),
    but: () => moves.open(d, 'remark'),
    write: (text) => moves.write(d, text),
    close: () => moves.put(d, { field: null, wants: 'card' }),
    cancel: () => (deckOf(ui).changing ? moves.leave() : false),
  };
}

function button(words, item, click, props = {}) {
  const el = h('button', { type: 'button', 'data-item': item, ...props }, ...[words].flat().filter(Boolean));
  el.addEventListener('click', (e) => {
    e.stopPropagation?.();
    click();
  });
  return el;
}

const kbd = (key) => h('kbd', {}, key);

function fieldRow(ui, session, d, kind, at) {
  const box = ui.field?.(d, kind, at);
  return h(
    'div',
    { class: 'pq-field', 'data-kind': kind },
    kind === 'remark' ? h('b', {}, 'But:') : null,
    box?.el ?? null,
    h('small', {}, `Answers ${label(session, d)}`, h('i', {}, ' · Esc closes, your text is kept')),
  );
}

function choiceRow(ui, session, d, at) {
  const moves = movesOf(ui, session);
  const all = choicesOf(d);
  const own = at === all.length;
  const kind = own ? 'own' : 'remark';
  const on = pickedOf(ui, d) === at;
  const open = on && fieldOf(ui, d) === kind;
  const changes = d.status === 'settled';
  const { text, remark } = changes ? answerParts(d.answer) : {};
  const now = changes && (own ? !all.includes(text) : text === all[at]);
  const kept = ui.field && !open ? ui.draft?.(d, kind, at) : '';
  const lead = now
    ? h('small', { 'data-now': '' }, 'Your answer now')
    : !own && all[at] === d.recommended
      ? h('small', {}, 'Recommended')
      : null;
  const says = own ? (now ? answerText(text) : 'Something else: just type') : answerText(all[at]);
  const el = h(
    'div',
    {
      class: own ? 'choice own-choice' : 'choice',
      role: 'option',
      'aria-selected': String(on),
      'data-field': open ? '' : null,
      'data-held': deckOf(ui).held === at && on ? '' : null,
      'data-item': own ? `other:${d.id}` : `pick:${d.id}:${at}`,
    },
    h('span', { class: 'choice-n', 'aria-hidden': 'true' }, own ? icon('pencil') : String(at + 1)),
    h(
      'span',
      { class: 'choice-text' },
      open && own ? null : lead,
      open && own ? null : says,
      now && remark && !open ? h('small', { 'data-but': '' }, `But: ${remark}`) : null,
      kept ? h('small', { 'data-kept': '' }, `Your draft, not sent: ${kept}`) : null,
      open ? fieldRow(ui, session, d, kind, at) : null,
    ),
    own || open
      ? null
      : button('But…', `remark:${d.id}:${at}`, () => moves.open(d, 'remark', at), {
          class: 'ghost pq-but',
          title: 'Take this one with a remark (Tab)',
        }),
  );
  el.addEventListener('click', () => {
    if (!open) {
      void moves.take(d, at);
    }
  });
  return el;
}

function mainPress(ui, session, d) {
  const at = pickedOf(ui, d);
  const own = at === choicesOf(d).length;
  const field = fieldOf(ui, d);
  const q = label(session, d);
  if (d.status === 'settled') {
    return [own && !field ? 'Write your answer' : `Change ${q}`, kbd('Enter')];
  }
  if (field === 'own') {
    return [`Answer ${q}`, kbd('Enter')];
  }
  if (field === 'remark') {
    return [`Take ${at + 1} with your remark`, kbd('Enter')];
  }
  if (own) {
    return ['Write your answer', kbd('Enter')];
  }
  return at === 0 && d.recommended ? ['Accept', kbd('Y')] : [`Take ${at + 1}`, kbd('Enter')];
}

const keysWhen = (when, ...says) => h('span', { 'data-when': when }, ...says);

const keysLine = (session, d) =>
  h(
    'p',
    { class: 'pq-keys' },
    keysWhen(
      'card',
      kbd(choicesOf(d).length > 1 ? `1–${choicesOf(d).length}` : '1'),
      ' take it · ',
      kbd('Tab'),
      ' this one, but… · just type for your own answer · ',
      kbd('?'),
      ' ask the planner first',
    ),
    keysWhen(
      'box',
      `You are writing to the planner. ${label(session, d)} ${d.status === 'settled' ? 'keeps its answer' : 'stays open'}. `,
      kbd('Esc'),
      ' back to the answers',
    ),
  );

function cardFoot(ui, session, d) {
  const moves = movesOf(ui, session);
  const changes = d.status === 'settled';
  const plain = !changes && !fieldOf(ui, d) && pickedOf(ui, d) === 0 && Boolean(d.recommended);
  const many = asking(session);
  const ready = many.filter((one) => one.recommended);
  const off = ui.state?.sending ? true : null;
  return h(
    'footer',
    {},
    button(mainPress(ui, session, d), `accept:${d.id}`, () => void moves.enter(d), {
      class: 'primary',
      disabled: off,
      'data-accept': plain ? d.id : null,
    }),
    changes
      ? button(['Keep it', kbd('Esc')], 'keep', () => moves.leave(), { class: 'ghost' })
      : many.length > 1
        ? button(['Skip for now', kbd('→')], 'skip', () => moves.step(1), { class: 'ghost' })
        : null,
    !changes && ready.length > 1 && !fieldOf(ui, d)
      ? button(
          `Accept all ${ready.length} recommended`,
          'accept-all',
          () => void ui.send(Object.fromEntries(ready.map((one) => [one.id, one.recommended]))),
          { class: 'ghost pq-all', disabled: off },
        )
      : null,
    fieldOf(ui, d) ? null : keysLine(session, d),
  );
}

export function askCard(ui, session, d) {
  const changes = d.status === 'settled';
  const back = changes ? followsOf(session, d.id) : [];
  const q = label(session, d);
  return h(
    'article',
    {
      class: 'question focus-card pq-card',
      'data-question': d.id,
      'data-change': changes ? '' : null,
      'aria-label': `${q}: ${d.question}`,
    },
    h('header', {}, h('span', { class: 'pf-qn' }, q), h('h2', {}, d.question)),
    h(
      'div',
      { class: 'choices', role: 'listbox', 'aria-label': 'Answers' },
      ...choicesOf(d).map((_, at) => choiceRow(ui, session, d, at)),
      choiceRow(ui, session, d, choicesOf(d).length),
    ),
    back.length > 0
      ? h(
          'p',
          { class: 'pq-warn', role: 'status' },
          h(
            'b',
            {},
            `${names(back.map((one) => label(session, one)))} ${back.length > 1 ? 'follow' : 'follows'} from this answer.`,
          ),
          ' If you change it, the planner asks again.',
        )
      : null,
    cardFoot(ui, session, d),
  );
}

export function askStrip(ui, session) {
  const all = questionsOf(session).filter((d) => d.status === 'settled' || d.status === 'asking' || d.again);
  const newest = Math.max(1, ...all.map(roundOf));
  const shown = all.filter((d) => roundOf(d) === newest || d.status === 'asking' || d.again);
  if (shown.length < 2) {
    return null;
  }
  const now = cardOf(ui, session);
  const later = questionsOf(session).filter((d) => d.status === 'locked' && !d.again).length;
  const off = locks(ui, session);
  return h(
    'div',
    { class: 'pq-strip', role: 'group', 'aria-label': 'The questions of this round' },
    ...shown.map((d) => {
      const settled = d.status === 'settled';
      const kept = !settled && ui.draft?.(d);
      const again = !settled && d.again ? ' It is asked again, because an answer before it changed.' : '';
      return button(
        [settled ? icon('check') : null, label(session, d)],
        `focus:${d.id}`,
        () => movesOf(ui, session).aim(d.id),
        {
          class: 'queue-pill',
          title: `${d.question}${again}${kept ? ' Your draft is kept.' : ''}`,
          'aria-pressed': String(now === d),
          'data-done': settled ? '' : null,
          'data-again': again ? '' : null,
          'data-draft': kept ? '' : null,
          disabled: off || d.status === 'locked' ? true : null,
        },
      );
    }),
    h('span', {}, later > 0 ? `Round ${newest} · ${later} more after it` : `Round ${newest}`),
  );
}

function answerRow(ui, session, d) {
  if (cardOf(ui, session) === d) {
    return h('li', { 'data-changing': '' }, askCard(ui, session, d));
  }
  const { text, remark } = answerParts(d.answer);
  const fixed = locks(ui, session) || !ui?.send;
  const aim = () => movesOf(ui, session).aim(d.id);
  const files = list(d.attach).map((one) => one.label ?? one);
  const row = h(
    'li',
    { class: 'pq-row', 'data-question': d.id, 'data-fixed': fixed ? '' : null },
    mark('done'),
    h('span', { class: 'pf-qn' }, label(session, d), d.changed ? h('small', {}, ' · changed') : null),
    h('span', { class: 'pf-qtext', title: d.question }, d.question),
    fixed
      ? null
      : button('Change', `change:${d.id}`, aim, {
          class: 'ghost pq-change',
          'aria-label': `Change ${label(session, d)}`,
        }),
    h(
      'p',
      { title: answerText(text) },
      answerText(text),
      files.length > 0 ? h('small', {}, ` · ${files.join(', ')}`) : null,
    ),
    remark ? h('p', { 'data-but': '' }, h('b', {}, 'But: '), remark) : null,
  );
  if (!fixed) {
    row.addEventListener('click', aim);
  }
  return row;
}

function sideTurns(ui, session, d) {
  const q = label(session, d);
  const mine = (one) =>
    h(
      'li',
      { class: 'pf-turn pf-yours', 'data-item': 'side-question' },
      h('small', {}, `Asked at ${q}`),
      youBubble({ text: one.question, attach: list(one.attach) }),
    );
  const about = (one) => one.about === d.id;
  const served = list(session.asked);
  const mineOnly = list(ui?.state?.asks).filter((one) => !served.some((two) => two.question === one.question));
  const waiting = [...served, ...mineOnly].filter(about);
  return [
    ...list(session.questions)
      .filter(about)
      .flatMap((one) => [mine(one), h('li', { class: 'pf-turn', 'data-item': 'side-answer' }, sayBlock(one.answer))]),
    ...waiting.flatMap((one) => [
      mine(one),
      h(
        'li',
        { class: 'pf-turn', 'data-item': 'side-waits' },
        workingLine('Looking it up. You can go on answering.', session.model),
      ),
    ]),
  ];
}

const rowsOf = (ui, session, all) => all.flatMap((d) => [...sideTurns(ui, session, d), answerRow(ui, session, d)]);

function fold(ui, session, all, words) {
  if (all.length === 0) {
    return null;
  }
  const open = deckOf(ui).early || all.some((d) => d.id === deckOf(ui).changing);
  const summary = h('summary', {}, words);
  summary.addEventListener('click', () => {
    ui.state.deck.early = !el.open;
  });
  const el = h('details', { open: open ? true : null }, summary, h('ol', {}, ...rowsOf(ui, session, all)));
  return h('li', { class: 'pq-early' }, el);
}

export function answersFold(ui, session) {
  const all = settledOf(session);
  return fold(ui, session, all, `Your ${plural(all.length, 'answer')}`);
}

const WAITS = 'I check the code against your answers. Then I ask more, or the scope is ready.';

export const readyWords = (session) =>
  `That was the last question. The scope is written from your ${plural(settledOf(session).length, 'answer')}: read it on this page. Say here what to change, or go on.`;

export function askThread(ui, session, { over = false } = {}) {
  const settled = settledOf(session);
  const newest = Math.max(
    1,
    ...questionsOf(session)
      .filter((d) => d.status !== 'locked')
      .map(roundOf),
  );
  const early = settled.filter((d) => roundOf(d) < newest).slice(0, -RECENT);
  const now = cardOf(ui, session);
  const open = now && now.status !== 'settled' ? now : null;
  const others = asking(session).filter((d) => d !== open);
  const last = thinking(session)
    ? h(
        'li',
        { class: 'pf-turn', 'data-item': 'planner-working' },
        workingLine(settled.length > 0 ? WAITS : roundWords(session), session.model),
      )
    : over
      ? h('li', { class: 'pf-turn', 'data-item': 'planner-ready' }, sayBlock(readyWords(session)))
      : null;
  return [
    fold(ui, session, early, `${plural(early.length, 'earlier answer')}`),
    ...rowsOf(
      ui,
      session,
      settled.filter((d) => !early.includes(d)),
    ),
    ...others.flatMap((d) => sideTurns(ui, session, d)),
    ...(open ? [...sideTurns(ui, session, open), h('li', {}, askCard(ui, session, open))] : []),
    last,
  ].filter(Boolean);
}
