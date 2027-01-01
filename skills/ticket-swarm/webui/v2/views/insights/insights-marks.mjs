import { h, s } from '../../shell/dom.mjs';
import { orbCanvas } from '../../shell/orb-loop.mjs';
import { capital } from './viz.mjs';

const ROLES = {
  coder: ['Coder', 'Writes the source of a ticket'],
  tester: ['Tester', 'Writes the tests of a ticket'],
  reviewer: ['Reviewer', 'Checks a round against its ticket'],
  merger: ['Merger', 'Settles merge conflicts'],
  orchestrator: ['Orchestrator', 'Runs a whole feature'],
  optimizer: ['Optimizer', 'Splits or re-tiers a slow ticket'],
  demonstrator: ['Demonstrator', 'Proves a feature as a user'],
  'ui-reviewer': ['UI reviewer', 'Checks the UI against its mockup'],
  health: ['Health probe', 'Model checks of Health'],
  delamain: ['Delamain chat', 'The chat on every view'],
  chat: ['Plain chat', 'A chat with only the repo'],
  planner: ['Planner', 'Plan sessions and their questions'],
  designer: ['Designer', 'Mockups and UI checks of a plan'],
  lens: ['Impact lens', 'Architecture, UX and UI lenses of a plan'],
  mapper: ['Mapper', 'Runs that write the map and the stories'],
  'doc-review': ['Doc review', 'Reviews of the agent docs'],
  retro: ['Retro', 'The retro of this view'],
  'ticket-writer': ['Ticket writer', 'Writes the tickets of a plan'],
  'agent-editor': ['Agent editor', 'Edits an agent of the pipeline'],
};

const STAGES = {
  gates: 'Repo gates',
  review: 'Review',
  build: 'Build',
  merge: 'Merge',
  handoff: 'Handoff',
  'ui-review': 'UI review',
};

export const roleName = (role) => ROLES[role]?.[0] ?? capital(String(role ?? 'agent').replaceAll('-', ' '));

export const roleAbout = (role) => ROLES[role]?.[1] ?? '';

export const stageName = (stage) => STAGES[stage] ?? capital(String(stage));

export const roleTone = (kind) => (kind === 'webui' ? 'purple' : 'blue');

export const roleOrb = (role, kind, size = 20) =>
  orbCanvas({ role, tone: roleTone(kind), size, act: 'reasoning', still: true });

const ICONS = {
  overview: [
    ['rect', { x: 3, y: 3, width: 6, height: 6, rx: 1 }],
    ['rect', { x: 11, y: 3, width: 6, height: 6, rx: 1 }],
    ['rect', { x: 3, y: 11, width: 6, height: 6, rx: 1 }],
    ['rect', { x: 11, y: 11, width: 6, height: 6, rx: 1 }],
  ],
  spend: [
    ['circle', { cx: 10, cy: 10, r: 7 }],
    [
      'path',
      {
        d: 'M12.3 7.5c-.5-.8-1.3-1.1-2.3-1.1-1.3 0-2.3.7-2.3 1.8 0 2.5 4.8 1.1 4.8 3.7 0 1.1-1.1 1.8-2.5 1.8-1.1 0-2-.4-2.5-1.3M10 5v10',
      },
    ],
  ],
  rounds: [['path', { d: 'M16 10a6 6 0 11-2-4.5M14.5 2.5v3.3h-3.3' }]],
  agents: [
    ['circle', { cx: 10, cy: 4.5, r: 2 }],
    ['circle', { cx: 4.5, cy: 14.5, r: 2 }],
    ['circle', { cx: 15.5, cy: 14.5, r: 2 }],
    ['path', { d: 'M9 6.3l-3.6 6.4M11 6.3l3.6 6.4M6.5 14.5h7' }],
  ],
  features: [
    ['rect', { x: 2.5, y: 3, width: 15, height: 14, rx: 2 }],
    ['path', { d: 'M7.5 3v14M12.5 3v14M4.5 6.5h1M9.5 6.5h1M9.5 9.5h1M14.5 6.5h1' }],
  ],
  lessons: [
    [
      'path',
      {
        d: 'M7.5 14.5h5M8 17h4M10 2.5a5 5 0 00-3 9c.5.4.8 1 .8 1.6h4.4c0-.6.3-1.2.8-1.6a5 5 0 00-3-9z',
      },
    ],
  ],
  gate: [['path', { d: 'M10 2.5l6 2.2v4.6c0 3.7-2.5 6.7-6 8.2-3.5-1.5-6-4.5-6-8.2V4.7zM7.3 10l1.9 1.9 3.5-3.8' }]],
  tag: [
    ['path', { d: 'M3 3.5h6.5L17 11l-6 6-7.5-7.5z' }],
    ['circle', { cx: 6.8, cy: 6.8, r: 1.1 }],
  ],
  warn: [['path', { d: 'M10 3l7.5 13h-15zM10 8v4M10 14v.5' }]],
};

export const mark = (name) =>
  s(
    'svg',
    { class: 'gi', viewBox: '0 0 20 20', 'aria-hidden': 'true' },
    ...ICONS[name].map(([tag, props]) => s(tag, props)),
  );

export const usd = (n) => (n >= 100 ? `$${Math.round(n)}` : `$${(n ?? 0).toFixed(2)}`);

export const minutes = (ms) => (ms >= 60e3 ? `${(ms / 60e3).toFixed(1)} min` : `${Math.round((ms ?? 0) / 1e3)} s`);

const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const WEEKDAY = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const CLOCK = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });

const dateOf = (text) => new Date(text.length === 10 ? `${text}T12:00:00Z` : text);

export const dayName = (text) => (text ? DAY.format(dateOf(text)) : '');

export const weekdayName = (text) => (text ? WEEKDAY.format(dateOf(text)).replace(',', '') : '');

export const clockOf = (text) => (text ? CLOCK.format(new Date(text)) : '');

export const bar = (fraction, kind, room = 60) =>
  h('span', {
    class: kind === 'webui' ? 'bar ui' : 'bar',
    style: `width:${Math.max(1, Math.round(room * fraction))}%`,
    'aria-hidden': 'true',
  });
