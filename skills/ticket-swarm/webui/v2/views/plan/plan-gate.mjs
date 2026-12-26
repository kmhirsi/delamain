import { h } from '../../shell/dom.mjs';
import { afterOf, nowOf, stationsOf, staysSame } from '../../../plan/plan-stations.mjs';
import { keptMapTickets } from './plan-draft.mjs';
import { blockers, decidingLens, impactPrice, mockupsLeft, openDecisions } from './plan-lenses.mjs';
import { createWaits, latestOf } from './plan-mockups.mjs';
import { glyph } from './plan-rail.mjs';
import { rippling } from './plan-ripple.mjs';
import { asking, firstRound, thinking } from './plan-session.mjs';
import { approvedNow, openTakes } from './plan-takes.mjs';

const list = (value) => (Array.isArray(value) ? value : []);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const names = (all) => (all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all.at(-1)}` : all[0]);

const go = (item, words, act, more) => ({ kind: 'go', item, words, act, ...more });
const work = (words, text, share = null) => ({ kind: 'work', item: 'step-busy', words, text, share });
const wait = (words, more) => ({ kind: 'wait', item: 'step-waits', words, ...more });

const retry = (session, fx) =>
  go('retry', 'Try again', () => fx.ui?.send?.({}), { tone: 'red', lead: session.error, text: '' });

function questions(session) {
  const open = asking(session).length;
  if (open > 0) {
    return wait('Next: the scope', {
      lead: `${plural(open, 'question')} left.`,
      text: 'Each answer goes into the scope.',
    });
  }
  return firstRound(session)
    ? work('Reading the code', 'The planner reads the code first, so it only asks what the code cannot answer.')
    : work('Reading your answers', 'The planner reads your answers.');
}

function scope(session, fx) {
  if (thinking(session)) {
    return work('Updating the scope', 'The planner works on your change.');
  }
  return session.scopeState === 'changed'
    ? go('approve-scope', 'Approve the scope again', () => fx.approveScope?.(), {
        tone: 'amber',
        lead: 'The scope changed since you approved it.',
        text: 'What follows is drawn from it: read it again.',
      })
    : go('approve-scope', 'Approve the scope', () => fx.approveScope?.(), {
        lead: 'Is this the right feature?',
        text: staysSame(session)
          ? 'Nothing changes on screen, so Architecture is next.'
          : 'UX, UI and Architecture are drawn from what you approve here.',
      });
}

const LENS = {
  story: {
    name: 'UX',
    ask: 'Is this how it should be used?',
    doing: ['Marking the journeys', 'The planner walks the app with the scope in hand.'],
    start: 'Mark the journeys',
  },
  code: {
    name: 'Architecture',
    ask: 'Is this where it should go?',
    doing: ['Reading the parts', 'The planner finds the files behind each journey and screen.'],
    start: 'Find the files',
  },
  ui: { name: 'UI', ask: 'Is this how it should look?' },
};

const fixAsk = (left) =>
  ['Fix the items that do not check:', ...left.map((one) => `- ${one}`)].join('\n').slice(0, 7000);

function fails(session, fx, lens, left) {
  return go('fix-items', 'Ask the planner to fix them', () => fx.impact?.(fixAsk(left)), {
    tone: 'red',
    lead: `${plural(left.length, 'thing')} to fix before you approve ${LENS[lens].name}.`,
    text: left[0],
    off: fx.sending,
  });
}

const again = (session, lens) => session.signatures?.[lens]?.changed === true;

function approve(session, lens, words, act) {
  const changed = again(session, lens);
  return go(`signoff:${lens}`, changed ? `${words} again` : words, act, {
    tone: changed ? 'amber' : null,
    lead: changed ? `${LENS[lens].name} changed since you approved it.` : LENS[lens].ask,
  });
}

function touchedGate(session, fx) {
  const waits = session.impactRunning || fx.impacting || thinking(session) || rippling(session);
  return waits
    ? work('Updating the plan', 'The planner works on your change.')
    : go('open-ux', 'Open UX', () => fx.sayShows?.('changes'), {
        tone: 'red',
        lead: 'You approved that nothing changes on screen.',
        text: 'Open UX to approve the change, or say above that nothing changes.',
      });
}

function lensGate(session, fx, lens) {
  const empty = !session.impact || list(session.impact.waits).includes(lens);
  if (session.impactRunning || fx.impacting) {
    return empty ? work(...LENS[lens].doing) : work('Updating the plan', 'The planner works on your change.');
  }
  if (thinking(session) || rippling(session)) {
    return work('Updating the plan', 'The rest of the plan follows your change.');
  }
  if (empty) {
    return go('estimate-impact', LENS[lens].start, () => fx.impact?.(''), {
      lead: `${LENS[lens].name} is next.`,
      text: `One planner turn, ${impactPrice(session)}.`,
      off: fx.sending,
    });
  }
  const choices = lens === decidingLens(session) ? openDecisions(session) : [];
  const left = blockers(session, lens).filter((why) => !choices.some((d) => d.question === why));
  if (left.length > 0) {
    return fails(session, fx, lens, left);
  }
  if (choices.length > 0) {
    return wait(`Approve ${LENS[lens].name}`, {
      lead: `${plural(choices.length, 'choice')} to make.`,
      text: choices[0].question,
    });
  }
  const { result } = stationsOf({ ...session, signoff: { ...session.signoff, [lens]: true } }).find(
    (s) => s.id === lens,
  );
  return {
    ...approve(session, lens, `Approve ${LENS[lens].name}`, () => fx.approvePart?.(lens)),
    text: `${result} on the map of ${lens === 'story' ? 'the app' : 'the code'}. Say in the chat what to change.`,
  };
}

const mockupOf = (session, id) => list(session.mockups).find((m) => m.screen === id);

function drawing(session, fx) {
  const screens = list(session.screens);
  const made = screens.filter(({ id }) => latestOf(mockupOf(session, id)) > 0).length;
  const running = list(session.mockups).some((m) => m.running);
  if (made < screens.length && (running || fx.drawingAll)) {
    return work(
      `Drawing ${made} of ${screens.length}`,
      'The designer draws every screen the journeys need, in one style.',
      made / screens.length,
    );
  }
  return running ? work('Drawing your change', 'The designer works on your change.') : null;
}

function screensGate(session, fx) {
  const busy = drawing(session, fx) ?? (session.impactRunning || fx.impacting ? lensGate(session, fx, 'ui') : null);
  if (busy) {
    return busy;
  }
  if (!session.impact || thinking(session) || rippling(session)) {
    return session.impact
      ? work('Updating the plan', 'The rest of the plan follows your change.')
      : wait('Approve UI', { lead: 'UX is first.', text: '' });
  }
  const screens = list(session.screens);
  const todo = screens.filter(({ id }) => latestOf(mockupOf(session, id)) === 0);
  if (todo.length > 0) {
    return go('draw-undrawn', `Draw ${plural(todo.length, 'screen')}`, () => fx.drawUndrawn?.(), {
      lead: `${plural(todo.length, 'screen')} to draw.`,
      text: 'The designer draws them in one style.',
      off: fx.sending,
    });
  }
  const left = screens.filter(({ id }) => !approvedNow(mockupOf(session, id)));
  const many = left.find(({ id }) => !mockupOf(session, id).approved && openTakes(mockupOf(session, id)).length > 1);
  if (many) {
    return go('next', 'Choose a take', () => fx.pick?.('ui', null, many.id), {
      lead: `${many.title} has ${openTakes(mockupOf(session, many.id)).length} takes.`,
      text: 'Approve the one to build.',
    });
  }
  const choices = 'ui' === decidingLens(session) ? openDecisions(session) : [];
  if (choices.length > 0) {
    return go('next', 'Make the choice', () => fx.pick?.('ui', 'decisions'), {
      lead: `${plural(choices.length, 'look choice')} to make.`,
      text: choices[0].question,
    });
  }
  const drawings = new Set(mockupsLeft(session).map((title) => `Approve the mockup of ${title}.`));
  const wrong = blockers(session, 'ui').filter((why) => !drawings.has(why));
  if (wrong.length > 0) {
    return fails(session, fx, 'ui', wrong);
  }
  return {
    ...approve(session, 'ui', left.length > 0 ? `Approve ${plural(left.length, 'drawing')}` : 'Approve UI', () =>
      fx.approveDrawings?.(),
    ),
    text: 'Open one to change it. These drawings become the checks of the build.',
  };
}

const totalOf = (session) => list(session.draft?.tickets).length + keptMapTickets(session).length;

function creating(session) {
  const total = totalOf(session);
  const made = list(session.published?.created).length;
  return work(
    session.published?.parent ? `Creating ${made} of ${total}` : 'Creating the feature',
    'Each card turns solid when GitHub has it. You can leave this page: it goes on.',
    total > 0 ? made / total : 0,
  );
}

function ticketsGate(session, fx) {
  const total = totalOf(session);
  if (fx.publishing || session.publishing) {
    return creating(session);
  }
  if (session.published) {
    return go('gate-create', 'Create the missing tickets', () => fx.create?.(), {
      tone: 'red',
      lead: 'Some tickets are not on the board yet.',
      text: 'Only the missing ones are made.',
    });
  }
  if (thinking(session) || fx.cutting || rippling(session)) {
    return total === 0
      ? work('Cutting the tickets', 'The planner cuts the signed contract into tickets.')
      : work('Updating the tickets', 'The planner works on your change.');
  }
  if (total === 0) {
    return go('cut-tickets', 'Cut the tickets', () => fx.cut?.(), {
      tone: session.error ? 'red' : null,
      lead: session.error || 'The contract is signed.',
      text: session.error ? '' : 'The planner cuts it into tickets.',
      off: fx.saving,
    });
  }
  const lost = list(session.mockups).find((m) => m.checksMissing);
  if (lost) {
    return go('next', 'Open the drawing', () => fx.pick?.('ui', null, lost.screen), {
      tone: 'red',
      lead: 'The checks of a drawing were not written.',
      text: 'Write them again there: the build is judged by them.',
    });
  }
  if (list(session.mockups).some((m) => m.checking)) {
    return work('Writing the checks', 'The approved drawings become the checks of the build.');
  }
  const waits = createWaits(session);
  if (waits.length > 0) {
    return wait(`Create ${plural(total, 'ticket')}`, { lead: 'Create waits for', text: `${waits.join(', ')}.` });
  }
  return go('gate-create', `Create ${plural(total, 'ticket')}`, () => fx.create?.(), {
    tone: session.stale ? 'red' : null,
    lead: session.stale ? 'The tickets are out of date.' : `${plural(total, 'ticket')}, one pull request to main.`,
    text: 'This writes them on GitHub. No agent starts yet.',
  });
}

function buildGate(session, fx) {
  const { parent } = session.published;
  return fx.started?.(parent)
    ? go('open-execution', 'Open Execution', () => fx.openBuild?.(parent), {
        lead: `The build of #${parent} is started.`,
        text: 'Execution shows the same tickets, with the agents on them.',
      })
    : go('delegate', 'Start the build', () => fx.startBuild?.(parent), {
        lead: `On the board as #${parent}.`,
        text: 'Nothing runs until you start it.',
      });
}

