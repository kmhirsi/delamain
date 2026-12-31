import { h } from '../../shell/dom.mjs';
import { VIEW_NAMES } from '../../shell/seat.mjs';
import { heldFor, hostView } from '../contract/contract-host.mjs';
import { contractItems } from '../contract/contract-items.mjs';
import { unread } from './plan-lenses.mjs';
import { agreedChip } from '../ui/ui-seat.mjs';
import { asks } from './plan-pane.mjs';
import { waitBox } from './plan-wait.mjs';

const hosts = new Map();
const NOT_READ = 'The planner did not read this file';
let last = null;
let drawn = 0;

const list = (value) => (Array.isArray(value) ? value : []);

function sinceOf(session, part, { kind, at, drawing }) {
  const found = list(session.signatures?.[part]?.changes).find(
    (one) => (one.kind === kind && one.key === at[0]) || (drawing && one.key === drawing),
  );
  if (!found) {
    return null;
  }
  return found.kind === 'mockup' && found.change === 'removed'
    ? 'You took back its approval'
    : 'Changed since you approved it';
}

export function planItems(session, part) {
  const items = contractItems(session.impact, { screens: session.screens })[part];
  const skipped = new Set(
    list(session.impact?.files)
      .filter(unread)
      .map(({ path }) => path),
  );
  return items.map((one) => {
    const why = sinceOf(session, part, one) ?? (one.kind === 'file' && skipped.has(one.at[0]) ? NOT_READ : null);
    return Object.assign(one, { why });
  });
}

function hostOf(session, part) {
  const key = `${session.id}:${part}`;
  if (!hosts.has(key)) {
    hosts.set(key, h('div', { class: 'pf-seat', 'data-seat': part }));
  }
  return hosts.get(key);
}

function chipOf(item) {
  if (item.kind !== 'component') {
    return agreedChip(item);
  }
  const words = `${item.name}: today and proposed`;
  return h(
    'button',
    { type: 'button', class: 'ui-agreed uc-tag', 'data-uc': item.name, 'aria-label': words },
    agreedChip({ ...item, note: null, why: null }),
  );
}

export const seatHost = (session, part) => hosts.get(`${session.id}:${part}`) ?? null;

export function drawingsOf(session) {
  const out = {};
  for (const { screen, versions, approved } of list(session.mockups)) {
    const v = approved ?? list(versions).at(-1)?.version;
    const found = list(session.screens).find((one) => one.id === screen);
    if (v && found && !found.component) {
      out[screen] = {
        title: found.title,
        approved: Boolean(approved),
        src: `/plan/mockup.png?${new URLSearchParams({ id: session.id, screen, v: String(v) })}`,
      };
    }
  }
  return out;
}

function extrasOf(session, fx, part, sections) {
  const aim = asks(fx, part);
  const items = planItems(session, part);
  const held = heldFor(session.id, part);
  const { impact } = session;
  const drawings = part === 'story' ? drawingsOf(session) : {};
  if (sections) {
    drawn += 1;
  }
  return {
    key: JSON.stringify([
      session.id,
      part,
      impact,
      items.map(({ why, bad }) => [why, bad]),
      sections ? drawn : null,
      drawings,
    ]),
    drawings,
    onDrawing: (screen) => fx.pick?.('ui', null, screen),
    impact: impact ?? null,
    branch: null,
    items,
    held,
    title: VIEW_NAMES[part],
    lead: part === 'story' ? (impact?.story?.text ?? null) : null,
    top: () => [],
    foot: () => [],
    onPick: (one) => aim(one ? { name: one.name, title: one.title ?? one.name } : null),
    sections: sections ?? [],
    sectionsFirst: true,
    ...(part === 'ui' && { box: false, chipOf }),
  };
}

const NEXT = {
  ui: ['What changes on each screen', 'The screens to draw, and the parts on them.'],
  story: ['What changes for the person using it', 'New places, and new ways to reach them.'],
  code: ['What changes in the code to do that', 'Files, interfaces and assets.'],
};

export const lensEmpty = (session, part) =>
  Object.hasOwn(NEXT, part) && (!session.impact || list(session.impact.waits).includes(part));

export function syncSeat() {
  if (last?.host.isConnected) {
    void hostView(last.host, last.part, last.extras, { model: last.model(), redraw: syncSeat });
  }
}

export function seatStage(session, fx, part, sections = null, above = null) {
  const host = hostOf(session, part);
  last = { host, part, extras: extrasOf(session, fx, part, sections), model: () => fx.model?.() ?? null };
  queueMicrotask(syncSeat);
  if (!lensEmpty(session, part)) {
    return h('div', { class: 'pf-seated' }, above, host);
  }
  const [title, line] = NEXT[part];
  const works = Boolean(session.impactRunning || fx.impacting);
  return h(
    'div',
    { class: 'pf-seated', 'data-wait': part },
    host,
    waitBox(session, { title, line, act: works ? 'searching' : 'idle' }),
  );
}
