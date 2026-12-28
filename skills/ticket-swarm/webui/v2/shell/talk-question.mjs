import { btn } from './code-block.mjs';
import { h, icon } from './dom.mjs';
import { questionTitle } from './pet-model.mjs';

const given = new Map();

const isPlain = (questions) => questions.length === 1 && !questions[0].several && questions[0].options.length > 0;

function stateOf(item) {
  if (!given.has(item.id)) {
    given.set(item.id, { open: false, rows: item.questions.map(() => ({ picks: new Set(), words: '' })) });
  }
  return given.get(item.id);
}

export function answersOf(questions, rows) {
  const answers = questions.map((question, at) => {
    const { picks, words } = rows[at];
    const picked = question.options.map((one) => one.value).filter((value) => picks.has(value));
    return [...picked, words.trim()].filter(Boolean).join(', ');
  });
  return answers.every(Boolean) ? answers : null;
}

const best = (option) => (option.best ? h('span', { class: 'talk-best' }, 'Recommended') : null);

const optionText = (option) => [
  h('span', { class: 'talk-option-name' }, option.label, best(option)),
  option.note ? h('span', { class: 'talk-option-note' }, option.note) : null,
];

function wordsField(row, { label, disabled, onInput, onEnter }) {
  const field = h('input', {
    type: 'text',
    class: 'talk-option-words',
    maxlength: 4000,
    value: row.words,
    placeholder: label,
    'aria-label': label,
    disabled,
  });
  field.addEventListener('input', () => {
    row.words = field.value;
    onInput();
  });
  field.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      onEnter();
    }
  });
  return field;
}

function plainBody(item, state, { send, sent, keys }) {
  const [question] = item.questions;
  const [row] = state.rows;
  const choose = (option) => () => {
    row.picks = new Set([option.value]);
    row.words = '';
    send([option.value]);
  };
  const options = question.options.map((option, at) =>
    btn(
      option.label,
      [
        sent && row.picks.has(option.value) ? h('span', { class: 'spinner' }) : null,
        ...optionText(option),
        keys && !sent && at < 9 ? h('kbd', {}, String(at + 1)) : null,
      ],
      choose(option),
      {
        cls: 'talk-option',
        title: option.note || option.label,
        props: { disabled: sent, 'data-best': option.best ? '' : null, 'data-option': at + 1 },
      },
    ),
  );
  const sendWords = () => {
    if (row.words.trim()) {
      row.picks = new Set();
      send([row.words.trim()]);
    }
  };
  const field = wordsField(row, { label: 'Your answer', disabled: sent, onInput: () => {}, onEnter: sendWords });
  const write = h(
    'div',
    { class: 'talk-option-write', hidden: !state.open },
    field,
    btn('Send the answer', 'Send', sendWords, { cls: 'primary', props: { disabled: sent, 'data-answer': 'words' } }),
  );
  const opener = btn(
    'Answer in words',
    'Answer in words',
    () => {
      state.open = true;
      write.hidden = false;
      opener.hidden = true;
      field.focus();
    },
    { cls: 'ghost', props: { hidden: state.open, disabled: sent } },
  );
  return [h('div', { class: 'talk-options' }, ...options), write, h('div', { class: 'talk-ask-row' }, opener)];
}

function formBody(item, state, { send, sent }) {
  const done = () => answersOf(item.questions, state.rows);
  const submit = () => {
    const answers = done();
    if (answers) {
      send(answers);
    }
  };
  const button = btn('Send the answers', [sent ? h('span', { class: 'spinner' }) : null, 'Send'], submit, {
    cls: 'primary',
    props: { 'data-answer': 'answered', disabled: sent || !done() },
  });
  const check = () => {
    button.disabled = sent || !done();
  };
  const groups = item.questions.map((question, at) => {
    const row = state.rows[at];
    const boxes = question.options.map((option) => {
      const box = h('input', {
        type: question.several ? 'checkbox' : 'radio',
        name: `${item.id}-${at}`,
        checked: row.picks.has(option.value),
        disabled: sent,
      });
      box.addEventListener('change', () => {
        if (!question.several) {
          row.picks.clear();
        }
        if (box.checked) {
          row.picks.add(option.value);
        } else {
          row.picks.delete(option.value);
        }
        check();
      });
      return h('label', { class: 'talk-option-row' }, box, h('span', {}, ...optionText(option)));
    });
    return h(
      'fieldset',
      { class: 'talk-question' },
      h('legend', {}, question.text),
      ...boxes,
      wordsField(row, {
        label: boxes.length > 0 ? 'Or in words' : 'Your answer',
        disabled: sent,
        onInput: check,
        onEnter: submit,
      }),
    );
  });
  return [...groups, h('div', { class: 'talk-ask-row' }, button)];
}

export function answeredQuestion(item) {
  const told = item.state === 'answered';
  const lines = item.questions.map((question, at) =>
    told ? `${question.head || question.text}: ${item.answers?.[at] ?? ''}` : question.text,
  );
  return h(
    'p',
    { class: 'talk-answered', 'data-state': told ? 'yes' : 'no' },
    icon(told ? 'pass' : 'died'),
    h('span', {}, told ? lines.join(' · ') : `Not answered: ${lines.join(' · ')}`),
  );
}

export function questionCard(item, onReply, { sent = false, keys = false } = {}) {
  if (item.state !== 'open') {
    given.delete(item.id);
    return answeredQuestion(item);
  }
  const state = stateOf(item);
  const plain = isPlain(item.questions);
  const send = (answers) => onReply?.(item.id, 'answered', answers);
  const [first] = item.questions;
  return h(
    'div',
    { class: 'talk-ask talk-asks', role: 'group', 'aria-label': 'The agent asks you a question' },
    h(
      'header',
      {},
      h('span', { class: 'ck-ico', 'data-tone': 'amber' }, icon('question')),
      h('strong', {}, 'Asks you'),
      h('span', {}, item.questions.length === 1 ? first.head : questionTitle(item.questions)),
    ),
    plain ? h('p', { class: 'talk-question-text' }, first.text) : null,
    ...(plain ? plainBody : formBody)(item, state, { send, sent, keys }),
  );
}

export const keyedAnswer = (item, key) =>
  isPlain(item.questions) && /^[1-9]$/u.test(key) ? (item.questions[0].options[Number(key) - 1]?.value ?? null) : null;
