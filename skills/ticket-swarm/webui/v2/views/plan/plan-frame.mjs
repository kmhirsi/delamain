// The frame of a plan session (SPEC 5.5): the rail of its parts on the left; on the right the stage of the part
// picked, with its head (name, summary, state and its one main action), the side panel (Sign-off, History, Thread)
// and the ask bar, scoped to that part; or, from History on the rail, the History of the whole plan. `fx` is what the
// frame reads and does (`plan.mjs`); every part is optional.
import { h } from '../../shell/dom.mjs';
import { orb } from '../../shell/marks.mjs';
import { blockers, lensesIn, unread } from './plan-lenses.mjs';
import { changeLine, diffLines, historyStage, partHistory, questionTurns } from './plan-history.mjs';
import { asking, label } from './plan-session.mjs';
import { glyph, mark, nextThings, partName, partState, partsOf, rail, subRows } from './plan-rail.mjs';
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

/** The part the frame shows: the one picked, else the part of the next thing, else the last lens. */
export function partOf(session, picked, impacting = false) {
  const parts = partsOf(session);
  if (parts.includes(picked)) {
    return picked;
  }
  return nextThings(session, impacting)[0]?.part ?? parts.at(-1);
}

/** The revisions of `session` that changed part `part`, oldest first. */
export const turnsOf = (session, part) => list(session.revisions).filter((r) => list(r.parts).includes(part));

/** The cost of `turns`, in dollars. */
const costOfTurns = (turns) => `$${turns.reduce((n, r) => n + (Number(r.costUsd) || 0), 0).toFixed(2)}`;

// ---- The head

/** The summary of part `part` beside its name. */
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

/** The chip of a state, an outline in the colour of its kind. */
export const stateChip = (state) =>
  h('span', { class: 'pf-chip', 'data-kind': state.kind }, mark(state.kind), state.word);

/**
 * The one main action of lens `lens`: take the signature back, sign again, or sign; off while something blocks it,
 * with what blocks it as its title.
 */
