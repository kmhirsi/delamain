import { h, s } from '../../shell/dom.mjs';
import { rich, section } from './ui-parts.mjs';
import { sameName } from './ui-seat.mjs';

const ANSI = {
  black: '#000000',
  red: '#cd3131',
  green: '#0dbc79',
  yellow: '#e5e510',
  blue: '#2472c8',
  magenta: '#bc3fbc',
  cyan: '#11a8cd',
  white: '#e5e5e5',
  gray: '#767676',
  grey: '#767676',
};

const CURVES = {
  linear: [0, 0, 1, 1],
  ease: [0.25, 0.1, 0.25, 1],
  'ease-in': [0.42, 0, 1, 1],
  'ease-out': [0, 0, 0.58, 1],
  'ease-in-out': [0.42, 0, 0.58, 1],
};

const SHOWN = 24;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const more = (list, cap = SHOWN) =>
  list.length > cap ? h('p', { class: 'ui-note' }, `And ${list.length - cap} more, in DESIGN-REPORT.md.`) : null;

export function gap(found, looked, next) {
  return h(
    'div',
    { class: 'ui-gap', role: 'note' },
    h('b', {}, `Not found: ${found}`),
    h('p', {}, ...rich(looked)),
    next ? h('p', { class: 'ui-gap-next' }, h('span', {}, 'Next step: '), ...rich(next)) : null,
  );
}

const sectionOf = (spec, id) => (spec.sections ?? []).find((one) => one.id === id);

export function checksOf(spec, id) {
  const ids = sectionOf(spec, id)?.checks ?? [];
  return [...spec.grade.checks.filter((c) => ids.includes(c.id)), ...(sectionOf(spec, id)?.findings ?? [])];
}

export function gapAt(spec, id, key) {
  const found = sectionOf(spec, id)?.gaps.find((g) => g.key === key);
  return found ? gap(found.found, found.looked, found.next) : null;
}

function verdict(check) {
  return h(
    'div',
    { class: 'ui-verdict-card', 'data-status': check.status, role: check.status === 'fail' ? 'alert' : 'status' },
    h(
      'b',
      {},
      `${check.status === 'fail' ? 'Failing' : 'Needs work'}: ${check.title[0].toLowerCase()}${check.title.slice(1)}`,
    ),
    h('p', {}, check.summary),
    check.failures.length > 0
      ? h('ul', {}, ...check.failures.slice(0, 6).map((f) => h('li', {}, h('code', {}, f.site), ` ${f.text}`)))
      : null,
    check.next ? h('p', { class: 'ui-gap-next' }, h('span', {}, 'Next step: '), ...rich(check.next)) : null,
  );
}

const verdicts = (spec, id) => checksOf(spec, id).map(verdict);

const firstOf = (list, agreed, kind) => {
  const named = (one) => agreed.some((item) => item.kind === kind && sameName(item.name, one.name));
  return [...list.filter(named), ...list.filter((one) => !named(one))];
};

const site = (text) => h('code', { class: 'ui-site' }, text);

function swatch(value) {
  return h('i', { class: 'ui-spec-swatch', style: `--c: ${value}` });
}

function markSection(spec) {
  const { marks, markFiles, themeColour } = spec.identity;
  if (marks.length === 0) {
    return gapAt(spec, 'mark', 'mark');
  }
  const [first] = marks;
  return [
    h(
      'div',
      { class: 'ui-mark-stage' },
      h(
        'figure',
        { class: 'ui-mark-big ui-spec-mark' },
        h('img', { src: first.uri, alt: `The mark of ${spec.name}` }),
        h('figcaption', {}, first.file),
      ),
      h(
        'div',
        { class: 'ui-mark-notes' },
        h(
          'div',
          { class: 'ui-sizes' },
          ...[16, 24, 32, 48, 64].map((px) =>
            h(
              'figure',
              {},
              h('img', { src: first.uri, alt: '', width: px, height: px }),
              h('figcaption', {}, String(px)),
            ),
          ),
        ),
        h(
          'p',
          { class: 'ui-note' },
          `${plural(markFiles, 'mark file')} found${spec.identity.linked ? ', linked from the HTML' : ''}.`,
          ...(themeColour ? [' Theme colour ', swatch(themeColour), h('code', {}, themeColour), '.'] : []),
        ),
      ),
    ),
    marks.length > 1
      ? h(
          'div',
          { class: 'ui-tiles' },
          ...marks
            .slice(1)
            .map((m) =>
              h(
                'figure',
                { class: 'ui-tile' },
                h('div', { class: 'ui-show' }, h('img', { src: m.uri, alt: '', width: 40, height: 40 })),
                h('figcaption', {}, h('code', {}, m.file)),
              ),
            ),
        )
      : null,
    gapAt(spec, 'mark', 'markRules'),
  ];
}

