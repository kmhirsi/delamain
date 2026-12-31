import { drawBranchButton, drawBranchMenu, drawBranchNote } from '../../shell/branch-menu.mjs';
import { ICONS, LOGOS, h, icon, s } from '../../shell/dom.mjs';
import { LANGUAGES, logoOf } from '../codebase/codebase-language.mjs';
import { LANGUAGE_LOGOS, PLATFORM_LOGOS, logoFile } from '../home/home-logos.mjs';
import { STATES, humanCoin, orb, pips, stateMark, stepMark, tierBadge, tierName } from '../../shell/marks.mjs';
import { failureOf } from '../../shell/failure.mjs';
import { row as healthRow } from '../health/health.mjs';
import { gateMark } from '../feature/gate-mark.mjs';
import { queueBubble } from '../feature/node.mjs';
import { drawInboxTray } from '../../shell/inbox-tray.mjs';
import { drawProviderMenu } from '../../shell/provider-menu.mjs';
import { providerTag } from '../../shell/provider-mark.mjs';
import { renderMarkdown } from '../../shell/markdown.mjs';
import { repoMenu } from '../../shell/repo-menu.mjs';
import { shift } from '../../shell/drag.mjs';
import { ORBIT, crewSpots } from '../../shell/orbit-model.mjs';
import { petSees } from '../../shell/pet-context.mjs';
import { uiContext } from './ui-context.mjs';
import { strand } from '../../shell/strand.mjs';
import { open, par, seat, seq } from '../../shell/strand-tree.mjs';
import {
  askCard,
  noteLine,
  sayBlock,
  sendButton,
  shownLink,
  talkComposer,
  talkHead,
  talkInput,
  talkLog,
  workBlock,
  youBubble,
} from '../../shell/talk.mjs';
import { undoToast } from '../../shell/toast.mjs';
import { tunnelScene } from '../../shell/tunnel.mjs';
import { drawUsagePanel } from '../../shell/usage-panel.mjs';
import { APPROVAL, BASELINE, KEPT } from './ui-exceptions.mjs';
import { MARK_FILE, construction, lockup, lockupSvg, mark } from './ui-mark.mjs';
import { assetRow, check, rich, rules, section, sectionRail, tile } from './ui-parts.mjs';
import { KINDS, countsOf, handWritten, rulesOf } from './ui-ratchet.mjs';
import { draftSlot } from './ui-draft.mjs';
import { readScale, readTokens } from './ui-read.mjs';
import { revealSection } from './ui-rail.mjs';
import { isSeatOf, revealSeat, seatFeature, seatRoot, uiSeat } from './ui-seat.mjs';
import { renderSpec } from './ui-spec.mjs';
import { STATIONS } from '../../../plan/plan-stations.mjs';
import { GROUPS, SCALE, SCHEMES, SURFACES, allTokens, auditOf, cssOf, hexOf, jsonOf, measure } from './ui-tokens.mjs';

const RAIL = [
  [
    'Identity',
    [
      ['mark', 'Mark'],
      ['lockups', 'Wordmark and lockups'],
    ],
  ],
  [
    'Foundations',
    [
      ['colour', 'Colour'],
      ['type', 'Type'],
      ['space', 'Space and shape'],
    ],
  ],
  [
    'Expression',
    [
      ['components', 'Components'],
      ['orbs', 'Orbs and the gate'],
      ['motion', 'Motion and sound'],
      ['words', 'Words'],
    ],
  ],
  ['Files', [['assets', 'Assets']]],
  ['Exceptions', [['exceptions', 'Approved exceptions']]],
];
const THEMES = [
  ['system', 'System'],
  ['light', 'Light'],
  ['dark', 'Dark'],
];
const THEME_KEY = 'webui.theme';
const SAID = 1600;

function markSection() {
  const sizes = [
    [16, '16'],
    [20, '20 · title bar'],
    [24, '24'],
    [32, '32 · favicon'],
    [48, '48'],
    [64, '64 · docs'],
  ];
  return section(
    'mark',
    'Mark',
    'Three hexagon cells, one per model tier, rising from Tier 1 to Tier 2 to Tier 3. The Tier 3 cell carries the dot.',
    h(
      'div',
      { class: 'ui-mark-stage' },
      h(
        'figure',
        { class: 'ui-mark-big' },
        construction(),
        h('figcaption', {}, 'Box 48 × 48 · gutter 2.6 · cells 15, 19 and 24 wide'),
      ),
      h(
        'div',
        { class: 'ui-mark-notes' },
        h(
          'div',
          { class: 'ui-sizes' },
          ...sizes.map(([px, text]) => h('figure', {}, mark({ px }), h('figcaption', {}, text))),
        ),
        rules(
          'The cells sit in a box of 48 × 48 with 2.6 units between them. The box is the clear space: nothing else comes inside it.',
          '16 px is the smallest size. Below it the gutters close and the dot is lost.',
          'The mark rests still. It pulses, Tier 1 then Tier 2 then Tier 3, only while a run is live, and never under `prefers-reduced-motion`.',
          'The brand colours (`--brand-tier-1`, `--brand-tier-2`, `--brand-tier-3`) are for the mark alone. A ticket, an orb and a chart keep the tier colours.',
        ),
      ),
    ),
    h('h3', {}, 'Where it goes, and what not to do'),
    h(
      'div',
      { class: 'ui-tiles' },
      tile({
        show: mark({ px: 40 }),
        name: 'Chrome',
        text: 'The title bar and the tab of the browser.',
        verdict: 'yes',
        bg: 'chrome',
      }),
      tile({
        show: mark({ px: 40 }),
        name: 'Canvas',
        text: 'An empty view, a page of the docs.',
        verdict: 'yes',
        bg: 'canvas',
      }),
      tile({ show: mark({ px: 40 }), name: 'Panel', text: 'A card or a dialog.', verdict: 'yes' }),
      tile({
        show: mark({ px: 40, class: 'one-colour' }),
        name: 'One colour',
        text: 'The tiers are the mark. Not even blue.',
        verdict: 'no',
      }),
      tile({
        show: mark({ px: 40, class: 'turned' }),
        name: 'Turned',
        text: 'Tier 1 stays bottom left, Tier 3 at the right.',
        verdict: 'no',
      }),
      tile({
        show: mark({ px: 40 }),
        name: 'On a colour',
        text: 'Only chrome, canvas or panel behind it.',
        verdict: 'no',
        bg: 'tint',
      }),
      tile({
        show: mark({ px: 40, class: 'outlined' }),
        name: 'Outlined',
        text: 'The cells are solid.',
        verdict: 'no',
      }),
      tile({
        show: mark({ class: 'stretched', stretch: true }),
        name: 'Stretched',
        text: 'Always square.',
        verdict: 'no',
      }),
    ),
  );
}

function lockupSection() {
  return section(
    'lockups',
    'Wordmark and lockups',
    '`DELAMAIN` in the UI face: bold, capitals, tracked 0.14 em. The mark goes before it. One lockup for one place.',
    h(
      'div',
      { class: 'ui-tiles ui-lockups' },
      tile({
        show: lockup(),
        name: 'Horizontal',
        text: 'The title bar, a README, a slide.',
        verdict: 'yes',
        bg: 'chrome',
      }),
      tile({
        show: lockup({ stacked: true }),
        name: 'Stacked',
        text: 'A square place: a card, a social image.',
        verdict: 'yes',
      }),
      tile({
        show: mark({ px: 36 }),
        name: 'Mark alone',
        text: 'The favicon, an avatar, a place under 120 px wide.',
        verdict: 'yes',
      }),
      tile({
        show: h('span', { class: 'ui-tab' }, mark({ px: 16 }), 'Delamain'),
        name: 'Browser tab',
        text: 'The same file. The title of the tab is the app, not the view.',
        verdict: 'yes',
        bg: 'canvas',
      }),
    ),
    rules(
      'The wordmark is the brand only. In a sentence the product is "Delamain", with one capital.',
      'On a phone the title bar keeps the mark at 20 px and the wordmark gets smaller before it wraps.',
      'No tagline sits in the lockup. The sentence of the product is in the docs.',
    ),
  );
}

function colourRow(row) {
  return h(
    'tr',
    { 'data-token': row.token },
    h(
      'td',
      { class: 'ui-chips' },
      ...SCHEMES.map((scheme) =>
        h('i', { class: 'ui-chip', style: `color-scheme: ${scheme}; --c: var(--${row.token})` }),
      ),
    ),
    h('th', { scope: 'row', 'data-name': '' }, h('code', {}, `--${row.token}`)),
    h('td', {}, row.meaning),
    ...SCHEMES.map((scheme) =>
      h('td', { 'data-label': scheme === 'light' ? 'Light' : 'Dark' }, check(scheme, row[scheme], row.need)),
    ),
  );
}

function colourSection(rows) {
  const table = (group) =>
    h(
      'table',
      { class: 'ui-colours' },
      h('caption', {}, group.name),
      h(
        'thead',
        {},
        h(
          'tr',
          {},
          h('th', { scope: 'col' }, h('span', { class: 'sr-only' }, 'Colour in light and in dark')),
          h('th', { scope: 'col' }, 'Token'),
          h('th', { scope: 'col' }, 'Meaning, and nothing else'),
          h('th', { scope: 'col' }, 'Light, worst'),
          h('th', { scope: 'col' }, 'Dark, worst'),
        ),
      ),
      h('tbody', {}, ...rows.filter((row) => row.group === group.id).map(colourRow)),
    );
  return section(
    'colour',
    'Colour',
    'One colour has one meaning. Text never uses a state colour alone: an icon or a word goes with it. Each value is read from the stylesheet and measured on each colour it sits on in its theme (the canvas, a panel and a raised control; the solid state colours for --on-solid), and the worst is shown: text needs 4.5:1, the mark 3:1.',
    ...GROUPS.map(table),
    h(
      'p',
      { class: 'ui-note' },
      'A tier colour shows on four things only: the label of the tier, the orb of an agent on it, its seat on a strand while it works, and its series in a chart.',
    ),
    h('h3', {}, 'Surfaces'),
    h(
      'div',
      { class: 'ui-surfaces' },
      ...SURFACES.map(([token, use]) =>
        h(
          'figure',
          { class: 'ui-surface', 'data-token': token },
          h('i', { style: `--c: var(--${token})` }),
          h('figcaption', { 'data-name': '' }, h('code', {}, `--${token}`), use),
        ),
      ),
    ),
  );
}

