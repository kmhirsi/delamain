import { h } from '../../shell/dom.mjs';
import { ask } from '../inspector/ticket-actions.mjs';
import { openDelegate } from '../feature/delegate.mjs';

const TEXT_MAX = 8000;

function textDialog(title, { words, holder, label, submit, required = true }) {
  const box = h('textarea', { rows: 5, maxlength: TEXT_MAX, required, placeholder: holder });
  ask(title, [h('p', {}, words), box], { label, submit: () => submit(box.value.trim()) });
}

const keyOf = ({ feature }) => `p${feature.n}`;

const diedKey = ({ feature, model: now }) =>
  now.runs?.find((r) => r.died && !r.old && feature.tickets.some((t) => t.run === r.key))?.key ?? `p${feature.n}`;

async function told(answer, sent) {
  if (await answer) {
    sent?.();
  }
}

export function actsOf({ post, model }) {
  const action = (key, name, args = {}) => post('/action', { key, action: name, args });
  return {
    start: ({ feature }) => openDelegate(feature.n, { model }),
    restart: (context) => action(diedKey(context), 'restart'),
    land: (context) => action(keyOf(context), 'land'),
    catchup: (context) => action(keyOf(context), 'catchup'),
    pause: (context) => action(keyOf(context), 'pause', { now: true }),
    drain: (context) => action(keyOf(context), 'drain'),
    resume: (context) => action(keyOf(context), 'resume', { all: Boolean(context.run?.pause?.all) }),
    merge: (context) => {
      const { pr, title } = context.feature;
      ask(`Merge “${title}”?`, [h('p', {}, `Pull request #${pr.n} merges into its base branch.`)], {
        label: 'Merge',
        submit: () => action(keyOf(context), 'land', { merge: true }),
      });
    },
    'send-back': ({ feature }) =>
      textDialog('Send it back', {
        words: 'Say what is wrong. The orchestrator opens tickets for it, and lands the feature again.',
        holder: 'What must change?',
        label: 'Send back',
        submit: (text) => post('/orch', { action: 'send-back', parent: feature.n, text }),
      }),
    approve: ({ feature }, ticket, sent) =>
      textDialog(`Approve “${ticket.title}”?`, {
        words: 'The ticket is done, and the tickets behind it can start.',
        holder: 'A note for the ticket, if you want one',
        label: 'Approve',
        required: false,
        submit: (note) => told(action(`p${feature.n}`, 'human', { n: ticket.n, answer: 'approve', note }), sent),
      }),
    'human-back': ({ feature }, ticket, sent) =>
      textDialog('Send it back', {
        words: 'Say what is wrong. A new ticket builds it, and this one comes back to you after.',
        holder: 'What must change?',
        label: 'Send back',
        submit: (note) => told(action(`p${feature.n}`, 'human', { n: ticket.n, answer: 'back', note }), sent),
      }),
    show: ({ feature }, milestone) => post('/demo', { parent: feature.n, at: milestone }),
  };
}