const GATES = {
  interview: questions,
  spec: scope,
  story: (session, fx) => (staysSame(session) ? touchedGate(session, fx) : lensGate(session, fx, 'story')),
  ui: screensGate,
  code: (session, fx) => lensGate(session, fx, 'code'),
  tickets: ticketsGate,
  build: buildGate,
};

function nowGate(session, fx, now) {
  const uncut = now === 'tickets' && list(session.draft?.tickets).length === 0;
  const failed = Boolean(session.error) && !thinking(session) && !session.published;
  return failed && !uncut ? retry(session, fx) : GATES[now](session, fx);
}

const KEPT = {
  idea: 'Your words, as you typed them.',
  interview: 'Your answers are in the scope.',
};

function lookBack(session, fx, shown) {
  const all = stationsOf(session);
  const now = all.find((one) => one.state === 'now');
  const back = (act, more) => go('next', `Back to ${now.name}`, act, more);
  if (fx.history) {
    return back(() => fx.historyClose?.(), {
      lead: 'The history of the plan.',
      text: 'A restore makes a new revision.',
    });
  }
  const here = all.find((one) => one.id === shown);
  if (here.state === 'held') {
    return back(() => fx.pick?.(null), { tone: 'amber', lead: `${here.name} waits.`, text: here.why });
  }
  const after = afterOf(session, shown).map((one) => one.name);
  const change = session.published
    ? 'This is what was agreed.'
    : `You can change it here; that reopens ${names(after)}.`;
  return back(() => fx.pick?.(null), {
    lead: `${here.name} ${here.done}.`,
    text: KEPT[shown] ?? change,
  });
}

