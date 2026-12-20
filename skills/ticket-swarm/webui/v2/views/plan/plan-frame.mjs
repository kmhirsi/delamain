import { h } from '../../shell/dom.mjs';
import { blockers, lensesIn, unread } from './plan-lenses.mjs';
import { changeLine, diffLines, historyStage, partHistory, questionTurns } from './plan-history.mjs';
import { asking, changeTarget, label, ticketName } from './plan-session.mjs';
import { markdown } from '../inspector/ticket-markdown.mjs';
import {
  askForm,
  glyph,
  kindChip,
  mark,
  nextThings,
  partName,
  partState,
  partsOf,
  rail,
  subRows,
  ticketsState,
} from './plan-rail.mjs';
import { frameTabs, TAB_NAME } from './plan-shell.mjs';
import { specWork, ticketsWork } from './plan-tickets.mjs';
import { codeCounts, interviewSummary, seg, stageOf } from './plan-stages.mjs';
import { answerWords, drawingTake, hasTakes, takeOfV, vLabel } from './plan-takes.mjs';
import { compareOn, optionsPanel } from './plan-takes-view.mjs';
import { mockupOf, screenBlock, uiFocus, uiHead } from './plan-ui.mjs';

const list = (value) => (Array.isArray(value) ? value : []);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function button(item, click, props, ...kids) {
  const el = h('button', { type: 'button', 'data-item': item, ...props }, ...kids);
  el.addEventListener('click', click);
  return el;
}

export function partOf(session, picked, impacting = false) {
  const parts = partsOf(session);
  if (parts.includes(picked)) {
    return picked;
  }
  return nextThings(session, impacting)[0]?.part ?? parts.at(-1);
}

export const turnsOf = (session, part) => list(session.revisions).filter((r) => list(r.parts).includes(part));

const costOfTurns = (turns) => `$${turns.reduce((n, r) => n + (Number(r.costUsd) || 0), 0).toFixed(2)}`;

export function summaryOf(session, part) {
  const impact = session.impact;
  if (part === 'interview') {
    return interviewSummary(session);
  }
  if (!impact) {
    return 'no impact yet';
  }
  if (part === 'story') {
    const stories = list(impact.story?.stories).length;
    const places = plural(list(impact.places).length, 'place');
    return `${stories} ${stories === 1 ? 'story' : 'stories'} · ${places} · ${plural(list(impact.ways).length, 'way')}`;
  }
  if (part === 'code') {
    const n = codeCounts(impact);
    return `${plural(n.files, 'file')} · ${plural(n.interfaces, 'interface')} · ${plural(n.assets, 'asset')}`;
  }
  return `${plural(list(session.screens).length, 'screen')} · ${plural(list(impact.components).length, 'component')}`;
}

export const stateChip = (state) => kindChip(state.kind, mark(state.kind), state.word);

export function mainAction(session, fx, lens) {
  if (session.published) {
    return null;
  }
  const state = partState(session, lens, fx.impacting);
  const signed = state.kind === 'signed';
  const left = session.impact ? blockers(session, lens) : ['No impact yet.'];
  const name = partName(lens);
  const text = signed ? 'Take back' : state.kind === 'changed' ? `Sign ${name} again` : `Sign ${name}`;
  return button(
    `signoff:${lens}`,
    () => fx.signoff?.(lens, !signed),
    {
      class: signed ? 'pf-act' : 'pf-act primary',
      disabled: fx.saving || state.kind === 'waiting' || (!signed && left.length > 0) ? true : null,
      title: !signed && left.length > 0 ? left.join('\n') : null,
      'aria-pressed': String(signed),
    },
    signed ? null : glyph('check'),
    text,
  );
}

const LINKS = {
  story: ['Open in Design', '#design'],
  code: ['Open in Codebase', '#codebase'],
  ui: ['Open UI rules', '#ui'],
};