const scaled = (scale, token) => `--${token} ${scale[token] || '(not read)'}`;

const pixels = (length) => (length.endsWith('rem') ? Number.parseFloat(length) * 16 : Number.parseFloat(length));

function typeSection(scale) {
  const specimens = [
    [
      'Wordmark',
      h('span', { class: 'brand-name' }, 'Delamain'),
      `700 · ${scaled(scale, 'wordmark')} · 0.14 em · capitals`,
    ],
    ['View title', h('span', { class: 'ui-t-title' }, 'Agents'), `600 · ${scaled(scale, 'text-title')}`],
    ['Section', h('span', { class: 'ui-t-section' }, 'Run settings'), `600 · ${scaled(scale, 'text-section')}`],
    [
      'Body',
      'Each limit moves one step at a time, and the run follows at once.',
      `400 · ${scaled(scale, 'text-body')} / 1.4`,
    ],
    [
      'Small',
      h('span', { class: 'ui-t-small' }, 'Numbers of the last 30 days'),
      `400 · ${scaled(scale, 'text-small')} · muted`,
    ],
    [
      'Section label',
      h('span', { class: 'ui-label' }, 'Context at spawn'),
      `600 · ${scaled(scale, 'text-label')} · 0.06 em · capitals`,
    ],
    [
      'Machine',
      h('span', { class: 'mono' }, 'parent/12 · #318 · $0.24 · 00:14 · npm run check'),
      `mono · ${scaled(scale, 'text-small')}`,
    ],
    [
      'Key',
      h('span', {}, h('kbd', {}, 'Ctrl K'), ' ', h('kbd', {}, 'Esc')),
      `mono · ${scaled(scale, 'text-label')} · raised`,
    ],
  ];
  return section(
    'type',
    'Type',
    'Two faces, both of the system, so no font is shipped. The UI face (`Segoe UI Variable Text`, then the system font) is for words. The mono face (`Cascadia Code`, then the system mono) is for what a machine wrote: ids, refs, commands, paths, money and time.',
    h(
      'dl',
      { class: 'ui-specimens' },
      ...specimens.map(([what, shown, how]) =>
        h('div', {}, h('dt', {}, what), h('dd', {}, shown), h('dd', { class: 'ui-how' }, how)),
      ),
    ),
    rules(
      'Sentence case everywhere: titles, buttons, labels, chips. Capitals only in the wordmark and in a section label.',
      'A number a person compares is in the mono face, so the columns line up: costs, counts, times.',
      'No italics. Emphasis is weight 600, or a colour with a meaning.',
    ),
  );
}

const card = (label, ...body) => h('div', { class: 'ui-card' }, h('h3', { class: 'ui-label' }, label), ...body);

function spaceSection(scale) {
  return section(
    'space',
    'Space and shape',
    'A grid of 4 px, from `--space-1` to `--space-8`, with a half step for a small control. A radius per kind of thing. Two line weights. Depth comes from the surface; only what floats over the page has a shadow. Each value is read from the stylesheet, and a stylesheet writes these tokens, never a length of its own.',
    h(
      'div',
      { class: 'ui-shape' },
      card(
        'Grid',
        h(
          'div',
          { class: 'ui-ruler' },
          ...SCALE.space.map(([token]) =>
            h(
              'figure',
              { title: `${scaled(scale, token)}`, 'data-token': token },
              h('i', { style: `width: var(--${token}); height: var(--${token})` }),
              h('figcaption', { 'data-name': '' }, String(pixels(scale[token] ?? ''))),
            ),
          ),
        ),
        h(
          'p',
          { class: 'ui-note' },
          'Gaps of 4, 8 and 12 inside a control; 12 and 16 between parts; 16 around a view; 24 and 32 between sections. 2 only inside a small control.',
        ),
      ),
      card(
        'Radius',
        h(
          'div',
          { class: 'ui-radii' },
          ...SCALE.radius.map(([token, use]) =>
            h(
              'figure',
              {},
              h('i', { style: `border-radius: var(--${token})` }),
              h(
                'figcaption',
                {},
                h('code', {}, `--${token}`),
                h('span', {}, `${pixels(scale[token] ?? '')} px · ${use}`),
              ),
            ),
          ),
        ),
      ),
      card(
        'Line and depth',
        h(
          'div',
          { class: 'ui-lines' },
          h(
            'figure',
            {},
            h('i', { class: 'ui-line-one' }),
            h(
              'figcaption',
              {},
              h('code', {}, '1px'),
              h('span', {}, 'A line: `--line`, or `--line-soft` inside a card'),
            ),
          ),
          ...SCALE.line.map(([token, use]) =>
            h(
              'figure',
              {},
              h('i', { class: 'ui-line-bar' }),
              h(
                'figcaption',
                {},
                h('code', {}, `--${token}`),
                h('span', {}, `${pixels(scale[token] ?? '')} px · ${use}`),
              ),
            ),
          ),
          ...SCALE.shadow.map(([token, use]) =>
            h(
              'figure',
              {},
              h('i', { class: 'ui-line-float' }),
              h('figcaption', {}, h('code', {}, `--${token}`), h('span', {}, use)),
            ),
          ),
        ),
      ),
    ),
  );
}

const chip = (tone, text, fill = null) => h('span', { class: 'chip', 'data-tone': tone, 'data-fill': fill }, text);
const node = (tone, title, text, held) =>
  h(
    'span',
    { class: `ui-node${held ? ' held' : ''}`, style: `--tone: var(--${tone})` },
    h('b', {}, title),
    h('span', {}, text),
  );

const BRANCH_WHY =
  'The branch beside the repo name, drawn by the title bar itself: a branch that is not checked out gets an amber chip, in the bar and in the head of Codebase. Its menu lists the local branches, says which views follow, and checks nothing out; on a phone it is Switch branch in the command box.';

const STRIP_WHY =
  'One line under the title bar, owned by the shell, while the tab views a branch that is not checked out: Home, Health and Architecture show that branch, read from git, and the other views say they show the checkout. A quiet line, not a warning; its button goes back to the checkout. On Health, a row that is the same on every branch wears the grey this machine chip.';

const MARKDOWN_SAMPLE = [
  '### Round 2',
  '',
  'The tester found **one** gap: the `--bar` token was missing.',
  '',
  '- add the token to `shell.css`',
  '- run `npm run check`',
  '',
  '> Keep the radius of a card at 12 px.',
].join('\n');

const step = (id, name, role, state, more = {}) => seat({ id, name, role, state, model: 'tier2', ...more });

const nothing = () => {};

function strandSamples() {
  const coder = step('coder', 'Coder', 'coder', 'done', { subs: ['4m'] });
  const tester = step('tester', 'Tester', 'tester', 'done', { model: 'tier1', subs: ['3m'] });
  const gates = step('gates', 'Gates', 'runner', 'now', { act: 'testing', progress: 0.62, subs: ['62%'] });
  const reviewer = step('review', 'Reviewer', 'reviewer', 'todo', { model: 'tier3' });
  const land = seat({ id: 'land', name: 'Land', state: 'todo', dot: true });
  const more = seat({ id: 'more', name: 'Add', ghost: true, state: 'todo', onAdd: nothing });
  const team = seq(par(coder, tester), gates, reviewer, land);
  const editor = seq(open('first', nothing), par(coder, tester, more), open('next', nothing), reviewer, land);
  return [
    strand(team, { id: 'ui-team', size: 'm', w: 420, backs: [{ from: 'review', tone: 'red', text: 'Round 1' }] }),
    strand(team, { id: 'ui-team', size: 's', w: 240 }),
    strand(editor, { id: 'ui-editor', size: 'm', w: 420 }),
  ];
}

const AGO = (minutes) => new Date(Date.now() - minutes * 60e3).toISOString();
const SOON = (minutes) => new Date(Date.now() + minutes * 60e3).toISOString();
const PR_SAMPLE = 'https://github.com/owner/name/pull/9';

function trayOf(data) {
  const el = h('div', { class: 'popover ui-tray' });
  drawInboxTray(el, data, { post: () => Promise.resolve(true), sample: true });
  return el;
}

function trayPictures() {
  const model = {
    inbox: [
      {
        id: 'p12|permission',
        kind: 'permission',
        key: 'p12',
        ticket: 15,
        title: 'Allow npm install',
        reason: 'The coder wants to run it in its worktree.',
        at: AGO(7),
        deadline: SOON(24),
        fallback: 'Deny',
        answers: [
          { label: 'Allow', action: { action: 'allow', key: 'p12' } },
          { label: 'Deny', action: { action: 'deny', key: 'p12' } },
        ],
      },
      {
        id: 'p12|question',
        kind: 'question',
        key: 'p12',
        ticket: 16,
        title: 'Keep the old route?',
        reason: 'The tester found two routes.',
        at: AGO(52),
        answers: [{ label: 'Keep it', action: { action: 'answer', key: 'p12' } }],
      },
      {
        id: 'p9|pr',
        kind: 'pr',
        key: 'p9',
        ticket: null,
        title: 'Dark mode',
        reason: 'All 4 tickets are done.',
        at: AGO(130),
        answers: [{ label: 'Review PR', action: { url: PR_SAMPLE } }],
      },
    ],
    shipped: [{ n: 8, title: 'Remember the layout', total: 3, rounds: 4, costUsd: 2.4, closedAt: AGO(95) }],
    hive: { optimizers: [{ key: 'p12', ticket: 17, since: AGO(12), reason: 'It ran for 3 rounds' }] },
  };
  return [trayOf(model), trayOf({ inbox: [], shipped: [], hive: {} })];
}

