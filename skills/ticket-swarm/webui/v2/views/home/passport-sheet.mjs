import { h, icon } from '../../shell/dom.mjs';
import { orb } from '../../shell/marks.mjs';
import { clock, liveWords, nowWords, tierWords } from '../../shell/jobs.mjs';
import { INK_LOGOS, LANGUAGE_LOGOS, logoFile, targetPicture } from './home-logos.mjs';

const SUPPORT = {
  supported: { tone: 'green', icon: 'pass', label: 'Supported' },
  best: { tone: 'amber', icon: 'need', label: 'Best effort' },
  unsupported: { tone: 'red', icon: 'died', label: 'Unsupported' },
};
const GATE_NAMES = {
  format: 'Format',
  lint: 'Lint',
  types: 'Types',
  tests: 'Tests',
  coverage: 'Coverage',
  security: 'Security',
};
const PROOF = {
  ci: 'Tested in CI',
  declared: 'Declared in a file',
  inferred: 'Inferred from a file',
  model: 'Read by a model',
};
const OPEN_VALUE = /the runtime supports$/u;
const RUNS_ON = new Set(['os', 'cpu', 'runtime']);
const BAR_MAX = 4;
const TABLE_MAX = 8;
const FACES_MAX = 8;
const DAY_MS = 86_400_000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const percent = (share) => `${Math.max(1, Math.round(share * 100))}%`;