const askButton = (fx, part) =>
  button('ask-open', () => fx.ui?.other?.(), { class: 'pf-act' }, glyph('msg'), `Ask the ${talksWith(part, fx)}`);

function stageHead(session, fx, part) {
  if (part === 'ui') {
    const head = uiHead(session, fx);
    return h(
      'header',
      { class: 'pf-head pu-head' },
      head.crumbs,
      head.summary ? h('span', { class: 'pf-summary' }, head.summary) : null,
      h(
        'div',
        { class: 'pf-actions' },
        ...head.right,
        askButton(fx, part),
        head.sign ? mainAction(session, fx, part) : null,
      ),
    );
  }
  const right =
    part === 'interview'
      ? [
          seg(
            'View',
            [
              ['thread', glyph('list'), 'Thread'],
              ['graph', glyph('graph'), 'Graph'],
            ],
            fx.iview === 'graph' ? 'graph' : 'thread',
            (key) => fx.iviewTo?.(key),
          ),
          askButton(fx, part),
        ]
      : [
          stateChip(partState(session, part, fx.impacting)),
          h('a', { class: 'pf-link', href: LINKS[part][1] }, glyph('link'), LINKS[part][0]),
          askButton(fx, part),
          mainAction(session, fx, part),
        ];
  return h(
    'header',
    { class: 'pf-head' },
    h('h2', {}, partName(part)),
    h('span', { class: 'pf-summary' }, summaryOf(session, part)),
    h('div', { class: 'pf-actions' }, ...right),
  );
}

export { diffLines };

const sideCard = (kind, title, line, more = [], act = null) =>
  h(
    'div',
    { class: 'pf-card', 'data-kind': kind },
    mark(kind),
    h('div', { class: 'pf-card-text' }, h('b', { title }, title), line ? h('span', {}, line) : null, ...more),
    act,
  );

function stillAsSigned(session, lens) {
  const rows = subRows(session, lens).filter((r) => r.kind !== 'quiet' && r.count);
  const parts = rows
    .map((r) => [r.count - r.changes.filter((c) => c.change !== 'added').length, r.name.toLowerCase()])
    .filter(([n]) => n > 0)
    .map(([n, name]) => (n === 1 ? `1 ${name.replace(/ies$/u, 'y').replace(/s$/u, '')}` : `${n} ${name}`));
  return parts.join(', ');
}

export function blockCards(session, lens, left) {
  const impact = session.impact ?? {};
  const named =
    lens === 'code'
      ? [impact.files, impact.interfaces, impact.deps, impact.assets].flatMap((rows) =>
          list(rows).filter((one) => one.ok === false),
        )
      : [];
  return left.map((b, i) =>
    i < named.length
      ? [
          String(named[i].path ?? named[i].name ?? '')
            .split('/')
            .pop() || b,
          b,
        ]
      : [b, null],
  );
}