function lockupSection(spec) {
  const { identity, fonts } = spec;
  const family = fonts.find((f) => f.declared)?.family ?? fonts[0]?.family ?? null;
  return [
    h(
      'div',
      { class: 'ui-lockup-row' },
      h(
        'figure',
        { class: 'ui-card ui-spec-lockup', style: family ? `--family: '${family}'` : null },
        identity.marks[0] ? h('img', { src: identity.marks[0].uri, alt: '', width: 40, height: 40 }) : null,
        h('span', {}, identity.name),
      ),
    ),
    h(
      'p',
      { class: 'ui-note' },
      `The name comes from the ${identity.source}`,
      family
        ? `, set in ${family}, the first font the code declares.`
        : ', set in the default font: the code declares none.',
    ),
    gapAt(spec, 'lockups', 'name'),
    gapAt(spec, 'lockups', 'lockups'),
  ];
}

function tokenRows(spec, agreed) {
  const used = spec.tokens.filter((t) => t.kind === 'colour').toSorted((a, b) => b.uses - a.uses);
  const colours = firstOf(used, agreed, 'token');
  if (colours.length === 0) {
    return gapAt(spec, 'colour', 'colourTokens');
  }
  return [
    h(
      'div',
      { class: 'ui-surfaces' },
      ...colours
        .slice(0, SHOWN)
        .map((t) =>
          h(
            'figure',
            { class: 'ui-surface ui-spec-token', 'data-token': t.name },
            h(
              'span',
              { class: 'ui-spec-pair' },
              ...t.values.slice(0, 2).map((value) => h('i', { style: `--c: ${value}` })),
            ),
            h(
              'figcaption',
              { 'data-name': '' },
              h('code', {}, t.name),
              h('span', {}, `${t.values.slice(0, 2).join(' · ')} · ${plural(t.uses, 'use')}`),
            ),
          ),
        ),
    ),
    more(colours),
  ];
}

function contrastRows(spec) {
  if (spec.contrast.length === 0) {
    return gapAt(spec, 'colour', 'pairs');
  }
  return h(
    'div',
    { class: 'ui-spec-contrast' },
    ...spec.contrast.slice(0, 12).map((pair) =>
      h(
        'figure',
        {
          class: 'ui-spec-pairing',
          'data-ok': String(pair.ratio >= 4.5),
          style: `--fg: ${pair.fgValue}; --bg: ${pair.bgValue}`,
        },
        h('span', {}, 'Aa'),
        h(
          'figcaption',
          {},
          h('code', {}, `${pair.fg} on ${pair.bg}`),
          h('b', {}, `${pair.ratio}:1`),
          pair.mode ? ` ${pair.mode}` : null,
        ),
      ),
    ),
  );
}

function hueRows(spec) {
  const { cli } = spec;
  if (cli.hues.length === 0) {
    return gapAt(spec, 'colour', 'terminalColours');
  }
  return h(
    'div',
    { class: 'ui-surfaces' },
    ...cli.hues.map((hue) =>
      h(
        'figure',
        { class: 'ui-surface' },
        h('i', { style: `--c: ${ANSI[hue.replace(/bright$/u, '')] ?? 'transparent'}` }),
        h('figcaption', {}, h('code', {}, hue), h('span', {}, 'terminal colour')),
      ),
    ),
  );
}

