import { homedir } from 'node:os';
import { LISTS, VIEWS } from '../../mcp/contract-tools.mjs';
import { offerCascade } from './webui-plan-cascade.mjs';
import {
  checkImpact,
  cleanImpact,
  failures,
  impactRunning,
  lensName,
  openChoices,
  repoFacts,
} from './webui-impact.mjs';
import { mockupFile, mockupsOf, screenOf, screensFor } from './webui-mockups.mjs';
import { loadSession, patchSession, PlanError } from './webui-plan.mjs';
import { isSigned, withoutOld } from './webui-revisions.mjs';

const TITLE_MAX = 120;
const ITEMS_MAX = 60;
const ASK_MAX = 8000;
const NOUN = {
  components: 'component',
  screens: 'screen',
  decisions: 'choice',
  stories: 'story',
  places: 'place',
  ways: 'way',
  files: 'file',
  interfaces: 'interface',
  deps: 'package',
  assets: 'asset',
};

const list = (value) => (Array.isArray(value) ? value : []);
const text = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const wayKey = (value) =>
  String(value)
    .split(/\s*(?:>|→)\s*/u)
    .join(' > ');

const keyOf = (name, one) => {
  const key = Object.values(LISTS).find((lists) => Object.hasOwn(lists, name))[name];
  return key === 'way' ? `${one.from} > ${one.to}` : String(one[key] ?? '');
};

const itemsOf = (impact, name) => list(name === 'stories' ? impact.story?.stories : impact[name]);

function put(impact, name, items) {
  return name === 'stories' ? { ...impact, story: { ...impact.story, stories: items } } : { ...impact, [name]: items };
}

export const isWritten = ({ impact }, lens) => Boolean(impact) && !list(impact.waits).includes(lens);

function refusal(session, lens) {
  if (session.published) {
    return 'The tickets of this plan are on the board, so its contract no longer changes. Answer the question only.';
  }
  if (lens !== 'code' && !isWritten(session, lens)) {
    return `${lensName[lens]} is not started. The owner starts it with the button at the foot of the page: say so.`;
  }
  return null;
}

function changed(before, lens, input) {
  const wanted = Object.keys(LISTS[lens]);
  const raw = Object.fromEntries(wanted.map((name) => [name, list(input.set?.[name]).slice(0, ITEMS_MAX)]));
  const clean = cleanImpact({ ...raw, story: { stories: raw.stories } });
  let next = before;
  const lines = [];
  const lost = [];
  for (const name of wanted) {
    const had = new Set(itemsOf(before, name).map((one) => keyOf(name, one)));
    const given = itemsOf(clean, name).filter((one) => keyOf(name, one));
    if (given.length < raw[name].length) {
      lost.push(`${name}: ${raw[name].length - given.length} of the items lack a key or have no valid "change"`);
    }
    const drops = new Set(list(input.drop?.[name]).map((key) => (name === 'ways' ? wayKey(key) : String(key))));
    lost.push(...[...drops].filter((key) => !had.has(key)).map((key) => `${name}: there is no "${key}" to drop`));
    const fresh = new Set(given.map((one) => keyOf(name, one)));
    const kept = itemsOf(before, name).filter((one) => !fresh.has(keyOf(name, one)) && !drops.has(keyOf(name, one)));
    next = put(next, name, [...kept, ...given]);
    lines.push(
      ...given.map((one) => ({
        noun: NOUN[name],
        name: keyOf(name, one),
        act: had.has(keyOf(name, one)) ? 'change' : 'add',
        change: one.change ?? null,
        note: one.note ?? one.label ?? one.question ?? '',
      })),
      ...[...drops]
        .filter((key) => had.has(key))
        .map((key) => ({ noun: NOUN[name], name: key, act: 'drop', change: null, note: '' })),
    );
  }
  const story = lens === 'story' ? text(input.set?.text, 1000) : '';
  if (story) {
    next = { ...next, story: { ...next.story, text: story } };
    lines.push({ noun: 'user story', name: story, act: 'change', change: null, note: '' });
  }
  return { next, lines, lost };
}

const lensOnly = (impact, lens) => ({
  ...cleanImpact({}),
  ...Object.fromEntries(
    Object.keys(LISTS[lens])
      .filter((name) => name !== 'stories')
      .map((name) => [name, impact[name]]),
  ),
  ...(lens === 'story' ? { story: impact.story } : {}),
});

export function readChange({ root, session, lens, reads = null }, input) {
  const refused = refusal(session, lens);
  if (refused) {
    return { error: refused };
  }
  const title = text(input?.title, TITLE_MAX);
  if (!title) {
    return { error: 'Give "title": what changes, in one line.' };
  }
  const { waits: _waits, ...before } = { ...cleanImpact(session.impact ?? {}), ...session.impact };
  const { next, lines, lost } = changed(before, lens, input);
  if (lost.length > 0) {
    return { error: `The change was not offered:\n${lost.map((line) => `- ${line}`).join('\n')}` };
  }
  if (lines.length === 0) {
    return { error: 'The change is empty: give "set" or "drop".' };
  }
  const touched = new Set(lines.map(({ name }) => name));
  const past = new Map(list(before.files).map((one) => [one.path, one]));
  const facts = {
    ...repoFacts(root),
    root,
    screens: lens === 'ui' ? screensFor(session, { components: false }).map(({ id }) => id) : null,
  };
  const files = list(next.files).map((one) =>
    touched.has(one.path) || one.ok === false ? one : Object.assign({}, one, { read: true }),
  );
  const checked = checkImpact(cleanImpact({ ...next, files }), facts);
  const old = new Set(failures(lensOnly(checkImpact(cleanImpact(before), facts), lens)));
  const wrong = failures(lensOnly(checked, lens)).filter((why) => !old.has(why));
  if (wrong.length > 0) {
    return { error: `These items do not check. Fix them, then call again:\n${wrong.map((w) => `- ${w}`).join('\n')}` };
  }
  const opened = (one) =>
    touched.has(one.path)
      ? one.read && (one.change === 'new' || !reads || reads.has(one.path))
      : past.get(one.path)?.read;
  const impact = {
    ...checked,
    files: checked.files.map((one) => Object.assign({}, one, { read: opened(one) === true })),
  };
  return { title, lines, impact: { ...session.impact, ...pick(impact, lens), waits: waitsAfter(session, lens) } };
}