const okAnswer = (body) => ({ ok: true, json: () => Promise.resolve(body) });

function repoPictures() {
  const repos = [
    { name: 'delamain', root: 'C:\\Users\\demo\\Documents\\repos\\delamain', current: true, running: true },
    { name: 'tracker', root: 'C:\\Users\\demo\\Documents\\repos\\tracker', current: false, running: true },
    { name: 'notes', root: 'C:\\Users\\demo\\Documents\\repos\\notes', current: false, running: false },
  ];
  const dir = 'C:\\Users\\demo\\Documents\\repos';
  const folders = {
    dir,
    parent: 'C:\\Users\\demo\\Documents',
    repo: false,
    roots: ['C:\\', 'D:\\'],
    more: 0,
    folders: [
      { name: 'delamain', path: `${dir}\\delamain`, repo: true },
      { name: 'notes', path: `${dir}\\notes`, repo: true },
      { name: 'scratch', path: `${dir}\\scratch`, repo: false },
      { name: 'tracker', path: `${dir}\\tracker`, repo: true },
    ],
  };
  const ask = (url) => {
    if (url === '/repos') {
      return Promise.resolve(okAnswer({ repos }));
    }
    if (url.startsWith('/repos/folders')) {
      return Promise.resolve(okAnswer(folders));
    }
    return Promise.resolve({
      ok: false,
      json: () => Promise.resolve({ error: 'There is no git repo in that folder.' }),
    });
  };
  const menu = (refuse) => {
    const el = h('div', { class: 'popover ui-repo-pop' });
    const { draw, browse } = repoMenu(el, { ask, go() {} });
    void Promise.all([draw(), browse()]).then(() => {
      if (refuse) {
        el.querySelector('.repo-path').value = 'C:\\no\\repo';
        el.querySelector('form').dispatchEvent(new Event('submit', { cancelable: true }));
      }
    });
    return el;
  };
  return [menu(false), menu(true)];
}

const NOW_PLUS = (hours) => new Date(Date.now() + hours * 3600e3).toISOString();

const PLAN_PROVIDERS = [
  { id: 'claude', displayName: 'Claude Code' },
  { id: 'antigravity', displayName: 'Antigravity' },
];

const windowOf = (name, used, extra) => ({ name, used, spendUsd: used * 40, resetsAt: NOW_PLUS(4), ...extra });

const planModel = (windows) => ({
  providers: PLAN_PROVIDERS,
  defaultProvider: 'claude',
  backupProvider: 'antigravity',
  planUsage: [{ provider: 'claude', weekUsd: 31.4, windows }],
  status: { providers: [{ provider: 'claude', spendPerHour: 3.2 }] },
});

function usagePanelOf(data, chosen) {
  const el = h('div', { class: 'popover ui-usage-pop' });
  const inner = h('div', { class: 'ui-usage' });
  drawUsagePanel(inner, data, { sample: true, chosen });
  el.append(inner);
  return el;
}

function usagePictures() {
  return [
    usagePanelOf(
      planModel([
        windowOf('five_hour', 0.42, { pauseAt: 90 }),
        windowOf('seven_day', 0.78),
        windowOf('seven_day_opus', 0.3),
      ]),
      'claude',
    ),
    usagePanelOf(planModel([windowOf('five_hour', 0.93, { pauseAt: 90 }), windowOf('seven_day', 0.96)]), 'claude'),
    usagePanelOf(planModel([]), 'antigravity'),
  ];
}

const tiersOf = (listed) => [
  { tier: 'tier1', model: 'tier1', label: 'Tier 1', listed: true },
  { tier: 'tier2', model: 'tier2', label: 'Tier 2', listed: true },
  { tier: 'tier3', model: 'tier3', label: 'Tier 3', listed },
];

function providerMenuOf(providers, defaultProvider) {
  const el = h('div', { class: 'popover ui-provider-pop' });
  drawProviderMenu(el, { providers, defaultProvider }, () => Promise.resolve(true));
  return el;
}

function providerPictures() {
  const claude = { id: 'claude', displayName: 'Claude Code', available: true, models: tiersOf(true) };
  const antigravity = {
    id: 'antigravity',
    displayName: 'Antigravity',
    available: false,
    reason: 'its CLI is not on the PATH',
    fix: 'agy --version',
    models: [],
  };
  const turbo = {
    ...antigravity,
    available: true,
    reason: null,
    mode: 'turbo',
    models: tiersOf(false),
    modelsSource: 'defaults',
  };
  return [providerMenuOf([claude, antigravity], 'claude'), providerMenuOf([claude, turbo], 'antigravity')];
}

const CREW = [
  { role: 'coder', model: 'sonnet', ticket: 315 },
  { role: 'tester', model: 'haiku', ticket: 315 },
  { role: 'reviewer', model: 'opus', ticket: 316, amber: true },
];

function orbitMember(key, label, face, minis) {
  const spots = crewSpots(minis.length);
  const rail = s('circle', { class: 'orbit-track', cx: 0, cy: 0, r: ORBIT.crew });
  return h(
    'div',
    { class: 'orbit-member ui-orbit-member' },
    s('svg', { class: 'orbit-crew-ring', 'aria-hidden': 'true' }, rail),
    h('button', { type: 'button', class: 'orbit-orb', 'aria-label': label }, h('span', { class: 'orbit-face' }, face)),
    ...minis.map(({ model, role, amber }, i) => {
      const dots = orb({ model, role, size: ORBIT.mini, floats: true, halo: amber ? 'stuck' : null });
      const el = h('button', { type: 'button', class: 'orbit-mini', 'aria-label': role }, dots);
      shift(el, spots[i]);
      return el;
    }),
    h('span', { class: 'orbit-label' }, h('b', {}, key)),
  );
}

function orbitPictures() {
  const orchestrator = orbitMember(
    '#312',
    'Orchestrator #312',
    orb({ model: 'opus', role: 'orchestrator', size: ORBIT.orb, act: 'idle', floats: true, halo: 'call' }),
    CREW,
  );
  const ask = h(
    'div',
    { class: 'orbit-peek ui-orbit-peek', 'data-kind': 'ask' },
    h('header', { class: 'orbit-peek-head' }, icon('question'), h('b', {}, 'Orchestrator #312 asks')),
    h('p', { class: 'orbit-peek-detail' }, 'Ship the graph ticket now, or wait for the layout fix to land first?'),
    h(
      'div',
      { class: 'orbit-peek-answers' },
      h('button', { type: 'button', class: 'primary' }, 'Ship now'),
      h('button', { type: 'button' }, 'Wait'),
    ),
    h(
      'div',
      { class: 'orbit-peek-acts' },
      h('button', { type: 'button', class: 'ghost' }, 'Open'),
      h('button', { type: 'button', class: 'ghost' }, 'Later'),
    ),
  );
  const crew = h(
    'div',
    { class: 'orbit-peek ui-orbit-peek' },
    h(
      'header',
      { class: 'orbit-peek-head' },
      orb({ model: 'opus', role: 'reviewer', size: 20, act: 'reading' }),
      h('b', {}, 'reviewer'),
      h('a', { href: '#ui/components' }, '#316'),
    ),
    h(
      'dl',
      { class: 'orbit-peek-facts' },
      h('dt', {}, 'Doing'),
      h('dd', {}, 'Using Read on src/graph.ts'),
      h('dt', {}, 'Ticket'),
      h('dd', { 'data-amber': '' }, 'Waits for a permission'),
      h('dt', {}, 'Model'),
      h('dd', { class: 'mono' }, 'opus · high'),
    ),
    h(
      'div',
      { class: 'orbit-peek-acts' },
      h('button', { type: 'button', class: 'primary' }, 'Message orchestrator #312'),
    ),
  );
  return [h('div', { class: 'ui-orbit' }, orchestrator, ask, crew)];
}

const CHAT_WORK = {
  title: 'Read 3 files',
  steps: [
    { title: 'Read ui.mjs', state: 'ok', result: '' },
    { title: 'Read talk.mjs', state: 'ok', result: '' },
    { title: 'Run the tests', state: 'fail', result: '1 test failed' },
  ],
};
const CHAT_RUNNING = { title: 'Reading the Plan view', steps: [{ title: 'Read plan.mjs', state: 'run' }] };
const CHAT_QUESTION = {
  id: 'q1',
  state: 'open',
  title: 'It wants to ask you: Copies',
  questions: [
    {
      text: 'The lint gate reads the copied skills. What should it do with them?',
      head: 'Copies',
      several: false,
      options: [
        { value: 'Leave them out', label: 'Leave them out', note: 'Your own code stays as strict.', best: true },
        { value: 'Keep them in', label: 'Keep them in', note: 'The gate stays red.', best: false },
      ],
    },
  ],
};
const CHAT_ASK = { id: 'a1', state: 'open', title: 'It wants to run npm test', detail: 'npm test', always: true };