function signoffTab(session, fx, lens) {
  const sig = session.signatures?.[lens];
  const at = sig?.signedAt;
  const signed = session.signoff?.[lens] === true;
  const changes = list(sig?.changes);
  const out = [];
  if (changes.length > 0) {
    out.push(h('h3', {}, at ? `Changed since you signed at r${at}` : 'Changed since you signed'));
    for (const c of changes) {
      const key = `${lens}:${c.kind}:${c.key}`;
      const open = fx.openDiff === key;
      out.push(
        sideCard(
          'changed',
          c.kind === 'file' || c.kind === 'asset' ? c.key.split('/').pop() : c.key,
          changeLine(c),
          open ? [h('ul', { class: 'pf-diff' }, ...diffLines(c.was, c.now).map((line) => h('li', {}, line)))] : [],
          button(
            `diff:${key}`,
            () => fx.diffTo?.(open ? null : key),
            { class: 'pf-diff-link', 'aria-expanded': String(open) },
            open ? 'Hide' : 'Diff',
          ),
        ),
      );
    }
  }
  if (sig) {
    const still = stillAsSigned(session, lens);
    if (still) {
      out.push(
        h('h3', {}, 'Still as you signed it'),
        sideCard('done', still, at ? `the same as at r${at}` : 'the same as when you signed'),
      );
    }
  }
  if (!signed && session.impact) {
    const left = blockers(session, lens);
    if (left.length > 0) {
      out.push(
        h('h3', {}, `Blocks the sign-off of ${partName(lens)}`),
        ...blockCards(session, lens, left).map(([title, line]) => sideCard('fail', title, line)),
      );
    }
  }
  if (signed && !sig?.changed) {
    out.unshift(sideCard('done', at ? `Signed at r${at}` : 'Signed', 'Take back to change it with the planner.'));
  }
  const warnings =
    lens === 'code'
      ? list(session.impact?.files)
          .filter((f) => unread(f) && f.ok !== false)
          .map((f) => f.path.split('/').pop())
      : [];
  if (warnings.length > 0) {
    out.push(
      h('h3', {}, 'Warnings · they never block'),
      sideCard(
        'need',
        `${plural(warnings.length, 'file')} not read`,
        `the planner did not open ${warnings.join(', ')}`,
      ),
    );
  }
  if (sig?.changed && at) {
    out.push(
      button(
        `restore:${lens}:${at}`,
        () => fx.restore?.({ rev: at, part: lens }),
        { class: 'pf-restore', disabled: fx.saving ? true : null },
        glyph('undo'),
        `${partName(lens)} back to r${at}`,
      ),
      h('p', { class: 'pf-note' }, `Copies ${partName(lens)} as you signed it into a new revision.`),
    );
  }
  if (!session.impact) {
    out.push(h('p', { class: 'empty pf-note', 'data-size': 'line' }, 'No impact yet: estimate it to sign this part.'));
  }
  if (lens === 'ui') {
    out.push(...screenBlock(session, fx.uiAt));
  }
  return out;
}

export function sendEffects(session, text = '') {
  const open = asking(session)[0];
  if (!open) {
    return [];
  }
  const q = label(session, open);
  const said = String(text).trim();
  const settled = new Set(
    list(session.decisions)
      .filter((d) => d.status === 'settled')
      .map((d) => d.id),
  );
  settled.add(open.id);
  const opens = list(session.decisions).filter(
    (d) => d.status === 'locked' && list(d.after).includes(open.id) && list(d.after).every((id) => settled.has(id)),
  );
  const signed = lensesIn(session).filter((lens) => session.signoff?.[lens] === true);
  return [
    ['done', `${q} settles`, said || (open.recommended ? `as recommended: ${open.recommended}` : 'with your answer')],
    ...opens.map((d) => ['asking', `${label(session, d)} opens`, d.question]),
    signed.length > 0
      ? [
          'done',
          'Nothing signed is taken back',
          `${signed.map(partName).join(' and ')} stay${signed.length === 1 ? 's' : ''} signed: an answer changes the Interview only`,
        ]
      : ['done', 'Nothing signed is taken back', 'no part is signed yet'],
  ];
}

const SECTION_KIND = { done: 'done', waiting: 'asking', locked: 'blocked' };

function interviewTab(session, fx) {
  const effects = sendEffects(session, fx.askText);
  const sections = list(session.outline);
  return [
    effects.length > 0
      ? h('h3', {}, 'If you send this answer')
      : sideCard('done', 'You answered every question', 'Ask the planner to change the draft.'),
    ...effects.map(([kind, title, line], i) => {
      const el = sideCard(kind, title, line);
      if (i === 0) {
        el.setAttribute('data-item', 'settles');
      }
      return el;
    }),
    h('h3', {}, 'The spec these answers build'),
    ...(sections.length > 0
      ? sections.map(({ title, status }) =>
          sideCard(
            SECTION_KIND[status] ?? 'blocked',
            String(title),
            status === 'done' ? 'written' : (status ?? 'locked'),
          ),
        )
      : [h('p', { class: 'empty pf-note', 'data-size': 'line' }, 'The outline comes with the first round.')]),
    h(
      'p',
      { class: 'pf-note' },
      'The Tickets row shows the draft at any time. Create waits until every part is signed.',
    ),
  ];
}