function colourSection(spec, agreed) {
  const parts = [...verdicts(spec, 'colour')];
  if (spec.kind === 'cli') {
    parts.push(h('h3', {}, 'Terminal colours'), hueRows(spec));
    return parts;
  }
  parts.push(h('h3', {}, 'Tokens'), ...[tokenRows(spec, agreed)].flat());
  if (spec.palette.length > 0) {
    parts.push(
      h('h3', {}, 'Colours in use, grouped by how close they are'),
      h(
        'div',
        { class: 'ui-spec-palette' },
        ...spec.palette
          .slice(0, 18)
          .map((p) =>
            h(
              'figure',
              { title: `${p.members.join(', ')}${p.tokens.length > 0 ? ` · ${p.tokens.join(', ')}` : ''}` },
              h(
                'span',
                { class: 'ui-spec-strip' },
                ...p.members.slice(0, 6).map((m) => h('i', { style: `--c: ${m}` })),
              ),
              h('figcaption', {}, h('code', {}, p.hex), h('span', {}, `${p.name} · ${p.count}`)),
            ),
          ),
      ),
    );
  }
  if (spec.nearDuplicates.length > 0) {
    parts.push(
      h('h3', {}, 'Tokens that are nearly the same colour'),
      h(
        'ul',
        { class: 'ui-spec-list' },
        ...spec.nearDuplicates
          .slice(0, 8)
          .map((d) => h('li', {}, swatch(d.aValue), h('code', {}, d.a), ' and ', swatch(d.bValue), h('code', {}, d.b))),
      ),
    );
  }
  parts.push(h('h3', {}, 'Text on surface'), contrastRows(spec));
  if (spec.themes.modes.length < 2) {
    parts.push(gapAt(spec, 'colour', 'themes'));
  } else {
    parts.push(
      h(
        'p',
        { class: 'ui-note' },
        `Themes: ${spec.themes.modes.join(' and ')}, ${plural(spec.themes.themedTokens, 'token')} set per theme.`,
      ),
    );
  }
  return parts;
}

function typeSection(spec) {
  const parts = [...verdicts(spec, 'type')];
  if (spec.fonts.length === 0) {
    parts.push(gapAt(spec, 'type', 'fonts'));
  } else {
    parts.push(
      h(
        'dl',
        { class: 'ui-specimens' },
        ...spec.fonts
          .slice(0, 6)
          .map((f) =>
            h(
              'div',
              {},
              h('dt', {}, f.declared ? 'Declared' : 'Used'),
              h('dd', { class: 'ui-spec-face', style: `--family: '${f.family}'` }, `${f.family}: the quick brown fox`),
              h('dd', { class: 'ui-how' }, f.sites[0] ?? ''),
            ),
          ),
      ),
      h('p', { class: 'ui-note' }, 'Shown in the font if this machine has it, otherwise in a fallback.'),
    );
  }
  const size = spec.scales.size;
  parts.push(h('h3', {}, size.source === 'tokens' ? 'Type sizes, from tokens' : 'Type sizes, inferred from the code'));
  if (size.scale.length === 0) {
    parts.push(gapAt(spec, 'type', 'typeSizes'));
  } else {
    const counts = new Map(size.histogram.map((b) => [b.value, b.count]));
    parts.push(
      h(
        'dl',
        { class: 'ui-specimens' },
        ...size.scale
          .toSorted((a, b) => b - a)
          .map((px) =>
            h(
              'div',
              {},
              h('dt', {}, `${px} px`),
              h('dd', { class: 'ui-spec-size', style: `--size: ${px}px` }, spec.identity.name),
              h('dd', { class: 'ui-how' }, counts.has(px) ? plural(counts.get(px), 'use') : 'token'),
            ),
          ),
      ),
    );
    if (size.source !== 'tokens') {
      parts.push(gapAt(spec, 'type', 'typeTokens'));
    }
  }
  return parts;
}

function scaleCard(title, scale, draw, missing) {
  return h(
    'div',
    { class: 'ui-card' },
    h('h3', { class: 'ui-label' }, title),
    scale.scale.length === 0 ? h('p', { class: 'ui-note' }, missing) : draw(scale.scale),
    h(
      'p',
      { class: 'ui-note' },
      scale.source === 'tokens' ? 'From tokens.' : 'Inferred from the values in the code: no tokens.',
      scale.offScale > 0 ? ` ${plural(scale.offScale, 'value')} off the scale.` : '',
    ),
  );
}

function spaceSection(spec) {
  const { space, radius } = spec.scales;
  const parts = [...verdicts(spec, 'space')];
  parts.push(
    h(
      'div',
      { class: 'ui-shape' },
      scaleCard(
        'Space',
        space,
        (steps) =>
          h(
            'div',
            { class: 'ui-ruler ui-spec-ruler' },
            ...steps
              .filter((px) => px <= 96)
              .map((px) =>
                h('figure', {}, h('i', { style: `width: ${px}px; height: ${px}px` }), h('figcaption', {}, String(px))),
              ),
          ),
        'No spacing was set in code.',
      ),
      scaleCard(
        'Radius',
        radius,
        (steps) =>
          h(
            'div',
            { class: 'ui-radii' },
            ...steps.map((px) =>
              h(
                'figure',
                {},
                h('i', { style: `border-radius: ${Math.min(px, 999)}px` }),
                h('code', {}, px >= 999 ? 'round' : `${px} px`),
              ),
            ),
          ),
        'No corner radius was set in code.',
      ),
    ),
  );
  if (space.scale.length === 0 && radius.scale.length === 0) {
    parts.push(gapAt(spec, 'space', 'space'));
  }
  return parts;
}