export function compact(n) {
  const value = n ?? 0;
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(1)}M`;
  }
  return value >= 10_000 ? `${Math.round(value / 1000)}k` : value.toLocaleString('en');
}

export function dayWords(iso) {
  const [year, month, day] = String(iso ?? '')
    .slice(0, 10)
    .split('-')
    .map(Number);
  return year && month && day ? `${MONTHS[month - 1]} ${day}, ${year}` : null;
}

const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY_MS);

export function agoWords(days) {
  if (days <= 0) {
    return 'today';
  }
  if (days === 1) {
    return 'yesterday';
  }
  if (days < 60) {
    return `${days} days ago`;
  }
  return days < 730 ? `${Math.round(days / 30)} months ago` : `${Math.round(days / 365)} years ago`;
}

export function historyWords(history) {
  const span = daysBetween(history.first, history.today) + 1;
  const spanWords = span === 1 ? '1 day' : `${span.toLocaleString('en')} days`;
  const commits = history.commits === 1 ? '1 commit' : `${history.commits.toLocaleString('en')} commits`;
  return `${commits} over ${spanWords} · last commit ${agoWords(daysBetween(history.last, history.today))}`;
}

export function sizeRows(size, mode = 'code') {
  const count = (row) => row.code + (mode === 'all' ? row.comments : 0);
  const total = size.languages.reduce((sum, row) => sum + count(row), 0);
  const sorted = size.languages.toSorted((a, b) => count(b) - count(a) || a.name.localeCompare(b.name));
  const shown = sorted.slice(0, TABLE_MAX);
  const rest = sorted.slice(TABLE_MAX);
  const rows = rest.length
    ? [
        ...shown,
        {
          name: `${rest.length} more`,
          files: rest.reduce((sum, row) => sum + row.files, 0),
          code: rest.reduce((sum, row) => sum + row.code, 0),
          comments: rest.reduce((sum, row) => sum + row.comments, 0),
        },
      ]
    : shown;
  return {
    total,
    rows: rows.map((row, at) =>
      Object.assign({}, row, {
        lines: count(row),
        share: total > 0 ? count(row) / total : 0,
        tint: Math.min(at, BAR_MAX),
      }),
    ),
  };
}

export function initialsOf(name) {
  const words = String(name ?? '?')
    .split(/[\s._-]+/u)
    .filter(Boolean);
  const letters = words.length > 1 ? `${words[0][0]}${words.at(-1)[0]}` : (words[0] ?? '?').slice(0, 2);
  return letters.toUpperCase();
}

export function toolWords(tools) {
  const rows = Object.entries(tools ?? {})
    .filter(([, n]) => n > 0)
    .toSorted((a, b) => b[1] - a[1]);
  return rows.length ? rows.map(([name, n]) => `${name} ${n}`).join(' · ') : null;
}

export function tokenPair(tokens) {
  if (!tokens) {
    return null;
  }
  const read = (tokens.input ?? 0) + (tokens.cacheRead ?? 0) + (tokens.cacheWrite ?? 0);
  return `${compact(read)} tokens in · ${compact(tokens.output ?? 0)} out`;
}

export function estimateWords(model) {
  if (!model?.costUsd) {
    return 'a few minutes, paid';
  }
  const minutes = Math.max(1, Math.round((model.durationMs ?? 0) / 60_000));
  return `about $${model.costUsd.toFixed(2)} · ${minutes} min`;
}

const cell = (text) => h('td', {}, text);

const logo = (file) =>
  INK_LOGOS.has(file)
    ? h('span', { class: 'home-logo home-ink', 'data-logo': file, 'aria-hidden': 'true' })
    : h('img', { class: 'home-logo', src: logoFile(file), alt: '', width: 16, height: 16 });

function picture(value) {
  const found = targetPicture(value);
  if (found?.logo) {
    return logo(found.logo);
  }
  return found?.icon ? h('span', { class: 'home-glyph' }, icon(found.icon)) : null;
}

const languageLogo = (name) => (LANGUAGE_LOGOS[name] ? logo(LANGUAGE_LOGOS[name]) : null);

export const info = (text) =>
  h('span', { class: 'home-info', title: text, 'aria-label': text, role: 'note', tabindex: '0' }, 'ⓘ');

const sourcesOf = (source) =>
  String(source ?? '')
    .split(/,\s*/u)
    .filter(Boolean);

export function chip({ value, proof, source }, { counted = false } = {}) {
  const found = sourcesOf(source);
  return h(
    'span',
    {
      class: 'chip home-proof',
      'data-tone': proof === 'ci' ? 'green' : null,
      'data-proof': proof,
      title: `${PROOF[proof]}\nFound in: ${found.join(', ') || 'the repo'}`,
    },
    picture(value),
    value,
    counted && found.length > 1 ? h('span', { class: 'home-count' }, String(found.length)) : null,
  );
}

export const supportBadge = (support) =>
  support
    ? h(
        'span',
        { class: 'chip home-support-badge', 'data-tone': SUPPORT[support.level].tone, title: support.reason },
        icon(SUPPORT[support.level].icon),
        support.label,
      )
    : null;

const isOpenValue = (v) => OPEN_VALUE.test(v.value);

function runsOn(targets) {
  const parts = targets.filter((row) => RUNS_ON.has(row.id));
  if (parts.length === 0) {
    return [];
  }
  const runtime = parts.find((row) => row.id === 'runtime')?.values ?? [];
  const named = parts.filter((row) => row.id !== 'runtime').flatMap((row) => row.values.filter((v) => !isOpenValue(v)));
  const anywhere = parts.some((row) => row.values.some(isOpenValue));
  const values = [...runtime, ...named];
  const note = anywhere && runtime[0] ? `Any system and CPU ${runtime[0].value} runs on` : null;
  return values.length > 0 ? [{ id: 'runs', label: 'Runs on', values, note }] : [];
}

export function targetRows(targets) {
  const devices = targets.filter((row) => row.id === 'devices');
  const ships = targets.filter((row) => row.id === 'ships');
  const others = targets.filter((row) => row.id !== 'devices' && row.id !== 'ships' && !RUNS_ON.has(row.id));
  return [...devices, ...runsOn(targets), ...ships, ...others];
}

function whereSection(passport) {
  const rows = targetRows(passport.targets).map((row) =>
    h(
      'div',
      { class: 'home-target' },
      h('dt', {}, row.label, row.note ? info(row.note) : null),
      h('dd', {}, ...row.values.map((v) => chip(v, { counted: true }))),
    ),
  );
  return [
    h('h3', {}, 'Where it runs'),
    rows.length > 0
      ? h('dl', { class: 'home-targets' }, ...rows)
      : h('p', { class: 'home-source' }, 'No file of the repo names a target.'),
  ];
}

function stackRow(row) {
  let packWords = 'no standards pack yet';
  if (row.pack) {
    packWords = row.pack.verified ? 'verified pack' : 'pack not verified yet';
  }
  const tiles = row.pack
    ? h(
        'dl',
        { class: 'home-tiles' },
        ...Object.entries(row.pack.tools).map(([gate, tool]) =>
          h('div', { class: 'home-tile' }, h('dt', {}, GATE_NAMES[gate] ?? gate), h('dd', {}, tool)),
        ),
      )
    : null;
  return h(
    'li',
    { class: 'home-stack' },
    tiles,
    h(
      'p',
      { class: 'home-stack-head' },
      languageLogo(row.name),
      h('b', {}, row.name),
      ` · ${packWords}`,
      info(`${percent(row.share)} of the code. ${SUPPORT[row.level].label}.`),
    ),
  );
}

function checksSection(support) {
  if (!support) {
    return [];
  }
  const counted = support.languages.filter((row) => row.counted);
  const small = support.languages.filter((row) => !row.counted);
  const missing = support.notRunning.filter((item) => counted.some((row) => row.name === item.language));
  const smallWords = small.length
    ? `Under 10% of the code, not counted: ${small.map((row) => `${row.name} ${percent(row.share)}`).join(', ')}`
    : null;
  const every = h(
    'details',
    { class: 'home-every' },
    h(
      'summary',
      {},
      icon('pass'),
      `${support.everywhere.length} checks every repo gets`,
      h('span', { class: 'home-more' }, 'Show'),
    ),
    h(
      'ul',
      { class: 'home-everywhere' },
      ...support.everywhere.map((check) =>
        h('li', {}, icon('pass'), h('span', {}, h('b', {}, check.name), ` · ${check.tool}`)),
      ),
    ),
  );
  return [
    h('h3', {}, 'Checks', smallWords ? info(smallWords) : null),
    support.level === 'supported'
      ? null
      : h('p', { class: 'home-support', 'data-tone': SUPPORT[support.level].tone }, support.reason),
    counted.length > 0 ? h('ul', { class: 'home-stacks' }, ...counted.map(stackRow)) : null,
    missing.length > 0
      ? h(
          'ul',
          { class: 'home-missing' },
          ...missing.map((item) =>
            h('li', { title: item.why }, icon('skip'), h('span', {}, h('b', {}, item.language), ': ', item.why)),
          ),
        )
      : null,
    support.everywhere.length > 0 ? every : null,
  ];
}

function modeToggle(mode, onMode) {
  const button = (id, words) => {
    const one = h('button', { type: 'button', 'aria-pressed': String(mode === id) }, words);
    one.addEventListener('click', () => onMode(id));
    return one;
  };
  return h(
    'div',
    { class: 'home-toggle', role: 'group', 'aria-label': 'Count lines' },
    button('code', 'Code'),
    button('all', 'With comments'),
  );
}

function sizeSection(more, { mode, onMode }) {
  const head = h('h3', {}, 'Size');
  if (more.error) {
    return [head, h('p', { class: 'home-source' }, `Delamain cannot count the files: ${more.error}`)];
  }
  if (!more.data) {
    return [head, h('p', { class: 'home-source', role: 'status' }, 'Counting the files…')];
  }
  const { size } = more.data;
  const { total, rows } = sizeRows(size, mode);
  const lines = mode === 'all' ? 'lines of code and comments' : 'lines of code';
  const bar = h(
    'div',
    { class: 'home-langs', role: 'img', 'aria-label': 'Languages by share of the lines' },
    ...rows
      .filter((row) => row.lines > 0)
      .map((row) => h('span', { 'data-i': String(row.tint), style: `flex-grow:${row.lines}`, title: row.name })),
  );
  const table = h(
    'table',
    { class: 'home-size' },
    h(
      'thead',
      {},
      h(
        'tr',
        {},
        h('th', { scope: 'col' }, 'Language'),
        h('th', { scope: 'col' }, 'Files'),
        h('th', { scope: 'col' }, 'Code'),
        h('th', { scope: 'col' }, 'Comments'),
        h('th', { scope: 'col' }, 'Share'),
      ),
    ),
    h(
      'tbody',
      {},
      ...rows.map((row) =>
        h(
          'tr',
          {},
          h('th', { scope: 'row', 'data-i': String(row.tint) }, languageLogo(row.name), row.name),
          cell(row.files.toLocaleString('en')),
          cell(row.code.toLocaleString('en')),
          cell(row.comments.toLocaleString('en')),
          cell(row.lines > 0 ? percent(row.share) : '–'),
        ),
      ),
    ),
  );
  const notCode = size.notCode.map((row) => `${row.name} ${row.files.toLocaleString('en')}`).join(' · ');
  return [
    h('div', { class: 'home-head' }, head, modeToggle(mode, onMode)),
    h(
      'p',
      { class: 'home-totals' },
      h('b', {}, compact(total)),
      ` ${lines} · `,
      h('b', {}, size.files.toLocaleString('en')),
      ' files',
      size.skipped > 0 ? info(`${size.skipped} files too large or not text, not counted`) : null,
    ),
    rows.length > 0 ? bar : null,
    rows.length > 0 ? table : null,
    notCode ? h('p', { class: 'home-source' }, `Not code: ${notCode}`) : null,
  ];
}

function face(person) {
  const card = h(
    'span',
    { class: 'home-face-card', role: 'tooltip' },
    h('b', {}, person.name),
    h('span', {}, `${person.commits.toLocaleString('en')} commits · last ${dayWords(person.last) ?? 'unknown'}`),
    person.login ? h('span', { class: 'home-face-link' }, `github.com/${person.login} ↗`) : null,
  );
  const letters = h('span', { class: 'home-face-letters', 'aria-hidden': 'true' }, initialsOf(person.name));
  const photo = person.login
    ? h('img', {
        src: `https://github.com/${encodeURIComponent(person.login)}.png?size=64`,
        alt: '',
        width: 28,
        height: 28,
        loading: 'lazy',
        referrerpolicy: 'no-referrer',
      })
    : null;
  photo?.addEventListener('error', () => photo.replaceWith(letters));
  const label = `${person.name}, ${person.commits} commits`;
  return person.login
    ? h(
        'a',
        {
          class: 'home-face',
          href: `https://github.com/${encodeURIComponent(person.login)}`,
          target: '_blank',
          rel: 'noopener noreferrer',
          'aria-label': label,
        },
        photo,
        card,
      )
    : h('span', { class: 'home-face', tabindex: '0', 'aria-label': label }, letters, card);
}

