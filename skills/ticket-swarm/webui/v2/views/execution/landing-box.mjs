import { h, icon } from '../../shell/dom.mjs';
import { stateMark, stepMark } from '../../shell/marks.mjs';
import { strand } from '../../shell/strand.mjs';
import { stepperOf } from '../feature/catch-up.mjs';
import { contractItems, withVerdict } from '../contract/contract-items.mjs';
import { contractFor } from './contract.mjs';
import { hashOf } from './facts.mjs';
import { feedEl } from './feed.mjs';
import { boxHead, lineEl, outLink, press, whyEl } from './parts.mjs';
import { landingTeam } from './teams.mjs';
import { verdictMark, worstPart } from './verdict.mjs';

const MINUTE = 60e3;
const CHECKS = { pass: 'done', fail: 'failed', cancel: 'failed', skipping: 'skipped', pending: 'progress' };
const PROMISE = 'You get one notice, when the review is complete';

const fold = (title, ...rows) => h('details', { class: 'ex-text' }, h('summary', {}, title), ...rows);

function catchUpParts(catchUp) {
  const { phase, failedTests = [], tail, agent, gate, lines = [], waitingOn } = catchUp;
  const steps = stepperOf(catchUp).filter((s) => s.id !== 'done' && s.state !== 'skip');
  const cmds = catchUp.cmds ?? [];
  const gateText = Number.isFinite(gate?.pct) ? `${Math.round(gate.pct)}%` : null;
  return [
    {
      id: 'steps',
      seen: [steps, gateText, failedTests, Boolean(tail), waitingOn?.name],
      draw: () => [
        h(
          'section',
          { class: 'ex-live' },
          h(
            'ul',
            { class: 'ex-list' },
            ...steps.map(({ id, name, state, time }) =>
              lineEl(stepMark(state, name), name, id === 'gates' && state === 'run' && gateText ? gateText : time),
            ),
          ),
        ),
        waitingOn ? h('p', { class: 'muted' }, `In line behind ${waitingOn.name}`) : null,
        failedTests.length > 0
          ? h('ul', { class: 'ex-list' }, ...failedTests.map((name) => lineEl(stateMark('failed'), name)))
          : null,
        tail ? fold('What the tests said', h('pre', { class: 'diff' }, tail)) : null,
      ],
    },
    phase === 'gates' && (cmds.length > 0 || lines.length > 0)
      ? {
          id: 'gates',
          seen: [gate?.i, cmds, lines],
          draw: () => [
            h(
              'section',
              { class: 'ex-live' },
              h(
                'ul',
                { class: 'ex-list' },
                ...cmds.map((cmd, i) => {
                  const at = (gate?.i ?? 1) - 1;
                  const now = i === at ? 'progress' : 'todo';
                  return lineEl(stateMark(i < at ? 'done' : now), cmd);
                }),
                ...lines.slice(-4).map((line) => lineEl(null, line)),
              ),
            ),
          ],
        }
      : null,
    agent?.key
      ? {
          id: 'merger',
          seen: agent.role,
          draw: () => [
            h('section', { class: 'ex-live' }, feedEl({ key: agent.key, n: agent.ticket ?? agent.n, role: 'merger' })),
          ],
        }
      : null,
  ].filter(Boolean);
}

function ciEl({ checks = [], waiting }) {
  const rows = checks.map(({ name, bucket, link }) => {
    const words = /^https?:/u.test(link ?? '')
      ? h('a', { href: link, target: '_blank', rel: 'noopener noreferrer' }, name)
      : name;
    return lineEl(stateMark(CHECKS[bucket] ?? 'progress'), words);
  });
  return h(
    'section',
    { class: 'ex-live' },
    h('h3', {}, 'CI'),
    h(
      'ul',
      { class: 'ex-list' },
      ...(rows.length > 0 ? rows : [lineEl(stateMark('waiting'), waiting ?? 'No check yet')]),
    ),
  );
}

