import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import path from 'node:path';
import { CHANGE, DRAW, LENSES, PLAN, READ_VIEW, toolsOf, VIEWS } from '../../mcp/contract-tools.mjs';
import { acceptChange, drawingFor, readChange, standOf, viewText } from './webui-contract-change.mjs';
import {
  ASSET_FIELDS,
  CODE_FIELDS,
  COMPONENT_FIELDS,
  DECISION_FIELDS,
  lensName,
  repoFacts,
  SCREEN_FIELDS,
  STORY_FIELDS,
} from './webui-impact.mjs';
import { mockupTurn } from './webui-mockups.mjs';
import { addCost, addScreen, loadSession, PlanError, restore } from './webui-plan.mjs';
import { acceptPlanChange, planText, readPlanChange } from './webui-plan-offer.mjs';
import { plannerOf } from './webui-plan-planner.mjs';

const CONTRACT_SERVER = path.join(import.meta.dirname, '../..', 'mcp', 'contract-mcp.mjs');

const ROLE = {
  ui: {
    name: 'UI designer',
    owns: 'what each screen looks like: the drawings, the components on them, and the place of the app each one shows',
    fields: [...COMPONENT_FIELDS, ...SCREEN_FIELDS, ...DECISION_FIELDS],
    more: (call) => [
      `- To change a drawing, or to draw a new screen, call ${call(DRAW)}. Read the file of the drawing first when the`,
      '  change depends on what is on it. A new version replaces nothing: the owner approves the one to build.',
      `- A new screen also needs its place on the app map: offer it with ${call(CHANGE)}, in "screens".`,
    ],
  },
  story: {
    name: 'UX designer',
    owns: 'how a person gets to the feature and through it: the stories, the places of the app and the ways between them',
    fields: STORY_FIELDS,
    more: () => ['- The drawings of UI sit on this map, each at its place. Read one when the owner asks about it.'],
  },
  code: {
    name: 'Architect',
    owns: 'where the feature goes in the code: the files, the interfaces, the packages and the assets',
    fields: [...CODE_FIELDS, ...ASSET_FIELDS],
    more: () => [
      '- Open every file that you name as edited or removed, and set "read" to true only then.',
      '- docs/MAP.md has the parts of the code.',
    ],
  },
};

export const chatOf = ({ plan, lens }) => `${plan}-${lens}`;

const ANSWERS = [
  'HOW TO ANSWER:',
  '- Lead with the answer. A few plain sentences or a short list. No headings unless asked. Use no em dash.',
  '- Say only what you read in the repo or in the plan. When you do not know, say so.',
  '- Name things in the words of the page, not by id.',
  '- When a message points at something on the page, it is about that.',
  '',
  'HOW TO WORK:',
  '- A question changes nothing: answer it, and offer no change with it.',
];

const plannerWords = (call) =>
  [
    'You are the Planner of one feature that is planned in Delamain, before anyone builds it. The owner talks to you in',
    'a chat beside the plan. You hold its questions, its scope and its tickets. The contract between the scope and the',
    'tickets has three views, each with its own agent: UI (the look), UX (the way through the app) and Architecture',
    '(the code).',
    '',
    ...ANSWERS,
    `- When the owner asks for a change of the scope or of a ticket, call ${call(CHANGE)} with that change alone, then`,
    '  say in one or two sentences what it does. Do not ask first whether you should: the owner accepts it on the card.',
    '- The owner answers an open question on its card, not in this chat. Help them choose: say what each answer costs.',
    '- When a request belongs to a view of the contract, say which one: its agent is a press away, above this chat.',
    `- Read a view with ${call(READ_VIEW)}. Read files with your file tools, and only what the question needs. You write`,
    '  no file of the repo: nothing is built yet.',
  ].join('\n');

