import { agentButton } from './agent-button.mjs';
import { h } from './dom.mjs';

function actOf(alert, draft) {
  return alert.prompt
    ? agentButton('Let Delamain merge them', alert.prompt, draft, { primary: true })
    : h('a', { class: 'button', href: '#health' }, 'Open Health');
}

export function drawPrivate({ chip, strip }, model, { draft } = {}) {
  const found = model?.webui?.private ?? null;
  chip.hidden = !found;
  chip.title = found
    ? `Only you use Delamain here: tickets and your files are in ${found.ticketRepo}. ${found.sharedRepo} gets only what you approve.`
    : '';
  const alert = found?.alert ?? null;
  strip.hidden = !alert;
  const seen = JSON.stringify(alert);
  if (strip.dataset.seen === seen) {
    return;
  }
  strip.dataset.seen = seen;
  strip.dataset.tone = alert?.tone ?? '';
  strip.replaceChildren(
    ...(alert
      ? [
          h('div', { class: 'setup-note-text' }, h('b', {}, alert.text), h('p', {}, alert.detail)),
          h('div', { class: 'setup-note-acts' }, actOf(alert, draft)),
        ]
      : []),
  );
}
