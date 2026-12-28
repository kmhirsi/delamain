import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { getProvider } from '../../providers/index.mjs';
import { pipelineOf } from '../../webui/agents/webui-pipeline-routes.mjs';
import { insightsOf } from '../../webui/insights/webui-insights.mjs';
import { machinesModel } from '../../webui/machines/webui-machines.mjs';
import { stepsOf } from '../../webui/model/webui-steps.mjs';
import { ticketDetail } from '../../webui/model/webui-ticket.mjs';
import { feedRecords } from '../../webui/orchestrators/webui-orch-feed.mjs';
import { ROOT } from './run-keep.mjs';

const AGENT = /^(?<run>[\w-]+\/)(?:old\/)?(?<name>\d+-[a-z-]+?)(?:\.\d+)?\.jsonl$/u;

const baseOf = (name) => {
  const found = AGENT.exec(name)?.groups;
  return found ? `${found.run}${found.name}` : null;
};
const timeOf = (line) => Date.parse(line.timestamp ?? line.t);

export function stateAt(state, now) {
  const tickets = Object.entries(state.tickets).map(([n, T]) => {
    const history = (T.history ?? []).filter((round) => Date.parse(round.startedAt) <= now);
    const ended =
      history.length > 0 && history.length === T.history.length && Date.parse(history.at(-1).endedAt) <= now;
    const phase = ended ? T.phase : history.length > 0 ? 'building' : 'new';
    return [n, { ...T, phase, rounds: history.length, history }];
  });
  return { ...state, tickets: Object.fromEntries(tickets) };
}

export function openRun({ key, parent, state, files, docs, tickets, contract }) {
  const root = mkdtempSync(path.join(tmpdir(), 'delamain-run-'));
  const swarm = path.join(root, '.claude', 'swarm');
  const logs = Object.entries(files).map(([name, text]) => ({
    name,
    base: baseOf(name),
    lines: text
      .replaceAll(ROOT, JSON.stringify(root).slice(1, -1))
      .split('\n')
      .filter(Boolean)
      .map((line) => ({ t: timeOf(JSON.parse(line)), line })),
  }));
  for (const [name, text] of Object.entries(docs)) {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), text);
  }
  const shown = new Map();
  let written = null;

  function show(place, { name, lines }) {
    const at = path.join(swarm, place);
    const mark = `${name} ${lines.length}`;
    if (shown.get(place) !== mark) {
      shown.set(place, mark);
      mkdirSync(path.dirname(at), { recursive: true });
      writeFileSync(at, `${lines.map(({ line }) => line).join('\n')}\n`);
      const last = new Date(Math.max(...lines.map(({ t }) => t)));
      utimesSync(at, last, last);
    }
  }

  function write(now) {
    if (written === now) {
      return;
    }
    written = now;
    const begun = logs
      .map(({ name, base, lines }) => ({ name, base, lines: lines.filter(({ t }) => t <= now) }))
      .filter(({ lines }) => lines.length > 0);
    const newest = new Map(
      begun
        .filter(({ base }) => base)
        .toSorted((a, b) => a.lines[0].t - b.lines[0].t)
        .map(({ base, name }) => [base, name]),
    );
    const places = new Map(
      begun.map((log) => [
        newest.get(log.base) === log.name
          ? `${log.base}.jsonl`
          : log.name.replace(/^([^/]+)\/(?!old\/)/u, log.base ? '$1/old/' : '$1/'),
        log,
      ]),
    );
    for (const place of [...shown.keys()].filter((one) => !places.has(one))) {
      shown.delete(place);
      rmSync(path.join(swarm, place), { force: true });
    }
    for (const [place, log] of places) {
      show(place, log);
    }
    mkdirSync(swarm, { recursive: true });
    writeFileSync(path.join(swarm, `${key}.json`), JSON.stringify(stateAt(state, now)));
  }

  async function ticket(n) {
    const { issue, diff } = tickets[n];
    const exec = async () => ({ code: 0, out: JSON.stringify({ ...issue, status: 'In progress' }) });
    const detail = await ticketDetail({ root, key, n, exec, home: root });
    return { ...detail, diff: detail.transcripts.length > 0 ? diff : { text: '', cut: false } };
  }

  const feed = () => ({
    chats: true,
    live: true,
    busy: false,
    mode: 'auto',
    records: feedRecords(
      { root, dir: path.join(swarm, 'orch'), record: null, adapter: (id) => getProvider({}, id), chats: true },
      parent,
    ),
    questions: [],
    optimizer: true,
    optimizerRows: [],
  });

  const reads = {
    '/ticket': (query) => (tickets[query.get('n')] ? ticket(query.get('n')) : null),
    '/ticket/steps': (query) =>
      stepsOf({
        root,
        ...Object.fromEntries(['key', 'n', 'role', 'at'].map((name) => [name, query.get(name)])),
      }),
    '/orch/feed': (query) => (query.get('parent') === String(parent) ? feed() : null),
    '/contract': (query) => (query.get('parent') === String(parent) ? contract : null),
    '/insights': (query, now) => insightsOf([root], query.get('range') ?? '7d', new Date(now)),
    '/pipeline': () => pipelineOf(root),
    '/machines': (query, now) => machinesModel({ root, home: root, now }),
    '/repo/commit': () => ({ files: [] }),
    '/clean': () => ({ groups: [], done: null }),
    '/lessons': () => ({ lessons: [], retro: null, running: false }),
  };

  return {
    async answer(url, now) {
      const { pathname, searchParams } = new URL(url, 'http://tape');
      if (!Object.hasOwn(reads, pathname)) {
        return null;
      }
      write(now);
      return reads[pathname](searchParams, now);
    },
    close: () => rmSync(root, { recursive: true, force: true }),
  };
}
