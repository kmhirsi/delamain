import { existsSync, watch } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { nameOf } from './plan-name.mjs';
import { listSessions, mergedDraft } from './webui-plan.mjs';
import { withScreens } from './webui-plan-routes.mjs';

const IDEA_MOST = 600;
const ROW = ['id', 'name', 'path', 'change', 'ok', 'why', 'what', 'question'];

const list = (value) => (Array.isArray(value) ? value : []);
const pick = (from, keys) =>
  Object.fromEntries(keys.filter((key) => from?.[key] !== undefined).map((key) => [key, from[key]]));
const rows = (value, keys = ROW) => list(value).map((one) => pick(one, keys));

const impactFacts = (impact) =>
  impact && {
    story: { stories: rows(impact.story?.stories) },
    ...Object.fromEntries(
      ['places', 'ways', 'files', 'interfaces', 'deps', 'assets', 'components', 'screens', 'decisions', 'seen'].map(
        (key) => [key, rows(impact[key])],
      ),
    ),
    waits: list(impact.waits),
  };

const mockupFacts = (mockup) => ({
  ...pick(mockup, ['screen', 'running', 'approved', 'checking', 'checksMissing', 'takes']),
  versions: rows(mockup.versions, ['version']),
});

const signatureFacts = (signatures) =>
  Object.fromEntries(Object.entries(signatures ?? {}).map(([lens, { changed }]) => [lens, { changed }]));

export function planFacts(session) {
  const { draft, published } = session;
  return {
    ...pick(session, ['id', 'issue', 'state', 'error', 'costUsd', 'createdAt', 'updatedAt', 'model']),
    ...pick(session, ['scopeState', 'signoff', 'choices', 'shows', 'sure', 'stale', 'publishing', 'impactRunning']),
    ...pick(session, ['impactCost']),
    name: nameOf(session),
    idea: session.idea ? session.idea.slice(0, IDEA_MOST) : null,
    decisions: rows(session.decisions, ['id', 'question', 'status', 'lookup']),
    draft: draft ? { ...pick(draft, ['shows']), tickets: rows(draft.tickets, ['id', 'files']) } : null,
    impact: impactFacts(session.impact) ?? null,
    signatures: signatureFacts(session.signatures),
    screens: rows(session.screens, ['id', 'title', 'component']),
    mockups: list(session.mockups).map(mockupFacts),
    mapTickets: rows(session.mapTickets, ['id', 'dropped']),
    cascade: session.cascade ? pick(session.cascade, ['state']) : null,
    views: session.views ? pick(session.views, ['state', 'hold']) : null,
    published: published
      ? { ...pick(published, ['parent', 'complete']), created: rows(published.created, ['number']) }
      : null,
  };
}

export const inPlanning = ({ published }) => published?.complete !== true;

const wholeOf = (session, { root, home }) =>
  withScreens({ ...session, draft: session.draft ? mergedDraft(session) : null }, home, root);

function factsOf(session, where) {
  try {
    return [planFacts(wholeOf(session, where))];
  } catch (error) {
    console.error(`The plan ${session.id} cannot be read: ${error.message}`);
    return [];
  }
}

export const plansNow = ({ root, home = homedir() }) =>
  listSessions({ home, root })
    .filter((session) => Array.isArray(session.decisions) && inPlanning(session))
    .flatMap((session) => factsOf(session, { root, home }))
    .toSorted((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));

export function planFeed({ root, home = homedir(), changed, read = plansNow }) {
  let text = null;
  let watcher = null;
  const dir = path.join(home, '.claude', 'swarm-plan');
  const touch = () => {
    text = null;
    changed();
  };
  const look = () => {
    if (watcher || !existsSync(dir)) {
      return;
    }
    watcher = watch(dir, (_event, name) => {
      if (String(name ?? '').endsWith('.json')) {
        touch();
      }
    });
    watcher.on('error', close);
  };
  function close() {
    watcher?.close();
    watcher = null;
  }
  return {
    touch,
    close,
    text() {
      look();
      text ??= JSON.stringify(read({ root, home }));
      return text;
    },
  };
}
