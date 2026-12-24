import { EFFORTS, TIERS } from '../../../../runner/interface-ladder.mjs';
import { h } from '../../shell/dom.mjs';
import { tierName } from '../../shell/marks.mjs';

const ROLES = ['coder', 'tester', 'merger'];
const DEFAULT_MODELS = TIERS.map((tier) => ({
  tier,
  model: tier,
  label: tierName(tier),
}));

export const providerModels = (model) =>
  [model?.run?.provider?.models, model?.provider?.models].find((m) => Array.isArray(m) && m.length > 0) ??
  DEFAULT_MODELS;

export const presetTier = (models) => models.find((m) => m.preset)?.tier ?? 'tier3';

export function ask(title, body, { label = null, submit, disabled = false, also = null }) {
  const cancel = h('button', { type: 'button' }, label ? 'Cancel' : 'Close');
  const main = label ? h('button', { type: 'submit', class: 'primary', disabled }, label) : null;
  const other = also ? h('button', { type: 'button' }, also.label) : null;
  const form = h('form', {}, h('h2', {}, title), ...body, h('div', { class: 'buttons' }, cancel, other, main));
  const dialog = h('dialog', { class: 'dialog ask' }, form);
  cancel.addEventListener('click', () => dialog.close());
  other?.addEventListener('click', () => {
    dialog.close();
    also.submit();
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    dialog.close();
    submit();
  });
  dialog.addEventListener('keydown', (event) => event.stopPropagation());
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}

const field = (label, control) => h('label', { class: 'field' }, h('span', {}, label), control);

function choose(label, values, first = null) {
  const options = values.map((v) =>
    typeof v === 'string' ? h('option', { value: v }, v) : h('option', { value: v.value }, v.label),
  );
  return h('select', { 'aria-label': label }, first ? h('option', { value: '' }, first) : null, ...options);
}

export function debugDialog(n, act, models) {
  const role = choose('Role', ROLES);
  const model = choose(
    'Model',
    models.map(({ tier, label }) => ({ value: tier, label })),
    "ladder: the ticket's own",
  );
  const effort = choose('Effort', EFFORTS, "ladder: the ticket's own");
  const prompt = h('textarea', { required: true, maxlength: 8000, rows: 5, placeholder: 'What must the agent do?' });
  const fields = h('div', { class: 'fields' }, field('Role', role), field('Model', model), field('Effort', effort));
  const note = 'It works in the ticket worktree and costs money. It does not squash or close the ticket.';
  const submit = () => {
    const args = { n, role: role.value, model: model.value, effort: effort.value, prompt: prompt.value };
    const confirm = () =>
      ask(`Run one ${args.role} agent on #${n}?`, [h('p', {}, note)], {
        label: 'Run agent',
        submit: () => act('debug', args),
      });
    setTimeout(confirm, 0);
  };
  ask(`Debug #${n}`, [fields, field('Prompt', prompt)], { label: 'Next', submit });
}

export function jobsDialog(ticket, cpus, act) {
  const counts = Array.from({ length: Math.max(1, cpus) }, (_, i) => String(i + 1));
  const pick = choose('Test files at once', counts, 'The same as the run');
  pick.value = String(ticket.testJobs ?? '');
  ask('Test files at once', [field(`For #${ticket.n}`, pick)], {
    label: 'Set',
    submit: () => act('testJobs', { n: ticket.n, jobs: Number(pick.value) || 'default' }),
  });
}
