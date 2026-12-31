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

function named(box, { id = null, item, label }) {
  if (id) {
    box.input.id = id;
  }
  box.input.setAttribute('data-item', item);
  box.input.setAttribute('aria-label', label);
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