function componentsSection(spec, agreed) {
  const parts = [...verdicts(spec, 'components')];
  if (spec.kind === 'cli') {
    parts.push(
      h('h3', {}, 'Where the output is styled'),
      spec.cli.top.length === 0
        ? gapAt(spec, 'components', 'styledOutput')
        : h(
            'ul',
            { class: 'ui-spec-list' },
            ...spec.cli.top.map((t) => h('li', {}, site(t.file), ` ${plural(t.uses, 'styled call')}`)),
          ),
    );
    return parts;
  }
  const { counts, total } = spec.parts;
  const list = firstOf(spec.parts.list, agreed, 'component');
  if (total === 0) {
    parts.push(gapAt(spec, 'components', 'components'));
    return parts;
  }
  parts.push(
    h(
      'p',
      { class: 'ui-note' },
      Object.entries(counts)
        .map(([kind, n]) => plural(n, kind))
        .join(', '),
      '.',
    ),
    h(
      'table',
      { class: 'ui-spec-table' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Name'), h('th', {}, 'Kind'), h('th', {}, 'Where'))),
      h(
        'tbody',
        {},
        ...list
          .slice(0, SHOWN)
          .map((p) =>
            h(
              'tr',
              { 'data-component': p.name },
              h('td', { 'data-name': '' }, p.name),
              h('td', {}, p.kind),
              h('td', {}, site(`${p.file}:${p.line}`)),
            ),
          ),
      ),
    ),
    more(list),
    gapAt(spec, 'components', 'specimens'),
  );
  if (spec.census?.duplicateSites?.length > 0) {
    parts.push(
      h('h3', {}, 'Parts that are drawn twice'),
      h(
        'ul',
        { class: 'ui-spec-list' },
        ...spec.census.duplicateSites.slice(0, 8).map((d) => h('li', {}, site(d.site), ` ${d.text}`)),
      ),
    );
  }
  return parts;
}

const at = (x, y) => `${(x * 40 + 4).toFixed(1)} ${(44 - y * 40).toFixed(1)}`;

function curve(value) {
  const named = CURVES[value];
  const numbers = named ?? value.match(/-?\d*\.?\d+/gu)?.map(Number);
  if (!numbers || numbers.length !== 4) {
    return h('span', { class: 'ui-spec-curve' });
  }
  const [x1, y1, x2, y2] = numbers;
  return s(
    'svg',
    { class: 'ui-spec-curve', viewBox: '0 0 48 48', 'aria-hidden': 'true' },
    s('path', { class: 'ui-spec-axis', d: `M${at(0, 0)}L${at(1, 0)}M${at(0, 0)}L${at(0, 1)}` }),
    s('path', { d: `M${at(0, 0)}C${at(x1, y1)} ${at(x2, y2)} ${at(1, 1)}` }),
  );
}

function motionSection(spec) {
  const m = spec.motion;
  const moving = m.durations.length + m.keyframes.length + m.scripted + m.libraries.length > 0;
  const parts = [...verdicts(spec, 'motion')];
  if (!moving && m.tokens.length === 0) {
    parts.push(gapAt(spec, 'motion', 'motion'));
  }
  if (m.tokens.length > 0) {
    parts.push(
      h('h3', {}, 'Motion tokens'),
      h(
        'ul',
        { class: 'ui-spec-list' },
        ...m.tokens.map((t) => h('li', {}, h('code', {}, t.name), ` ${t.easing ?? `${t.ms} ms`} `, site(t.site))),
      ),
    );
  } else if (moving) {
    parts.push(gapAt(spec, 'motion', 'motionTokens'));
  }
  if (m.durations.length > 0) {
    const most = Math.max(...m.durations.map((d) => d.count), 1);
    parts.push(
      h('h3', {}, 'Durations'),
      h(
        'div',
        { class: 'ui-spec-bars' },
        ...m.durations
          .slice(0, 12)
          .map((d) =>
            h(
              'div',
              {},
              h('code', {}, `${d.value} ms`),
              h(
                'span',
                { class: 'progress ui-bar' },
                h('i', { style: `--used: ${Math.round((d.count / most) * 100)}%` }),
              ),
              h('span', { class: 'ui-how' }, plural(d.count, 'use')),
            ),
          ),
      ),
    );
  }
  if (m.easings.length > 0) {
    parts.push(
      h('h3', {}, 'Easings'),
      h(
        'div',
        { class: 'ui-spec-easings' },
        ...m.easings
          .slice(0, 8)
          .map((e) =>
            h(
              'figure',
              {},
              curve(e.value),
              h('figcaption', {}, h('code', {}, e.value), h('span', {}, plural(e.count, 'use'))),
            ),
          ),
      ),
    );
  }
  const facts = [
    m.keyframes.length > 0
      ? `Keyframes: ${m.keyframes
          .slice(0, 10)
          .map((k) => k.name)
          .join(', ')}${m.keyframes.length > 10 ? '…' : ''}.`
      : null,
    m.scripted > 0 ? `${plural(m.scripted, 'animation')} driven from script.` : null,
    m.libraries.length > 0 ? `Libraries: ${m.libraries.join(', ')}.` : null,
    m.reducedCount > 0 ? `Reduced motion is handled in ${plural(m.reducedCount, 'place')}.` : null,
  ].filter(Boolean);
  if (facts.length > 0) {
    parts.push(h('ul', { class: 'ui-rules' }, ...facts.map((f) => h('li', {}, f))));
  }
  parts.push(h('h3', {}, 'Sound'));
  parts.push(
    m.sounds.count > 0
      ? h('ul', { class: 'ui-spec-list' }, ...m.sounds.sample.map((f) => h('li', {}, site(f))))
      : h('p', { class: 'ui-note' }, 'No sound files. Most products have none; nothing to do.'),
  );
  return parts;
}

function casingBar(casing, total) {
  const order = ['sentence', 'title', 'upper', 'lower', 'other'];
  return h(
    'div',
    { class: 'ui-spec-casing' },
    h(
      'span',
      { class: 'ui-spec-stack' },
      ...order
        .filter((k) => casing[k] > 0)
        .map((k) => h('i', { 'data-casing': k, style: `flex: ${casing[k]}`, title: `${k}: ${casing[k]}` })),
    ),
    h(
      'span',
      { class: 'ui-note' },
      order
        .filter((k) => casing[k] > 0)
        .map((k) => `${k} case ${Math.round((casing[k] / total) * 100)}%`)
        .join(' · '),
    ),
  );
}

function wordsSection(spec) {
  const parts = [...verdicts(spec, 'words')];
  const { words } = spec;
  if (spec.cli?.glyphs?.length > 0) {
    parts.push(
      h('h3', {}, 'Glyphs in the output'),
      h(
        'div',
        { class: 'ui-spec-glyphs' },
        ...spec.cli.glyphs
          .slice(0, 16)
          .map((g) => h('figure', {}, h('b', {}, g.glyph), h('figcaption', {}, String(g.count)))),
      ),
    );
  }
  if (words.total === 0) {
    parts.push(gapAt(spec, 'words', 'words'));
    return parts;
  }
  parts.push(h('h3', {}, `Casing of ${plural(words.total, 'label')}`), casingBar(words.casing, words.total));
  parts.push(
    h(
      'table',
      { class: 'ui-spec-table' },
      h(
        'thead',
        {},
        h('tr', {}, h('th', {}, 'Text'), h('th', {}, 'Where'), h('th', {}, 'Casing'), h('th', {}, 'First seen')),
      ),
      h(
        'tbody',
        {},
        ...words.labels
          .slice(0, SHOWN)
          .map((l) =>
            h('tr', {}, h('td', {}, l.text), h('td', {}, l.where), h('td', {}, l.casing), h('td', {}, site(l.site))),
          ),
      ),
    ),
    more(words.labels),
    gapAt(spec, 'words', 'voice'),
  );
  return parts;
}

function assetsSection(spec) {
  if (spec.assets.length === 0) {
    return gapAt(spec, 'assets', 'assets');
  }
  return h(
    'ul',
    { class: 'ui-assets' },
    ...spec.assets.map((a) =>
      h(
        'li',
        {},
        h(
          'span',
          { class: 'ui-asset-text' },
          h('b', {}, `${a.kind} · ${a.count}`),
          ...a.sample.slice(0, 4).flatMap((f) => [' ', h('code', {}, f)]),
        ),
      ),
    ),
  );
}

function exceptionsSection(spec) {
  const parts = [...verdicts(spec, 'exceptions')];
  if (spec.literals.length > 0) {
    parts.push(
      h('h3', {}, 'Colours written by hand'),
      h(
        'table',
        { class: 'ui-spec-table' },
        h(
          'thead',
          {},
          h(
            'tr',
            {},
            h('th', {}, 'Value'),
            h('th', {}, 'Uses'),
            h('th', {}, 'Nearest token'),
            h('th', {}, 'First seen'),
          ),
        ),
        h(
          'tbody',
          {},
          ...spec.literals
            .slice(0, SHOWN)
            .map((l) =>
              h(
                'tr',
                {},
                h('td', {}, swatch(l.value), h('code', {}, l.value)),
                h('td', {}, String(l.count)),
                h('td', {}, l.token ? h('code', {}, l.token) : '—'),
                h('td', {}, site(l.sites[0] ?? '')),
              ),
            ),
        ),
      ),
      more(spec.literals),
    );
  }
  const off = ['space', 'radius', 'size'].flatMap((k) => spec.scales[k].offSites.map((o) => ({ ...o, k })));
  if (off.length > 0) {
    parts.push(
      h('h3', {}, 'Lengths off the scale'),
      h(
        'ul',
        { class: 'ui-spec-list' },
        ...off.slice(0, 12).map((o) => h('li', {}, site(o.site), ' ', h('code', {}, o.raw), ` (${o.k})`)),
      ),
    );
  }
  const inline = spec.census?.inlineSites ?? spec.inlineSites ?? [];
  if (inline.length > 0) {
    parts.push(
      h('h3', {}, 'Inline styles'),
      h('ul', { class: 'ui-spec-list' }, ...inline.slice(0, 12).map((x) => h('li', {}, site(x)))),
    );
  }
  if (spec.unresolved.length > 0 || spec.unused.length > 0) {
    parts.push(
      h('h3', {}, 'Tokens that do not add up'),
      h(
        'ul',
        { class: 'ui-spec-list' },
        ...spec.unresolved
          .slice(0, 6)
          .map((u) => h('li', {}, h('code', {}, u.name), ` used ${u.count}×, never declared`)),
        ...spec.unused
          .slice(0, 6)
          .map((u) => h('li', {}, h('code', {}, u.name), ' declared, never used · ', site(u.site))),
      ),
    );
  }
  if (parts.length === 0) {
    parts.push(h('p', { class: 'ui-note' }, 'Nothing goes around the system.'));
  }
  parts.push(gapAt(spec, 'exceptions', 'exceptions'));
  return parts;
}

const DRAW = {
  mark: markSection,
  lockups: lockupSection,
  colour: colourSection,
  type: typeSection,
  space: spaceSection,
  components: componentsSection,
  motion: motionSection,
  words: wordsSection,
  assets: assetsSection,
  exceptions: exceptionsSection,
};

export function specSections(spec, agreed = []) {
  return (spec.sections ?? []).map(({ id, title, lead, state, note }) => {
    const body = note ? [h('p', { class: 'ui-note' }, note)] : [DRAW[id](spec, agreed)].flat();
    const el = section(id, title, lead, ...body);
    el.dataset.state = state;
    return el;
  });
}

export function specRail(spec, onPick, hrefOf = (id) => `#ui/${id}`) {
  const groups = Map.groupBy(spec.sections ?? [], (one) => one.group);
  const linkOf = ({ id, title, state }) => {
    const link = h(
      'a',
      { href: hrefOf(id), 'data-part': id, 'data-state': state },
      h('i', { class: 'ui-spec-dot', 'aria-hidden': 'true' }),
      title,
    );
    if (onPick) {
      link.addEventListener('click', (event) => {
        event.preventDefault();
        onPick(id);
      });
    }
    return link;
  };
  const items = [];
  for (const [group, list] of groups) {
    items.push(h('h2', { class: 'ui-label' }, group), ...list.map(linkOf));
  }
  return h('nav', { class: 'ui-rail', 'aria-label': `Sections of the design spec of ${spec.name}` }, ...items);
}

export function readOf(spec) {
  const stacks = spec.stacks.map((st) => `${st.label} (${plural(st.files, 'file')})`).join(', ');
  const docs = spec.docs.length > 0 ? ` Design docs: ${spec.docs.join(', ')}.` : ' No design doc was found.';
  return h(
    'p',
    { class: 'ui-note ui-spec-read' },
    `Read ${spec.files.read} of ${spec.files.listed} files${stacks ? `: ${stacks}` : ''}.${docs}`,
  );
}