function chatPictures() {
  const thread = talkLog({ 'aria-live': null });
  thread.append(
    youBubble({ text: 'Why did the Plan view reload?', attach: [{ kind: 'view', label: 'Plan' }] }),
    sayBlock('The draft **saved** twice. See `plan.mjs`.'),
    workBlock(CHAT_WORK, 'done'),
    workBlock(CHAT_RUNNING, 'run'),
    askCard(CHAT_ASK),
    askCard(CHAT_QUESTION),
    askCard({ ...CHAT_ASK, id: 'a2', state: 'yes' }),
    shownLink({ view: '#plan', why: 'the draft' }),
    noteLine('The chat stopped: the Provider is offline.', 'bad'),
  );
  const input = talkInput({ placeholder: 'Message Delamain', 'aria-label': 'Message' });
  const compose = talkComposer({
    input,
    send: sendButton({ onSend: () => {} }),
    foot: h('small', { class: 'muted' }, 'Enter sends, Shift+Enter a new line'),
  });
  const chat = h(
    'div',
    { class: 'ui-chat' },
    talkHead({ role: 'Planner', model: 'opus', acts: h('button', { type: 'button', class: 'ghost' }, 'New chat') }),
    thread,
    compose,
  );
  const heads = h(
    'div',
    { class: 'ui-chat-heads' },
    talkHead({ role: 'Home', model: 'sonnet' }),
    talkHead({ role: 'Agents', model: 'sonnet', working: true }),
    talkHead({ role: 'Orchestrator #312', model: 'opus' }),
  );
  return [chat, heads];
}

function branchSample() {
  const head = {
    sha: '3f9c2a14e0',
    current: 'feat/ui-rules',
    default: 'main',
    branches: [
      { name: 'feat/ui-rules', sha: '3f9c2a14e0' },
      { name: 'main', sha: '8b71d0c5aa' },
      { name: 'fix/board-sync', sha: 'c04e9f2b13' },
    ],
  };
  const storage = { getItem: () => 'main', setItem() {}, removeItem() {} };
  const button = h('button', { type: 'button', class: 'mono repo branch' });
  drawBranchButton(button, head, storage);
  const menu = h('div', { class: 'popover ui-branch-pop' });
  drawBranchMenu(menu, head, { storage });
  return [
    h('div', { class: 'titlebar ui-titlebar' }, h('span', { class: 'mono ui-titlebar-repo' }, 'delamain'), button),
    menu,
  ];
}

function stripSample() {
  const head = {
    sha: '3f9c2a14e0',
    current: 'main',
    default: 'main',
    branches: [
      { name: 'main', sha: '3f9c2a14e0' },
      { name: 'feat/ui-rules', sha: '8b71d0c5aa' },
    ],
  };
  const storage = { getItem: () => 'feat/ui-rules', setItem() {}, removeItem() {} };
  const strip = (view) => {
    const el = h('div', { class: 'branch-note ui-branch-note', role: 'note' });
    drawBranchNote(el, head, view, { storage });
    return el;
  };
  return [
    strip('health'),
    strip('agents'),
    h(
      'section',
      { class: 'health-group ui-branch-row' },
      h(
        'ul',
        {},
        healthRow({
          id: 'node',
          group: 'tools',
          status: 'pass',
          title: 'Node on the PATH',
          detail: 'v22.21.1',
          machine: true,
        }),
      ),
    ),
  ];
}

const TUNNEL_STATES = [
  ['off', 'A PC, a tunnel and a phone, all grey: Remote control is off'],
  ['on', 'The PC and the tunnel are lit, the phone is grey: Remote control is on and no phone is connected'],
  ['connected', 'Light runs through the tunnel between the PC and the phone: a phone is connected'],
];

const tunnelPictures = () =>
  TUNNEL_STATES.map(([state, words]) => {
    const scene = tunnelScene();
    scene.set(state, words);
    return scene.el;
  });

