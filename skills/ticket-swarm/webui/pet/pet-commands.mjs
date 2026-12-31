import { FULL, SIZE_MIN } from './chat-size.mjs';

const own = { from: 'built in' };
const claude = { ...own, only: 'claude' };

export const COMMANDS = [
  {
    name: 'compact',
    about: 'Make the chat shorter, to free room in the context.',
    hint: 'What it should keep',
    ...own,
  },
  {
    name: 'autocompact',
    about: 'Set the size at which this chat is made shorter by itself.',
    hint: 'A size from 100k, like 120k, or auto',
    ...own,
  },
  { name: 'context', about: 'See what fills the context of this chat.', hint: 'Press Enter', ...claude },
  { name: 'usage', about: 'See how much of your plan is used.', hint: 'Press Enter', ...claude },
  { name: 'clear', about: 'Let the agent forget this chat, and go on fresh.', hint: 'Press Enter', ...claude },
  { name: 'model', about: 'Change the model of this chat.', hint: 'haiku, sonnet or opus', ...claude },
  { name: 'effort', about: 'Change how long it thinks in this chat.', hint: 'low, medium, high or max', ...claude },
  { name: 'goal', about: 'Give it a goal to work toward until it is met.', hint: 'When the goal is met', ...claude },
];

const NAMES = new Set(COMMANDS.map(({ name }) => name));

export const isCommand = (name) => NAMES.has(name);

export function typedCommand({ skill = null, text = '' }) {
  const found = skill ? null : /^\/(?<name>[a-z]+)(?:\s+(?<rest>[\s\S]*))?$/u.exec(text.trim())?.groups;
  return found && isCommand(found.name) ? { skill: found.name, text: (found.rest ?? '').trim() } : { skill, text };
}

function windowOf(word) {
  const { n, k } = /^(?<n>\d+)(?<k>k?)$/u.exec(word)?.groups ?? {};
  const size = n ? Number(n) * (k ? 1000 : 1) : 0;
  return size >= SIZE_MIN ? size : null;
}

const SETS = {
  autocompact(word, { settings }) {
    if (!word) {
      const now = Number.isInteger(settings.window)
        ? `at ${settings.window / 1000}k tokens`
        : 'when your Claude settings say, or when the context is almost full';
      return { say: `This chat is made shorter ${now}. Write a size to change it, like /autocompact 120k.` };
    }
    if (word === FULL) {
      return {
        change: { window: FULL },
        say: 'This chat is made shorter when your Claude settings say, or when the context is almost full.',
      };
    }
    const window = windowOf(word);
    return window
      ? {
          change: { window },
          say: `This chat is now made shorter at ${window / 1000}k tokens. Your other chats keep theirs.`,
        }
      : { say: `Write a size from ${SIZE_MIN / 1000}k, like /autocompact 120k, or /autocompact auto.` };
  },
  model(word, { settings, models }) {
    const found = models.find(({ id }) => id === word);
    return found
      ? { change: { model: found.id }, say: found.id === settings.model ? `It already runs on ${found.name}.` : '' }
      : { say: `Write one of: ${models.map(({ id }) => `/model ${id}`).join(', ')}.` };
  },
  effort(word, { efforts }) {
    return efforts.includes(word)
      ? { change: { effort: word }, say: `The effort of this chat is now ${word}.` }
      : { say: `Write one of: ${efforts.map((id) => `/effort ${id}`).join(', ')}.` };
  },
};

export function settingOf(skill, text, { settings, provider }) {
  if (!Object.hasOwn(SETS, skill)) {
    return null;
  }
  return SETS[skill](text.trim().toLowerCase(), {
    settings,
    models: provider.models,
    efforts: provider.models.find(({ id }) => id === settings.model)?.efforts ?? provider.efforts,
  });
}