function receipt(fx, r) {
  return h(
    'li',
    { class: 'pf-turn', 'data-rev': String(r.n) },
    h('span', { class: 'pf-who' }, r.by === 'you' ? 'You' : r.by === 'designer' ? 'Designer' : 'Planner'),
    h('span', { class: 'pf-what' }, r.what || '—'),
    h(
      'span',
      { class: 'pf-rcpt' },
      glyph('history'),
      h('b', {}, `r${r.n - 1} → r${r.n}`),
      r.costUsd ? ` $${Number(r.costUsd).toFixed(2)}` : '',
      r.restored ? ` · restored r${r.restored}` : '',
      r.n > 1
        ? button(
            `undo:${r.n}`,
            () => fx.restore?.({ undo: r.n }),
            { class: 'pf-undo', disabled: fx.saving ? true : null },
            'Undo',
          )
        : null,
    ),
  );
}

function side(session, fx, part) {
  const tab = ['history', 'thread'].includes(fx.side) ? fx.side : 'signoff';
  const turns = turnsOf(session, part);
  const tabs = [
    ['signoff', part === 'interview' ? (asking(session).length > 0 ? 'Answer' : 'Spec') : 'Sign-off', null],
    ['history', 'History', turns.length],
    ['thread', 'Thread', turns.length],
  ];
  const body =
    tab === 'thread'
      ? turns.length > 0
        ? [h('ol', { class: 'pf-turns' }, ...turns.map((r) => receipt(fx, r)))]
        : [h('p', { class: 'empty pf-note', 'data-size': 'line' }, 'No turn on this part yet.')]
      : tab === 'history'
        ? partHistory(session, fx, part)
        : part === 'interview'
          ? interviewTab(session, fx)
          : signoffTab(session, fx, part);
  return h(
    'aside',
    { class: 'pf-side', 'aria-label': `${partName(part)}: ${tab}` },
    h(
      'div',
      { class: 'tabs', role: 'tablist' },
      ...tabs.map(([key, text, n]) =>
        button(
          `side:${key}`,
          () => fx.sideTo?.(key),
          { role: 'tab', 'aria-selected': String(tab === key) },
          text,
          n ? h('small', {}, ` · ${n}`) : null,
        ),
      ),
    ),
    h('div', { class: 'pf-side-body' }, ...body),
  );
}

const WHOLE = new Set(['spec', 'tickets']);

const talksWith = (part, fx) => (part === 'ui' && fx.selected ? 'designer' : 'planner');

function wholeScope(session, part, fx) {
  const id = part === 'tickets' && fx.ui ? changeTarget(fx.ui, session) : null;
  const title = id ? ticketName(session, id) : null;
  return {
    scope: title ?? (part === 'tickets' ? 'Whole draft' : TAB_NAME[part]),
    send: 'Send to the planner',
    placeholder: title
      ? 'Say what to change on this ticket'
      : `Say what to change on ${part === 'tickets' ? 'the tickets' : 'the spec'}`,
  };
}

