import { h, icon } from './dom.mjs';
import { acceptedOn, actingOn, draftAct, forgetAccepted, onDrafts } from './drafts.mjs';
import { commitRow } from './talk.mjs';

const chip = (tone, text) => h('span', { class: 'chip', 'data-tone': tone }, text);

const namesOf = (draft) => (draft.files ?? []).map((file) => file.path).join(' and ');

const commit = (act, id, message) => void draftAct(act, id, { message });

const LEAVE_MS = 6000;

export function leaveAfterCommit(view, ms = LEAVE_MS) {
  let left = null;
  onDrafts(() => {
    const done = acceptedOn(view);
    if (done?.state === 'committed' && left !== done.id) {
      left = done.id;
      setTimeout(() => {
        if (acceptedOn(view)?.id === done.id) {
          forgetAccepted(view);
        }
      }, ms);
    }
  });
}

export function doneItems(draft, { after = '' } = {}) {
  const made = draft.state === 'committed' ? draft.commit : null;
  const shut = h('button', { type: 'button', class: 'kit-bare', title: 'Close', 'aria-label': 'Close' }, icon('close'));
  shut.addEventListener('click', () => forgetAccepted(draft.view));
  const written = `${namesOf(draft)} is written${draft.commit ? ', and not committed yet' : ''}.`;
  return [
    h(
      'div',
      { class: 'draft-done-top' },
      h(
        'p',
        { class: 'draft-done-title', role: 'status' },
        chip('green', made ? 'Committed' : 'Accepted'),
        h('b', {}, draft.title),
      ),
      shut,
    ),
    made
      ? h(
          'p',
          { class: 'draft-done-words', 'data-done': 'committed' },
          `${made.message} `,
          h('code', {}, made.sha ?? ''),
          made.branch ? ` on ${made.branch}` : '',
        )
      : h('p', { class: 'draft-done-words' }, [written, after].filter(Boolean).join(' ')),
    !made && draft.commit?.error ? h('pre', { class: 'talk-draft-error', role: 'alert' }, draft.commit.error) : null,
    !made && draft.commit ? commitRow(draft, commit, actingOn(draft.id)) : null,
  ].filter(Boolean);
}
