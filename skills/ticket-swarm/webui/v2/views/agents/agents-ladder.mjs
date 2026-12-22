import { EFFORTS, TIERS, tierKey } from '../../../../runner/interface-ladder.mjs';
import { h } from '../../shell/dom.mjs';
import { capital, chip, glyph, money, pill, plogo } from './agents-marks.mjs';
import { modelName, orb, tierBadge, tierColour } from '../../shell/marks.mjs';

const FIRST = 88;
const RISE = 9;
const DASH = '–';

const share = (passed, rounds) => Math.round((100 * passed) / rounds);

function cappedAt(entry, effort) {
  const max = entry?.maxEffort;
  return max && EFFORTS.includes(max) && EFFORTS.indexOf(effort) > EFFORTS.indexOf(max) ? max : null;
}

export function ladderSteps({ stats, models, used = TIERS }) {
  return TIERS.flatMap((tier, k) => {
    const stat = stats?.find((m) => m.tier === tier);
    const entry = models?.find((m) => m.tier === tier);
    return EFFORTS.map((effort, j) => {
      const rung = stat?.rungs?.find((r) => r.effort === effort) ?? null;
      const n = k * EFFORTS.length + j;
      return {
        tier,
        effort,
        rung: n + 1,
        height: FIRST + n * RISE,
        off: !used.includes(tier),
        starts: j === 0 && used.includes(tier) && stat?.starts > 0 ? stat.starts : null,
        idle: rung?.landed > 0 || rung?.rounds > 0 ? null : stats ? 'no run' : 'no numbers',
        landed: Number.isFinite(rung?.landed) ? rung.landed : null,
        pass: rung && rung.rounds > 0 ? `${share(rung.passed, rung.rounds)}% pass` : null,
        cost: rung && Number.isFinite(rung.meanCost) ? `${money(rung.meanCost)} per run` : null,
        runsAt: cappedAt(entry, effort),
        modelId: entry?.model ?? tier,
      };
    });
  });
}

const row = (...kids) => h('div', { class: 'row' }, ...kids);
const muted = (text, more = '') => h('span', { class: `muted ${more}`.trim() }, text);
const small = (text) => h('small', { class: 'num' }, text);

function stepEl(step, { provider, models }) {
  const name = modelName(step.tier, models);
  const flag =
    step.starts === null
      ? []
      : [glyph('down'), `${step.starts} ${step.starts === 1 ? 'ticket starts' : 'tickets start'}`];
  const numbers = step.idle
    ? [h('small', { class: 'idle' }, step.idle)]
    : [
        step.landed === null
          ? null
          : h('span', {}, h('b', { class: 'num' }, String(step.landed)), ' ', h('small', {}, 'landed')),
        step.pass ? small(step.pass) : null,
        step.cost ? small(step.cost) : null,
      ];
  const tip = `${name} ${step.effort} on ${provider.displayName}: rung ${step.rung} of 9, ${step.modelId}`;
  return h(
    'div',
    {
      class: step.off ? 'step off' : 'step',
      style: `--m:${tierColour(step.tier)}`,
      title: tip,
      'data-rung': step.rung,
    },
    h('span', { class: 'flag' }, ...flag),
    h(
      'div',
      { class: 'tread', style: `--h:${step.height}px` },
      tierBadge({ model: step.tier, effort: step.effort }, null, { mini: true, models }),
      ...numbers,
    ),
  );
}

function stopStep(last, stopped) {
  const count = Number.isFinite(stopped) ? small(`${stopped} ${stopped === 1 ? 'ticket' : 'tickets'}`) : null;
  return h(
    'div',
    { class: 'step stop', title: 'A failed review on the last rung stops the ticket.' },
    h('span', { class: 'flag' }),
    h(
      'div',
      { class: 'tread' },
      glyph('stop'),
      h('b', {}, 'stop'),
      h('small', { class: 'needs' }, 'needs you'),
      h('small', {}, `after ${last}`),
      count,
    ),
  );
}

