import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { EVENTS } from './frames.mjs';
import { keyOf } from './store.mjs';

const HOUR = 3_600_000;
const MINUTE = 60_000;
const DATA = 'ending.json';
const TYPES = {
  '.webp': 'image/webp',
  '.webm': 'video/webm',
  '.txt': 'text/plain; charset=utf-8',
};

const done = (ticket) => ({ ...ticket, state: 'done', status: 'Done', phase: 'done', step: null, stepAt: null });
const sum = (list, value) => list.reduce((total, one) => total + (value(one) ?? 0), 0);

function landingAt({ landing, checks, head, pr }, { feature, now }) {
  const { passed, ...own } = landing;
  return {
    parent: feature,
    reason: null,
    waiting: null,
    head,
    pr,
    since: new Date(now - own.minutes * MINUTE).toISOString(),
    beat: new Date(now + 24 * HOUR).toISOString(),
    checks: checks.map((name, i) => ({ name, bucket: i < passed ? 'pass' : 'pending', link: pr.url })),
    ...own,
  };
}

function reviewItem({ n, title, pr }, landing) {
  return {
    id: `p${n}|pr`,
    kind: 'pr',
    key: `p${n}`,
    ticket: null,
    title,
    reason: 'The review is complete: CI is green and the demo is done.',
    detail: pr.url,
    at: landing.since,
    deadline: null,
    answers: [
      { letter: 'A', label: 'Review', action: { page: `feature/${n}?lens=demo` } },
      { letter: 'B', label: 'Open PR', action: { url: pr.url } },
    ],
    demo: 'PASS',
  };
}

function shippedLine({ n, title, tickets, costUsd }, { pr, now }) {
  return {
    n,
    title,
    total: tickets.length,
    rounds: sum(tickets, ({ round }) => round),
    costUsd,
    closedAt: new Date(now).toISOString(),
    pr: { ...pr, state: 'MERGED' },
    warning: null,
  };
}

function quiet(model) {
  return {
    ...model,
    hive: { ...model.hive, agents: [], orchestrators: [] },
    webui: { ...model.webui, orchestrators: [] },
    status: { ...model.status, lead: 'grey', live: 0, agents: 0, free: 4, spendPerHour: 0, lastEvent: null },
    runs: [],
    run: null,
  };
}

export function modelAt(model, staged, moment, now) {
  const { feature: n, pr } = staged;
  const own = model.features.find((one) => one.n === n);
  const others = model.features.filter((one) => one !== own);
  const still = quiet(model);
  if (moment.merged) {
    return { ...still, features: others, shipped: [shippedLine(own, { pr, now }), ...model.shipped] };
  }
  const landing = landingAt({ ...staged, ...moment }, { feature: n, now });
  const ready = landing.step === 'ready';
  const feature = {
    ...own,
    tickets: own.tickets.map(done),
    done: own.tickets.length,
    total: own.tickets.length,
    behind: 0,
    lane: 'idle',
    orchestrator: null,
    pr: { ...pr, state: 'OPEN' },
    landing,
  };
  return {
    ...still,
    features: [feature, ...others],
    inbox: ready ? [reviewItem(feature, landing), ...model.inbox] : model.inbox,
  };
}

export function respected(contract, screens) {
  const items = Object.keys(contract.verdict.items);
  const counts = Object.fromEntries(Object.keys(contract.verdict.counts).map((name) => [name, 0]));
  return {
    ...contract,
    screens: contract.screens.map((screen) => ({ ...screen, built: screens[screen.id] ?? null })),
    verdict: {
      state: 'respected',
      words: 'The contract was respected',
      counts: { ...counts, agreed: items.length, respected: items.length },
      items: Object.fromEntries(items.map((key) => [key, { state: 'respected', why: null }])),
      extra: [],
    },
  };
}

function proofOf({ feature, head, scenarios, pr }, now) {
  return {
    version: 1,
    parent: feature,
    milestone: 'pr',
    attempt: 1,
    head,
    base: pr.base,
    startedAt: new Date(now - 20 * MINUTE).toISOString(),
    endedAt: new Date(now - 10 * MINUTE).toISOString(),
    verdict: 'PASS',
    reason: null,
    scenarios: scenarios.map(({ id, story, title, before, after, note }) => ({
      id,
      story,
      title,
      before,
      after,
      note,
    })),
    contract: scenarios.flatMap(({ id, proves = [] }) => proves.map((key) => ({ key, scenario: id, status: 'shown' }))),
    gaps: [],
  };
}

export const endingOf = (tape) => {
  const folder = tape.replace(/\.tape$/u, '.ending');
  return folder !== tape && existsSync(path.join(folder, DATA)) ? folder : null;
};

export function withEnding(tape, folder) {
  const staged = JSON.parse(readFileSync(path.join(folder, DATA), 'utf8'));
  const last = tape.scenes.find(({ name }) => name === staged.after);
  const own = new Map();
  const keep = (name, bytes) => {
    own.set(`ending:${name}`, bytes);
    return `ending:${name}`;
  };
  const json = (name, value) => ({
    t: last.t,
    status: 200,
    type: 'application/json',
    body: keep(name, Buffer.from(JSON.stringify(value))),
  });
  const model = JSON.parse(tape.body(last.streams[EVENTS].message.body).toString('utf8'));
  const { feature } = staged;
  const proof = `/proof/p${feature}/pr-1`;
  const ended = Date.parse(last.at) + staged.scenes[0].hours * HOUR;
  const answers = {
    [`/proofs?parent=${feature}`]: json('proofs', { pr: [{ attempt: 1, running: false, verdict: 'PASS' }] }),
    [`${proof}/proof.json`]: json('proof', proofOf(staged, ended)),
    [`/contract?parent=${feature}`]: json('contract', respected(tape.run.contract, staged.screens)),
    ...Object.fromEntries(
      Object.entries(staged.files).map(([name, file]) => [
        `${proof}/${name}`,
        {
          t: last.t,
          status: 200,
          type: TYPES[path.extname(file)],
          body: keep(file, readFileSync(path.join(folder, file))),
        },
      ]),
    ),
  };
  const scenes = staged.scenes.map((moment) => {
    const now = Date.parse(last.at) + moment.hours * HOUR;
    const message = json(moment.name, modelAt(model, staged, moment, now)).body;
    return {
      name: moment.name,
      t: last.t + moment.hours * HOUR,
      at: new Date(now).toISOString(),
      answers: { ...last.answers, ...answers },
      streams: { [EVENTS]: { message: { t: last.t, body: message } } },
      staged: new Set(Object.keys(answers).map((url) => keyOf(url))),
    };
  });
  return {
    ...tape,
    scenes: [...tape.scenes, ...scenes],
    chapters: [...tape.chapters, ...staged.chapters],
    body: (hash) => own.get(hash) ?? tape.body(hash),
  };
}