function historySection(more) {
  const history = more.data?.history;
  if (!history) {
    return [];
  }
  const top = Math.max(1, ...history.buckets);
  const spark = h(
    'div',
    { class: 'home-spark', role: 'img', 'aria-label': `Commits from ${history.first} to ${history.today}` },
    ...history.buckets.map((n) =>
      h('span', { style: `height:${Math.round((n / top) * 100)}%`, 'data-none': n ? null : '' }),
    ),
  );
  const { list, total } = more.data.people;
  const shown = list.slice(0, FACES_MAX);
  const extra = total - shown.length;
  return [
    h('h3', {}, 'History'),
    h('p', { class: 'home-totals' }, historyWords(history)),
    history.buckets.length > 1 ? spark : null,
    history.buckets.length > 1
      ? h(
          'p',
          { class: 'home-axis' },
          h('span', {}, dayWords(history.first)),
          h('span', {}, history.today === history.last ? 'today' : dayWords(history.today)),
        )
      : null,
    shown.length
      ? h(
          'div',
          { class: 'home-faces', role: 'group', 'aria-label': 'People' },
          ...shown.map(face),
          extra > 0 ? h('span', { class: 'home-face home-face-more' }, `+${extra}`) : null,
        )
      : null,
  ];
}

function liveFooter({ job, onStop }, refs) {
  refs.orb ??= orb({ model: job?.model ?? 'tier2', role: 'reviewer', size: 28, pattern: 'searching' });
  refs.stats = h('p', { class: 'home-stats' }, liveWords(job ?? { startedAt: new Date().toISOString() }).join(' · '));
  refs.now = h('p', { class: 'home-now mono' }, nowWords(job?.now) ?? job?.step ?? 'Starting the agent…');
  const stop = h('button', { type: 'button', class: 'ghost', disabled: job ? null : '' }, 'Stop');
  stop.addEventListener('click', () => {
    stop.disabled = true;
    stop.textContent = 'Stopping…';
    onStop(job.id);
  });
  return h(
    'footer',
    { class: 'home-reading', 'data-live': '' },
    refs.orb,
    h(
      'div',
      { class: 'home-reading-body' },
      h('p', { class: 'home-reading-head' }, `A ${tierWords(job?.model ?? 'tier2')} model is reading the repo`),
      refs.stats,
      refs.now,
      h('div', { class: 'home-progress', role: 'progressbar', 'aria-label': 'Reading' }),
    ),
    h('div', { class: 'home-reading-side' }, stop, h('span', { class: 'home-source' }, 'Keeps going if you leave')),
  );
}