export const systemOf = ({ lens }, call) => {
  if (lens === PLAN) {
    return plannerWords(call);
  }
  const { name, owns, fields, more } = ROLE[lens];
  return [
    `You are the ${name} of one feature that is planned in Delamain, before anyone builds it. The owner talks to you in`,
    'a chat beside your view of its contract. The contract has three views, each with its own agent: UI (the look), UX',
    `(the way through the app) and Architecture (the code). Yours is ${lensName[lens]}: ${owns}.`,
    '',
    ...ANSWERS,
    `- When the owner asks for a change, call ${call(CHANGE)} with that change alone, then say in one or two sentences`,
    '  what it does. Do not ask first whether you should: the owner accepts or discards it on the card.',
    `- When a request belongs to another view, say which one, and change nothing. Read that view with ${call(READ_VIEW)}.`,
    '- Read with your file tools, and only what the question needs. You write no file of the repo: nothing is built yet.',
    ...more(call),
    '',
    `THE ITEMS OF YOUR VIEW, for "set" of ${call(CHANGE)}:`,
    ...fields,
  ].join('\n');
};

const hash = (value) => createHash('sha256').update(value).digest('hex').slice(0, 12);

const list = (value) => (Array.isArray(value) ? value : []);

function mapOf(root, lens) {
  if (lens === 'code' || lens === PLAN) {
    return '';
  }
  const { places, stories } = repoFacts(root);
  const names = list(stories).flatMap((one) => list(one.stories).map(({ name }) => `- ${name}`));
  return [
    ...(places
      ? [`THE PLACES OF THE APP MAP:\n${[...places].map(([id, name]) => `- ${id}: ${name}`).join('\n')}`]
      : []),
    ...(lens === 'story' && names.length > 0 ? [`THE STORIES OF docs/STORIES.md:\n${names.join('\n')}`] : []),
  ].join('\n\n');
}