function demoPart({ feature }) {
  const { demo, fixes = [], state } = feature.landing;
  const running = demo?.state === 'run';
  return {
    id: 'demo',
    seen: [demo, fixes, state],
    draw: () => [
      demo
        ? h(
            'section',
            { class: 'ex-live' },
            h(
              'h3',
              {},
              'Demo',
              running ? null : h('small', {}, h('a', { href: hashOf(feature, { lens: 'demo' }) }, 'Look')),
            ),
            running
              ? feedEl({ key: `p${feature.n}`, n: feature.n, role: 'demonstrator', at: 'demo-pr' }, 4)
              : h(
                  'ul',
                  { class: 'ex-list' },
                  lineEl(stateMark(demo.verdict === 'BLOCKED' ? 'failed' : 'done'), 'The demo is recorded'),
                ),
          )
        : null,
      state === 'fixing' && fixes.length > 0
        ? h(
            'div',
            { class: 'ex-waits' },
            h('span', {}, 'It goes on when these land'),
            ...fixes.map((n) => {
              const title = feature.tickets.find((t) => t.n === n)?.title ?? `#${n}`;
              return h(
                'a',
                { href: hashOf(feature, { sel: n }) },
                stateMark('progress'),
                h('span', { class: 'cut' }, title),
                h('small', {}),
              );
            }),
          )
        : null,
    ],
  };
}

function whyParts(context, { acts }) {
  const { feature, phase, dropped } = context;
  const { landing } = feature;
  const reasons = {
    held: landing?.reason ?? 'The landing stopped.',
    died: 'The landing stopped before the review was complete.',
  };
  const words = reasons[phase] ?? (dropped ? 'All tickets are done, and nothing prepares the review.' : null);
  if (!words) {
    return [];
  }
  const go = press(dropped ? 'Prepare the review' : 'Go on', {
    mark: 'play',
    main: true,
    click: () => acts.land(context),
  });
  return [
    {
      id: 'why',
      seen: [words, landing?.step],
      draw: () => [whyEl(stateMark('stopped'), dropped ? 'amber' : 'red', words), h('div', { class: 'ex-acts' }, go)],
    },
  ];
}

function readyPart({ feature }) {
  return {
    id: 'ready',
    seen: 'ready',
    draw: () => [
      h(
        'div',
        { class: 'ex-acts' },
        h('a', { class: 'button primary', href: hashOf(feature, { lens: 'demo' }) }, icon('play'), 'Look at the demo'),
        h('a', { class: 'button', href: hashOf(feature, { lens: 'code' }) }, 'What changed'),
      ),
    ],
  };
}

function contractPart(context, { redraw }) {
  const { contract } = contractFor(context, redraw);
  const verdict = contract?.verdict;
  const mark = verdictMark(verdict);
  if (!mark) {
    return null;
  }
  const items = withVerdict(contractItems(contract.impact, { screens: contract.screens }), verdict);
  const look = h('a', { href: hashOf(context.feature, { lens: worstPart(items) }) }, 'Look');
  return {
    id: 'contract',
    seen: [verdict.state, verdict.words],
    draw: () => [
      h(
        'section',
        { class: 'ex-live' },
        h('h3', {}, 'Contract', h('small', {}, look)),
        h('ul', { class: 'ex-list' }, lineEl(mark, verdict.words)),
      ),
    ],
  };
}

const PLAN = [
  'Catch up with main',
  'Run every test',
  'Open the pull request and wait for CI',
  'Record the demo of each story, and the screens that changed',
];

const PRIVATE_PLAN = [
  'Catch up with main',
  'Show you what your colleagues will see',
  'Open the pull request once you approve',
];