function rateRow(stat, tier) {
  if (!stat) {
    return row(muted('Round pass rate'), muted(DASH));
  }
  if (!(stat.rounds > 0)) {
    return row(muted('Round pass rate'), muted('no rounds in the last 30 days', 'cut'));
  }
  const rate = share(stat.passed, stat.rounds);
  const bar = h('div', { class: 'progress grow', style: `--used:${rate}%;--fill:${tierColour(tier)}` }, h('i'));
  bar.setAttribute('role', 'img');
  bar.setAttribute('aria-label', `Round pass rate ${rate}%`);
  return row(
    muted('Round pass rate'),
    bar,
    h('b', { class: 'num' }, `${rate}%`),
    muted(`${stat.passed} of ${stat.rounds}`, 'num'),
  );
}

function factsOf(tier, { stats, models, provider, used, roles }) {
  const stat = stats?.find((m) => m.tier === tier) ?? null;
  const entry = models?.find((m) => m.tier === tier);
  const pinned = roles.filter((r) => r.pinned === tier);
  const lessons = (stat?.lessons ?? []).map((lesson) =>
    h('span', { class: 'row top' }, glyph('spark', 'blue'), h('span', {}, lesson.title ?? lesson)),
  );
  return h(
    'div',
    { class: used.includes(tier) ? null : 'off', 'data-model': tier },
    row(
      pill(tier, models),
      plogo(provider),
      h('span', { class: 'mono cut' }, entry?.model ?? tier),
      h('span', { class: 'grow' }),
      h('b', { class: 'num' }, stat ? money(stat.meanCost) : DASH),
      muted('per run'),
    ),
    rateRow(stat, tier),
    stat?.planWhen ? h('span', { class: 'muted cut', title: stat.planWhen }, `Plan it when: ${stat.planWhen}`) : null,
    ...lessons,
    ...pinned.map(({ role }) =>
      h(
        'span',
        { class: 'row muted' },
        orb({ role, size: 18, still: true, plain: true }),
        h('span', {}, `${capital(role)} is pinned here`),
      ),
    ),
  );
}

function providerSwitch(providers, picked, pick) {
  const buttons = providers.map((p) => {
    const el = h(
      'button',
      { type: 'button', 'aria-pressed': String(p.id === picked.id), 'data-item': `provider-${p.id}` },
      plogo(p),
      p.displayName,
    );
    el.addEventListener('click', () => pick(p.id));
    return el;
  });
  return h('span', { class: 'seg', 'data-size': 'small', role: 'group', 'aria-label': 'Provider' }, ...buttons);
}

export function ladderCard({ roster, providers, picked, active, unit = null, softFails = 2, pick }) {
  const provider = providers.find((p) => p.id === picked) ?? providers[0];
  const { models } = provider;
  const stats = provider.id === active ? roster.models : null;
  const used = unit?.models?.map(tierKey).filter(Boolean) ?? TIERS;
  const steps = ladderSteps({ stats, models, used });
  const last = modelName(used.at(-1) ?? TIERS.at(-1), models);
  const labels = steps.map((step) =>
    h('span', {}, step.runsAt ? `${step.effort} · runs at ${step.runsAt}` : step.effort),
  );
  const unitChip = unit
    ? chip(`Unit ${unit.name}: ${used.map((m) => modelName(m, models)).join(', then ')}`, 'green')
    : null;
  const context = { stats, models, provider, used, roles: roster.roles };
  const other = stats ? null : h('span', { class: 'muted' }, 'The numbers are of the default Provider only');
  return h(
    'section',
    { class: 'card ladder-card' },
    h(
      'header',
      {},
      h('h2', {}, 'Ladder'),
      providerSwitch(providers, provider, pick),
      unitChip,
      h('span', { class: 'muted cut plain' }, `A failed review, or ${softFails} with small fixes, climbs one step.`),
      h('span', { class: 'grow' }),
      other,
      h('span', { class: 'row muted plain small' }, pill('human'), ' never swarmed'),
    ),
    h(
      'div',
      { class: 'stairs' },
      ...steps.map((step) => stepEl(step, { provider, models })),
      stopStep(last, roster.stopped),
    ),
    h('div', { class: 'stairs-x' }, ...labels, h('span', {})),
    h('div', { class: 'ag-ladder' }, ...TIERS.map((tier) => factsOf(tier, context)), h('div', {})),
  );
}
