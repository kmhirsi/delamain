import { contrastOf, distance, nameOf } from './colour.mjs';

export const NEAR = 2.3;
const SUGGEST = 6;
const SYSTEM_REF = /^(tw|sys|material):/u;
const COLOURISH_PROP =
  /colou?r|background|^bg$|^fg$|foreground|fill|stroke|border|outline|shadow|tint|brush|accent|caret|tw-(bg|text|border|ring|fill|stroke|from|to|via|divide|outline|decoration|accent|caret|placeholder|shadow)/iu;
const FG_PROP = /^(color|fg|foreground|text_color|textcolor|text-color|-webkit-text-fill-color)$/iu;
const BG_PROP = /^(background|background-color|bg|fg_color|backgroundcolor|bg_color)$/iu;

const bare = (name) =>
  String(name)
    .replace(/^(--|\$|@)/u, '')
    .toLowerCase();
const leafOf = (name) => bare(name).split(/[./:]/u).at(-1);
const site = (record) => `${record.file}:${record.line}`;

function countBy(list, keyOf) {
  const map = new Map();
  for (const item of list) {
    const key = keyOf(item);
    map.set(key, (map.get(key) ?? 0) + 1);
  }
  return map;
}

export function tokensOf(records) {
  const tokens = new Map();
  for (const record of records) {
    if (record.role !== 'declare' || !record.token) {
      continue;
    }
    const entry = tokens.get(record.token) ?? {
      name: record.token,
      kind: record.kind,
      values: [],
      file: record.file,
      line: record.line,
      uses: 0,
      sites: new Set(),
    };
    if (!entry.values.includes(record.value)) {
      entry.values.push(record.value);
    }
    tokens.set(record.token, entry);
  }
  const byBare = new Map();
  const byLeaf = new Map();
  for (const token of tokens.values()) {
    byBare.set(bare(token.name), token);
    const leaf = leafOf(token.name);
    byLeaf.set(leaf, byLeaf.has(leaf) ? null : token);
  }
  const resolve = (name) => byBare.get(bare(name)) ?? byLeaf.get(leafOf(name)) ?? null;
  return { tokens, resolve };
}

function refKind(record, token) {
  if (token) {
    return token.kind;
  }
  if (record.kind !== 'token') {
    return record.kind;
  }
  if (record.token.startsWith('tw:') || COLOURISH_PROP.test(record.prop ?? '') || COLOURISH_PROP.test(record.token)) {
    return 'colour';
  }
  return 'token';
}

function themeOf(token, resolve) {
  const rest = token.slice(3);
  const radius = /^rounded-(.+)$/u.exec(rest);
  const names = radius ? [`--radius-${radius[1]}`] : [`--${rest}`, `--color-${rest}`];
  return names.map((name) => resolve(name)).find(Boolean) ?? null;
}

export function usage(records, { tokens, resolve }) {
  const refs = [];
  const unresolved = new Map();
  const declared = new Set(
    records.filter((r) => (r.role === 'name' || r.role === 'declare') && r.token).map((r) => bare(r.token)),
  );
  for (const record of records) {
    if (record.role !== 'ref') {
      continue;
    }
    const system = SYSTEM_REF.test(record.token);
    const token = system ? null : resolve(record.token);
    const theme = system && record.token.startsWith('tw:') ? themeOf(record.token, resolve) : null;
    for (const used of [token, theme].filter(Boolean)) {
      used.uses += 1;
      used.sites.add(record.file);
    }
    if (!token && !system && !declared.has(bare(record.token))) {
      unresolved.set(record.token, (unresolved.get(record.token) ?? 0) + 1);
    }
    refs.push({ ...record, resolved: token?.name ?? null, system, refKind: refKind(record, token) });
  }
  const share = {};
  for (const kind of ['colour', 'space', 'radius', 'size', 'font']) {
    const used = refs.filter((r) => r.refKind === kind && (r.resolved || r.system)).length;
    const literals = records.filter((r) => r.role === 'literal' && r.kind === kind).length;
    share[kind] = { refs: used, literals, share: used + literals === 0 ? null : used / (used + literals) };
  }
  return {
    refs,
    share,
    unresolved: [...unresolved]
      .toSorted((a, b) => b[1] - a[1])
      .slice(0, 20)
      .map(([name, count]) => ({ name, count })),
    unused: [...tokens.values()].filter((t) => t.uses === 0 && !SYSTEM_REF.test(t.name)),
  };
}