export function askScope(session, part, fx = {}) {
  if (WHOLE.has(part)) {
    return wholeScope(session, part, fx);
  }
  const open = part === 'interview' ? asking(session)[0] : null;
  if (open) {
    const q = label(session, open);
    return { scope: q, send: `Answer ${q}`, placeholder: `Answer ${q} in your own words…` };
  }
  if (part === 'history') {
    return {
      scope: fx.histRev ? `r${fx.histRev}` : 'History',
      send: 'Send to the planner',
      placeholder: fx.histRev
        ? `Ask what changed between r${fx.histRev} and now, or what a restore would undo`
        : 'Ask what changed between two revisions, or what a restore would undo',
    };
  }
  const who = talksWith(part, fx);
  const screen = part === 'ui' && fx.selected ? list(session.screens).find((s) => s.id === fx.selected) : null;
  const mockup = screen ? mockupOf(session, screen.id) : null;
  const drawing = drawingTake(mockup);
  const take = mockup && fx.from && hasTakes(mockup) ? takeOfV(mockup, fx.from)?.id : null;
  return {
    scope: screen ? `${screen.title}${fx.from ? ` · ${vLabel(mockup, fx.from)}` : ''}` : partName(part),
    send: `Send to the ${who}`,
    busy: Boolean(drawing && hasTakes(mockup)),
    placeholder:
      part === 'interview'
        ? 'Ask the planner for a change of the draft'
        : part === 'code'
          ? 'Ask for a change to the code plan, or ask why a file is on it'
          : drawing && hasTakes(mockup)
            ? `Take ${drawing} is being drawn: send once it is done`
            : take
              ? `Say what to change on take ${take}`
              : screen
                ? 'Say what to change on this mockup'
                : `Ask for a change to ${partName(part)}`,
  };
}

const FIRST_WORDS = 160;

function firstWords(text) {
  const line = text.split('\n')[0].replaceAll('**', '').replaceAll('`', '');
  return line.length > FIRST_WORDS ? `${line.slice(0, FIRST_WORDS)}…` : line;
}

export const designerTurns = (session, screen) => list(session.mockupChat).filter((c) => screen && c.screen === screen);

function designerTurn(mockup, c, newest = false) {
  const name = (v) => vLabel(mockup, v);
  const said = answerWords(c.answer);
  return h(
    'li',
    { class: 'pf-turn', 'data-v': String(c.version ?? '') },
    h('span', { class: 'pf-who' }, c.ask ? 'You' : 'Designer'),
    h(
      'span',
      { class: 'pf-what' },
      c.ask || (newest ? 'Drew it' : firstWords(said)) || '—',
      c.ask && said && !newest ? h('small', {}, ` · ${firstWords(said)}`) : null,
    ),
    h(
      'span',
      { class: 'pf-rcpt' },
      glyph('history'),
      h('b', {}, c.parent ? `${name(c.parent)} → ${name(c.version)}` : c.version ? name(c.version) : '—'),
      c.costUsd ? ` $${Number(c.costUsd).toFixed(2)}` : '',
    ),
    newest && said ? h('div', { class: 'pf-answer', 'data-item': 'designer-answer' }, markdown(said)) : null,
  );
}

function dockTurns(session, fx, part) {
  if (part === 'history') {
    const asked = questionTurns(session, { asked: fx.asked });
    return [
      h(
        'div',
        { class: 'pf-dock-head' },
        glyph('msg'),
        h('b', {}, 'History'),
        h('span', {}, ' with the planner · a question here reads the plan: it changes nothing and does not restore'),
      ),
      asked.length > 0 ? h('ol', { class: 'pf-turns pf-last', 'data-item': 'questions' }, ...asked) : null,
    ];
  }
  if (talksWith(part, fx) === 'designer') {
    const screen = list(session.screens).find((one) => one.id === fx.selected);
    const turns = designerTurns(session, fx.selected);
    const cost = turns.reduce((n, c) => n + (Number(c.costUsd) || 0), 0);
    return [
      h(
        'div',
        { class: 'pf-dock-head', 'data-item': 'designer-turns' },
        glyph('msg'),
        h('b', {}, screen?.title ?? fx.selected),
        h(
          'span',
          {},
          turns.length > 0
            ? ` with the designer · ${plural(turns.length, 'turn')} · $${cost.toFixed(2)}`
            : ' with the designer · No designer turn yet',
        ),
      ),
      turns.length > 0
        ? h(
            'ol',
            { class: 'pf-turns pf-last pf-designer' },
            ...turns.slice(-2).map((c) => designerTurn(mockupOf(session, fx.selected), c, c === turns.at(-1))),
          )
        : null,
    ];
  }
  const turns = turnsOf(session, part);
  const last = turns.slice(-2);
  return [
    h(
      'div',
      { class: 'pf-dock-head' },
      glyph('msg'),
      h('b', {}, WHOLE.has(part) ? TAB_NAME[part] : partName(part)),
      h('span', {}, ` with the ${talksWith(part, fx)} · ${plural(turns.length, 'turn')} · ${costOfTurns(turns)}`),
      turns.length > 0
        ? button('read-thread', () => fx.sideTo?.('thread'), { class: 'ghost pf-link' }, 'Read the thread')
        : null,
    ),
    last.length > 0 ? h('ol', { class: 'pf-turns pf-last' }, ...last.map((r) => receipt(fx, r))) : null,
  ];
}

