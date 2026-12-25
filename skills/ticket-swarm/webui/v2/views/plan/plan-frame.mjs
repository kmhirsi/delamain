import { h } from '../../shell/dom.mjs';
import { blockers, lensesIn, mockupsLeft, unread } from './plan-lenses.mjs';
import { askedOf, changeLine, diffLines, historyStage, questionTurns } from './plan-history.mjs';
import { asking, changeTarget, firstRound, label, thinking, ticketName } from './plan-session.mjs';
import { markdown } from '../inspector/ticket-markdown.mjs';
import { glyph, mark, nextThings, partsOf, subRows } from './plan-rail.mjs';
import { frameHead, frameTabs, mainAction, shortName, TAB_NAME } from './plan-shell.mjs';
import { rippleStrip } from './plan-ripple.mjs';
import { specWork } from './plan-spec.mjs';
import { ticketsWork } from './plan-tickets.mjs';
import { codeCounts, interviewSummary, seg, stageOf } from './plan-stages.mjs';
import { answerWords, drawingTake, hasTakes, takeOfV, vLabel } from './plan-takes.mjs';
import { optionsPanel } from './plan-takes-view.mjs';
import { mockupOf, screenBlock, uiFocus } from './plan-ui.mjs';
import {
  sayBlock,
  sendButton,
  sendOnEnter,
  talkComposer,
  talkHead,
  talkInput,
  workingLine,
  youBubble,
} from '../../shell/talk.mjs';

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
  if (firstRound(session)) {
    return 'interview';
  }
  return nextThings(session, impacting)[0]?.part ?? parts.at(-1);
}

const WHOLE = new Set(['spec', 'tickets']);

const LENS = new Set(['code', 'story', 'ui']);

const lensless = (r) => list(r.parts).every((part) => !LENS.has(part));

export const turnsOf = (session, part) =>
  list(session.revisions).filter(
    (r) => list(r.parts).includes(part) || (WHOLE.has(part) && Boolean(r.ask) && lensless(r)),
  );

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

export { diffLines, mainAction };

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
        h('h3', {}, `Blocks the sign-off of ${shortName(lens)}`),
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
        `${shortName(lens)} back to r${at}`,
      ),
      h('p', { class: 'pf-note' }, `Copies ${shortName(lens)} as you signed it into a new revision.`),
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

const yourTurn = ({ about, text }) =>
  h(
    'li',
    { class: 'pf-turn pf-yours', 'data-item': 'your-turn' },
    about ? h('span', { class: 'chip pf-about', 'data-tone': 'blue' }, `@ ${about}`) : null,
    youBubble({ text }),
  );

const busyIn = (session, fx, part) =>
  thinking(session) ||
  (LENS.has(part) ? session.impactRunning || fx.impacting : WHOLE.has(part) && Boolean(fx.sending));

function workingTurns(session, fx, part) {
  const sent = fx.sent?.part === part ? fx.sent : null;
  return busyIn(session, fx, part) || sent
    ? [
        sent ? yourTurn(sent) : null,
        h(
          'li',
          { class: 'pf-turn', 'data-item': 'planner-working' },
          workingLine('Reading the code and working on it…', session.model),
        ),
      ].filter(Boolean)
    : [];
}

function receipt(fx, r) {
  const asked = askedOf(r);
  const turn = plannerTurn(fx, r, asked ? r.reply || 'Done: the plan is updated.' : r.what || '—');
  return asked ? [yourTurn(asked), turn] : [turn];
}

