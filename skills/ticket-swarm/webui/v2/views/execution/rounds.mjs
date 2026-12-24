import { h } from '../../shell/dom.mjs';
import { stateMark, tierBadge } from '../../shell/marks.mjs';
import { shortTime } from '../feature/ticket-team.mjs';
import { optimizerRow } from '../inspector/optimizer-row.mjs';

const VERDICTS = {
  pass: ['done', 'Passed the review'],
  fail: ['failed', 'Sent back'],
  soft: ['waiting', 'Small fixes'],
};
const BY = { review: 'the reviewer', gates: 'the tests', merge: 'the merge', build: 'the build' };

const spent = (agents) => agents.reduce((sum, a) => sum + (a.costUsd ?? 0), 0);

function took({ startedAt, endedAt }) {
  const ms = Date.parse(endedAt) - Date.parse(startedAt);
  return ms > 0 ? shortTime(ms) : '';
}

function roundRow(round, ticket, models) {
  const [mark, word] = VERDICTS[round.verdict] ?? VERDICTS.fail;
  const cost = spent(round.agents);
  const by = round.verdict === 'fail' && BY[round.stage] ? ` by ${BY[round.stage]}` : '';
  const broke = round.gates.filter((gate) => !gate.ok).map((gate) => h('p', {}, h('code', {}, gate.cmd), ' failed'));
  return h(
    'li',
    {},
    stateMark(mark, word),
    h(
      'div',
      {},
      h(
        'div',
        { class: 'ex-round' },
        h('b', {}, `Round ${round.round}`),
        h('span', {}, `${word}${by}`),
        h('small', { title: took(round) }, cost ? `$${cost.toFixed(2)}` : ''),
        tierBadge(round.tier, ticket.planned, { mini: true, models }),
      ),
      ...broke,
      ...round.findings.map(({ text }) => h('p', {}, text)),
    ),
  );
}

export const roundsOf = (ticket) => (ticket.history ?? []).filter((r) => r.verdict !== 'running').toReversed();

function switched({ attempts = [] }, providers = []) {
  const name = (id) => providers.find((p) => p.id === id)?.displayName ?? id;
  return attempts
    .filter(({ at }) => at)
    .map(({ provider, from, at, why }) =>
      h(
        'p',
        { class: 'muted' },
        `${new Date(at).toLocaleTimeString()}: from ${name(from)} to ${name(provider)}, ${why}`,
      ),
    );
}

export function roundRows(ticket, { models, post, providers }) {
  const { runnerMs = 0, agentMs = 0 } = ticket.waited ?? {};
  const waited = runnerMs + agentMs;
  const rounds = roundsOf(ticket);
  return [
    ...(ticket.optimizer ?? []).toReversed().map((answer) => optimizerRow(answer, post)),
    rounds.length > 0 ? h('ul', { class: 'ex-rounds' }, ...rounds.map((r) => roundRow(r, ticket, models))) : null,
    ...switched(ticket, providers),
    waited > 0 ? h('p', { class: 'muted' }, `Waited ${shortTime(waited)} in line for the tests`) : null,
  ].filter(Boolean);
}
