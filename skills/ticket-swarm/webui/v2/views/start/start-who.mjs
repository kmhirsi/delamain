import { h, icon, labelled } from '../../shell/dom.mjs';
import { failureOf } from '../../shell/failure.mjs';
import { acts, button, heading, lead } from './start-parts.mjs';

const form = { pick: null, plan: null, asked: null, error: null, repo: '', fork: '', allowed: false };

const list = (label, rows) => [
  h('b', { class: 'su-label' }, label),
  h('ul', {}, ...rows.map((row) => h('li', {}, row))),
];

async function readPlan(redraw) {
  const names = Object.entries({ repo: form.repo, fork: form.fork }).filter(([, value]) => value);
  const key = JSON.stringify(names);
  if (form.asked === key) {
    return;
  }
  form.asked = key;
  try {
    const response = await fetch(`/private/plan?${new URLSearchParams(names)}`);
    const answer = await response.json();
    if (!response.ok) {
      throw new Error(answer.error);
    }
    Object.assign(form, { plan: answer.plan, error: null });
  } catch (error) {
    form.error = failureOf(error);
  }
  redraw();
}

function choice({ kind, name, mark, suggested, rows, words, act, busy }) {
  return h(
    'section',
    { class: 'card su-choice', 'data-kind': kind, 'data-on': suggested ? 'true' : null },
    h('h3', {}, icon(mark), name, suggested ? h('span', { class: 'chip', 'data-tone': 'blue' }, 'Suggested') : null),
    ...rows,
    button(words, act, { primary: suggested, busy, act: `who-${kind}` }),
  );
}

function pushedWords({ others, stranger }) {
  if (others > 0) {
    return others === 1
      ? 'One other person pushed to it this month.'
      : `${others} other people pushed to it this month.`;
  }
  return stranger ? 'Other people wrote it, and you have no commit in it yet.' : 'Nobody else pushed to it this month.';
}

function choices({ data, send, redraw, busy }) {
  void readPlan(redraw);
  const { remote, others, stranger } = data.who;
  const [owner] = remote.split('/');
  const alone = others === 0 && !stranger;
  return [
    heading('Who should see Delamain here?'),
    lead(
      h('code', {}, remote),
      ' is on GitHub. ',
      pushedWords(data.who),
      ' Nothing has been created yet. This is the one choice to make before Delamain writes anything.',
    ),
    h(
      'div',
      { class: 'su-choices' },
      choice({
        kind: 'mine',
        name: 'Just me, in stealth mode',
        mark: 'lock',
        suggested: !alone,
        busy: false,
        rows: [
          ...list('The others see', ['Only the branches and pull requests you send, with no word of Delamain']),
          ...list('Stays with you', [
            'Tickets and board, in a private GitHub repo of yours',
            'The map, the stories and the settings, which git ignores on this computer',
          ]),
        ],
        words: 'Set it up in stealth',
        act: () => {
          form.pick = 'mine';
          redraw();
        },
      }),
      choice({
        kind: 'team',
        name: 'The whole team',
        mark: 'helpers',
        suggested: alone,
        busy,
        rows: [
          ...list('The others see', [
            `Tickets as issues, and a board under ${owner}`,
            'CLAUDE.md, the map and the stories, once you commit them',
          ]),
          ...list('Stays with you', ['Run logs and costs']),
        ],
        words: 'Share it with the team',
        act: () => send({ act: 'run', step: 'who', input: { who: 'team' } }),
      }),
    ),
  ];
}

function nameField(label, key, value, placeholder, redraw) {
  const input = h('input', { type: 'text', value, placeholder, spellcheck: 'false' });
  input.addEventListener('change', () => {
    form[key] = input.value.trim();
    void readPlan(redraw);
  });
  return labelled(label, input);
}

function stealth({ data, send, redraw, busy }) {
  void readPlan(redraw);
  const { plan } = form;
  const back = button(
    'Back',
    () => {
      form.pick = null;
      redraw();
    },
    { quiet: true },
  );
  const head = [
    heading('Stealth mode'),
    lead(
      'Your tickets go to a private repo of yours, and ',
      h('code', {}, data.who.remote),
      ' never hears of Delamain. A push that would show it is stopped on this computer.',
    ),
  ];
  if (!plan) {
    return [
      ...head,
      form.error ? h('p', { class: 'banner', 'data-tone': 'red', role: 'alert' }, form.error) : null,
      form.error
        ? null
        : h(
            'p',
            { class: 'su-wait', role: 'status' },
            h('span', { class: 'spinner' }),
            'Asking GitHub what you can do here…',
          ),
      acts(back),
    ];
  }
  const allow = h('input', { type: 'checkbox', 'data-act': 'allow' });
  allow.checked = form.allowed;
  const make = button(
    'Set it up in stealth',
    () =>
      send({
        act: 'run',
        step: 'who',
        input: { who: 'mine', repo: form.repo || plan.ticketRepo, fork: form.fork, allowed: true },
      }),
    { primary: true, busy, disabled: !form.allowed || plan.problems.length > 0, act: 'stealth' },
  );
  allow.addEventListener('change', () => {
    form.allowed = allow.checked;
    make.disabled = !allow.checked || plan.problems.length > 0;
  });
  return [
    ...head,
    ...plan.problems.map((one) => h('p', { class: 'banner', 'data-tone': 'red', role: 'alert' }, one)),
    ...plan.warnings.map((one) => h('p', { class: 'banner', 'data-tone': 'amber' }, one)),
    form.error ? h('p', { class: 'banner', 'data-tone': 'red', role: 'alert' }, form.error) : null,
    h(
      'div',
      { class: 'card su-form' },
      nameField(
        `Your private repo (${plan.exists ? 'there already' : 'Delamain makes it'})`,
        'repo',
        form.repo || plan.ticketRepo,
        'owner/name',
        redraw,
      ),
      nameField(
        plan.canPush ? 'Your fork (only if you want one)' : 'Your fork, since you cannot push here',
        'fork',
        form.fork || plan.fork || '',
        'owner/fork',
        redraw,
      ),
      h(
        'label',
        { class: 'su-allow' },
        allow,
        ' Ticket text and notes about this code will sit in my own GitHub account, and I am allowed to do that.',
      ),
    ),
    acts(make, back),
  ];
}

function nobodyElse({ data, send, busy }) {
  const { elsewhere } = data.who;
  return [
    heading('Only you see Delamain here'),
    lead(
      elsewhere
        ? 'This repo lives outside GitHub, so nothing is shared with anyone. Stealth mode is for repos on GitHub: it keeps your tickets in a private GitHub repo of yours.'
        : 'This project is only on this computer, so there is nobody to hide it from. When you put it on GitHub, in the Board step, you choose private or public there.',
    ),
    acts(
      button('Go on', () => send({ act: 'run', step: 'who', input: { who: 'team' } }), {
        primary: true,
        busy,
        act: 'who-here',
      }),
    ),
  ];
}

export function whoStage(context) {
  const { data } = context;
  if (!data.who.remote) {
    return nobodyElse(context);
  }
  return form.pick === 'mine' ? stealth(context) : choices(context);
}