const pick = (impact, lens) => ({
  ...(lens === 'story' ? { story: impact.story } : {}),
  ...Object.fromEntries(
    Object.keys(LISTS[lens])
      .filter((name) => name !== 'stories')
      .map((name) => [name, impact[name]]),
  ),
});

function waitsAfter(session, lens) {
  const waits = session.impact ? list(session.impact.waits) : ['ui', 'story'];
  const left = waits.filter((one) => one !== lens);
  return left.length > 0 ? left : undefined;
}

export function acceptChange(ctx, { id, lens, input, reads, ask }) {
  const { home = homedir(), root } = ctx;
  const session = loadSession({ home, id });
  if (!session) {
    throw new PlanError(404, 'No such session.');
  }
  if (impactRunning(id) || session.state === 'thinking') {
    throw new PlanError(409, 'The planner still writes: accept this when it is done.');
  }
  const read = readChange({ root, session, lens, reads }, input);
  if (read.error) {
    throw new PlanError(409, read.error);
  }
  const impact = session.impact ? read.impact : { ...cleanImpact({}), ...read.impact };
  const choices = Object.fromEntries(
    Object.entries(session.choices ?? {}).filter(([key, option]) =>
      list(impact.decisions).some((one) => one.id === key && one.options.includes(option)),
    ),
  );
  const next = patchSession({
    home,
    id,
    patch: (s) => ({ impact, choices, signoff: withoutOld(s.signoff) }),
    revision: { by: 'planner', what: read.title, ask, reply: read.title, parts: [lens] },
  });
  offerCascade(ctx, { id, from: 'lens', what: read.title });
  return { rev: next.revisions.at(-1).n };
}

export function drawingFor(session, input) {
  const refused = refusal(session, 'ui');
  if (refused) {
    return { error: refused };
  }
  const ask = text(input?.ask, ASK_MAX);
  if (!ask) {
    return { error: 'Give "ask": what to draw or to change.' };
  }
  const wanted = text(input?.screen, 80);
  const all = screensFor(session);
  const found = all.find(({ id, title }) => id === wanted || title.toLowerCase() === wanted.toLowerCase());
  const from = Number(input?.from) || null;
  if (found) {
    return { screen: found, ask, from, fresh: false };
  }
  const title = text(input?.title, 80);
  const screen = title ? screenOf({ id: wanted, title }) : null;
  return screen
    ? { screen, ask, from: null, fresh: true }
    : {
        error: `No screen "${wanted}". The screens are ${all.map(({ id }) => id).join(', ')}. A new one needs "title".`,
      };
}

const PRIVATE = new Set(['ok', 'part', 'area']);
const lean = (one) =>
  Object.fromEntries(
    Object.entries(one).filter(
      ([key, value]) => !PRIVATE.has(key) && value !== null && value !== '' && value !== undefined,
    ),
  );
const shown = (one) =>
  one.ok === false ? { ...lean(one), wrong: one.why, why: undefined } : { ...lean(one), why: undefined };

export function drawingLines({ home, session }) {
  const screens = screensFor(session);
  return mockupsOf({ home, session }).map((mockup, at) => {
    const last = mockup.versions.at(-1)?.version;
    const file = last ? mockupFile({ home, id: session.id, screen: mockup.screen, v: last }) : null;
    return [
      `- ${mockup.screen}: "${screens[at].title}"`,
      mockup.running ? 'being drawn now' : null,
      last ? `latest version ${last} (${file})` : 'not drawn yet',
      mockup.approved ? `version ${mockup.approved} approved` : 'none approved',
    ]
      .filter(Boolean)
      .join(', ');
  });
}

export const standOf = (session, lens) => {
  if (!isWritten(session, lens)) {
    return 'not started';
  }
  return isSigned(session, lens)
    ? 'approved'
    : session.signoff?.[lens]
      ? 'changed since its approval'
      : 'not approved yet';
};

export function viewText({ home, session }, lens) {
  if (!VIEWS.includes(lens)) {
    return null;
  }
  const head = `${lensName[lens]}: ${standOf(session, lens)}.`;
  const drawings = lens === 'ui' ? ['Screens:', ...drawingLines({ home, session })] : [];
  if (!isWritten(session, lens)) {
    return [head, ...drawings].join('\n');
  }
  const { impact } = session;
  const lists = Object.fromEntries(Object.keys(LISTS[lens]).map((name) => [name, itemsOf(impact, name).map(shown)]));
  const open = lens === 'ui' ? openChoices(session).map((one) => `- not chosen yet: ${one.question}`) : [];
  const own = lens === 'story' ? { text: impact.story?.text, ...lists } : lists;
  return [head, ...drawings, JSON.stringify(own), ...open].join('\n');
}