function componentsSection() {
  const samples = [
    [
      'Buttons',
      [
        h('button', { type: 'button' }, 'Pause'),
        h('button', { type: 'button', class: 'primary' }, 'New feature'),
        h('button', { type: 'button', class: 'ghost' }, 'Discard'),
        h('button', { type: 'button', disabled: true }, 'Retry'),
        h('button', { type: 'button', 'data-size': 'small' }, 'Add rule'),
        h('button', { type: 'button', class: 'toggle', 'aria-pressed': 'true' }, 'Table view'),
      ],
      'One primary button per screen. A button says the verb. A small one sits in a dense row. A pressed one shows that it was sent until the answer. A toggle stays pressed while what it shows is on.',
    ],
    [
      'Chips',
      [
        chip('amber', '1 needs you'),
        chip('blue', 'live 50m'),
        chip('green', 'done'),
        chip('purple', 'PR to main'),
        chip('red', 'stopped'),
        chip(null, 'held'),
        chip('amber', 'changed', 'solid'),
      ],
      'A chip is a state: the tone is the state, and the words say it too. A note is plain text, not a chip. A solid chip (data-fill="solid") sits on a picture or a canvas.',
    ],
    [
      'State marks',
      Object.keys(STATES).map((state) => stateMark(state)),
      'One icon per state: the shape differs, not only the colour. A step of the pipeline uses the same marks.',
    ],
    [
      'Tier badge',
      [
        tierBadge(null, 'Tier 1'),
        tierBadge(null, 'Tier 2'),
        tierBadge({ model: 'tier3', effort: 'xhigh' }, 'Tier 2'),
        tierBadge(null, 'Tier 2', { mini: true }),
        tierBadge(null, 'Human'),
      ],
      'The colour and the name are the tier, the bars the effort, and ↑ the rungs above the plan.',
    ],
    [
      'Round pips',
      [
        pips([{ verdict: 'fail' }, { verdict: 'soft' }, { verdict: 'running' }]),
        pips([{ verdict: 'fail' }, { verdict: 'pass' }]),
      ],
      'One mark per round, in order: failed, small fixes, running, passed.',
    ],
    [
      'Orb',
      [
        orb({ model: 'tier1', role: 'coder', size: 24, still: true }),
        orb({ model: 'tier2', role: 'tester', size: 24, still: true }),
        orb({ model: 'tier3', role: 'reviewer', size: 24, still: true }),
        humanCoin(),
        humanCoin({ due: true }),
      ],
      'An orb is an agent that thinks: its colour is the tier, its form the role, its motion what it does now. A coin is a person. Every form, act and size is under Orbs and the gate.',
    ],
    [
      'Pills',
      [h('span', { class: 'ref' }, 'main'), h('span', { class: 'ref' }, 'parent/12')],
      'A git ref. Mono, round, never a button.',
    ],
    [
      'Left colour bar',
      [
        node('blue', '#13 Theme colours', 'build · 4m'),
        node('amber', '#15 Remember', 'needs you'),
        node('green', '#11 Store', 'done'),
        node('grey', '#16 Settings', 'blocked by #13', true),
      ],
      'The state of the work, on the left edge of its node. A dashed border is blocked or held.',
    ],
    [
      'Toasts',
      [
        h('span', { class: 'toast' }, '#13 passed · 2 rounds · $0.12'),
        h('span', { class: 'toast', 'data-tone': 'green' }, 'Paused: the running agents stop now.'),
        h('span', { class: 'toast', 'data-tone': 'red' }, 'Pause did not run.'),
        undoToast('Deleted “Plan the chat”', () => {}, 2 ** 31 - 1),
      ],
      'A short line for a change that happened out of view. A red one keeps a way to the output. One with Undo says what was removed and keeps Undo for 6 seconds.',
    ],
    [
      'Section label',
      [h('span', { class: 'caps' }, 'Own settings'), h('span', { class: 'caps' }, 'Context at spawn')],
      '11 px capitals over a table or a group. Never the title of a page.',
    ],
    [
      'Banner',
      [
        h(
          'div',
          { class: 'banner', role: 'status' },
          h(
            'div',
            {},
            h('b', {}, 'The map may be out of date.'),
            ' 14 commits landed since the last capture.',
            h('p', {}, 'Capture the screens to update every story.'),
          ),
          h('button', { type: 'button', class: 'primary' }, 'Capture the screens'),
        ),
        h('span', { class: 'banner', 'data-size': 'line', 'data-tone': 'blue' }, 'Catching up: rebase · 2m'),
        h(
          'span',
          { class: 'banner', 'data-size': 'line', 'data-tone': 'red' },
          'The plan was not saved: the disk is full.',
        ),
      ],
      'What holds for a whole view or lane, and what to do about it. Amber by default, blue for news, red for a failure; the one-line form sits in a row. An error under a field is not a banner: it is the hint of the field.',
    ],
    [
      'Spinner',
      [h('span', { class: 'spinner' }), h('span', { class: 'ui-why' }, 'Reading the captures')],
      'The page waits for an answer. The words beside it say for what; a control that waits spins in itself.',
    ],
    [
      'Dialog',
      [
        h(
          'div',
          { class: 'dialog ui-dialog' },
          h('p', {}, 'Stop the run of #13? Its agents stop now.'),
          h(
            'div',
            { class: 'ui-row' },
            h('button', { type: 'button', class: 'primary' }, 'Stop'),
            h('button', { type: 'button', class: 'ghost' }, 'Keep running'),
          ),
        ),
      ],
      'A question or a tool over the page, which waits until it is answered or shut. Escape shuts it.',
    ],
    [
      'Tabs',
      [
        h(
          'div',
          { class: 'tabs', role: 'tablist' },
          h('button', { type: 'button', role: 'tab', 'aria-selected': 'true' }, 'Output'),
          h('button', { type: 'button', role: 'tab', 'aria-selected': 'false' }, 'Diff'),
          h('button', { type: 'button', role: 'tab', 'aria-selected': 'false' }, 'Checks'),
        ),
      ],
      'Views of one thing, side by side. The one shown is underlined in blue.',
    ],
    [
      'Form field',
      [
        h('label', { class: 'field' }, 'Branch', h('input', { type: 'text', value: 'parent/12' })),
        h('label', { class: 'field' }, 'Tier', h('select', {}, h('option', {}, 'Tier 2'), h('option', {}, 'Tier 3'))),
        h('label', { class: 'field' }, 'Note', h('textarea', { rows: '2' }, 'Keep the old route.')),
        h(
          'label',
          { class: 'field', 'data-size': 'small' },
          'Timeout',
          h('span', { class: 'field-box' }, h('input', { type: 'text', value: '30' }), h('span', {}, 'min')),
        ),
      ],
      'Its name over it, in sentence case; a hint or an error under it, in words. A small field is the dense row of an editor; a box holds a value and its unit.',
    ],
    [
      'Empty state',
      [
        h(
          'div',
          { class: 'empty' },
          h('div', {}, h('h1', {}, 'Nothing needs you'), h('p', {}, 'Last answer at 14:02.')),
        ),
        h('p', { class: 'empty', 'data-size': 'line' }, 'No decision to take.'),
      ],
      'A view with nothing to show says so, and says what would fill it or when it was last full. The one-line form stands where the items of an empty list or card would be.',
    ],
    [
      'Segmented control',
      [
        h(
          'span',
          { class: 'seg', role: 'group', 'aria-label': 'Filters' },
          h('button', { type: 'button', 'aria-pressed': 'true' }, 'All'),
          h('button', { type: 'button', 'aria-pressed': 'false' }, 'Live'),
          h('button', { type: 'button', 'aria-pressed': 'false' }, 'Needs you'),
        ),
        h(
          'span',
          { class: 'seg', 'data-size': 'small', role: 'group', 'aria-label': 'Unit' },
          h('button', { type: 'button', 'aria-pressed': 'false' }, 'Ticket'),
          h('button', { type: 'button', 'aria-pressed': 'true' }, 'Feature'),
        ),
      ],
      'One of a few modes of the same view, in one box; the one on is raised. Tabs show views of one thing instead.',
    ],
    [
      'Menu',
      [
        h(
          'details',
          { class: 'menu ui-menu', 'data-align': 'start', open: true },
          h('summary', {}, 'Retry'),
          h(
            'div',
            {},
            h('button', { type: 'button', class: 'ghost' }, 'With a higher tier'),
            h('button', { type: 'button', class: 'ghost' }, 'From the first round'),
          ),
        ),
      ],
      'Actions that do not fit in the row, under one button. It opens under its button; data-align opens it to the right.',
    ],
    [
      'Switch',
      [
        h(
          'label',
          { class: 'switch' },
          h('input', { type: 'checkbox', role: 'switch', checked: true }),
          h('span', {}, 'Auto merge'),
        ),
        h('label', { class: 'switch' }, h('input', { type: 'checkbox', role: 'switch' }), h('span', {}, 'Optimizer')),
      ],
      'A setting that is on or off and takes effect at once. Blue when on; its name is at its right.',
    ],
    [
      'Stepper',
      [
        h(
          'span',
          { class: 'stepper', role: 'group', 'aria-label': 'Slots' },
          h('button', { type: 'button', class: 'ghost', 'aria-label': 'One slot less' }, '−'),
          h('b', {}, '3'),
          h('button', { type: 'button', class: 'ghost', 'aria-label': 'One slot more' }, '+'),
        ),
        h(
          'ol',
          { class: 'stepper ui-steps' },
          h('li', { 'data-s': 'done' }, stepMark('done', 'Lock'), h('span', {}, 'Lock'), h('small', {}, '2s')),
          h('li', { 'data-s': 'run' }, stepMark('run', 'Rebase'), h('span', {}, 'Rebase'), h('small', {}, '1m')),
          h('li', { 'data-s': 'todo' }, stepMark('todo', 'Gates'), h('span', {}, 'Gates'), h('small', {})),
        ),
      ],
      'A count to change by one, between − and +. Or the steps of a job in their order, each with the state mark of its step.',
    ],
    [
      'Progress bar',
      [
        h('span', { class: 'progress ui-bar', 'data-tone': 'green' }, h('i', { style: '--used:62%' })),
        h(
          'span',
          { class: 'progress ui-bar', 'data-parts': true, style: 'grid-template-columns:1fr 2fr 1fr' },
          h('i', { class: 'done' }),
          h('i', { class: 'active' }),
          h('i'),
        ),
      ],
      'How much of a whole is used or done. With parts, the phases of a ticket: done ones pale, the running one moving.',
    ],
    [
      'Card',
      [
        h(
          'article',
          { class: 'card ui-card-sample' },
          h('header', {}, h('h3', {}, 'Claude')),
          h('p', {}, 'Signed in. 40% of the week used.'),
        ),
        h('a', { class: 'card ui-card-sample', href: '#ui' }, h('b', {}, 'Map'), h('span', {}, '3 runs live')),
      ],
      'A box of its own on a page: a provider, a tile of Home. A card that is one link is lit on hover.',
    ],
    [
      'Tooltip',
      [h('span', { class: 'tooltip ui-tip' }, '#13 · Tier 2 · 2 rounds · $0.12')],
      'Words about the thing under the pointer, over the page. It follows the pointer and takes no click.',
    ],
    [
      'Count badge',
      [
        h('span', { class: 'badge' }, '3'),
        h('span', { class: 'badge', 'data-tone': 'red' }, '2'),
        h('span', { class: 'badge', 'data-tone': 'green' }, '96'),
      ],
      'A small count on a button or a tab: what waits in the Inbox, the score of Health, the failed UI checks.',
    ],
    [
      'Stat tile',
      [
        h(
          'div',
          { class: 'stat ui-stat' },
          h('h2', {}, 'Spend this week'),
          h('strong', {}, '$4.12'),
          h('p', {}, h('span', { class: 'good' }, '12% less'), ' than last week'),
        ),
      ],
      'One number of a page: its name over it, and a line under it that says how it changed.',
    ],
    [
      'Popover',
      [h('div', { class: 'popover ui-pop' }, h('p', {}, 'Nothing needs you.'))],
      'A panel that floats over the page from a control, until a click outside shuts it: the Inbox tray, the options of a take.',
    ],
    [
      'Gate mark',
      [
        gateMark({ mode: 'count', pct: 62, done: 62, total: 100 }, { size: 'big' }),
        gateMark({ mode: 'estimate', pct: 40, eta: 95e3 }),
        gateMark({ mode: 'pass', total: 412 }),
        gateMark({ mode: 'fail' }),
        gateMark({ mode: 'unknown', elapsedMs: 72e3 }),
        gateMark({ mode: 'waiting', ahead: 1 }, { size: 'mini' }),
      ],
      'The runner testing a ticket: a blue orb that bubbles, and fills from the bottom as the files pass. A count when the tests are counted, ~ when guessed from a past run, the time when neither; a tick, a cross, or amber beads while it waits for the lock. Every mode at each size is under Orbs and the gate.',
    ],
    [
      'Queue bubble',
      [queueBubble({ name: 'test', ahead: 0 }), queueBubble({ name: 'test', ahead: 2 })],
      'A ticket waiting for the test lock: its place in line and a dot for each wait before it.',
    ],
    [
      'Team strand',
      strandSamples(),
      'A team of agents, on a ticket, on the landing of a feature and in Agents: one thread runs through each step, splits for agents side by side, and is lit as far as the work is. A round that was sent back is an arc. The same strand is small on a card, and has openings where a step or an agent can be added.',
    ],
    [
      'Provider tag',
      [
        providerTag({ id: 'claude', displayName: 'Claude Code' }),
        providerTag({ id: 'antigravity', displayName: 'Antigravity', mode: 'turbo' }),
      ],
      'Which provider runs a feature or a chat: its icon and name, and its mode. Turbo is a warning, for it asks no permission.',
    ],
    [
      'Rendered markdown',
      [h('div', { class: 'markdown ui-markdown' }, ...renderMarkdown(MARKDOWN_SAMPLE))],
      'What an agent or a doc writes, drawn by the shell: headings, lists, code, quotes and links, in the type of the page.',
    ],
    [
      'Icons',
      Object.keys(ICONS).map((name) =>
        h('figure', { class: 'ui-icon', 'data-icon': name }, icon(name), h('figcaption', {}, name)),
      ),
      'Every icon of the app, by its name, on a 16 px grid in the colour of the text around it. A Provider with a logo shows the logo; the neutral icon is the one with no logo.',
    ],
    [
      'Inbox tray',
      trayPictures(),
      'What waits for the owner, under the bell: the items that need an answer, each with its plain answers and its timer, then what is for information, and when nothing needs the owner a line that says so.',
    ],
    [
      'Repo menu',
      repoPictures(),
      'The repos that were opened: the one open here, one that runs (it has Stop) and one that does not, and a folder to open. A refusal shows in a red banner under the menu.',
    ],
    [
      'Usage panel',
      usagePictures(),
      'The plan windows of a Provider: blue for a short window, green for a week, amber from 75%, red at the stop; a line says when the swarm stops. A Provider with no reading says so.',
    ],
    [
      'Provider menu',
      providerPictures(),
      'The default Provider: the one selected is pressed, one that cannot run is off, with why and how to fix it. Turbo shows a warning, for it asks no permission. Each Provider lists its tiers.',
    ],
    [
      'Orbit',
      orbitPictures(),
      'The agents around the assistant. The orbs of the orchestrators move along a dotted track around it, and the crew of each turns on a dotted ring round its orchestrator; all of it stops while you point at it or have a window or card open, and rests under `prefers-reduced-motion`. An orchestrator is an orb with its crew in small orbs; a crew orb with an amber halo is stuck or blocked. Each plan in planning is an orb too: a dial of eight beads, one for each station, and at most four, then an orb with the number of the others; a press opens the plan at the point that waits. An amber halo that goes round says a question waits: a card beside the orb, with the answers, Open and Later. A crew orb opens a read-only card; the orb of an orchestrator opens its chat in a window with a tail that points at it.',
    ],
    [
      'Chat',
      chatPictures(),
      'One chat UI everywhere: Home, the Planner of Plan, the assistant of Agents, the orchestrator window and the legacy chat all draw it with the parts of talk.mjs. The head is the Delamain face (an orb in the colour of the model), the name Delamain with the role the page gives it, and its buttons. A head marked data-pet-slot is where the assistant lands: the pet flies into its face when the page opens (not marked here, so it stays out of this page). A tool run folds into one line; an ask card has its answers and, once answered, gives way to its step, or to one line where it has no step; the message box is one rounded box with the round send button, which turns into stop while it works.',
    ],
    ['Branch picker', branchSample(), BRANCH_WHY],
    ['Branch strip', stripSample(), STRIP_WHY],
    [
      'Tunnel artwork',
      tunnelPictures(),
      'Remote control in one scene: the PC, the private tunnel and the phone. Off is still and grey, on glows slowly, and light runs through only while a phone is connected. A change of state moves once from one to the other.',
    ],
  ];
  return section(
    'components',
    'Components',
    'Drawn with the classes and the marks of the app itself, so this page and the app cannot disagree. The samples are pictures: they do nothing when pressed.',
    h(
      'dl',
      { class: 'ui-samples' },
      ...samples.map(([name, shown, why]) =>
        h(
          'div',
          { 'data-component': name },
          h('dt', { 'data-name': '' }, name),
          h('dd', { class: 'ui-row', inert: true }, ...shown),
          h('dd', { class: 'ui-why' }, why),
        ),
      ),
    ),
  );
}