export function paletteOf(records) {
  const counts = new Map();
  for (const record of records) {
    if (record.kind !== 'colour' || !record.value) {
      continue;
    }
    const hex = record.value.slice(0, 7);
    const entry = counts.get(hex) ?? { hex, count: 0, tokens: new Set(), literals: 0 };
    entry.count += 1;
    if (record.role === 'declare') {
      entry.tokens.add(record.token);
    } else {
      entry.literals += 1;
    }
    counts.set(hex, entry);
  }
  const clusters = [];
  for (const entry of [...counts.values()].toSorted((a, b) => b.count - a.count)) {
    const home = clusters.find((c) => distance(c.hex, entry.hex) < NEAR);
    if (home) {
      home.count += entry.count;
      home.literals += entry.literals;
      home.members.push(entry.hex);
      for (const token of entry.tokens) {
        home.tokens.add(token);
      }
    } else {
      clusters.push({ ...entry, tokens: new Set(entry.tokens), members: [entry.hex] });
    }
  }
  return clusters.map((c) => ({
    hex: c.hex,
    name: nameOf(c.hex),
    count: c.count,
    literals: c.literals,
    tokens: [...c.tokens].slice(0, 6),
    members: c.members,
  }));
}

const SURFACE_NAME =
  /(canvas|raised|surface|panel|sunken|elevat|overlay|card|layer|well|bg|background|base|paper|sheet|shade)/iu;

export function nearDuplicateTokens(tokens) {
  const colours = [...tokens.values()].filter((t) => t.kind === 'colour' && t.values[0]);
  const pairs = [];
  for (let i = 0; i < colours.length; i += 1) {
    for (let j = i + 1; j < colours.length; j += 1) {
      const [a, b] = [colours[i], colours[j]];
      if (leafOf(a.name) === leafOf(b.name) || (SURFACE_NAME.test(a.name) && SURFACE_NAME.test(b.name))) {
        continue;
      }
      const d = distance(a.values[0], b.values[0]);
      if (d > 0 && d < NEAR) {
        pairs.push({ a: a.name, b: b.name, aValue: a.values[0], bValue: b.values[0], distance: round(d) });
      }
    }
  }
  return pairs.toSorted((x, y) => x.distance - y.distance);
}

export function literalsNearTokens(records, tokens) {
  const colours = [...tokens.values()]
    .filter((t) => t.kind === 'colour' && t.values.length <= 2)
    .flatMap((t) => t.values.map((v) => [t, v]));
  const groups = new Map();
  for (const record of records) {
    if (record.role !== 'literal' || record.kind !== 'colour') {
      continue;
    }
    const entry = groups.get(record.value) ?? { value: record.value, count: 0, sites: [], token: null, distance: null };
    entry.count += 1;
    if (entry.sites.length < 5) {
      entry.sites.push(site(record));
    }
    groups.set(record.value, entry);
  }
  for (const entry of groups.values()) {
    let best = null;
    for (const [token, value] of colours) {
      if (Math.abs(alphaOf(entry.value) - alphaOf(value)) > 0.1) {
        continue;
      }
      const d = distance(entry.value, value);
      if (!best || d < best.d) {
        best = { token: token.name, d };
      }
    }
    if (best && best.d < SUGGEST) {
      entry.token = best.token;
      entry.distance = round(best.d);
    }
    entry.name = nameOf(entry.value);
  }
  return [...groups.values()].toSorted((a, b) => b.count - a.count);
}

const round = (n) => Math.round(n * 10) / 10;
const alphaOf = (hex) => (hex.length === 9 ? Number.parseInt(hex.slice(7), 16) / 255 : 1);

export function scalesOf(records, tokens) {
  const out = {};
  for (const kind of ['space', 'radius', 'size']) {
    const declared = [
      ...new Set(
        [...tokens.values()]
          .filter((t) => t.kind === kind)
          .flatMap((t) => t.values)
          .filter(Number.isFinite),
      ),
    ].toSorted((a, b) => a - b);
    const literals = records.filter((r) => r.role === 'literal' && r.kind === kind);
    const histogram = [...countBy(literals, (r) => r.value)]
      .toSorted((a, b) => b[1] - a[1])
      .map(([value, count]) => ({ value, count }));
    const scale =
      declared.length >= 3
        ? declared
        : histogram
            .filter((h) => h.value > 0)
            .slice(0, 8)
            .map((h) => h.value);
    const onGrid = (v) => (kind === 'size' ? Number.isInteger(v) : v % 4 === 0 || v === 1 || v === 2 || v === 9999);
    const offScale = literals.filter((r) =>
      declared.length >= 3 ? !declared.includes(r.value) && !onGrid(r.value) : !onGrid(r.value),
    );
    out[kind] = {
      declared,
      scale: scale.toSorted((a, b) => a - b),
      source: declared.length >= 3 ? 'tokens' : 'inferred',
      literals: literals.length,
      distinct: histogram.length,
      histogram: histogram.slice(0, 16),
      offScale: offScale.length,
      offSites: offScale.slice(0, 8).map((r) => ({ site: site(r), raw: r.raw })),
    };
  }
  return out;
}

