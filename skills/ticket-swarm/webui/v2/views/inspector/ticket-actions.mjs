// The actions of a ticket in the inspector. Each one sends a `POST /action` request.
import { EFFORTS, TIERS, STOPPED } from '../../../../runner/interface-ladder.mjs';
import { h } from '../../shell/dom.mjs';
import { tierName } from '../../shell/marks.mjs';

const ROLES = ['coder', 'tester', 'merger'];
const DEFAULT_MODELS = TIERS.map((tier) => ({
  tier,
  model: tier,
  label: tierName(tier),
}));

/**
 * Model choices `{ tier, model, label }` of the selected run (`model.run.provider`), else of `model.provider`,
 * defaulting to Claude tiers.
 */
export const providerModels = (model) =>
  [model?.run?.provider?.models, model?.provider?.models].find((m) => Array.isArray(m) && m.length > 0) ??
  DEFAULT_MODELS;

/** The tier that an orchestrator start picks by itself: the configured one, else Tier 3. */
export const presetTier = (models) => models.find((m) => m.preset)?.tier ?? 'tier3';

function button(text, { disabled = false, title = null, click } = {}) {
  const el = h('button', { type: 'button', 'data-act': text, disabled, title }, text);
  if (click) {
    el.addEventListener('click', click);
  }
  return el;
}

/** Retry, and in its menu the retry on a model. */
function retryControl(ticket, act, models) {
  if (!STOPPED.has(ticket.phase)) {
    return button('Retry', { disabled: true, title: 'Only a stopped ticket can retry' });
  }
  const { n } = ticket;
  const menu = h('details', { class: 'menu', 'data-align': 'start' }, h('summary', { 'data-act': 'Retry' }, 'Retry'));
  // The menu closes first: the inspector does not redraw while a menu is open.
  const item = (text, args) => {
    const click = () => {
      menu.open = false;
      act('retry', args);
    };
    return button(text, { click });
  };
  const onModel = models.map(({ tier, label }) => item(`Retry on ${label}`, { n, model: tier }));
  menu.append(h('div', {}, item('Retry now', { n }), ...onModel));
  return menu;
}

/** "Test files at once": Default (the run-wide value), then 1 … CPUs; the summary shows the current value. */
function testJobsControl(ticket, cpus, act) {
  const current = ticket.testJobs ?? null;
  const label = `Test files at once: ${current ?? 'Default'}`;
  const menu = h(
    'details',
    { class: 'menu', 'data-align': 'start' },
    h('summary', { 'data-act': 'Test files at once' }, label),
  );
  const item = (text, value) =>
    button(text, {
      click: () => {
        menu.open = false;
        act('testJobs', { n: ticket.n, jobs: value });
      },
    });
  const counts = Array.from({ length: Math.max(1, cpus) }, (_, i) => item(String(i + 1), i + 1));
  menu.append(h('div', {}, item('Default (run-wide value)', 'default'), ...counts));
  return menu;
}

/**
 * A modal form; `submit` runs when the owner presses its main button, which `disabled` turns off. With no
 * `label` it has no main button. `also` ({ label, submit }) is a second choice beside the main one.
 */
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
  // `Esc` closes the dialog only, not the inspector below it.
  dialog.addEventListener('keydown', (event) => event.stopPropagation());
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}

const field = (label, control) => h('label', { class: 'field' }, h('span', {}, label), control);

/** A list `label`led, of values (strings or `{ value, label }`); with `first`, an empty value of that name comes first. */
function choose(label, values, first = null) {
  const options = values.map((v) =>
    typeof v === 'string' ? h('option', { value: v }, v) : h('option', { value: v.value }, v.label),
  );
  return h('select', { 'aria-label': label }, first ? h('option', { value: '' }, first) : null, ...options);
}

function debugDialog(n, act, models) {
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
    // The confirm opens after the first dialog has closed.
    const confirm = () =>
      ask(`Run one ${args.role} agent on #${n}?`, [h('p', {}, note)], {
        label: 'Run agent',
        submit: () => act('debug', args),
      });
    setTimeout(confirm, 0);
  };
  ask(`Debug #${n}`, [fields, field('Prompt', prompt)], { label: 'Next', submit });
}

function debugControl(ticket, run, act, models) {
  const busy = run?.live && ['running', 'resume'].includes(ticket.phase);
  const ended = ['done', 'closed'].includes(ticket.phase);
  const disabled = !ticket.run || busy || ended;
  return button('Debug…', { disabled, click: () => debugDialog(ticket.n, act, models) });
}

/** Ask for a split: the optimizer reads a stopped ticket and proposes sub-tickets. */
function splitControl(ticket, act) {
  if (!STOPPED.has(ticket.phase) || !ticket.run) {
    return button('Ask for a split', { disabled: true, title: 'Only a stopped ticket can be split' });
  }
  return button('Ask for a split', { click: () => act('split', { n: ticket.n }) });
}

/** Hold answers the open decision of the ticket that offers it: it leaves the inbox and runs nothing. */
function holdControl(ticket, decisions, act) {
  const mine = (decisions ?? []).find(
    (d) => d.key === ticket.run && d.ticket === ticket.n && d.options.some((o) => o.label === 'Hold'),
  );
  const click = () => act('answer', { id: mine.id, label: 'Hold' });
  return button('Hold', { disabled: !mine, title: mine ? null : 'No stop of this ticket offers Hold', click });
}

/** The action buttons of `ticket`; `post` sends a request of the shell. */
export function ticketActions(ticket, { model, post }) {
  const run = model.runs?.find((r) => r.key === ticket.run);
  // The ticket's run need not be the selected one.
  const models = providerModels(run?.provider ? { provider: run.provider } : model);
  const act = (action, args) => post('/action', { key: ticket.run, action, args });
  return h(
    'div',
    { class: 'insp-actions' },
    retryControl(ticket, act, models),
    debugControl(ticket, run, act, models),
    splitControl(ticket, act),
    holdControl(ticket, model.decisions, act),
    testJobsControl(ticket, run?.tests?.cpus ?? model.run?.tests?.cpus ?? 1, act),
  );
}