function dock(session, fx, part) {
  const scope = askScope(session, part, fx);
  const input = h('textarea', {
    id: 'plan-ask',
    'data-item': 'ask',
    rows: 3,
    maxlength: 8000,
    'aria-label': `${scope.send}: ${scope.scope}`,
    placeholder: scope.placeholder,
  });
  input.value = fx.askText ?? '';
  input.addEventListener('input', () => {
    fx.askType?.(input.value);
    const settles = document.querySelector('.pf [data-item="settles"] .pf-card-text span');
    if (settles && part === 'interview') {
      settles.textContent = input.value.trim() || sendEffects(session)[0]?.[2] || '';
    }
  });
  const at = part === 'ui' ? fx.uiAt : null;
  const takes = at?.screen && at.kind === 'screens' && at.shown > 0 ? at : null;
  const optionsOpen = takes && fx.options?.screen === takes.screen.id;
  const options = takes
    ? button(
        'options',
        () => fx.optionsTo?.(optionsOpen ? null : takes.screen.id),
        {
          class: 'pf-act',
          'aria-expanded': String(Boolean(optionsOpen)),
          disabled: fx.sending || takes.mockup.running ? true : null,
          title: takes.mockup.running
            ? 'Options waits until the designer is done'
            : 'Ask for other takes of this screen',
        },
        glyph('takes'),
        'Options',
      )
    : null;
  const form = askForm(
    'pf-ask pf-ask-tall',
    () => fx.askSend?.(part, part === 'history' ? fx.histRev : fx.selected, fx.from),
    h('span', { class: 'chip pf-scope', 'data-tone': 'blue' }, `@ ${scope.scope}`),
    input,
    options,
    h(
      'button',
      {
        type: 'submit',
        class: 'primary',
        'data-item': 'ask-send',
        disabled: fx.sending || scope.busy ? true : null,
      },
      glyph('send'),
      scope.send,
    ),
  );
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      form.requestSubmit();
    }
  });
  const pop = optionsOpen && !takes.mockup.running ? optionsPanel(session, fx, takes) : null;
  if (fx.side === 'thread' && part !== 'history') {
    return h('footer', { class: 'pf-dock', 'data-only': 'box' }, pop, form);
  }
  return h('footer', { class: 'pf-dock', 'data-part': part }, ...dockTurns(session, fx, part), pop, form);
}

function framing(session, given) {
  if (given.history) {
    return { part: 'history', fx: given };
  }
  if (WHOLE.has(given.part) && given.ui) {
    return { part: given.part, fx: given };
  }
  const part = partOf(session, given.part, given.impacting);
  if (part !== 'ui') {
    return { part, fx: given };
  }
  const at = uiFocus(session, given);
  return { part, fx: { ...given, uiAt: at, selected: at.screen?.id ?? null, from: at.shown || null } };
}