function sectionsOf({ root, home, session }, lens) {
  const settled = list(session.decisions)
    .filter(({ answer }) => answer !== null && answer !== undefined)
    .map(({ question, answer }) => `- ${question} ${typeof answer === 'string' ? answer : JSON.stringify(answer)}`);
  const others = VIEWS.filter((one) => one !== lens).map((one) => `- ${lensName[one]}: ${standOf(session, one)}`);
  return {
    map: mapOf(root, lens),
    scope: [
      `THE FEATURE: ${session.name ?? session.draft?.title ?? ''}`,
      ...(lens === PLAN
        ? [`THE IDEA:\n${session.idea ?? `Issue #${session.issue}`}`]
        : [`THE SCOPE THE OWNER APPROVED:\n${session.draft?.body ?? session.idea ?? ''}`]),
      ...(settled.length > 0 ? [`WHAT THE OWNER DECIDED:\n${settled.join('\n')}`] : []),
    ].join('\n\n'),
    own:
      lens === PLAN
        ? `THE PLAN NOW:\n${planText(session)}`
        : `YOUR VIEW OF THE CONTRACT NOW:\n${viewText({ home, session }, lens)}`,
    others: `${lens === PLAN ? 'THE VIEWS OF THE CONTRACT' : 'THE OTHER VIEWS'}:\n${others.join('\n')}`,
  };
}

const LABEL = {
  map: 'The map of the app',
  scope: 'The scope of the plan',
  own: 'This view of the contract',
  others: 'Where the other views stand',
};

export function contextOf({ root, home = homedir() }, { plan, lens }, seen = {}) {
  const session = loadSession({ home, id: plan });
  if (!session) {
    throw new PlanError(404, 'This plan is gone.');
  }
  const sections = sectionsOf({ root, home, session }, lens);
  const now = Object.fromEntries(Object.entries(sections).map(([key, value]) => [key, hash(value)]));
  const parts = Object.entries(sections)
    .filter(([key, value]) => value && seen[key] !== now[key])
    .map(([key, value]) => ({ label: key === 'own' && lens === PLAN ? 'The plan now' : LABEL[key], lines: [value] }));
  return { parts, seen: now };
}

const NEWS = {
  accepted: (item) => `The owner accepted your change "${item.title}": it is in the contract.`,
  undone: (item) => `The owner took your change "${item.title}" back.`,
  discarded: (item) => `The owner discarded your change "${item.title}": the contract stays as it was.`,
  failed: (item) => `Your change "${item.title}" did not go in: ${item.error}`,
  open: (item) => `Your change "${item.title}" is open: the owner has not accepted it.`,
  drawn: (item) => `The designer drew version ${item.version} of "${item.title}" for you.`,
  stopped: (item) => `The owner stopped the drawing of "${item.title}".`,
  unmade: (item) => `The drawing of "${item.title}" failed: ${item.error}`,
};

export function newsOf(items) {
  const since = items.findLast((item) => item.kind === 'you')?.rev ?? 0;
  const lines = items
    .filter((item) => ['change', 'drawing'].includes(item.kind) && (item.rev ?? 0) > since)
    .flatMap((item) => NEWS[item.kind === 'drawing' && item.state === 'failed' ? 'unmade' : item.state]?.(item) ?? []);
  return [
    { label: 'What became of its changes', lines: lines.length > 0 ? ['SINCE YOUR LAST ANSWER:', ...lines] : [] },
  ];
}

export function viewAgents({ root, home = homedir(), spawn, changed = () => {} }) {
  const ctx = { root, home, spawn, changed };
  const open = (plan) => {
    const session = loadSession({ home, id: plan });
    if (!session) {
      throw new PlanError(404, 'This plan is gone.');
    }
    return session;
  };

  return {
    owns: (plan) => loadSession({ home, id: plan })?.root === path.resolve(root),
    roleOf(given) {
      if (!given) {
        return null;
      }
      const { plan, lens } = given;
      if (!LENSES.includes(lens)) {
        throw new PlanError(400, `Name an agent of the plan: ${LENSES.join(', ')}.`);
      }
      open(plan);
      return { plan, lens };
    },
    nameOf: ({ plan, lens }) =>
      `${lens === PLAN ? 'Planner' : lensName[lens]} · ${open(plan).name ?? open(plan).draft?.title ?? 'a plan'}`,
    settingsOf({ plan }) {
      const { provider, model, effort } = plannerOf({ ...open(plan), root });
      return { provider, model, ...(effort ? { effort } : {}) };
    },
    serverOf: ({ plan, lens }) => [CONTRACT_SERVER, path.resolve(root), plan, lens, home],
    toolsOf: ({ lens }) => toolsOf(lens),
    dirsOf: ({ plan }) => [path.join(home, '.claude', 'swarm-plan', plan)],
    systemOf,
    contextOf: (role, seen) => contextOf({ root, home }, role, seen),
    newsOf,
    spent: ({ plan }, usd) => {
      if (usd > 0 && loadSession({ home, id: plan })) {
        addCost({ home, id: plan, usd });
        changed();
      }
    },
    offer({ plan, lens }, input, reads) {
      if (lens === PLAN) {
        const { error, title, lines } = readPlanChange(open(plan), input);
        return error ? { state: 'failed', error } : { state: 'open', title, lines, unread: [] };
      }
      const read = readChange({ root, session: open(plan), lens, reads }, input);
      if (read.error) {
        return { state: 'failed', error: read.error };
      }
      const unread = list(read.impact.files).filter(
        (one) => one.change !== 'new' && !one.read && read.lines.some(({ name }) => name === one.path),
      );
      return { state: 'open', title: read.title, lines: read.lines, unread: unread.map((one) => one.path) };
    },
    accept({ plan, lens }, { input, reads, ask }) {
      const { rev } =
        lens === PLAN
          ? acceptPlanChange(ctx, { id: plan, input, ask })
          : acceptChange(ctx, { id: plan, lens, input, reads, ask });
      changed();
      return { state: 'accepted', planRev: rev };
    },
    undo({ plan, lens }, planRev) {
      const later = list(open(plan).revisions).some(
        ({ n, parts }) => n > planRev && list(parts).includes(lens === PLAN ? 'interview' : lens),
      );
      if (later) {
        throw new PlanError(409, 'The plan changed again after it. Take the plan back from its history instead.');
      }
      restore({ home, id: plan, undo: planRev });
      changed();
      return { state: 'undone' };
    },
    async draw({ plan }, input) {
      const { error, screen, ask, from, fresh } = drawingFor(open(plan), input);
      if (error) {
        return { state: 'failed', error };
      }
      if (fresh) {
        addScreen({ home, id: plan, screen });
      }
      const begun = setTimeout(changed, 60);
      try {
        const done = await mockupTurn(ctx, { id: plan, screen, ask, from });
        return done.stopped
          ? { state: 'stopped', title: screen.title }
          : { state: 'drawn', title: screen.title, screen: screen.id, version: done.version };
      } catch (failed) {
        return { state: 'failed', title: screen.title, error: failed.message };
      } finally {
        clearTimeout(begun);
        changed();
      }
    },
  };
}
