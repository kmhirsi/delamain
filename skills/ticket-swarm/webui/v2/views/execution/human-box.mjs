import { h } from '../../shell/dom.mjs';
import { stateMark } from '../../shell/marks.mjs';
import { strand } from '../../shell/strand.mjs';
import { turnOf } from './card.mjs';
import { hashOf, since } from './facts.mjs';
import { feedEl } from './feed.mjs';
import { lineEl, press, whyEl } from './parts.mjs';
import { proofModel, proofOf } from './proof.mjs';
import { humanTeam } from './teams.mjs';

const MINUTE = 60e3;
const answered = new Map();

export const milestoneOf = (ticket) => `human-${ticket.n}`;

export function humanSay({ demo }, kind) {
  if (kind === 'done') {
    return 'Approved';
  }
  if (demo?.state === 'run') {
    return `The demo runs, ${since(demo.since) || 'just started'}`;
  }
  return kind === 'need' ? 'Your turn' : 'For you to look at';
}

const seenOf = ({ n, demo, state, openBlockers }) => JSON.stringify([n, demo, state, openBlockers]);

export const answerSeen = ({ n }, { failures }) => [answered.get(n), failures('human', n)];

export function humanActs(ticket, context, { acts, redraw, failures }) {
  const { feature, kinds } = context;
  if (kinds.get(ticket.n) === 'done' || ticket.openBlockers?.length > 0) {
    return null;
  }
  const now = `${seenOf(ticket)}${failures('human', ticket.n)}`;
  if (answered.get(ticket.n) === now) {
    return h('p', { class: 'ex-sent' }, stateMark('progress'), 'Your answer is on its way');
  }
  const sent = () => {
    answered.set(ticket.n, now);
    redraw();
  };
  const { state } = ticket.demo ?? {};
  const running = state === 'run';
  const shown = ['pass', 'gaps'].includes(state);
  return h(
    'div',
    { class: 'ex-acts' },
    press('Approve', { mark: 'check', main: !running, click: () => acts.approve(context, ticket, sent) }),
    press('Send back', { click: () => acts['human-back'](context, ticket, sent) }),
    running || shown || !feature.n
      ? null
      : press('Show me', {
          mark: 'play',
          title: 'The demonstrator records what was built',
          click: () => acts.show(context, milestoneOf(ticket)),
        }),
  );
}

const failed = ({ after }) => after.status === 'failed';

function scenesPart(ticket, { feature }, { redraw }) {
  const { demo } = ticket;
  if (!demo?.attempt || (demo.state === 'run' && demo.attempt === 1)) {
    return [];
  }
  const milestone = milestoneOf(ticket);
  const at = { parent: feature.n, milestone };
  const { proof, version } = proofOf(at, { stamp: `${demo.attempt}${demo.state}`, again: redraw });
  const rows = proofModel(proof);
  if (rows.length === 0) {
    return [];
  }
  return [
    {
      id: 'scenes',
      seen: [version, demo.state],
      draw: () => [
        h(
          'div',
          { class: 'ex-waits' },
          h('span', {}, 'What the demo shows'),
          ...rows.map((row, i) =>
            h(
              'a',
              { href: hashOf(feature, { lens: 'demo', at: milestone, shot: i }) },
              stateMark(failed(row) ? 'failed' : 'done'),
              h('span', { class: 'cut' }, row.title),
              h('small', {}, 'Look'),
            ),
          ),
        ),
        proof.gaps?.length > 0
          ? h(
              'section',
              { class: 'ex-live' },
              h('h3', {}, 'Gaps'),
              h(
                'ul',
                { class: 'ex-list' },
                ...proof.gaps.map((gap) => lineEl(stateMark('needs'), gap.problem, gap.size)),
              ),
            )
          : null,
      ],
    },
  ];
}

export function humanParts(ticket, context, tools) {
  const { feature, kinds } = context;
  const done = kinds.get(ticket.n) === 'done';
  const need = kinds.get(ticket.n) === 'need';
  const { demo } = ticket;
  const { tree, backs } = humanTeam(ticket, done);
  const words = [demo ? turnOf(ticket) : 'It waits for you to look at what was built', demo?.note].filter(Boolean);
  const feed = { key: `p${feature.n}`, n: feature.n, role: 'demonstrator', at: `demo-${milestoneOf(ticket)}` };
  return [
    need ? { id: 'why', seen: words, draw: () => [whyEl(stateMark('needs'), 'amber', `${words.join('. ')}.`)] } : null,
    demo || done
      ? {
          id: 'team',
          seen: [demo, done, Math.floor(Date.now() / MINUTE)],
          draw: () => [
            h('div', { class: 'ex-team' }, strand(tree, { id: `box${ticket.n}`, size: 'm', w: 350, backs })),
          ],
        }
      : null,
    demo?.state === 'run'
      ? { id: 'live', seen: demo.attempt, draw: () => [h('section', { class: 'ex-live' }, feedEl(feed))] }
      : null,
    ...scenesPart(ticket, context, tools),
    {
      id: 'acts',
      seen: [seenOf(ticket), answerSeen(ticket, tools), done],
      draw: () => [humanActs(ticket, context, tools)],
    },
  ].filter(Boolean);
}
