import { h, labelled, titledList } from '../../shell/dom.mjs';
import { mapPicture } from './start-map.mjs';
import { acts, button, facts, heading, lead, mark, minutes, money, oops, plural } from './start-parts.mjs';
import {
  boardIsThere,
  boardRepair,
  healthRepair,
  mapRepair,
  restRow,
  rulesRepair,
  smallFacts,
  storiesRepair,
} from './start-repair.mjs';
import { whoStage } from './start-who.mjs';

const PARTS_SHOWN = 12;
const STORIES_SHOWN = 6;
const form = {
  rules: null,
  rulesFrom: null,
  remark: '',
  remarks: false,
  allStories: false,
  board: 'new',
  number: '',
  repo: null,
  open: false,
  boards: null,
  idea: '',
};

const skipping = (context, id, words = 'Skip for now') =>
  button(words, () => context.send({ act: 'skip', step: id }), { quiet: true, busy: false, act: 'skip' });

const wrong = (step, context, title) =>
  step.error
    ? oops(
        title,
        step.error,
        button('Try again', () => context.send({ act: 'again', step: step.id }), { busy: context.busy, act: 'again' }),
      )
    : null;

const wait = (words) => h('p', { class: 'su-wait', role: 'status' }, h('span', { class: 'spinner' }), words);

function healthRow(row) {
  let state = 'ok';
  if (!row.ok) {
    state = row.needed ? 'bad' : 'soft';
  }
  return h(
    'li',
    { 'data-state': state },
    mark(state),
    h('b', {}, row.name),
    h('span', { class: 'su-detail' }, row.detail),
    row.fix && !row.ok
      ? h(
          'div',
          { class: 'su-fix' },
          row.fix.command ? h('code', {}, row.fix.command) : (row.fix.words ?? row.fix.prompt ?? null),
        )
      : null,
  );
}

const STEP_WORDS = {
  map: {
    read: 'Read the files',
    gaps: 'Plan the reading',
    agent: 'Agents name the parts',
    check: 'Check that no file is missed',
    draw: 'Draw the map',
  },
  stories: {
    read: 'Read the map',
    gaps: 'Find where people start',
    agent: 'Agents write the stories',
    check: 'Check the answer',
    draw: 'Trace them on the map',
  },
};

const WAITING = ['Claude Code', 'Git', 'GitHub', 'Skills and agents', 'CLAUDE.md', 'This computer'];

function health(context) {
  const { step, send, busy } = context;
  const about = lead('Only what agents need to start. Tests, rules and the board have their own steps.');
  const rows = step.data?.rows;
  if (!rows || step.state === 'running') {
    return [
      heading('Can agents work here?'),
      about,
      wrong(step, context, 'Health did not end'),
      step.state === 'running'
        ? h(
            'ul',
            { class: 'card su-rows', 'aria-busy': 'true' },
            ...WAITING.map((name) => h('li', {}, mark('busy'), h('b', {}, name))),
          )
        : null,
      step.state === 'next'
        ? acts(button('Check it', () => send({ act: 'run', step: 'health' }), { primary: true, busy }))
        : null,
    ];
  }
  const blocked = rows.filter((row) => row.needed && !row.ok).length;
  const repair = step.state === 'review' ? healthRepair(context) : null;
  const title = repair ? 'What agents need has a repair' : 'Agents can work here';
  return [
    heading(blocked > 0 ? `${plural(blocked, 'thing')} to fix before agents can work` : title),
    blocked > 0 ? lead('Run the command in a terminal, then check again. Nothing else waits for you.') : about,
    h('ul', { class: 'card su-rows' }, ...rows.map(healthRow)),
    repair,
    blocked > 0 || repair
      ? acts(
          button('Check again', () => send({ act: 'again', step: 'health' }), { primary: !repair, busy, act: 'again' }),
          skipping(context, 'health', 'Go on without it'),
        )
      : null,
  ];
}