const ORB_ROLES = [
  ['orbits', 'coder', 'Coder: a few bold runners on tilted orbits'],
  ['ribbon', 'tester', 'Tester: a sash that rolls round the ball'],
  ['globe', 'reviewer', 'Reviewer: a globe of latitude rings'],
  ['braid', 'merger', 'Merger: three strands that whirl into one point'],
  ['cube', 'optimizer', 'Optimizer: a cube whose layers turn'],
  ['web', 'orchestrator', 'Orchestrator: nodes, their links, and what runs along them'],
  ['sphere', 'agent', 'Delamain at work, a planner, a designer, the runner: a plain ball'],
  ['hive', 'agent', 'Delamain at rest: the brand mark in dots', 'resting'],
  ...STATIONS.map(({ name }, station) => [
    `dial-${station}`,
    'plan',
    `A plan at ${name}: one bead for each station, green behind it, blue where it stands`,
    'resting',
    { station, rest: true },
  ]),
];
const ORB_ACTS = [
  ['reasoning', 'Thinks, with no tool at work'],
  ['reading', 'Reads a file'],
  ['searching', 'Searches the code'],
  ['browsing', 'Is on the web'],
  ['writing', 'Edits a file, or writes an answer'],
  ['running', 'Runs a command'],
  ['testing', 'Runs the tests, or the checks'],
  ['delegating', 'Asks a helper'],
  ['waiting', 'Waits in line for a lock: a bead for each wait ahead, and its own, bright, at the back', { ahead: 2 }],
  ['paused', 'Its run is paused'],
  ['asking', 'Waits for the owner to answer'],
  ['listening', 'Waits for the owner to write'],
  ['idle', 'Alive, between turns'],
  ['resting', 'Delamain with nothing to do'],
  ['done', 'Its turn ended well: for two seconds'],
  ['failed', 'Its turn failed: for two seconds'],
];
const ACT_ROLES = ['agent', 'coder', 'tester', 'reviewer'];
const MODEL_NAMES = ['tier1', 'tier2', 'tier3'];
const ORB_SIZES = [
  [
    20,
    'A ticket node; each agent at the corner of a mini node; a lookup of the assistant; an agent in a table (Insights)',
  ],
  [22, 'An agent of a stage card (Agents)'],
  [24, 'The brand in the title bar; listening in the ask box of the assistant'],
  [28, 'An agent row (Agents); listening in the answer box (Plan)'],
  [32, 'The running round (Inspector); a fact lookup (Plan); the head of the agent inspector'],
  [40, 'A cell of the hive bar; the orchestrator of a lane; the head of the page of one agent (Insights)'],
  [64, 'The assistant, floating in the corner of every view'],
  [96, 'The session while Claude writes the next round (Plan)'],
];
const GATE_MODES = [
  [
    'count',
    'The tests are counted: the share of the files that passed',
    { mode: 'count', pct: 62, done: 62, total: 100 },
  ],
  ['estimate', 'Guessed from a past run, with the time left', { mode: 'estimate', pct: 40, eta: 95e3 }],
  ['unknown', 'No count and no past run: it bubbles, unfilled, with the time', { mode: 'unknown', elapsedMs: 72e3 }],
  ['waiting', 'Waits for the test lock: a bead for each wait ahead', { mode: 'waiting', ahead: 1 }],
  ['pass', 'Passed: a green tick', { mode: 'pass', total: 412 }],
  ['fail', 'Failed: a red cross', { mode: 'fail', pct: 71 }],
];
const GATE_SIZES = [
  ['mini', '20 px: a mini node'],
  ['node', '30 px: the state icon of a node'],
  ['cell', '32 px: a runner cell of the hive bar'],
  ['big', '108 px: the Inspector'],
];

const grid = (caption, heads, rows) =>
  h(
    'table',
    { class: 'ui-grid' },
    h('caption', {}, caption),
    h('thead', {}, h('tr', {}, ...heads.map((head) => h('th', { scope: 'col' }, head)))),
    h('tbody', {}, ...rows),
  );

function orbsSection() {
  const forms = ORB_ROLES.map(([form, role, text, act, more]) =>
    h(
      'tr',
      { 'data-form': form },
      h('th', { scope: 'row' }, h('code', {}, form)),
      h('td', {}, text),
      ...MODEL_NAMES.map((model) => h('td', {}, orb({ model, role, act, size: 32, ...more }))),
    ),
  );
  const acts = ORB_ACTS.map(([act, text, more]) =>
    h(
      'tr',
      { 'data-act': act },
      h('th', { scope: 'row' }, h('code', {}, act)),
      h('td', {}, text),
      ...ACT_ROLES.map((role) => h('td', {}, orb({ model: 'tier2', role, act, size: 40, ...more }))),
    ),
  );
  const gates = GATE_MODES.map(([mode, text, gate]) =>
    h(
      'tr',
      { 'data-mode': mode },
      h('th', { scope: 'row' }, h('code', {}, mode)),
      h('td', {}, text),
      ...GATE_SIZES.map(([size]) => h('td', {}, gateMark(gate, { size }))),
    ),
  );
  return section(
    'orbs',
    'Orbs and the gate',
    'Every form of the orb, in each tier, every act, and every mode of the gate mark, at each size. They move here as they move in the app, and stand still with reduced motion.',
    h(
      'div',
      { class: 'ui-grid-wrap', inert: true },
      grid('The form is who it is', ['Form', 'Who', ...MODEL_NAMES.map(tierName)], forms),
    ),
    h(
      'div',
      { class: 'ui-grid-wrap', inert: true },
      grid('The act is what it does now', ['Act', 'When', 'Delamain', 'Coder', 'Tester', 'Reviewer'], acts),
    ),
    h(
      'div',
      { class: 'ui-tiles', inert: true },
      tile({
        show: orb({ model: 'tier2', role: 'coder', size: 40 }),
        name: 'At work',
        text: 'Its agent runs: the orb plays the act of its last tool.',
      }),
      tile({
        show: orb({ model: 'tier2', role: 'coder', size: 40, act: 'waiting', bare: true }),
        name: 'Bare',
        text: 'In a tight row nothing circles an orb: it waits, smaller and dim, with no beads.',
      }),
      tile({
        show: orb({ model: 'tier3', role: 'orchestrator', size: 40, act: 'idle', halo: 'call' }),
        name: 'It needs you',
        text: 'A ring of amber dots with a light that goes round: a question waits for the owner.',
      }),
      tile({
        show: orb({ model: 'tier3', role: 'orchestrator', size: 40, act: 'idle', halo: 'open' }),
        name: 'Open',
        text: 'A ring of blue dots: its chat is open. Amber and still: a ticket of its crew is stuck. Red: it ended with no result.',
      }),
      tile({
        show: orb({ model: 'tier2', role: 'agent', size: 64, act: 'resting', gauge: 0.42, id: 'delamain' }),
        name: 'Usage',
        text: 'The dots fill clockwise with the context or the plan in use, whichever is nearer its limit: blue, amber from 70%, red from 90%. Nothing is drawn at zero.',
      }),
      tile({
        show: orb({ model: 'tier2', role: 'coder', size: 40, floats: true }),
        name: 'Floating',
        text: 'Over the page an orb has no disc: a soft veil of the page colour keeps the lines under it from cutting through.',
      }),
      tile({
        show: orb({ model: 'tier2', role: 'orchestrator', size: 40, still: true }),
        name: 'Held',
        text: 'A stopped or dead orchestrator holds one frame. The speed eases between states; it never jumps.',
      }),
      tile({
        show: orb({ role: 'orchestrator', size: 40 }),
        name: 'No tier',
        text: 'Blue: the brand, or an agent whose tier is not known.',
      }),
      tile({
        show: orb({ role: 'coder', size: 40, plain: true, still: true }),
        name: 'The mark of a role',
        text: 'White and still: a role with no agent at work (Agents).',
      }),
    ),
    h(
      'div',
      { class: 'ui-orb-sizes', inert: true },
      ...ORB_SIZES.map(([size, where]) =>
        h(
          'figure',
          { class: 'ui-orb-size', 'data-size': String(size) },
          h('div', { class: 'ui-show' }, orb({ model: 'tier3', role: 'reviewer', size })),
          h('figcaption', {}, h('b', {}, `${size} px`), where),
        ),
      ),
    ),
    h(
      'div',
      { class: 'ui-grid-wrap', inert: true },
      grid('The gate is the orb of the runner', ['Mode', 'What it says', 'Mini', 'Node', 'Cell', 'Big'], gates),
    ),
    rules(
      'The colour is the tier, the form the role, the motion the act. An orb is never a spinner: a load or a git command has none.',
      'A change of form or act moves the same dots. An orb is never swapped for another.',
      'Below 20 px the dots do not read. A small orb gets more ink.',
      'The runner is no model, so its orb has no tier: it is the plain ball, in blue.',
      'One loop paints every orb, and stops while the tab is hidden.',
      'Nothing wraps an orb: no disc, no border. What an orb must say beyond its act, it says with a ring of dots that its own canvas draws.',
    ),
  );
}