const TURNS = new Set(['estimate-impact', 'draw-undrawn', 'cut-tickets']);

const noted = (gate, note) =>
  TURNS.has(gate.item)
    ? { tone: 'red', lead: 'That did not work.', text: note, words: 'Try again' }
    : { tone: 'amber', lead: null, text: note };

export function gateFor(session, fx = {}, shown = nowOf(session)) {
  const now = nowOf(session);
  const gate = fx.history || shown !== now ? lookBack(session, fx, shown) : nowGate(session, fx, now);
  const said = fx.note ? noted(gate, fx.note) : {};
  const pressed = fx.pressing ? { kind: 'work', item: 'step-busy', act: null, share: null, ...fx.pressing } : {};
  return { ...gate, ...said, ...pressed };
}

export const stepWorks = (session, fx = {}) => {
  const now = nowOf(session);
  return now !== 'idea' && nowGate(session, fx, now).kind === 'work';
};

const acts = new WeakMap();

export function renewGate(old, next) {
  Object.assign(acts.get(old), acts.get(next));
}

export function gateBar(gate) {
  const box = { act: gate.act ?? null };
  const press = h(
    'button',
    {
      type: 'button',
      class: gate.kind === 'go' ? 'primary pf-go' : 'pf-go',
      'data-item': gate.item,
      'data-kind': gate.kind,
      disabled: gate.kind !== 'go' || gate.off ? true : null,
      style: `--share:${gate.share ?? 0}`,
    },
    h(
      'span',
      { class: 'pf-go-words' },
      gate.done ? glyph('check') : h('i', { class: gate.kind === 'work' ? 'spinner' : null, 'aria-hidden': 'true' }),
      h('span', {}, gate.words),
    ),
  );
  press.addEventListener('click', () => box.act?.());
  const el = h(
    'footer',
    { class: 'pf-step', 'data-tone': gate.tone ?? null, 'aria-label': 'What comes next' },
    h('p', { role: 'status' }, h('b', {}, gate.lead ?? ''), h('span', {}, gate.lead ? ` ${gate.text}` : gate.text)),
    press,
  );
  acts.set(el, box);
  return el;
}