function runCard(context) {
  const { data, step, nav, now } = context;
  const { run, estimates, from } = data;
  const began = Date.parse(run?.startedAt ?? from ?? new Date(now).toISOString());
  const spent = Math.max(0, now - began);
  const guess = (estimates[step.id]?.minutes ?? 1) * 60e3;
  const share = run?.share ?? Math.min(0.95, spent / guess);
  const stop = run
    ? button('Stop', () => void nav.jobs.stop(run.id).then(context.refresh), { quiet: true, act: 'stop' })
    : null;
  return h(
    'section',
    { class: 'card su-run', 'aria-label': step.name, 'aria-live': 'off' },
    h(
      'span',
      {
        class: 'progress',
        style: `--used: ${(share * 100).toFixed(1)}%`,
        role: 'progressbar',
        'aria-label': step.name,
        'aria-valuemin': '0',
        'aria-valuemax': '100',
        'aria-valuenow': String(Math.round(share * 100)),
      },
      h('i'),
    ),
    h(
      'ol',
      {},
      ...(run?.steps ?? []).map((one) =>
        h(
          'li',
          { 'data-state': one.state },
          mark(one.state === 'running' ? 'busy' : { done: 'ok', failed: 'bad' }[one.state]),
          h('span', {}, STEP_WORDS[step.id]?.[one.id] ?? one.name),
          h('small', {}, one.state === 'next' ? '' : one.detail),
        ),
      ),
    ),
    h('p', { class: 'su-meter' }, `${minutes(spent)} · ${money(run?.costUsd)} so far`),
    h(
      'p',
      { class: 'su-small' },
      'You can leave this page. The bar on top follows the work and says when it needs you.',
    ),
    stop,
  );
}

const about = (estimate) => `About ${plural(estimate.minutes, 'minute')}`;

function map(context) {
  const { data, step, send, busy } = context;
  const { files, estimates, facts: drafted } = data;
  if (step.state === 'running') {
    return [
      heading('Drawing the map'),
      h('div', { class: 'su-split' }, mapPicture('before', 'The files today, in folders'), runCard(context)),
    ];
  }
  if (step.state === 'review' && drafted) {
    const { parts } = drafted;
    return [
      heading(`${context.name} has ${plural(parts.length, 'part')}`),
      lead(
        `Drawn from ${plural(drafted.files, 'source file')}. Does this look like your product? You can change any part later, in Architecture.`,
      ),
      mapPicture(`draft:${step.costUsd}:${step.ms}`, `The map of ${context.name}`),
      h(
        'ul',
        { class: 'su-parts' },
        ...parts.slice(0, PARTS_SHOWN).map((part) => h('li', { class: 'chip', title: part.purpose }, part.name)),
        parts.length > PARTS_SHOWN ? h('li', { class: 'su-small' }, `and ${parts.length - PARTS_SHOWN} more`) : null,
      ),
      acts(
        button('Looks right', () => send({ act: 'accept', step: 'map' }), { primary: true, busy, act: 'accept' }),
        button('Draw it again', () => send({ act: 'again', step: 'map' }), { quiet: true, act: 'again' }),
        h('span', { class: 'su-small' }, 'Scroll to zoom, drag to move'),
      ),
    ];
  }
  const repair = mapRepair(context);
  return [
    heading(repair?.title ?? 'Map the code'),
    lead(
      repair?.words ??
        `Agents read ${files === 1 ? 'the one source file' : `all ${plural(files, 'source file')}`} and sort them into the parts of the product. Every agent that builds here later starts from this map.`,
    ),
    repair?.small
      ? smallFacts('docs/MAP.md')
      : facts(about(estimates.map), `About ${money(estimates.map.usd)}`, 'Writes docs/MAP.md, after you say yes'),
    wrong(step, context, 'The map was not drawn'),
    step.error
      ? null
      : acts(
          button(repair?.act ?? 'Draw the map', () => send({ act: 'run', step: 'map' }), {
            primary: true,
            busy,
            act: 'run',
          }),
          skipping(context, 'map'),
        ),
    mapPicture('before', 'The files today, in folders'),
    h('p', { class: 'su-small' }, 'Today: folders and files, with no names.'),
  ];
}

function remarkBox(context) {
  const field = h('textarea', { rows: 3, maxlength: 4000, placeholder: 'What is wrong or missing?' });
  field.value = form.remark;
  field.addEventListener('input', () => {
    form.remark = field.value;
  });
  return h(
    'div',
    { class: 'su-remark' },
    labelled('What should change?', field),
    button(
      'Write them again',
      () => {
        const remark = form.remark.trim();
        if (remark) {
          Object.assign(form, { remark: '', remarks: false });
          void context.send({ act: 'run', step: 'stories', input: { remark } });
        }
      },
      { act: 'remark' },
    ),
  );
}