function diffOf(model) {
  if (!model.changes?.length) {
    return h('p', { class: 'home-diff' }, 'The model agreed with what the script read.');
  }
  return h(
    'ul',
    { class: 'home-diff' },
    ...model.changes.map((change) =>
      h(
        'li',
        {},
        `${change.label}: the script alone said `,
        h('s', {}, change.script.join(', ') || 'nothing'),
        '; the model says ',
        h('em', {}, change.model.join(', ') || 'nothing'),
      ),
    ),
  );
}

function doneFooter({ passport, own, onRead }, refs) {
  const { model } = passport;
  const read = h(
    'button',
    { type: 'button', class: model ? 'ghost' : 'primary', disabled: own ? null : '' },
    model ? 'Read again' : 'Read with a model',
  );
  read.addEventListener('click', onRead);
  const side = h(
    'div',
    { class: 'home-reading-side' },
    read,
    h('span', { class: 'home-source' }, estimateWords(model)),
  );
  if (!model) {
    return h(
      'footer',
      { class: 'home-reading' },
      h(
        'div',
        { class: 'home-reading-body' },
        h('p', { class: 'home-reading-head' }, "Read from the repo's files"),
        h('p', { class: 'home-stats' }, 'A Tier 2 model can read it more closely.'),
      ),
      own ? side : null,
    );
  }
  refs.still ??= orb({ model: model.model, role: 'reviewer', size: 28, still: true });
  const stats = [
    model.durationMs ? clock(model.durationMs) : null,
    tokenPair(model.tokens),
    `$${(model.costUsd ?? 0).toFixed(2)}`,
    model.files ? `${model.files} files read` : null,
  ].filter(Boolean);
  const tools = toolWords(model.tools);
  return h(
    'footer',
    { class: 'home-reading', 'data-done': '' },
    refs.still,
    h(
      'div',
      { class: 'home-reading-body' },
      h(
        'p',
        { class: 'home-reading-head' },
        `Read by a ${tierWords(model.model)} model · ${dayWords(model.at) ?? 'an earlier day'}`,
      ),
      h('p', { class: 'home-stats' }, stats.join(' · '), tools ? info(`Tools: ${tools}`) : null),
      diffOf(model),
    ),
    own ? side : null,
  );
}

