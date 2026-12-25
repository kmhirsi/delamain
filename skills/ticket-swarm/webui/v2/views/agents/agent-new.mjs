import { TIERS } from '../../../../runner/interface-ladder.mjs';
import { h } from '../../shell/dom.mjs';
import { reloadAgents } from './pipeline-editor.mjs';
import { ask } from '../inspector/ticket-actions.mjs';
import { failureOf } from '../../shell/failure.mjs';
import { commitOffer } from '../../shell/repo-acts.mjs';

const options = (values) => values.map((value) => h('option', { value }, value));

function controls() {
  return {
    name: h('input', { required: true, value: 'swarm-', spellcheck: 'false', autocomplete: 'off' }),
    kind: h('select', {}, ...options(['worker', 'reviewer'])),
    description: h('input', { required: true, placeholder: 'What does the agent do?' }),
    model: h('select', {}, ...options(TIERS)),
    prompt: h('textarea', { rows: 6, placeholder: 'What the agent must know and do' }),
  };
}

async function send(form) {
  const body = JSON.stringify(Object.fromEntries(Object.entries(form).map(([key, el]) => [key, el.value])));
  const headers = { 'content-type': 'application/json' };
  let answer;
  try {
    const response = await fetch('/agents/new', { method: 'POST', headers, body });
    answer = await response.json();
  } catch (error) {
    answer = { error: failureOf(error) };
  }
  if (answer.error) {
    open(form, answer);
    return;
  }
  void reloadAgents();
  ask(
    'Agent saved',
    [h('p', {}, `Delamain wrote ${answer.file}. It is not committed yet.`), commitOffer([answer.file])],
    {},
  );
}

function open(form, refused = {}) {
  const fields = Object.entries(form).map(([key, control]) => {
    control.setAttribute('aria-invalid', String(refused.field === key));
    const label = key.charAt(0).toUpperCase() + key.slice(1);
    return h('label', { class: 'field' }, h('span', {}, label), control);
  });
  const error = refused.error ? h('p', { class: 'agent-error', role: 'alert' }, refused.error) : null;
  ask('New agent', [...fields, error].filter(Boolean), { label: 'Write file', submit: () => void send(form) });
}

export function newAgentButton() {
  const button = h('button', { type: 'button', class: 'new-agent' }, 'New agent');
  button.addEventListener('click', () => open(controls()));
  return button;
}