function stories(context) {
  const { data, step, send, busy, redraw } = context;
  if (step.state === 'running') {
    return [
      heading('Writing down what people do in it'),
      lead('From the map, agents write the steps a person takes for each thing the app does.'),
      runCard(context),
    ];
  }
  if (step.state === 'review' && data.facts) {
    const found = data.facts.stories;
    const shown = form.allStories ? found : found.slice(0, STORIES_SHOWN);
    return [
      heading(`${plural(found.length, 'thing')} people do here`),
      lead('Read a few. If they sound like your app, go on.'),
      titledList(
        { class: 'su-cards' },
        shown.map((story) => [
          { class: 'card' },
          story.name,
          story.steps.map((words) => words.replace(/\.$/u, '')).join(' · '),
        ]),
      ),
      form.remarks ? remarkBox(context) : null,
      acts(
        button('Sounds right', () => send({ act: 'accept', step: 'stories' }), { primary: true, busy, act: 'accept' }),
        found.length > STORIES_SHOWN && !form.allStories
          ? button(
              `See all ${found.length}`,
              () => {
                form.allStories = true;
                redraw();
              },
              { quiet: true },
            )
          : null,
        form.remarks
          ? null
          : button(
              'Change something',
              () => {
                form.remarks = true;
                redraw();
              },
              { quiet: true, act: 'change' },
            ),
      ),
    ];
  }
  const { stories: guess } = data.estimates;
  const repair = storiesRepair(context);
  return [
    heading(repair?.title ?? 'What do people do in it?'),
    lead(
      repair?.words ??
        'From the map, agents write each thing a person does in the app, step by step. New features are planned against these, so agents know what must keep working.',
    ),
    repair?.small
      ? smallFacts('docs/STORIES.md and docs/MAP.md')
      : facts(about(guess), `About ${money(guess.usd)}`, 'Writes docs/STORIES.md, after you say yes'),
    wrong(step, context, 'The stories were not written'),
    step.error
      ? null
      : acts(
          button(repair?.act ?? 'Write them', () => send({ act: 'run', step: 'stories' }), {
            primary: true,
            busy,
            act: 'run',
          }),
          skipping(context, 'stories'),
        ),
  ];
}

function ui(context) {
  const { step, send, busy } = context;
  if (step.state !== 'review') {
    return [
      heading('How it looks today'),
      wrong(step, context, 'The styles were not read'),
      step.error ? acts(skipping(context, 'ui')) : wait('Reading the styles. No agent, no cost.'),
    ];
  }
  const { look } = step.data;
  return [
    heading('How it looks today'),
    lead('Read from the styles, with no agent. This is a description, not a grade.'),
    h(
      'ul',
      { class: 'su-cards' },
      look.colours.length > 0
        ? h(
            'li',
            { class: 'card' },
            h('b', {}, 'Colours'),
            h(
              'div',
              { class: 'su-swatches' },
              ...look.colours.map(({ hex, name }) => h('i', { style: `--swatch: ${hex}`, title: `${name} ${hex}` })),
            ),
            h('p', {}, 'The ones it uses most'),
          )
        : null,
      look.fonts.length > 0
        ? h(
            'li',
            { class: 'card' },
            h('b', {}, 'Type'),
            h(
              'span',
              { class: 'su-sample', style: `font-family: ${JSON.stringify(look.fonts[0])}, var(--ui)` },
              'Aa Bb Cc',
            ),
            h('p', {}, look.fonts.join(', ')),
          )
        : null,
      h(
        'li',
        { class: 'card' },
        h('b', {}, 'Built with'),
        h('span', { class: 'su-sample' }, plural(look.parts, 'component')),
        h('p', {}, look.stacks.map((one) => `${one.label}, ${plural(one.files, 'file')}`).join(' · ')),
      ),
    ),
    acts(
      button('Save it', () => send({ act: 'accept', step: 'ui' }), { primary: true, busy, act: 'accept' }),
      skipping(context, 'ui'),
    ),
  ];
}

function rulesNow(step) {
  const given = JSON.stringify(step.data?.rules ?? []);
  if (form.rulesFrom !== given) {
    Object.assign(form, { rulesFrom: given, rules: JSON.parse(given) });
  }
  return form.rules;
}

function ruleState(rule) {
  if (rule.trying) {
    return rule.trying === 'runs' ? ['busy', `runs, ${minutes(rule.ranMs)}`] : ['wait', 'waits'];
  }
  if (!rule.tried) {
    return ['ok', rule.from ? `found in ${rule.from}` : 'yours'];
  }
  if (rule.tried.ok) {
    return ['ok', `passes, ${minutes(rule.tried.ms)}`];
  }
  return rule.tried.missing ? ['soft', 'cannot run here yet'] : ['bad', 'fails today'];
}