export function mainAction(session, fx, lens) {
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

/** The links of a part to the view it is drawn on. */
const LINKS = {
  story: ['Open in Design', '#design'],
  code: ['Open in Codebase', '#codebase'],
  ui: ['Open UI rules', '#ui'],
};

/** The head of the stage: the part's name, its summary, its state and its main action. */
function stageHead(session, fx, part) {
  if (part === 'ui') {
    // The UI part has its own head: where in the UI it is, the version shown and its one action (`plan-ui.mjs`).
    const head = uiHead(session, fx);
    return h(
      'header',
      { class: 'pf-head pu-head' },
      head.crumbs,
      head.summary ? h('span', { class: 'pf-summary' }, head.summary) : null,
      h('div', { class: 'pf-actions' }, ...head.right, head.sign ? mainAction(session, fx, part) : null),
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
        ]
      : [
          stateChip(partState(session, part, fx.impacting)),
          h('a', { class: 'pf-link', href: LINKS[part][1] }, glyph('link'), LINKS[part][0]),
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

// ---- The side panel

export { diffLines };

/** A card of the side panel: its mark, its title, its line and an action. */
const sideCard = (kind, title, line, more = [], act = null) =>
  h(
    'div',
    { class: 'pf-card', 'data-kind': kind },
    mark(kind),
    h('div', { class: 'pf-card-text' }, h('b', { title }, title), line ? h('span', {}, line) : null, ...more),
    act,
  );

/** The counts of what is still as signed: `3 files, 2 interfaces, 1 asset`. */
function stillAsSigned(session, lens) {
  const rows = subRows(session, lens).filter((r) => r.kind !== 'quiet' && r.count);
  const parts = rows
    .map((r) => [r.count - r.changes.filter((c) => c.change !== 'added').length, r.name.toLowerCase()])
    .filter(([n]) => n > 0)
    .map(([n, name]) => (n === 1 ? `1 ${name.replace(/ies$/u, 'y').replace(/s$/u, '')}` : `${n} ${name}`));
  return parts.join(', ');
}

/**
 * The cards of what blocks the sign-off of `lens`, as [title, line]: on Code the item that fails names the card and
 * its reason is the line; any other blocker is its own title.
 */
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

/** The Sign-off tab of lens `lens`: what changed since the signature, what is still as signed, what blocks, warnings. */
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

/**
 * What sending the answer of the open question does, as cards `[kind, title, line]`: the question it settles, the
 * questions it opens, and the sign-offs it takes back. An answer changes the Interview only: no lens signed so far
 * changes with it, so nothing signed is taken back. Empty with no open question.
 */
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

/** The marks of the sections of the spec: done, waiting for a question, or locked. */
const SECTION_KIND = { done: 'done', waiting: 'asking', locked: 'blocked' };

/**
 * The first tab of the Interview: what sending the answer settles, opens and takes back, then the sections of the
 * spec the answers build. The tickets stay behind the gate of Create: they are not shown here.
 */
function interviewTab(session, fx) {
  const effects = sendEffects(session, fx.askText);
  const sections = list(session.outline);
  return [
    effects.length > 0
      ? h('h3', {}, 'If you send this answer')
      : sideCard('done', 'You answered every question', 'Ask the planner below to change the draft.'),
    ...effects.map(([kind, title, line], i) => {
      const el = sideCard(kind, title, line);
      // The first card says the answer being typed: the ask bar writes it there as it changes.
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
    h('p', { class: 'pf-note' }, 'The tickets open once every part is signed: Create on the rail opens them.'),
  ];
}

/** One turn of the thread: who, what, the revision it made with its cost, and Undo. */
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

/** The side panel: Sign-off, History and Thread, one at a time. */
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
      { class: 'pf-tabs', role: 'tablist' },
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

// ---- The ask bar

/** Who part `part` talks with: the designer for UI with a screen picked, else the planner. */
const talksWith = (part, fx) => (part === 'ui' && fx.selected ? 'designer' : 'planner');

/** The scope of the ask bar, and what its send does: answer the open question, or ask a change of the part. */
export function askScope(session, part, fx = {}) {
  const open = part === 'interview' ? asking(session)[0] : null;
  if (open) {
    const q = label(session, open);
    return { scope: q, send: `Answer ${q}`, placeholder: `Answer ${q} in your own words…` };
  }
  // The History asks the planner about the revision compared with now, or about the History as a whole.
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
    // While a take is drawn the designer is busy with the screen: the box says so, and its send waits.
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

/** The designer turns of mockup `screen`, oldest first: `{ screen, version, ask, answer, costUsd }` each. */
export const designerTurns = (session, screen) => list(session.mockupChat).filter((c) => screen && c.screen === screen);

/** One designer turn on the ask bar: what was asked, the version it drew and what the designer said. */
function designerTurn(mockup, c) {
  const name = (v) => vLabel(mockup, v);
  const said = answerWords(c.answer);
  return h(
    'li',
    { class: 'pf-turn', 'data-v': String(c.version ?? '') },
    h('span', { class: 'pf-who' }, c.ask ? 'You' : 'Designer'),
    h('span', { class: 'pf-what' }, c.ask || said || '—', c.ask && said ? h('small', {}, ` · ${said}`) : null),
    h(
      'span',
      { class: 'pf-rcpt' },
      glyph('history'),
      h('b', {}, c.parent ? `${name(c.parent)} → ${name(c.version)}` : c.version ? name(c.version) : '—'),
      c.costUsd ? ` $${Number(c.costUsd).toFixed(2)}` : '',
    ),
  );
}

/** The head of the ask bar and its last turns: on UI with a screen in focus, its designer turns only. */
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
            { class: 'pf-turns pf-last' },
            ...turns.slice(-2).map((c) => designerTurn(mockupOf(session, fx.selected), c)),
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
      h('b', {}, partName(part)),
      h('span', {}, ` with the ${talksWith(part, fx)} · ${plural(turns.length, 'turn')} · ${costOfTurns(turns)}`),
      turns.length > 0
        ? button('read-thread', () => fx.sideTo?.('thread'), { class: 'pf-link' }, 'Read the thread')
        : null,
    ),
    last.length > 0 ? h('ol', { class: 'pf-turns pf-last' }, ...last.map((r) => receipt(fx, r))) : null,
  ];
}

/** The ask bar: the last turns of the part over its box, or the box alone while the Thread tab is open. */
function dock(session, fx, part) {
  const scope = askScope(session, part, fx);
  const input = h('input', {
    id: 'plan-ask',
    'data-item': 'ask',
    autocomplete: 'off',
    maxlength: 8000,
    'aria-label': `${scope.send}: ${scope.scope}`,
    placeholder: scope.placeholder,
  });
  input.value = fx.askText ?? '';
  input.addEventListener('input', () => {
    fx.askType?.(input.value);
    const settles = input.closest?.('.pf')?.querySelector('[data-item="settles"] .pf-card-text span');
    if (settles && part === 'interview') {
      settles.textContent = input.value.trim() || sendEffects(session)[0]?.[2] || '';
    }
  });
  // Options asks the designer for other takes of the screen in focus, once it has a version.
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
  const form = h(
    'form',
    { class: 'pf-ask' },
    orb({ role: 'listener', pattern: 'listening', model: 'opus', size: 22 }),
    h('span', { class: 'pf-scope' }, `@ ${scope.scope}`),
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
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    fx.askSend?.(part, part === 'history' ? fx.histRev : fx.selected, fx.from);
  });
  const pop = optionsOpen && !takes.mockup.running ? optionsPanel(session, fx, takes) : null;
  if (fx.side === 'thread' && part !== 'history') {
    return h('footer', { class: 'pf-dock', 'data-only': 'box' }, pop, form);
  }
  return h('footer', { class: 'pf-dock', 'data-part': part }, ...dockTurns(session, fx, part), pop, form);
}

/** The frame of `session`: its rail, and the stage of the part picked with its head, side panel and ask bar. */
export function planFrame(session, given = {}) {
  const part = partOf(session, given.part, given.impacting);
  // On UI the ask bar talks about the screen in focus, and a change starts from the version shown.
  let fx = given;
  if (part === 'ui') {
    const at = uiFocus(session, given);
    fx = { ...given, uiAt: at, selected: at.screen?.id ?? null, from: at.shown || null };
  }
  const note = fx.note ? h('p', { class: 'plan-note lens-note', role: 'status' }, fx.note) : null;
  const at = fx.uiAt;
  const comparing = Boolean(
    at?.kind === 'screens' &&
    at.screen &&
    at.shown > 0 &&
    compareOn(at.mockup, fx, at.screen.id) &&
    fx.opened?.screen !== at.screen.id,
  );
  // History of the whole plan takes the place of the stage; the rail stays, with no part current.
  if (fx.history) {
    return h(
      'div',
      { class: 'pf', 'data-part': 'history', 'data-lenses': lensesIn(session).join(' ') },
      rail(session, fx, null),
      historyStage(session, { ...fx, histNote: note, histDock: dock(session, fx, 'history') }),
    );
  }
  return h(
    'div',
    { class: 'pf', 'data-part': part, 'data-lenses': lensesIn(session).join(' ') },
    rail(session, fx, part),
    h(
      'section',
      { class: 'pf-stage', 'aria-label': partName(part) },
      stageHead(session, fx, part),
      h(
        'div',
        { class: 'pf-work', 'data-compare': comparing ? 'takes' : null },
        h('div', { class: 'pf-main' }, note, stageOf(session, fx, part)),
        // Compare of the takes takes the width of the side panel.
        comparing ? null : side(session, fx, part),
      ),
      dock(session, fx, part),
    ),
  );
}