function publishParts({ feature }) {
  const { publish, done, total } = feature;
  const open = publish.state === 'published' || publish.state === 'merged';
  const finished = total > 0 && done === total;
  const say = `Nothing reaches ${publish.sharedRepo} until you approve it`;
  const review = h(
    'a',
    { class: 'button primary', href: `#inbox?item=${encodeURIComponent(`p${feature.n}|publish`)}` },
    'Review what your colleagues will see',
  );
  const request = () => [
    h('p', { class: 'muted' }, publish.state === 'merged' ? 'Published and merged.' : 'The pull request is open.'),
    publish.url ? h('footer', { class: 'ex-box-foot' }, outLink('pr', 'Pull request', publish.url)) : null,
  ];
  const plan = () => [
    h('ul', { class: 'ex-list' }, ...PRIVATE_PLAN.map((words) => lineEl(stateMark('todo'), words))),
    finished ? h('div', { class: 'ex-acts' }, review) : null,
  ];
  return [
    { id: 'head', seen: say, draw: () => [boxHead(feature, { title: 'Publish', say })] },
    { id: 'publish', seen: [publish, finished], draw: () => (open ? request() : plan()).filter(Boolean) },
  ];
}

export function landingParts(context, tools) {
  const { feature, phase, info } = context;
  if (feature.publish) {
    return publishParts(context);
  }
  const { landing, pr } = feature;
  const { catchUp } = info;
  const gate = catchUp?.gate;
  const say = { ready: 'Ready for you', merged: 'Merged' }[phase] ?? PROMISE;
  const head = { id: 'head', seen: say, draw: () => [boxHead(feature, { title: 'Landing', say })] };
  if (!phase) {
    const steps = () => [
      h('p', { class: 'muted' }, 'It starts by itself when the last ticket lands'),
      h('ul', { class: 'ex-list' }, ...PLAN.map((words) => lineEl(stateMark('todo'), words))),
    ];
    return [head, ...whyParts(context, tools), { id: 'plan', seen: 'plan', draw: steps }];
  }
  const { tree, backs } = landingTeam(landing, { merger: catchUp?.agent, gate });
  const early = ['catchup', 'tests'].includes(landing.step);
  const url = landing.pr?.url ?? pr?.url;
  return [
    head,
    ...whyParts(context, tools),
    {
      id: 'team',
      seen: [landing, gate?.pct, Math.floor(Date.now() / MINUTE)],
      draw: () => [
        h('div', { class: 'ex-team' }, strand(tree, { id: `landbox${feature.n}`, size: 'm', w: 350, backs })),
      ],
    },
    ...(early && catchUp ? catchUpParts(catchUp) : []),
    ...(phase === 'ready' ? [readyPart(context)] : []),
    ...(early ? [] : [{ id: 'ci', seen: [landing.checks, landing.waiting], draw: () => [ciEl(landing)] }]),
    ...(early || phase === 'merged' ? [] : [demoPart(context)]),
    ...(early ? [] : [contractPart(context, tools)]),
    url
      ? {
          id: 'foot',
          seen: url,
          draw: () => [
            h('footer', { class: 'ex-box-foot' }, outLink('pr', `Pull request #${landing.pr?.n ?? pr?.n}`, url)),
          ],
        }
      : null,
  ].filter(Boolean);
}

export function catchUpBox(context, { acts }) {
  const { feature, info } = context;
  const { catchUp } = info;
  const failed = ['failed', 'died'].includes(catchUp.phase);
  return [
    {
      id: 'head',
      seen: 'head',
      draw: () => [
        boxHead(feature, { title: 'Catch up with main', say: 'It merges what is new on main into the feature' }),
      ],
    },
    failed
      ? {
          id: 'why',
          seen: catchUp.reason,
          draw: () => [
            whyEl(stateMark('stopped'), 'red', catchUp.reason ?? 'The catch-up stopped.'),
            h('div', { class: 'ex-acts' }, press('Try again', { main: true, click: () => acts.catchup(context) })),
          ],
        }
      : null,
    ...catchUpParts(catchUp),
  ].filter(Boolean);
}