function ruleRow(rule, context) {
  const [state, words] = ruleState(rule);
  const on = h('input', { type: 'checkbox', 'aria-label': `Use ${rule.name}` });
  on.checked = rule.on;
  on.disabled = Boolean(rule.trying);
  on.addEventListener('change', () => {
    rule.on = on.checked;
    context.redraw();
  });
  const command = h('input', {
    type: 'text',
    class: 'mono',
    value: rule.command,
    'aria-label': `Command of ${rule.name}`,
  });
  command.disabled = Boolean(rule.trying);
  command.addEventListener('change', () => {
    rule.command = command.value.trim();
    delete rule.tried;
    context.redraw();
  });
  return h(
    'li',
    { 'data-state': state, 'data-off': rule.on ? null : 'true' },
    on,
    h('b', {}, rule.name),
    h('label', { class: 'field', 'data-size': 'small' }, command),
    h('span', { class: 'su-verdict' }, mark(state), words),
    rule.trying && rule.says ? h('small', { class: 'su-tail mono cut' }, rule.says) : null,
    rule.tried?.tail
      ? h('details', { class: 'su-tail' }, h('summary', {}, 'What it said'), h('pre', {}, rule.tried.tail))
      : null,
  );
}

function rules(context) {
  const { step, send, busy, redraw } = context;
  if (step.state !== 'review') {
    return [
      heading('What must pass before a change lands?'),
      wrong(step, context, 'The rules were not read'),
      step.error ? acts(skipping(context, 'rules')) : wait('Looking for the checks this repo has…'),
    ];
  }
  if (step.data?.kept > 0) {
    return rulesRepair(context);
  }
  const now = rulesNow(step);
  const on = now.filter((rule) => rule.on && rule.command);
  const running = now.some((rule) => rule.trying);
  const failing = now.filter((rule) => rule.tried?.ok === false);
  const add = button(
    'Add one',
    () => {
      now.push({ name: 'Check', command: '', from: null, on: true });
      redraw();
    },
    { quiet: true, disabled: running, act: 'add-rule' },
  );
  let words =
    'This repo has no check that Delamain knows. Add a command, such as the one that runs your tests, or go on without: the first feature can bring them.';
  if (running) {
    words = 'They run one after the other. The first can take minutes when your packages must be installed.';
  } else if (now.length > 0) {
    words =
      'These are already in your repo. Delamain runs them on each change. It adds none, and it does not touch the code you have today.';
  }
  return [
    heading('What must pass before a change lands?'),
    lead(words),
    now.length > 0 ? h('ul', { class: 'card su-rules' }, ...now.map((rule) => ruleRow(rule, context))) : null,
    failing.length > 0 && !running
      ? h(
          'p',
          { class: 'banner', 'data-tone': 'amber', role: 'note' },
          'A rule that fails today would stop every change, so it is off for now. It goes on a list, and you can have it fixed as your first feature.',
        )
      : null,
    acts(
      button(
        on.length === 0 ? 'Go on without rules' : `Use ${on.length === 1 ? 'this rule' : `these ${on.length}`}`,
        () =>
          send({
            act: 'accept',
            step: 'rules',
            input: { rules: now.filter((rule) => rule.command) },
          }),
        { primary: true, busy, disabled: running, act: 'accept' },
      ),
      now.length > 0
        ? button(
            running ? 'Trying them…' : 'Try them now',
            () => send({ act: 'try', input: { rules: now.filter((rule) => rule.command) } }),
            { busy: running, act: 'try' },
          )
        : null,
      running ? button('Stop', () => send({ act: 'stop-try' }), { act: 'stop-try' }) : null,
      add,
    ),
  ];
}

async function readBoards(redraw) {
  if (form.boards) {
    return;
  }
  form.boards = { boards: null };
  try {
    form.boards = await (await fetch('/setup/boards')).json();
  } catch {
    form.boards = { boards: [], error: 'GitHub did not answer.' };
  }
  redraw();
}

function option(kind, name, words, { suggested = false, more = null, redraw }) {
  const pick = h('input', { type: 'radio', name: 'board', value: kind });
  pick.checked = form.board === kind;
  pick.addEventListener('change', () => {
    form.board = kind;
    redraw();
  });
  return h(
    'li',
    { class: 'card su-option', 'data-on': form.board === kind ? 'true' : null },
    h(
      'label',
      {},
      pick,
      h('b', {}, name),
      suggested ? h('span', { class: 'chip', 'data-tone': 'blue' }, 'Suggested') : null,
      h('p', {}, words),
    ),
    form.board === kind ? more : null,
  );
}

