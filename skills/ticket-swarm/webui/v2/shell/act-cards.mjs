import { btn } from './code-block.mjs';
import { h, icon } from './dom.mjs';

const ICONS = {
  open_view: 'target',
  open_terminal: 'terminal',
  choose_app: 'play',
  run_app: 'play',
  create_branch: 'branch',
  switch_branch: 'swap',
  commit: 'commit',
  stash: 'stash',
  pull: 'down',
  pause_run: 'pause',
  resume_run: 'play',
  push: 'up',
  merge_branch: 'merge',
  delete_branch: 'trash',
};
const PAGE_WORDS = {
  open_view: ['Open a view', 'Open it'],
  open_terminal: ['Open the terminal', 'Open it'],
  choose_app: ['Open the list of Run app', 'Open it'],
};
const NOTHING = { failed: 'Not done', refused: 'Not done, as you chose' };

const line = (state, mark, words, more = null) =>
  h('p', { class: 'talk-answered talk-draft-line', 'data-state': state }, icon(mark), h('span', {}, words), more);

const warning = (...words) => h('p', { class: 'act-why' }, icon('need'), h('span', {}, ...words));

function whyOf(item, tail) {
  if (!item.asked) {
    const read = item.from ? ` Delamain offered it after it read ${item.from}.` : ' Delamain offers it by itself.';
    return warning(h('b', {}, 'You did not ask for this.'), `${read} ${tail}`.trimEnd());
  }
  if (!item.named) {
    return warning(h('b', {}, 'Your last messages do not name this.'), ` ${tail}`.trimEnd());
  }
  return item.level === 'risk' ? warning(tail) : null;
}

const undoButton = (item, onAct) =>
  item.undo ? btn('Undo', 'Undo', () => onAct?.('undo', item), { cls: 'ghost' }) : null;

const DONE = { green: ['yes', 'pass'], red: ['gone', 'need'] };

function settledAct(item, onAct) {
  const { state, say } = item;
  if (state === 'done') {
    return line(...(DONE[item.tone] ?? DONE.green), say, undoButton(item, onAct));
  }
  return state === 'undone'
    ? line('yes', 'undo', say)
    : line('gone', 'skip', [NOTHING[state], say].filter(Boolean).join(': '));
}

export function actCard(item, onAct) {
  const { state, act, facts = {} } = item;
  if (state === 'building') {
    return null;
  }
  if (state !== 'open' && state !== 'running') {
    return settledAct(item, onAct);
  }
  const [title, press] = PAGE_WORDS[act.action] ?? [facts.title, facts.button];
  const red = !item.asked || (item.level === 'risk' && !item.named);
  const why = whyOf(item, facts.tail ?? '');
  const busy = state === 'running';
  return h(
    'div',
    {
      class: 'talk-ask talk-draft',
      role: 'group',
      'aria-label': title,
      'data-risk': red ? '' : null,
      'aria-busy': busy ? 'true' : null,
    },
    h(
      'header',
      {},
      h('span', { class: 'ck-ico', 'data-tone': red ? 'red' : 'blue' }, icon(ICONS[act.action])),
      h('strong', {}, title),
    ),
    facts.subject || facts.detail
      ? h('p', { class: 'act-what' }, facts.subject ? h('code', {}, facts.subject) : null, h('small', {}, facts.detail))
      : null,
    item.moved ? h('p', { class: 'ck-meta', 'data-tone': 'need' }, 'The repo changed. Look again.') : null,
    why,
    h(
      'div',
      { class: 'talk-ask-row' },
      btn(press, busy ? [h('span', { class: 'spinner' }), press] : press, () => onAct?.('yes', item), {
        cls: red ? '' : 'primary',
        props: { disabled: busy },
      }),
      btn('No', 'No', () => onAct?.('no', item), { cls: 'ghost', props: { disabled: busy } }),
      why || !facts.tail ? null : h('span', { class: 'ck-meta' }, facts.tail),
    ),
  );
}

const baseOf = (file) => file.split('/').at(-1);
const chip = (words, title = null) => h('span', { class: 'chip', title }, words);

export function featureCard(item, onFeature) {
  const { feature, state } = item;
  const { title, summary, files, findings } = feature;
  if (state === 'done') {
    return line('yes', 'pass', ['Planning started: ', h('b', {}, title)]);
  }
  if (state !== 'open') {
    return line('no', 'skip', ['Not planned: ', h('b', {}, title)]);
  }
  const act = (choice) => () => onFeature?.(choice, item);
  return h(
    'div',
    { class: 'talk-ask talk-draft', role: 'group', 'aria-label': 'Plan this as a feature' },
    h(
      'header',
      {},
      h('span', { class: 'ck-ico', 'data-tone': 'blue' }, icon('branch')),
      h('strong', {}, 'Plan this as a feature'),
    ),
    h('div', { class: 'act-feature' }, h('b', {}, title), h('p', {}, summary)),
    h(
      'p',
      { class: 'act-what' },
      chip('This chat'),
      ...files.map((file) => chip(baseOf(file), file)),
      findings.length > 0
        ? chip(`${findings.length} finding${findings.length === 1 ? '' : 's'}`, findings.join('\n'))
        : null,
      h('small', {}, files.length + findings.length > 0 ? 'go along' : 'goes along'),
    ),
    h(
      'div',
      { class: 'talk-ask-row' },
      btn('Start planning', 'Start planning', act('start'), { cls: 'primary' }),
      btn('Edit', 'Edit', act('edit'), { cls: '' }),
      btn('Not now', 'Not now', act('no'), { cls: 'ghost' }),
    ),
  );
}