export function fontsOf(records) {
  const fonts = new Map();
  for (const record of records) {
    if (record.kind !== 'font') {
      continue;
    }
    const entry = fonts.get(record.value) ?? { family: record.value, count: 0, declared: false, sites: [] };
    entry.count += 1;
    entry.declared ||= record.role === 'declare';
    if (entry.sites.length < 3) {
      entry.sites.push(site(record));
    }
    fonts.set(record.value, entry);
  }
  return [...fonts.values()].toSorted((a, b) => b.count - a.count);
}

export function themesOf(marks, tokens) {
  const byMark = new Map();
  for (const { file, marks: list } of marks) {
    for (const mark of list) {
      const entry = byMark.get(mark) ?? { mark, files: [] };
      entry.files.push(file);
      byMark.set(mark, entry);
    }
  }
  const themed = [...tokens.values()].filter((t) => t.kind === 'colour' && t.values.length > 1);
  const marksList = [...byMark.values()].map((m) => ({ mark: m.mark, files: m.files.length, sample: m.files[0] }));
  return {
    marks: marksList,
    themedTokens: themed.length,
    modes:
      marksList.some((m) => /dark|night|themes/u.test(m.mark)) || themed.length > 3 ? ['light', 'dark'] : ['single'],
  };
}

const PAIR_RULES = [
  [/^(.*?)[-_.]?(foreground|fg|text|ink|on)$/iu, (m) => m[1]],
  [/^(?:on)[-_]?(.+)$/iu, (m) => m[1]],
];
const SURFACE = /^(bg|background|surface|canvas|paper|base|page|panel|card)$/iu;
const TEXT = /^(text|fg|foreground|ink|body|color)$/iu;

export function contrastPairs(tokens, records) {
  const colours = [...tokens.values()].filter((t) => t.kind === 'colour' && t.values[0]);
  const byLeaf = new Map(colours.map((t) => [leafOf(t.name).replace(/^-+/u, ''), t]));
  const pairs = [];
  const seen = new Set();
  const add = (fg, bg, source) => {
    const key = `${fg.name}|${bg.name}`;
    if (seen.has(key) || fg === bg) {
      return;
    }
    seen.add(key);
    const count = Math.min(fg.values.length, bg.values.length);
    for (let i = 0; i < Math.max(1, count); i += 1) {
      const ratio = contrastOf(fg.values[i] ?? fg.values[0], bg.values[i] ?? bg.values[0]);
      pairs.push({
        fg: fg.name,
        bg: bg.name,
        mode: i,
        fgValue: fg.values[i] ?? fg.values[0],
        bgValue: bg.values[i] ?? bg.values[0],
        ratio: round(ratio),
        source,
      });
    }
  };
  for (const token of colours) {
    const leaf = leafOf(token.name).replace(/^-+/u, '');
    for (const [re, baseOf] of PAIR_RULES) {
      const m = re.exec(leaf);
      const base = m && byLeaf.get(baseOf(m).replace(/[-_]+$/u, ''));
      if (base && base !== token) {
        add(token, base, 'name');
        break;
      }
    }
  }
  const surfaces = colours.filter((t) => SURFACE.test(leafOf(t.name).replace(/^-+/u, '')));
  const texts = colours.filter((t) => TEXT.test(leafOf(t.name).replace(/^-+/u, '')));
  for (const fg of texts) {
    for (const bg of surfaces) {
      if (fg.file === bg.file) {
        add(fg, bg, 'role');
      }
    }
  }
  const lines = new Map();
  for (const record of records) {
    if (record.kind === 'colour' && record.role === 'literal' && record.prop) {
      const key = `${record.file}:${record.line}`;
      const entry = lines.get(key) ?? {};
      if (FG_PROP.test(record.prop)) {
        entry.fg = record;
      } else if (BG_PROP.test(record.prop)) {
        entry.bg = record;
      }
      lines.set(key, entry);
    }
  }
  for (const [key, { fg, bg }] of lines) {
    if (fg && bg) {
      pairs.push({
        fg: fg.raw,
        bg: bg.raw,
        mode: 0,
        fgValue: fg.value,
        bgValue: bg.value,
        ratio: round(contrastOf(fg.value, bg.value)),
        source: key,
      });
    }
  }
  return pairs.toSorted((a, b) => a.ratio - b.ratio);
}