function boardList(redraw) {
  void readBoards(redraw);
  const { boards, error } = form.boards;
  if (error) {
    return h('p', { class: 'banner', 'data-tone': 'red' }, error);
  }
  if (!boards) {
    return wait('Reading your boards…');
  }
  const pick = h(
    'select',
    { 'aria-label': 'Your boards' },
    h('option', { value: '' }, boards.length === 0 ? 'No board found' : 'Choose one'),
    ...boards.map((one) => h('option', { value: String(one.number) }, `${one.title} (${one.number})`)),
  );
  pick.value = form.number;
  pick.addEventListener('change', () => {
    form.number = pick.value;
    redraw();
  });
  return h('div', { class: 'field' }, pick);
}

function publishForm(context) {
  form.repo ??= context.name.toLowerCase().replaceAll(/[^\w.-]+/gu, '-');
  const name = h('input', { type: 'text', value: form.repo, spellcheck: 'false' });
  name.addEventListener('change', () => {
    form.repo = name.value.trim();
  });
  const open = h('input', { type: 'checkbox', 'data-act': 'public' });
  open.checked = form.open;
  open.addEventListener('change', () => {
    form.open = open.checked;
    context.redraw();
  });
  return h(
    'div',
    { class: 'su-publish' },
    labelled('Name on GitHub', name),
    h('label', { class: 'su-allow' }, open, ' Everyone can see it (public). Leave it off to keep it private.'),
  );
}

function board(context) {
  const { step, data, send, busy, redraw } = context;
  if (step.state === 'running') {
    const words = boardIsThere(context) ? 'Repairing the board' : 'Making the board';
    return [heading(words), wait('Talking to GitHub. This takes under a minute.')];
  }
  if (boardIsThere(context)) {
    return [step.error ? oops('The board was not repaired', step.error) : null, ...boardRepair(context)];
  }
  const local = data.whoWords === 'Only on this computer';
  if (local && ['new', 'link'].includes(form.board)) {
    form.board = 'publish';
  } else if (!local && form.board === 'publish') {
    form.board = 'new';
  }
  const options = local
    ? [
        option(
          'publish',
          'Put this project on GitHub',
          'Uploads the project and its history to a new repo of yours, and makes a board next to it',
          { suggested: true, more: publishForm(context), redraw },
        ),
      ]
    : [
        option('new', 'A new GitHub board', 'Delamain makes it next to this repo, with 5 labels for the tickets', {
          suggested: true,
          redraw,
        }),
        option('link', 'A board you have', 'Pick one from your GitHub', { more: boardList(redraw), redraw }),
      ];
  options.push(
    option('later', 'Not now', 'You can plan features without a board. Building them needs one.', { redraw }),
  );
  const words = {
    publish: `Put it on GitHub, ${form.open ? 'public' : 'private'}`,
    new: 'Create the board',
    link: 'Use this board',
    later: 'Go on without a board',
  }[form.board];
  const go = () => {
    if (form.board === 'later') {
      return send({ act: 'skip', step: 'board' });
    }
    const input = { kind: form.board, number: form.number, name: form.repo, open: form.open };
    return send({ act: 'run', step: 'board', input });
  };
  return [
    heading('Where should the tickets live?'),
    lead('Each feature becomes a few tickets, and agents work through them. The tickets live on GitHub.'),
    step.error ? oops('The board was not made', step.error) : null,
    h('ul', { class: 'su-cards' }, ...options),
    acts(
      button(words, go, {
        primary: true,
        busy,
        disabled: form.board === 'link' && !form.number,
        act: 'board',
      }),
    ),
  ];
}

const fixWords = (failing) =>
  [
    'Make the checks that fail today pass, so they can guard every change:',
    ...failing.map((rule) => `- ${rule.name}: ${rule.command}`),
  ].join('\n');

function learned({ steps }, name) {
  const known = steps
    .filter((step) => ['map', 'stories', 'rules'].includes(step.id) && step.state === 'done')
    .map((step) => step.result)
    .filter((result) => /^\d/u.test(result ?? ''));
  return known.length > 0 ? `Delamain knows ${name} now: ${known.join(', ')}. ` : `Delamain is set up in ${name}. `;
}

