import { h, icon } from '../../shell/dom.mjs';
import { stateMark } from '../../shell/marks.mjs';
import { isHuman } from '../feature/node.mjs';
import { hashOf } from './facts.mjs';
import { feedEl } from './feed.mjs';
import { answerSeen, humanActs, milestoneOf } from './human-box.mjs';
import { dark, emptyLens, listEl, loadingLens, pickRow, sidesOf, swipe } from './lens-parts.mjs';
import { lineEl, press } from './parts.mjs';
import { contractOf, proofDiff, proofModel, proofOf, shotsOf, videosOf } from './proof.mjs';

function firstShot(shots) {
  const theme = dark() ? /dark/u : /light/u;
  return Math.max(
    0,
    shots.findIndex((pair) => theme.test((pair.after ?? pair.before).name)),
  );
}

const askedAttempt = (query) => Number(query.attempt) || undefined;

function mainEl(row, { query, link }) {
  const shots = shotsOf(row);
  const [video] = videosOf(row);
  const at = Math.min(Number(query.still ?? firstShot(shots)) || 0, Math.max(0, shots.length - 1));
  const pair = shots[at];
  const film = video
    ? h('video', {
        src: video.url,
        controls: true,
        autoplay: true,
        loop: true,
        playsinline: true,
        'aria-label': row.title,
      })
    : null;
  if (film) {
    film.muted = true;
  }
  const status = row.after.status === 'failed' ? 'This story does not work yet' : null;
  const show = h(
    'div',
    { class: 'ex-shot' },
    h(
      'div',
      { class: 'ex-pair', 'data-both': String(Boolean(film && pair)), 'data-still': query.still ? '' : null },
      film,
      pair ? swipe(pair.before, pair.after) : null,
    ),
    shots.length > 1
      ? sidesOf(
          'Pictures',
          shots.map((_, i) => ({ words: String(i + 1), href: link({ still: i }), on: i === at })),
        )
      : null,
    agreedEl(row.agreed),
    status || row.note ? h('p', {}, [status, row.note].filter(Boolean).join('. ')) : null,
  );
  if (!film && !pair) {
    void proofDiff(row).then((diff) =>
      show.prepend(diff ?? emptyLens('play', row.title, 'This story has no picture.')),
    );
  }
  return show;
}

function agreedEl(agreed = []) {
  if (agreed.length === 0) {
    return null;
  }
  const words = agreed.map(({ name, status }) => (status === 'shown' ? name : `${name} (${status.replace('-', ' ')})`));
  return h('p', {}, h('small', {}, `Proves: ${words.join(', ')}`));
}

function agreedCountEl(proof) {
  const agreed = contractOf(proof);
  return agreed ? h('p', {}, h('small', {}, `${agreed.shown} of ${agreed.total} agreed things shown`)) : null;
}

function gapsEl({ gaps = [] }, chosen, feature) {
  if (gaps.length === 0) {
    return null;
  }
  const rows = gaps.map((gap, i) => {
    const n = gap.ticket ?? chosen?.tickets?.[i];
    const link = n ? h('a', { href: hashOf(feature, { sel: n }) }, `#${n}`) : gap.size;
    const row = lineEl(stateMark('needs'), gap.problem, link);
    row.title = [gap.problem, gap.evidence].filter(Boolean).join('\n');
    return row;
  });
  return h('section', { class: 'ex-gaps' }, h('b', {}, 'Gaps'), h('ul', { class: 'ex-list' }, ...rows));
}

function attemptsEl(list, chosen, link) {
  const ended = list.filter((a) => !a.running);
  if (ended.length < 2) {
    return null;
  }
  const options = ended.map((a) =>
    h('option', { value: a.attempt }, `Demo ${a.attempt}, ${String(a.verdict).toLowerCase()}`),
  );
  const pick = h('select', { 'aria-label': 'Which demo' }, ...options);
  pick.value = String(chosen?.attempt);
  pick.addEventListener('change', () => {
    location.hash = link({ attempt: pick.value, shot: null, still: null });
  });
  return pick;
}

const humanOf = ({ feature }, at) => feature.tickets.find((t) => isHuman(t) && milestoneOf(t) === at) ?? null;

function noDemo(context, at, tools) {
  const { feature } = context;
  const human = humanOf(context, at);
  const show = press('Record it now', { mark: 'play', main: true, click: () => tools.acts.show(context, at) });
  const started = feature.done > 0;
  const words = started
    ? 'The demonstrator records each story when the tickets behind it have landed.'
    : 'Each story of the contract is recorded once its tickets have landed.';
  const el = emptyLens('play', 'No demo yet', words);
  el.append(...[started ? show : null, human ? humanActs(human, context, tools) : null].filter(Boolean));
  return [el];
}

function recording({ feature }, at) {
  const feed = { key: `p${feature.n}`, n: feature.n, role: 'demonstrator', at: `demo-${at}` };
  return h('section', { class: 'ex-live' }, h('h3', {}, 'The demo records'), feedEl(feed, 8));
}

export function demoLens(context, { at, query, link, ...tools }) {
  const { feature } = context;
  const human = humanOf(context, at);
  const stamp = JSON.stringify(human ? human.demo : (feature.landing?.demo ?? null));
  const attempt = askedAttempt(query);
  const data = proofOf({ parent: feature.n, milestone: at, attempt }, { stamp, again: tools.redraw });
  const { proof, list = [], chosen, running } = data;
  const rows = proofModel(proof);
  const shot = Math.min(Number(query.shot) || 0, Math.max(0, rows.length - 1));
  const draw = () => {
    if (data.loading) {
      return [loadingLens()];
    }
    if (data.error) {
      return [emptyLens('live', 'The demo could not be read', data.error)];
    }
    if (rows.length === 0) {
      return running
        ? [h('div', { class: 'ex-none' }, icon('play'), recording(context, at))]
        : noDemo(context, at, tools);
    }
    const shown = rows.filter((row) => row.after.status !== 'failed').length;
    const picks = rows.map((row, i) =>
      pickRow({
        href: link({ shot: i, still: null }),
        on: i === shot,
        mark: stateMark(row.after.status === 'failed' ? 'failed' : 'done'),
        name: row.title,
        end: videosOf(row).length > 0 ? 'Video' : '',
      }),
    );
    const count = running ? 'A new one records' : `${shown} of ${rows.length} work`;
    const extra = [
      attemptsEl(list, chosen, link),
      agreedCountEl(proof),
      proof.reason ? h('p', { class: 'ex-refused' }, proof.reason) : null,
    ];
    const foot = h('footer', {}, gapsEl(proof, chosen, feature), human ? humanActs(human, context, tools) : null);
    return [mainEl(rows[shot], { query, link }), listEl({ title: human?.title ?? 'Demo', count, extra, foot }, picks)];
  };
  const seen = [
    at,
    data.version,
    running,
    shot,
    query.still,
    attempt,
    human && [human.demo, human.state, human.openBlockers],
    human && answerSeen(human, tools),
  ];
  return { seen, draw };
}
