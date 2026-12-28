import { setupButton } from '../../shell/agent-button.mjs';
import { h } from '../../shell/dom.mjs';
import { copiesChoice } from '../health/copies-choice.mjs';
import { lintList } from '../health/lint-rules.mjs';
import { acts, button, facts, heading, lead, mark, plural } from './start-parts.mjs';

const again = (data) => data.repair?.active === true;

const wrongOf = ({ data }, id) => data.repair.wrong.find((check) => check.id === id) ?? null;

const partRow = ({ id, ok, name, words }) => {
  const state = ok ? 'ok' : 'soft';
  return h(
    'li',
    { 'data-state': state, 'data-part': id },
    mark(state),
    h('b', {}, name),
    h('span', { class: 'su-detail' }, words),
  );
};

export function repairWelcome({ data, busy, start, later, prompt, draft }) {
  const { left, parts } = data.repair;
  const rows = h('ul', { class: 'card su-rows su-parts-now' }, ...parts.map(partRow));
  if (left === 0) {
    return [
      heading('The setup is in order'),
      lead('Every part of it is right, so there is nothing to go through again.'),
      rows,
      acts(button('Go to Home', later, { primary: true, act: 'home' })),
    ];
  }
  return [
    heading(`${plural(left, 'part')} of the setup ${left === 1 ? 'needs' : 'need'} a repair`),
    lead(
      'Delamain is set up here already. Go through it again: what is right stays as it is, and only what is wrong is a step.',
    ),
    rows,
    acts(
      button('Fix it step by step', start, { primary: true, busy, act: 'repair' }),
      prompt ? setupButton('Let a chat do all of it', prompt, draft) : null,
      button('Not now', later, { quiet: true, act: 'later' }),
    ),
  ];
}

export const healthRepair = (context) => {
  const { step, send, busy, nav } = context;
  const { copies, parts } = step.data ?? {};
  const fix = (kind) => () => send({ act: 'run', step: 'health', input: { fix: kind } });
  if (copies) {
    return copiesChoice(copies, {
      out: button('Take them out', fix('copies'), { primary: true, busy, act: 'copies-out' }),
      keep: setupButton('Leave them out of the gates', copies.keep, nav.draft),
    });
  }
  return parts
    ? acts(
        button('Put them in place', fix('parts'), { primary: true, busy, act: 'parts' }),
        h('span', { class: 'su-small' }, 'It keeps the agents you changed'),
      )
    : null;
};

const MAP_ANEW = {
  title: 'The map is in an old form',
  words: (files) =>
    `docs/MAP.md names the parts, but none of the ${plural(files, 'source file')} is on it, so Architecture cannot draw it. Agents draw it again and keep the parts and the words you have.`,
  act: 'Draw the map',
};

export function mapRepair({ data, step }) {
  if (!again(data) || step.state !== 'next' || !step.why) {
    return null;
  }
  const { files } = data;
  if (!step.anew) {
    return {
      title: 'The map needs a small repair',
      words: `${step.why}. Agents place what is missing and leave every other line as it is.`,
      act: 'Repair the map',
      small: true,
    };
  }
  return step.why.includes('old form')
    ? { title: MAP_ANEW.title, words: MAP_ANEW.words(files), act: MAP_ANEW.act }
    : null;
}

export function storiesRepair({ data, step }) {
  if (!again(data) || step.state !== 'next' || !step.why || step.anew) {
    return null;
  }
  return {
    title: 'Some steps of the stories do not join up',
    words: `${step.why}. Agents read the code between those steps. They name the right file, or write down how the two parts talk. Every other story stays as it is.`,
    act: 'Repair the stories',
    small: true,
  };
}

export const smallFacts = (file) => facts('Only what is wrong is sent', `Changes ${file}, after you say yes`);

const listButton = (words, key, { click }) => button(words, click, { act: key });

export function rulesRepair(context) {
  const { step, send, busy, nav } = context;
  const { kept } = step.data;
  const strict = wrongOf(context, 'lint-strict');
  const open = (strict?.rules ?? []).filter((one) => one.state === 'open').length;
  const lint = async (body) => {
    const sent = await nav.post('/health-lint', body);
    await context.refresh();
    return sent;
  };
  return [
    heading(open > 0 ? 'Why are these lint rules off?' : 'What must pass before a change lands?'),
    lead(
      `${plural(kept, 'command')} ${kept === 1 ? 'guards' : 'guard'} each change here, and ${kept === 1 ? 'it stays' : 'they stay'} as ${kept === 1 ? 'it is' : 'they are'}. `,
      open > 0
        ? 'A lint rule that is off is fine when there is a reason. Write it once, and nobody has to ask again, or turn the rule on.'
        : null,
    ),
    lintList(strict?.rules, { button: listButton, locked: false, send: async (_, body) => lint(body), open: true }),
    strict?.lax
      ? h(
          'div',
          { class: 'banner su-lax', 'data-tone': 'amber', role: 'note' },
          h('p', {}, `The lint gate lets warnings pass: ${strict.lax.join('; ')}.`),
          setupButton('Let a chat add it', laxPrompt(strict.lax), nav.draft),
        )
      : null,
    acts(
      button(
        strict ? 'Leave the rest for later' : 'Go on',
        () => send({ act: strict ? 'skip' : 'accept', step: 'rules' }),
        {
          primary: !strict,
          busy,
          act: 'rules-on',
        },
      ),
    ),
  ];
}

const laxPrompt = (lax) =>
  [
    'The lint gate of this repo lets warnings pass. Make it stop on a warning:',
    ...lax.map((one) => `- ${one}`),
    'Then run the gate once. If the code has warnings today, say how many and ask me before you change code. Do not weaken a rule.',
  ].join('\n');

export function boardRepair(context) {
  const { step, send, busy } = context;
  return [
    heading('The board needs a repair'),
    lead(`${step.why}. Delamain adds what is missing on GitHub. Tickets, columns and choices you have stay.`),
    acts(
      button('Repair the board', () => send({ act: 'run', step: 'board', input: { kind: 'repair' } }), {
        primary: true,
        busy,
        act: 'board',
      }),
      button('Skip for now', () => send({ act: 'skip', step: 'board' }), { quiet: true, act: 'skip' }),
    ),
  ];
}

export const boardIsThere = ({ data }) => again(data) && data.boardNumber !== null;

export function restRow({ model, nav }) {
  const { left = 0, setup } = model?.health ?? {};
  return left > 0 && setup
    ? h(
        'section',
        { class: 'card su-save' },
        h(
          'p',
          {},
          h('b', {}, `Health still lists ${plural(left, 'thing')}. `),
          'A chat can do them with you: what you skipped, and what needs new code, such as gates and tests.',
        ),
        setupButton('Let a chat do the rest', setup, nav.draft),
      )
    : null;
}