function repairDone({ repair }) {
  if (!repair?.active) {
    return 'Ready. What do you want to build?';
  }
  return repair.skipped === 0
    ? 'The setup is repaired. What do you want to build?'
    : `${plural(repair.skipped, 'repair')} left for later. What do you want to build?`;
}

function build(context) {
  const { data, plan, nav, send, busy, error } = context;
  const { failing, unsaved, spentMs, spentUsd } = data;
  const field = h('textarea', {
    rows: 3,
    maxlength: 4000,
    placeholder: 'Describe a feature, a fix or an idea…',
    'aria-label': 'What do you want to build?',
  });
  field.value = form.idea;
  const go = button('Plan it', () => void plan(form.idea.trim()), {
    primary: true,
    busy,
    disabled: !form.idea.trim(),
    act: 'plan',
  });
  field.addEventListener('input', () => {
    form.idea = field.value;
    go.disabled = !field.value.trim();
  });
  field.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      go.click();
    }
  });
  const use = (text) => () => {
    form.idea = text;
    context.redraw();
    document.querySelector('.su-idea textarea')?.focus();
  };
  const save =
    unsaved?.files > 0
      ? h(
          'section',
          { class: 'card su-save' },
          h(
            'p',
            {},
            h('b', {}, 'Save the setup in git first. '),
            `Agents work from commits, so they only see what is committed: ${plural(unsaved.files, data.repair?.active ? 'changed file' : 'new file')}, on ${unsaved.branch}. Nothing is pushed.`,
          ),
          button('Commit the setup', () => send({ act: 'save' }), { busy, act: 'save' }),
        )
      : null;
  return [
    heading(repairDone(data)),
    lead(
      learned(data, context.name),
      spentUsd > 0 ? `It took ${minutes(spentMs)} of work and ${money(spentUsd)}.` : null,
    ),
    save,
    data.repair?.active ? restRow(context) : null,
    error ? h('p', { class: 'banner', 'data-tone': 'red', role: 'alert' }, error) : null,
    h('div', { class: 'field su-idea' }, field, go),
    acts(
      failing.length > 0 ? button('Fix what fails today', use(fixWords(failing)), { act: 'fix-failing' }) : null,
      button('Take me on a tour', () => nav.go('#guide/start'), { quiet: true }),
      button('Finish without a feature', () => void context.finish(), { quiet: true, act: 'finish' }),
    ),
  ];
}

const doneWords = {
  who: ({ data }) => data.whoWords,
  map: () => 'The map is in docs/MAP.md. Open Architecture to see it and change it.',
  stories: () => 'The stories are in docs/STORIES.md. Open UX to walk through them.',
  ui: () => 'The description is in docs/design. Open UI to see it.',
  rules: ({ data }) =>
    data.steps.find((step) => step.id === 'rules').result ?? 'The rules are in docs/agents/board.json.',
  board: ({ step }) => step.result ?? 'The board is linked in docs/agents/board.json.',
};

const OPENS = { map: ['#codebase', 'Open Architecture'], stories: ['#design', 'Open UX'], ui: ['#ui', 'Open UI'] };

function passed(context) {
  const { step, send, nav, back } = context;
  const skipped = step.state === 'skipped';
  const empty = skipped && step.data?.empty;
  const open = OPENS[step.id];
  return [
    heading(step.name),
    lead(skipped ? step.result : (doneWords[step.id]?.(context) ?? step.result)),
    empty ? lead('Delamain comes back to this when there is something to read.') : null,
    acts(
      button('Back to where you were', back, { primary: true }),
      skipped && !empty ? button('Do it now', () => send({ act: 'again', step: step.id }), { act: 'again' }) : null,
      !skipped && open ? button(open[1], () => nav.go(open[0]), { quiet: true }) : null,
    ),
  ];
}

const STAGES = { who: whoStage, health, map, stories, ui, rules, board, build };

const busyWho = () => [
  heading('Putting Delamain in place'),
  wait(
    'Writing the starting files here. The skills and agents go in your home folder, once for all your projects. This takes under a minute.',
  ),
];

export function stageOf(context) {
  const { step, looking } = context;
  if (step.id === 'who' && step.state === 'running') {
    return busyWho();
  }
  if (looking && step.id !== 'health' && ['done', 'skipped'].includes(step.state)) {
    return passed(context);
  }
  const items = STAGES[step.id](context);
  return step.id === 'who' && step.error ? [oops('That did not work', step.error), ...items] : items;
}