function failedBanner(job, error) {
  const words = error ?? (job?.status === 'failed' ? (job.error ?? 'The model stopped with no passport.') : null);
  return words
    ? h(
        'p',
        { class: 'banner home-reading-failed', 'data-tone': 'red', role: 'alert' },
        `The model reading failed: ${words}`,
      )
    : null;
}

function staleNote(model) {
  return model && !model.fresh
    ? h(
        'p',
        { class: 'banner', 'data-tone': 'amber', role: 'note' },
        `The model read commit ${model.sha?.slice(0, 7) ?? 'unknown'}, not the one checked out now. Read again if the repo changed what it is.`,
      )
    : null;
}

export function liveTick(job, refs) {
  if (!refs.stats?.isConnected || !job) {
    return;
  }
  refs.stats.textContent = liveWords(job).join(' · ');
  refs.now.textContent = nowWords(job.now) ?? job.step ?? 'Starting the agent…';
}

export function passportPanel(view, refs) {
  const { passport, more, live, job, error, onClose } = view;
  const { madeOf } = passport;
  const close = h('button', { type: 'button', class: 'ghost', 'aria-label': 'Close the passport' }, 'Close');
  close.addEventListener('click', onClose);
  return h(
    'section',
    { class: 'home-passport', 'aria-label': 'Passport' },
    h(
      'header',
      {},
      h('h2', {}, passport.name),
      h('span', { class: 'home-kind' }, passport.kind),
      madeOf.licence ? h('span', { class: 'home-kind', title: 'Licence' }, madeOf.licence) : null,
      supportBadge(passport.support),
      close,
    ),
    passport.about
      ? h(
          'p',
          { class: 'home-about' },
          passport.about,
          passport.aboutSource ? info(`From ${passport.aboutSource}`) : null,
        )
      : null,
    staleNote(passport.model),
    ...whereSection(passport),
    ...checksSection(passport.support),
    ...sizeSection(more, view),
    ...historySection(more),
    live ? null : failedBanner(job, error),
    live ? liveFooter(view, refs) : doneFooter(view, refs),
  );
}