function quickCard(session, fx) {
  const d = asking(session)[0];
  const ui = fx.ui;
  if (!d || !ui) {
    return null;
  }
  const off = ui.state?.sending ? true : null;
  const pick = (answer) => {
    const el = h('button', { type: 'button', disabled: off }, answer);
    el.addEventListener('click', () => void ui.send({ [d.id]: answer }));
    return el;
  };
  const accept = h('button', { type: 'button', class: 'primary', disabled: off }, 'Accept ', h('kbd', {}, 'Y'));
  accept.addEventListener('click', () => void ui.send({ [d.id]: d.recommended }));
  const other = h('button', { type: 'button', disabled: off }, 'Other…');
  other.addEventListener('click', () => ui.other(d.id));
  const left = asking(session).length - 1;
  return h(
    'article',
    { class: 'pf-quick', 'aria-label': `${label(session, d)}: ${d.question}` },
    h(
      'header',
      {},
      h('span', { class: 'chip', 'data-tone': 'blue' }, label(session, d)),
      h('b', {}, d.question),
      left > 0 ? h('small', {}, `${left} more`) : null,
    ),
    d.recommended ? h('p', {}, h('b', {}, 'Recommended: '), d.recommended) : null,
    h('div', { class: 'pf-quick-acts' }, ...(d.recommended ? [accept, other] : d.options.map(pick))),
  );
}

export function planDock(session, given = {}) {
  const { part, fx } = framing(session, given);
  return { el: dock(session, fx, part), card: quickCard(session, fx) };
}

function wholeStage(session, fx, part) {
  const state = ticketsState(session);
  const warnings = state.warnings > 0 ? kindChip('need', mark('need'), plural(state.warnings, 'warning')) : null;
  const line = part === 'tickets' ? plural(state.total, 'ticket') : plural(list(session.outline).length, 'section');
  return h(
    'section',
    { class: 'pf-stage', 'aria-label': TAB_NAME[part] },
    h(
      'header',
      { class: 'pf-head' },
      h('h2', {}, TAB_NAME[part]),
      h('span', { class: 'pf-summary' }, line),
      h('div', { class: 'pf-actions' }, part === 'tickets' ? warnings : null, askButton(fx, part)),
    ),
    part === 'tickets' ? ticketsWork(fx.ui, session) : specWork(session),
  );
}

function tabbed(session, fx, part, stage) {
  if (fx.shell) {
    stage.prepend(frameTabs(session, fx, part));
  }
  return stage;
}

export function planFrame(session, given = {}) {
  const { part, fx } = framing(session, given);
  const note = fx.note ? h('p', { class: 'plan-note lens-note', role: 'status' }, fx.note) : null;
  const at = fx.uiAt;
  const comparing = Boolean(
    at?.kind === 'screens' &&
    at.screen &&
    at.shown > 0 &&
    compareOn(at.mockup, fx, at.screen.id) &&
    fx.opened?.screen !== at.screen.id,
  );
  if (fx.history) {
    return h(
      'div',
      { class: 'pf', 'data-part': 'history', 'data-lenses': lensesIn(session).join(' ') },
      rail(session, fx, null),
      tabbed(session, fx, part, historyStage(session, { ...fx, histNote: note })),
    );
  }
  if (WHOLE.has(part)) {
    return h(
      'div',
      { class: 'pf', 'data-part': part, 'data-lenses': lensesIn(session).join(' ') },
      rail(session, fx, part),
      tabbed(session, fx, part, wholeStage(session, fx, part)),
    );
  }
  return h(
    'div',
    { class: 'pf', 'data-part': part, 'data-lenses': lensesIn(session).join(' ') },
    rail(session, fx, part),
    tabbed(
      session,
      fx,
      part,
      h(
        'section',
        { class: 'pf-stage', 'aria-label': partName(part) },
        stageHead(session, fx, part),
        h(
          'div',
          { class: 'pf-work', 'data-compare': comparing ? 'takes' : null },
          h('div', { class: 'pf-main' }, note, stageOf(session, fx, part)),
          comparing ? null : side(session, fx, part),
        ),
      ),
    ),
  );
}