function motionSection() {
  return section(
    'motion',
    'Motion and sound',
    'Motion shows a change of state and nothing else. Nothing loops on an idle thing; the slow glow and the light of the tunnel say that Remote control is on. With `prefers-reduced-motion`, a change is a highlight of 1 s.',
    h(
      'div',
      { class: 'ui-tiles ui-motion' },
      tile({
        show: lockup({ live: true, wordmark: false }),
        name: 'The mark, while a run is live',
        text: 'Tier 1, Tier 2, Tier 3: one cascade every 2.1 s.',
        bg: 'chrome',
      }),
      tile({
        show: orb({ model: 'tier2', role: 'coder', size: 32 }),
        name: 'An orb that thinks',
        text: 'It moves while its agent runs, and is still when the agent waits.',
      }),
      tile({
        show: h('span', { class: 'spinner' }),
        name: 'A wait',
        text: 'One turn every 0.9 s, while the page waits for an answer. Still with reduced motion.',
      }),
      tile({
        show: h('span', { class: 'ui-flash' }, '#15 Remember the choice'),
        name: 'Reduced motion',
        text: 'A changed thing gets a blue ring for 1 s, then nothing.',
      }),
    ),
    rules(
      'A change of place is an orb in flight from where it was to where it is.',
      'The tunnel of Remote control has a slow glow while it is on, and light runs through it only while a phone is connected. Both stand still with reduced motion, and while the page is hidden.',
      'A sound plays for one thing: a new item that needs you. Never for a pass, a fail or a toast.',
    ),
  );
}

const wordsTable = (caption, heads, lines, className) =>
  h(
    'table',
    { class: `ui-words ${className}` },
    h('caption', {}, caption),
    h('thead', {}, h('tr', {}, ...heads.map((head) => h('th', { scope: 'col' }, head)))),
    h('tbody', {}, ...lines.map(([a, b]) => h('tr', {}, h('td', {}, a), h('td', {}, b)))),
  );

function wordsSection() {
  const pairs = [
    ['Action required', 'needs you'],
    ['Execution terminated', 'stopped'],
    ['ERR_BOARD_MISSING', 'No board file. Delamain reads docs/agents/board.json.'],
    ['Are you sure?', 'Run one coder agent on #15? It costs money.'],
    ['Configure Settings', 'Settings'],
    ['Successfully paused!', 'Paused: the running agents stop now.'],
  ];
  const shapes = [
    ['Orb', 'An AI agent that thinks now'],
    ['Hexagon cell', 'An agent of the swarm, in the hive'],
    ['Coloured label', 'A tier: Tier 1, Tier 2 or Tier 3'],
    ['Person icon', 'A person'],
    ['Chip', 'A state, in its tone and in words'],
    ['Pill', 'A git ref or a PR'],
    ['Line', '"blocked by", from blocker to blocked'],
    ['Left colour bar', 'The state of the work'],
  ];
  return section(
    'words',
    'Words',
    'The app speaks like a colleague at the next desk: short, plain, in the present. A button is a verb. A state is a word a person would say. An error says what is wrong and what to do.',
    h(
      'div',
      { class: 'ui-two' },
      wordsTable('Say it plainly', ['Not this', 'This'], pairs, 'pairs'),
      wordsTable('One shape, one meaning', ['Shape', 'Means'], shapes, 'shapes'),
    ),
  );
}

function copyButton(label, text) {
  const button = h('button', { type: 'button', 'data-kind': label }, label);
  button.addEventListener('click', async () => {
    let said = 'Copied';
    try {
      await navigator.clipboard.writeText(await text());
    } catch {
      said = 'Not copied';
    }
    button.textContent = said;
    setTimeout(() => {
      button.textContent = label;
    }, SAID);
  });
  return button;
}

const download = (label, name, href, text = 'Download') =>
  h(
    'a',
    { class: 'button ui-download', 'data-kind': name, href, download: name, 'aria-label': label },
    icon('download'),
    text,
  );
const dataUrl = (type, text) => `data:${type};charset=utf-8,${encodeURIComponent(text)}`;

async function markText() {
  const answer = await fetch(MARK_FILE);
  if (!answer.ok) {
    throw new Error(`${MARK_FILE}: ${answer.status}`);
  }
  return answer.text();
}

function assetsSection(values, scale) {
  const lockupOf = (scheme) =>
    lockupSvg({
      h: hexOfToken(values, scheme, 'brand-tier-1'),
      s: hexOfToken(values, scheme, 'brand-tier-2'),
      o: hexOfToken(values, scheme, 'brand-tier-3'),
      text: hexOfToken(values, scheme, 'text'),
    });
  const swatch = h(
    'span',
    { class: 'ui-swatch4' },
    ...['blue', 'green', 'amber', 'red'].map((t) => h('i', { style: `--c: var(--${t})` })),
  );
  return section(
    'assets',
    'Assets',
    'Everything above, as files. The tokens are the stylesheet itself: this page reads them, so there is no second copy to drift.',
    h(
      'ul',
      { class: 'ui-assets' },
      assetRow(
        mark({ px: 32 }),
        'Mark',
        '`shell/logos/delamain.svg`, also the favicon. It follows the theme of the system.',
        copyButton('Copy the mark as SVG', markText),
        download('Download the mark', 'delamain.svg', MARK_FILE),
      ),
      assetRow(
        mark({ px: 32 }),
        'Lockup for a dark place',
        'The mark and the wordmark, 264 × 60, in the dark colours.',
        copyButton('Copy the dark lockup', () => lockupOf('dark')),
        download('Download the dark lockup', 'delamain-lockup-dark.svg', dataUrl('image/svg+xml', lockupOf('dark'))),
      ),
      assetRow(
        mark({ px: 32 }),
        'Lockup for a light place',
        'The same, in the light colours.',
        copyButton('Copy the light lockup', () => lockupOf('light')),
        download('Download the light lockup', 'delamain-lockup-light.svg', dataUrl('image/svg+xml', lockupOf('light'))),
      ),
      assetRow(
        h('img', { src: '/v2/shell/logos/delamain-180.png', alt: '', width: 24, height: 24 }),
        'Home screen icons',
        'The mark on the canvas colour of the dark theme, for the home screen of a phone: `shell/logos/`. The maskable one keeps clear of the edge that Android cuts.',
        logoStrip(
          ['180', '192', '512', 'maskable-512'].map((size) => ({
            name: `Home screen, ${size}`,
            src: `/v2/shell/logos/delamain-${size}.png`,
          })),
        ),
      ),
      assetRow(
        h('img', { src: logoOf('javascript'), alt: '', width: 24, height: 24 }),
        'Language logos',
        'The logo of each language the Codebase view names, beside its share of the lines. Each is the file of devicon v2.16.0 (MIT licence), unchanged: `views/codebase/logos/`. A new language takes the devicon file of the same name.',
        logoStrip(LANGUAGES.map(({ id, name }) => ({ name, src: logoOf(id) }))),
      ),
      assetRow(
        h('img', { src: logoFile('rust'), alt: '', width: 24, height: 24 }),
        'More language logos',
        'The logo of each other language the passport names, beside its share and its standards pack: `views/home/home-logos.mjs`, the same devicon files.',
        logoStrip(passportLanguages()),
      ),
      assetRow(
        h('img', { src: logoFile('linux'), alt: '', width: 24, height: 24 }),
        'Platform logos',
        'The logo of each system, runtime and package the passport names where a repo runs. A kind of device with no logo (phone, desktop, browser, terminal, server, chip) takes an icon.',
        logoStrip(PLATFORM_LOGOS.map(({ file, name }) => ({ name, src: logoFile(file) }))),
      ),
      assetRow(
        h('img', { src: '/v2/shell/logos/claude.png', alt: '', width: 24, height: 24 }),
        'Provider logos',
        'The logo of each Provider, as its maker draws it, on its tag and in the Provider menu: `shell/logos/`. A Provider with no logo gets the neutral icon.',
        logoStrip([...LOGOS].map((id) => ({ name: id, src: `/v2/shell/logos/${id}.png` }))),
      ),
      assetRow(
        h(
          'span',
          {},
          ...['light', 'dark'].map((form) =>
            h('img', {
              class: `ui-logo-${form}`,
              src: `/v2/shell/logos/tailscale-${form}.svg`,
              alt: '',
              width: 24,
              height: 24,
            }),
          ),
        ),
        'Tailscale logo',
        'The mark that Tailscale publishes, in its light and dark forms, unchanged: `shell/logos/`, with its source in the README there.',
        logoStrip(
          ['light', 'dark'].map((form) => ({
            name: `Tailscale, ${form} theme`,
            src: `/v2/shell/logos/tailscale-${form}.svg`,
          })),
        ),
      ),
      assetRow(
        swatch,
        'Tokens',
        `The ${allTokens().length} colours of \`shell/shell.css\`, each in light and in dark, and its scale of shape, space and type.`,
        copyButton('Copy the tokens as CSS', () => cssOf(values, scale)),
        copyButton('Copy the tokens as JSON', () => jsonOf(values, scale)),
        download('Download the tokens as CSS', 'delamain-tokens.css', dataUrl('text/css', cssOf(values, scale)), 'CSS'),
        download(
          'Download the tokens as JSON',
          'delamain-tokens.json',
          dataUrl('application/json', jsonOf(values, scale)),
          'JSON',
        ),
      ),
    ),
  );
}