function plannerTurn(fx, r, says) {
  return h(
    'li',
    { class: 'pf-turn', 'data-rev': String(r.n) },
    h('span', { class: 'pf-who' }, r.by === 'you' ? 'You' : r.by === 'designer' ? 'Designer' : 'Planner'),
    sayBlock(says),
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

const talksWith = (part, fx) => (part === 'ui' && fx.selected && !fx.aims?.ui ? 'designer' : 'planner');

function wholeScope(session, part, fx) {
  const id = part === 'tickets' && fx.ui ? changeTarget(fx.ui, session) : null;
  const title = id ? ticketName(session, id) : null;
  const about = part === 'spec' ? fx.aims?.spec?.name : null;
  return {
    scope: title ?? about ?? (part === 'tickets' ? 'All tickets' : TAB_NAME[part]),
    aimed: Boolean(title ?? about),
    send: 'Send to the planner',
    placeholder: title
      ? 'Say what to change on this ticket'
      : about
        ? 'Say what to change in this section'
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
  const about = fx.aims?.[part]?.name;
  if (about) {
    return {
      scope: about,
      aimed: part !== 'ui',
      send: 'Send to the planner',
      placeholder: `Say what to change about ${about}`,
    };
  }
  const who = talksWith(part, fx);
  const screen = part === 'ui' && fx.selected ? list(session.screens).find((s) => s.id === fx.selected) : null;
  const mockup = screen ? mockupOf(session, screen.id) : null;
  const drawing = drawingTake(mockup);
  const take = mockup && fx.from && hasTakes(mockup) ? takeOfV(mockup, fx.from)?.id : null;
  return {
    scope: screen ? `${screen.title}${fx.from ? ` · ${vLabel(mockup, fx.from)}` : ''}` : shortName(part),
    send: `Send to the ${who}`,
    busy: Boolean(drawing && hasTakes(mockup)),
    placeholder:
      part === 'interview'
        ? 'Ask the planner for a change of the draft'
        : part === 'code'
          ? 'Ask for a change to the architecture, or ask why a file is on it'
          : drawing && hasTakes(mockup)
            ? `Take ${drawing} is being drawn: send once it is done`
            : take
              ? `Say what to change on take ${take}`
              : screen
                ? 'Say what to change on this mockup'
                : `Ask for a change to ${shortName(part)}`,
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

const turnList = (props, ...turns) =>
  h('ol', { class: 'talk-log pf-turns', role: 'log', 'aria-live': 'polite', ...props }, ...turns);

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
      asked.length > 0 ? turnList({ 'data-item': 'questions' }, ...asked) : null,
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
        ? turnList(
            { 'data-who': 'designer' },
            ...turns.slice(-2).map((c) => designerTurn(mockupOf(session, fx.selected), c, c === turns.at(-1))),
          )
        : null,
    ];
  }
  const turns = turnsOf(session, part);
  const working = workingTurns(session, fx, part);
  const last = turns.slice(working.length > 0 ? -1 : -2);
  return [
    h(
      'div',
      { class: 'pf-dock-head' },
      glyph('msg'),
      h('b', {}, shortName(part)),
      h('span', {}, ` with the ${talksWith(part, fx)} · ${plural(turns.length, 'turn')} · ${costOfTurns(turns)}`),
      turns.length > 0
        ? button('read-thread', () => fx.historyOpen?.(), { class: 'ghost pf-link' }, 'Read the thread')
        : null,
    ),
    last.length + working.length > 0 ? turnList({}, ...last.flatMap((r) => receipt(fx, r)), ...working) : null,
  ];
}

function optionsButton(fx, takes, open) {
  return button(
    'options',
    () => fx.optionsTo?.(open ? null : takes.screen.id),
    {
      class: 'pf-act',
      'aria-expanded': String(Boolean(open)),
      disabled: fx.sending || takes.mockup.running ? true : null,
      title: takes.mockup.running ? 'Options waits until the designer is done' : 'Ask for other takes of this screen',
    },
    glyph('takes'),
    'Options',
  );
}

function scopeChip(fx, part, scope) {
  return h(
    'span',
    { class: 'chip pf-scope', 'data-tone': 'blue', title: scope.scope },
    h('span', {}, `@ ${scope.scope}`),
    scope.aimed
      ? button(
          'unaim',
          () => fx.unaim?.(part),
          { title: 'Ask about the whole part', 'aria-label': 'Ask about the whole part' },
          '×',
        )
      : null,
  );
}

function askInput(fx, scope) {
  const input = talkInput({
    id: 'plan-ask',
    'data-item': 'ask',
    'aria-label': `${scope.send}: ${scope.scope}`,
    placeholder: scope.placeholder,
  });
  input.value = fx.askText ?? '';
  input.addEventListener('input', () => {
    fx.askType?.(input.value);
  });
  return input;
}

function askSend(fx, scope) {
  const send = sendButton({ type: 'submit', label: scope.send });
  send.setAttribute('data-item', 'ask-send');
  if (fx.sending || scope.busy) {
    send.setAttribute('disabled', '');
  }
  return send;
}

function dock(session, fx, part, card) {
  const scope = askScope(session, part, fx);
  const input = askInput(fx, scope);
  const at = part === 'ui' ? fx.uiAt : null;
  const takes = at?.screen && at.kind === 'screens' && at.shown > 0 ? at : null;
  const optionsOpen = takes && fx.options?.screen === takes.screen.id;
  const form = talkComposer({
    tag: 'form',
    input,
    send: askSend(fx, scope),
    before: scopeChip(fx, part, scope),
    foot: takes ? optionsButton(fx, takes, optionsOpen) : null,
    props: { class: 'talk-compose pf-compose' },
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    fx.askSend?.(part, part === 'history' ? fx.histRev : fx.aims?.[part] ? null : fx.selected, fx.from);
  });
  sendOnEnter(input, () => form.requestSubmit());
  const pop = optionsOpen && !takes.mockup.running ? optionsPanel(session, fx, takes) : null;
  const head = talkHead({
    role: talksWith(part, fx) === 'designer' ? 'Designer' : 'Planner',
    model: session.model,
    working: Boolean(busyIn(session, fx, part)),
    slot: true,
  });
  return h(
    'aside',
    { class: 'pf-dock', 'data-part': part, 'aria-label': 'Planner' },
    head,
    card,
    ...dockTurns(session, fx, part),
    pop,
    form,
  );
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
  const card = quickCard(session, fx);
  return { el: dock(session, fx, part, card), card };
}

function notice(session, fx, lens) {
  const sig = session.signatures?.[lens];
  const changes = list(sig?.changes).length;
  const left = session.impact && session.signoff?.[lens] !== true ? blockers(session, lens) : [];
  const fails = left.length > 0 && (lens !== 'ui' || left.length > mockupsLeft(session).length);
  if (changes === 0 && !fails) {
    return null;
  }
  const text = fails
    ? left.length === 1
      ? left[0]
      : `${left.length} things to fix before you approve ${shortName(lens)}`
    : `${plural(changes, 'change')} since you approved ${shortName(lens)}`;
  return h(
    'details',
    {
      class: 'pf-notice',
      'data-tone': fails ? 'red' : 'amber',
      open: String(fx.openDiff ?? '').startsWith(`${lens}:`) ? true : null,
    },
    h('summary', {}, text),
    h('div', { class: 'pf-notice-body' }, ...signoffTab(session, fx, lens)),
  );
}

const viewSwitch = (fx) =>
  seg(
    'View',
    [
      ['thread', glyph('list'), 'Thread'],
      ['graph', glyph('graph'), 'Graph'],
    ],
    fx.iview === 'graph' ? 'graph' : 'thread',
    (key) => fx.iviewTo?.(key),
  );

const STALE_NAME = { story: 'UX', code: 'Architecture', ui: 'UI' };
const ASK_MAX = 7000;

const names = (all) => (all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all.at(-1)}` : all[0]);

export function updateAsk(stale) {
  const head = [
    `${names(stale.parts.map((p) => STALE_NAME[p]))} changed after you wrote the spec and the tickets.`,
    'Update the spec outline and the tickets so they match what the plan now says, and keep what still holds.',
    'What changed:',
  ].join(' ');
  const more = stale.count > stale.lines.length ? [`and ${stale.count - stale.lines.length} more changes`] : [];
  return [head, ...[...stale.lines, ...more].map((line) => `- ${line}`)].join('\n').slice(0, ASK_MAX);
}

export function staleBanner(session, fx) {
  const { stale } = session;
  if (!stale || !session.draft || session.published) {
    return null;
  }
  const busy = thinking(session) || Boolean(fx.sending);
  const what = names(stale.parts.map((p) => STALE_NAME[p]));
  return h(
    'div',
    { class: 'banner pf-stale', 'data-tone': 'red', 'data-item': 'stale', role: 'alert' },
    h(
      'div',
      {},
      h('b', {}, 'The spec and the tickets are out of date'),
      h(
        'p',
        {},
        `${what} changed after they were written: ${stale.count} ${stale.count === 1 ? 'change' : 'changes'} since revision ${stale.since}. Update them before you publish.`,
      ),
    ),
    button(
      'update-draft',
      () => fx.ui?.ask?.(updateAsk(stale), null),
      { class: 'primary', disabled: busy ? true : null },
      busy ? 'Updating…' : 'Update the spec and tickets',
    ),
  );
}

function frameBody(session, fx, part, note) {
  if (fx.history) {
    return historyStage(session, { ...fx, histNote: note });
  }
  if (WHOLE.has(part)) {
    return h(
      'section',
      { class: 'pf-stage', 'aria-label': TAB_NAME[part] },
      h(
        'div',
        { class: 'pf-work' },
        h(
          'div',
          { class: 'pf-main' },
          note,
          staleBanner(session, fx),
          part === 'tickets' ? ticketsWork(fx.ui, session) : specWork(session, fx.ui),
        ),
      ),
    );
  }
  return h(
    'section',
    { class: 'pf-stage', 'aria-label': shortName(part) },
    h(
      'div',
      { class: 'pf-work' },
      h(
        'div',
        { class: 'pf-main' },
        note,
        part === 'interview' ? viewSwitch(fx) : notice(session, fx, part),
        stageOf(session, fx, part),
      ),
    ),
  );
}

export function planFrame(session, given = {}) {
  const { part, fx } = framing(session, given);
  const note = fx.note ? h('p', { class: 'plan-note lens-note', role: 'status' }, fx.note) : null;
  const ripple = rippleStrip(session, fx);
  return h(
    'div',
    {
      class: 'pf',
      'data-part': fx.history ? 'history' : part,
      'data-lenses': lensesIn(session).join(' '),
      'data-ripple': ripple ? '' : null,
    },
    frameHead(session, fx, part),
    ripple,
    frameTabs(session, fx, part),
    frameBody(session, fx, part, note),
  );
}