const GLYPH_SETS = [
  ['✓', '✔', '✅'],
  ['✗', '✘', '✖', '×', '❌'],
  ['⚠', '❗'],
];

const HUE = /^(?:bg)?(red|green|yellow|blue|magenta|cyan|white|gr[ae]y|black|hex|rgb)(?:bright)?$/u;
const hueOf = (word) => {
  const m = HUE.exec(
    word
      .toLowerCase()
      .replace(/^light|^bright_?/u, '')
      .replace(/_ex$/u, ''),
  );
  return m ? m[1].replace('grey', 'gray').replace(/^(?:hex|rgb)$/u, 'custom') : null;
};

export function cliOf(stats, files) {
  const styled = stats.filter((s) => s.calls + s.raw > 0);
  const total = styled.reduce((sum, s) => sum + s.calls + s.raw, 0);
  const raw = styled.reduce((sum, s) => sum + s.raw, 0);
  const calls = total - raw;
  const ranked = styled.toSorted((a, b) => b.calls + b.raw - (a.calls + a.raw));
  const topShare = total === 0 ? null : ranked.slice(0, 2).reduce((sum, s) => sum + s.calls + s.raw, 0) / total;
  const words = new Map();
  const glyphs = new Map();
  for (const s of stats) {
    for (const [word, n] of s.words) {
      words.set(word, (words.get(word) ?? 0) + n);
    }
    for (const [glyph, n] of s.glyphs) {
      glyphs.set(glyph, (glyphs.get(glyph) ?? 0) + n);
    }
  }
  const mixed = GLYPH_SETS.map((set) => set.filter((g) => glyphs.has(g))).filter((used) => used.length > 1);
  const colours = [...new Set([...words.keys()].map(hueOf).filter(Boolean))];
  return {
    files: files.length,
    styledFiles: styled.length,
    calls,
    raw,
    rawFiles: styled.filter((s) => s.raw > 0).map((s) => ({ file: s.file, raw: s.raw })),
    envAware: stats.some((s) => s.envAware),
    topShare,
    top: ranked.slice(0, 5).map((s) => ({ file: s.file, uses: s.calls + s.raw })),
    words: [...words].toSorted((a, b) => b[1] - a[1]).map(([word, count]) => ({ word, count })),
    colours: colours.length,
    hues: colours,
    glyphs: [...glyphs].toSorted((a, b) => b[1] - a[1]).map(([glyph, count]) => ({ glyph, count })),
    mixedGlyphs: mixed,
  };
}

export function infer({ records, marks, cliStats, cliFiles }) {
  const index = tokensOf(records);
  const use = usage(records, index);
  const tokenList = [...index.tokens.values()].map((t) => Object.assign({}, t, { sites: t.sites.size }));
  const byKind = Object.fromEntries(
    ['colour', 'space', 'radius', 'size', 'font'].map((kind) => [
      kind,
      tokenList.filter((t) => t.kind === kind).length,
    ]),
  );
  return {
    tokens: tokenList.toSorted((a, b) => b.uses - a.uses),
    tokenCounts: byKind,
    share: use.share,
    unresolved: use.unresolved,
    unused: use.unused.map((t) => ({ name: t.name, kind: t.kind, site: `${t.file}:${t.line}` })),
    palette: paletteOf(records),
    nearDuplicates: nearDuplicateTokens(index.tokens),
    literals: literalsNearTokens(records, index.tokens),
    scales: scalesOf(records, index.tokens),
    fonts: fontsOf(records),
    themes: themesOf(marks, index.tokens),
    contrast: contrastPairs(index.tokens, records),
    inline: records.filter((r) => r.inline && r.role === 'literal').length,
    inlineSites: records
      .filter((r) => r.inline && r.role === 'literal')
      .slice(0, 8)
      .map(site),
    cli: cliStats.length > 0 || cliFiles.length > 0 ? cliOf(cliStats, cliFiles) : null,
  };
}