const hexOfToken = (values, scheme, token) => hexOf(values[scheme]?.[token]);

function passportLanguages() {
  const shown = new Set(LANGUAGES.map(({ id }) => logoOf(id)));
  const seen = new Map();
  for (const [name, file] of Object.entries(LANGUAGE_LOGOS)) {
    const src = logoFile(file);
    if (!shown.has(src) && !seen.has(src)) {
      seen.set(src, { name, src });
    }
  }
  return [...seen.values()];
}

const logoStrip = (logos) =>
  h(
    'ul',
    { class: 'ui-logos' },
    ...logos.map(({ name, src }) =>
      h(
        'li',
        {},
        h(
          'a',
          { href: src, download: src.split('/').pop(), 'aria-label': `Download the logo of ${name}` },
          h('img', { src, alt: '', width: 32, height: 32 }),
          h('span', {}, name),
        ),
      ),
    ),
  );

const V2 = /^(?:\/@[0-9a-f]{12})?\/v2\/(?!vendor\/)/u;

async function loadedRules() {
  const hrefs = [...document.styleSheets]
    .map((sheet) => sheet.href && new URL(sheet.href))
    .filter((url) => url && url.origin === location.origin && V2.test(url.pathname));
  const texts = await Promise.all(
    hrefs.map(async (url) => {
      const answer = await fetch(url);
      if (!answer.ok) {
        throw new Error(`The stylesheet ${url.pathname.replace(V2, '')} could not be read again.`);
      }
      return rulesOf(await answer.text(), url.pathname.replace(V2, ''));
    }),
  );
  return texts.flat();
}

function kindRow(kind, found) {
  const mine = found.filter((one) => one.kind === kind);
  const count = countsOf(mine)[kind];
  const approved = BASELINE[kind];
  const [tone, word] =
    count > approved
      ? ['red', `${count - approved} over the approved ${approved}`]
      : count < approved
        ? ['blue', `${approved - count} under: lower the approved count`]
        : count === 0
          ? ['green', 'None']
          : ['amber', 'Approved exception'];
  return h(
    'li',
    { 'data-kind': kind },
    h(
      'details',
      {},
      h(
        'summary',
        {},
        h('b', {}, KINDS[kind]),
        h('span', { class: 'ui-exc-count' }, `${count} written by hand`),
        h('span', { class: 'chip', 'data-tone': tone }, word),
      ),
      h(
        'ul',
        { class: 'ui-exc-values' },
        ...mine.map(({ file, selector, property, value }) =>
          h('li', {}, h('code', {}, file), ' ', h('b', {}, selector), ' ', h('code', {}, `${property}: ${value}`)),
        ),
      ),
    ),
  );
}

async function fillRatchet(list, banner) {
  try {
    const found = handWritten(await loadedRules());
    list.replaceChildren(...Object.keys(KINDS).map((kind) => kindRow(kind, found)));
    const counts = countsOf(found);
    const over = Object.keys(KINDS).filter((kind) => counts[kind] > BASELINE[kind]);
    if (over.length > 0) {
      banner.hidden = false;
      banner.replaceChildren(
        h('b', {}, 'Not approved: '),
        `${over.map((kind) => KINDS[kind].toLowerCase()).join(', ')} written by hand beyond what was approved. Use a token of the rules above.`,
      );
    }
  } catch (error) {
    list.replaceChildren(h('li', {}, failureOf(error)));
  }
}

function exceptionsSection() {
  const list = h(
    'ul',
    { class: 'ui-exc', 'aria-label': 'Written by hand, by kind' },
    h('li', {}, 'Reading the stylesheets…'),
  );
  const banner = h('p', { class: 'banner', 'data-tone': 'red', role: 'alert', hidden: true });
  void fillRatchet(list, banner);
  return section(
    'exceptions',
    'Approved exceptions',
    `What breaks a rule above and is kept, approved by the owner on ${APPROVAL.date} under ${APPROVAL.ticket}. Nothing else may: a new one fails the rule test (\`views/ui/ui-rules.test.mjs\`), and the list lives in \`views/ui/ui-exceptions.mjs\`.`,
    banner,
    h('h3', { class: 'ui-label' }, 'Pieces a view keeps of its own'),
    h(
      'ul',
      { class: 'ui-exc' },
      ...KEPT.map(({ selector, file, view, why }) =>
        h(
          'li',
          { 'data-kept': selector },
          h(
            'div',
            { class: 'ui-exc-head' },
            h('b', {}, view),
            h('code', {}, selector),
            h('span', { class: 'chip', 'data-tone': 'amber' }, 'Approved exception'),
          ),
          h('p', {}, ...rich(why)),
          h('code', {}, file),
        ),
      ),
    ),
    h('h3', { class: 'ui-label' }, 'Values written by hand'),
    h(
      'p',
      { class: 'ui-note' },
      'Read now from the stylesheets this page loads, each kind against its approved count. The approved count of each kind is 0: a stylesheet writes a token of the rules above, never a value of its own, and the rule test fails on the first one.',
    ),
    list,
  );
}

function themeNow() {
  const { theme } = document.documentElement.dataset;
  return theme === 'light' || theme === 'dark' ? theme : 'system';
}

function setTheme(theme) {
  if (theme === 'system') {
    delete document.documentElement.dataset.theme;
    localStorage.removeItem(THEME_KEY);
  } else {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem(THEME_KEY, theme);
  }
}

function themeSwitch() {
  const group = h('span', { class: 'seg', 'data-size': 'small', role: 'group', 'aria-label': 'Theme of the app' });
  const sync = () => {
    for (const button of group.children) {
      button.setAttribute('aria-pressed', String(button.dataset.theme === themeNow()));
    }
  };
  for (const [theme, label] of THEMES) {
    const button = h('button', { type: 'button', 'data-theme': theme }, label);
    button.addEventListener('click', () => {
      setTheme(theme);
      sync();
    });
    group.append(button);
  }
  sync();
  return group;
}

const SECTIONS = RAIL.flatMap(([, links]) => links.map(([id]) => id));

const sectionOf = (arg) => (SECTIONS.includes(arg) ? arg : SECTIONS[0]);

const UI_FILES = ['skills/ticket-swarm/webui/v2/tokens.mjs', 'skills/ticket-swarm/webui/v2/shell/shell.css'];

const SECTION_NAME = new Map(RAIL.flatMap(([group, links]) => links.map(([id, name]) => [id, `${group}: ${name}`])));

const seeUi = (arg) =>
  petSees('ui', uiContext({ spec: false, name: SECTION_NAME.get(sectionOf(arg)), files: UI_FILES }));

function reveal(root, place) {
  if (place.id) {
    revealSeat(root, place, RAIL);
    return;
  }
  seeUi(place.arg);
  revealSection(root, 'ui', RAIL, place.arg);
}

export function render(el, model, nav) {
  const here = uiSeat();
  const place = nav?.view === 'ui' ? { ...here, arg: nav.arg } : here;
  const { arg, id, hrefOf } = place;
  if (arg === 'spec' || model?.webui?.self === false) {
    if (!id) {
      petSees('ui', uiContext({ spec: true }));
    }
    renderSpec(el, model, nav);
    return;
  }
  const drawn = el.querySelector(':scope > .ui:not(.ui-spec)');
  const slot = id
    ? null
    : draftSlot({
        self: true,
        redraw: () => {
          el.querySelector(':scope > .ui:not(.ui-spec)')?.remove();
          nav?.redraw?.();
        },
      });
  if (drawn && isSeatOf(drawn, id)) {
    seatFeature(drawn, place);
    reveal(drawn, place);
    return;
  }
  const values = readTokens(el);
  const scale = readScale();
  const rows = measure(values);
  const audit = auditOf(rows);
  const root = seatRoot({ class: 'ui' }, id);
  root.append(
    h(
      'header',
      { class: 'ui-head' },
      h('h1', {}, 'UI'),
      h('p', {}, 'The rules of the Delamain interface: one mark, one meaning per colour, one shape per thing.'),
      h('span', { class: 'ui-grow' }),
      h('a', { href: hrefOf('spec'), title: 'The design spec read from the code, graded' }, 'Design spec'),
      h(
        'span',
        {
          class: 'chip',
          'data-tone': audit.tone,
          title: 'Each colour, measured on each surface it sits on in each theme; the worst counts',
        },
        audit.text,
      ),
      themeSwitch(),
    ),
    h(
      'div',
      { class: 'ui-body' },
      sectionRail('ui', 'Sections of the UI rules', RAIL, sectionOf(arg), hrefOf),
      h(
        'div',
        { class: 'ui-main' },
        slot,
        markSection(),
        lockupSection(),
        colourSection(rows),
        typeSection(scale),
        spaceSection(scale),
        componentsSection(),
        orbsSection(),
        motionSection(),
        wordsSection(),
        assetsSection(values, scale),
        exceptionsSection(),
      ),
    ),
  );
  el.replaceChildren(root);
  root.dataset.section = '';
  seatFeature(root, place);
  reveal(root, place);
}
