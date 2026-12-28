import { chatBox } from '../../shell/chat-box.mjs';

const nothing = () => {};

const QUIET = {
  view: () => 'plan',
  options: () => null,
  settings: () => ({}),
  thread: () => null,
  busy: () => false,
  sending: () => false,
  planUsage: () => null,
  stop: nothing,
  pick: nothing,
  newChat: nothing,
  showOutput: nothing,
  stopTask: nothing,
};

const HOLDS = 'It holds for the next turns of this plan, those of the designer too.';
const BEGINS = 'It holds for each turn of the new plan, those of the designer too.';

export const filesOf = ({ uploads, pastes, mentions } = {}) =>
  Object.fromEntries(Object.entries({ uploads, pastes, mentions }).filter(([, all]) => all?.length > 0));

export function plannerOptions(planner) {
  if (!planner) {
    return null;
  }
  const { provider: id, name, models, efforts } = planner;
  return { providers: [{ id, name, models, efforts, modes: [], ready: true, unset: true }] };
}

export const plannerSettings = (planner) => ({
  provider: planner?.provider,
  model: planner?.model,
  effort: planner?.effort ?? null,
});

export const plannerName = (planner) =>
  planner?.models?.find(({ id }) => id === planner.model)?.name ?? planner?.model ?? null;

export function pickAhead(planner, pick, draw) {
  let ahead = {};
  let waiting = 0;
  return {
    settings: () => ({ ...plannerSettings(planner()), ...ahead }),
    async pick({ model, effort }) {
      const change = Object.fromEntries(Object.entries({ model, effort }).filter(([, to]) => to !== undefined));
      ahead = { ...ahead, ...change };
      waiting += 1;
      await pick(change);
      waiting -= 1;
      if (waiting === 0) {
        ahead = {};
        draw();
      }
    },
  };
}

function named(box, { id = null, item, label }) {
  if (id) {
    box.input.id = id;
  }
  box.input.setAttribute('data-item', item);
  box.input.setAttribute('aria-label', label);
}

export function plannerBox({ planner, pick, fail }) {
  const to = { send: () => false, words: '', busy: false };
  const ahead = pickAhead(planner, pick, () => box.draw());
  const box = chatBox({
    ...QUIET,
    without: new Set(['sees', 'skills', 'usage']),
    about: HOLDS,
    options: () => plannerOptions(planner()),
    settings: ahead.settings,
    sending: () => to.busy,
    words: () => to.words,
    send: (message) => to.send(message),
    pick: (change) => void ahead.pick(change),
    fail,
  });
  box.el.setAttribute('data-planner', '');
  named(box, { id: 'plan-ask', item: 'ask', label: 'Message the planner' });
  return {
    box,
    aim({ send, words, label, busy }) {
      Object.assign(to, { send, words, busy: Boolean(busy) });
      box.input.setAttribute('aria-label', label);
      box.el.toggleAttribute('data-unset', !planner());
      box.draw();
      if (box.queued() && !to.busy) {
        void box.send();
      }
    },
  };
}

export function startPlanner(planner, chosen = {}) {
  if (!planner) {
    return null;
  }
  const next = { ...planner, ...chosen };
  const efforts = next.models.find(({ id }) => id === next.model)?.efforts ?? next.efforts;
  const fits = next.effort === null || efforts.includes(next.effort);
  return { ...next, effort: fits ? next.effort : (efforts.at(-1) ?? null) };
}

export function startBox({ planner, pick, send, fail }) {
  const box = chatBox({
    ...QUIET,
    without: new Set(['sees', 'skills', 'usage', 'hint']),
    about: BEGINS,
    sendName: 'Start planning',
    options: () => plannerOptions(planner()),
    settings: () => plannerSettings(planner()),
    words: () => 'A dark mode for the app, with a switch in Settings',
    send,
    pick: ({ model, effort }) => {
      pick(Object.fromEntries(Object.entries({ model, effort }).filter(([, to]) => to !== undefined)));
      box.draw();
    },
    fail,
  });
  box.el.setAttribute('data-start', '');
  box.el.querySelector('.talk-send').setAttribute('data-item', 'start');
  named(box, { id: 'plan-idea', item: 'idea', label: 'The idea' });
  return {
    box,
    draw() {
      box.el.toggleAttribute('data-unset', !planner());
      box.draw();
    },
  };
}

export function fieldBox({ item, label, words, send, fail }) {
  const box = chatBox({
    ...QUIET,
    without: new Set(['sees', 'skills', 'usage', 'set', 'hint', 'go']),
    words: () => words,
    blank: () => send({ text: '' }),
    send,
    fail,
  });
  box.el.setAttribute('data-bare', '');
  named(box, { item, label });
  box.draw();
  return box;
}

export function seatDock(host, next, box) {
  const old = host.querySelector(':scope > .pf-dock');
  const seat = next.querySelector(':scope > [data-seat]');
  if (!old?.contains(box)) {
    seat.replaceWith(box);
    host.replaceChildren(next);
    return;
  }
  for (const kid of Array.from(old.children).filter((one) => one !== box)) {
    kid.remove();
  }
  for (const { name, value } of next.attributes) {
    old.setAttribute(name, value);
  }
  const kids = [...next.children];
  const at = kids.indexOf(seat);
  box.before(...kids.slice(0, at));
  box.after(...kids.slice(at + 1));
}
