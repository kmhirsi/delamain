import { sectionsOf } from './sections.mjs';
import { widthOf } from './stable.mjs';

const ICON = { pass: '✅', warn: '⚠️', fail: '❌' };
const STATE = {
  pass: '✅ Complete',
  partial: '🟡 Partly found',
  warn: '⚠️ Needs work',
  fail: '❌ Failing',
  gap: '⬜ Not found',
  na: '➖ Does not apply',
};
const BANNER = {
  clean: ['TIP', 'Clean'],
  'needs-work': ['WARNING', 'Needs work'],
  failing: ['CAUTION', 'Failing: no working design system'],
  unreadable: ['CAUTION', 'Unreadable: the UI code could not be parsed'],
  'no-ui': ['NOTE', 'No user interface found'],
  unstyled: ['NOTE', 'Unstyled: the toolkit defaults are used as they are'],
};
const SHOWN = 24;

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const cell = (value) =>
  String(value ?? '')
    .replaceAll('|', '\\|')
    .replaceAll('\n', ' ');
function table(head, rows) {
  if (rows.length === 0) {
    return '_None._\n';
  }
  const cells = [head, ...rows].map((row) => row.map((value) => cell(value).trim()));
  const widths = head.map((_, at) => Math.max(3, ...cells.map((row) => widthOf(row[at]))));
  const line = (row) => `| ${row.map((text, at) => text + ' '.repeat(widths[at] - widthOf(text))).join(' | ')} |`;
  const [first, ...others] = cells.map(line);
  return `${[first, line(widths.map((width) => '-'.repeat(width))), ...others].join('\n')}\n`;
}
const code = (text) => `\`${String(text).replaceAll('`', "'")}\``;
const more = (list, cap = SHOWN) =>
  list.length > cap ? `\n_And ${list.length - cap} more, in design-spec.json._\n` : '';
const heading = (title) => `### ${title}\n`;
const bullets = (lines) => `${lines.map((l) => `- ${l}`).join('\n')}\n`;

function banner(spec) {
  const { grade } = spec;
  const [kind, title] = BANNER[grade.verdict];
  const lines = [
    `> [!${kind}]`,
    `> **${title}.** ${spec.name}: grade **${grade.letter ?? '-'}** (${grade.score ?? '-'} / 100).`,
  ];
  if (grade.verdict === 'no-ui') {
    lines.push('> No web, mobile, desktop or command-line surface was found, so there is nothing to grade.');
  } else if (grade.verdict === 'unstyled') {
    lines.push(
      `> ${spec.stacks.map((s) => s.label).join(', ')} found, with no colours, lengths or fonts set in code, so there is no design system to grade. When the first custom style is added, put it in one token module.`,
    );
  } else {
    if (grade.gate) {
      lines.push(`> Capped at 49 (from ${grade.raw}) because of ${grade.gate.problem}: ${grade.gate.summary}`);
    }
    const fails = grade.checks.filter((c) => c.status === 'fail');
    if (fails.length > 0) {
      lines.push(`> Failing: ${fails.map((c) => c.problem).join('; ')}.`);
    }
    const steps = grade.next.slice(0, 3).map((step) => `> - ${step.text}`);
    lines.push(...(steps.length > 0 ? ['>', ...steps] : []));
  }
  return `${lines.join('\n')}\n`;
}

function verdict(check) {
  const lines = [
    `> [!${check.status === 'fail' ? 'CAUTION' : 'WARNING'}]`,
    `> **${check.status === 'fail' ? 'Failing' : 'Needs work'}: ${check.title[0].toLowerCase()}${check.title.slice(1)}.** ${check.summary}`,
    ...(check.failures.length > 0 ? ['>'] : []),
    ...check.failures.slice(0, 6).map((f) => `> - ${code(f.site)}: ${f.text}`),
  ];
  if (check.next) {
    lines.push(`>`, `> **Next step:** ${check.next}`);
  }
  return `${lines.join('\n')}\n`;
}

function gap(found) {
  const lines = [`> [!NOTE]`, `> **Not found: ${found.found}.** ${found.looked}`];
  if (found.next) {
    lines.push(`>`, `> **Next step:** ${found.next}`);
  }
  return `${lines.join('\n')}\n`;
}

function scaleTable(spec) {
  return table(
    ['Kind', 'Scale', 'From', 'Hand-written', 'Off scale', 'Most used'],
    ['space', 'radius', 'size'].map((kind) => {
      const s = spec.scales[kind];
      return [
        kind === 'size' ? 'type size' : kind,
        s.scale.map((v) => Math.round(v * 10) / 10).join(', ') || '-',
        s.source,
        s.literals,
        s.offScale,
        s.histogram
          .slice(0, 6)
          .map((b) => `${b.value}×${b.count}`)
          .join(' '),
      ];
    }),
  );
}

function markBody(spec) {
  const { marks, markFiles, themeColour, linked } = spec.identity;
  if (marks.length === 0) {
    return [];
  }
  return [
    `${marks.map((m) => `<img src="../../${m.file}" alt="${m.file}" height="48">`).join(' ')}\n`,
    bullets(marks.map((m) => code(m.file))),
    `${plural(markFiles, 'mark file')} found${linked ? ', linked from the HTML' : ''}.${themeColour ? ` Theme colour ${code(themeColour)}.` : ''}\n`,
  ];
}

function lockupsBody(spec) {
  const { identity, fonts } = spec;
  const family = fonts.find((f) => f.declared)?.family ?? fonts[0]?.family ?? null;
  return [
    `**${identity.name}**, from the ${identity.source}, ${family ? `set in ${family}, the first font the code declares` : 'set in the default font: the code declares none'}.${identity.marks[0] ? ` Mark: ${code(identity.marks[0].file)}.` : ''}\n`,
  ];
}

function colourBody(spec) {
  if (spec.kind === 'cli') {
    return spec.cli.hues.length === 0 ? [] : [heading('Terminal colours'), `${spec.cli.hues.map(code).join(', ')}\n`];
  }
  const out = [];
  const colours = spec.tokens.filter((t) => t.kind === 'colour').toSorted((a, b) => b.uses - a.uses);
  if (colours.length > 0) {
    out.push(
      heading('Tokens'),
      table(
        ['Token', 'Value', 'Uses', 'Declared in'],
        colours.slice(0, SHOWN * 2).map((t) => [code(t.name), t.values.join(' / '), t.uses, `${t.file}:${t.line}`]),
      ) + more(colours, SHOWN * 2),
    );
  }
  if (spec.palette.length > 0) {
    out.push(
      heading('Colours in use, grouped by how close they are'),
      table(
        ['Colour', 'Name', 'Uses', 'Hand-written', 'Members', 'Tokens'],
        spec.palette
          .slice(0, 32)
          .map((p) => [code(p.hex), p.name, p.count, p.literals, p.members.slice(0, 6).join(' '), p.tokens.join(', ')]),
      ),
    );
  }
  if (spec.nearDuplicates.length > 0) {
    out.push(
      heading('Tokens that are nearly the same colour'),
      bullets(spec.nearDuplicates.slice(0, 8).map((d) => `${code(d.a)} ${d.aValue} and ${code(d.b)} ${d.bValue}`)),
    );
  }
  if (spec.contrast.length > 0) {
    out.push(
      heading('Text on surface'),
      table(
        ['Text', 'Surface', 'Ratio', 'AA', 'Theme'],
        spec.contrast
          .slice(0, 20)
          .map((p) => [
            `${code(p.fg)} ${p.fgValue}`,
            `${code(p.bg)} ${p.bgValue}`,
            `${p.ratio}:1`,
            p.ratio >= 4.5 ? 'pass' : p.ratio >= 3 ? 'large text only' : 'fail',
            p.mode ?? '',
          ]),
      ),
    );
  }
  if (spec.themes.modes.length >= 2) {
    out.push(
      `Themes: ${spec.themes.modes.join(' and ')}, ${plural(spec.themes.themedTokens, 'token')} set per theme.\n`,
      table(
        ['Marker', 'Files', 'Example'],
        spec.themes.marks.map((m) => [m.mark, m.files, m.sample]),
      ),
    );
  }
  return out;
}

function typeBody(spec) {
  const out = [];
  if (spec.fonts.length > 0) {
    out.push(
      table(
        ['Family', 'Uses', 'Declared', 'First seen'],
        spec.fonts.slice(0, 12).map((f) => [f.family, f.count, f.declared ? 'yes' : 'no', f.sites[0] ?? '']),
      ),
    );
  }
  const size = spec.scales.size;
  if (size.scale.length > 0) {
    const counts = new Map(size.histogram.map((b) => [b.value, b.count]));
    out.push(
      heading(size.source === 'tokens' ? 'Type sizes, from tokens' : 'Type sizes, inferred from the code'),
      table(
        ['Size', 'Uses'],
        size.scale.toSorted((a, b) => b - a).map((px) => [`${px} px`, counts.has(px) ? counts.get(px) : 'token']),
      ),
    );
  }
  return out;
}

function spaceBody(spec) {
  const { space, radius } = spec.scales;
  return space.scale.length === 0 && radius.scale.length === 0 ? [] : [scaleTable(spec)];
}

function componentsBody(spec) {
  if (spec.kind === 'cli') {
    return spec.cli.top.length === 0
      ? []
      : [
          heading('Where the output is styled'),
          bullets(spec.cli.top.map((t) => `${code(t.file)}: ${plural(t.uses, 'styled call')}`)),
        ];
  }
  const { list, counts, total } = spec.parts;
  if (total === 0) {
    return [];
  }
  const out = [
    `${Object.entries(counts)
      .map(([kind, n]) => plural(n, kind))
      .join(', ')}.\n`,
    table(
      ['Name', 'Kind', 'Where'],
      list.slice(0, 60).map((p) => [p.name, p.kind, code(`${p.file}:${p.line}`)]),
    ) + more(list, 60),
  ];
  if (spec.census?.duplicateSites?.length > 0) {
    out.push(
      heading('Parts that are drawn twice'),
      bullets(spec.census.duplicateSites.slice(0, 8).map((d) => `${code(d.site)} ${d.text}`)),
    );
  }
  return out;
}

function motionBody(spec) {
  const m = spec.motion;
  const out = [];
  if (m.tokens.length > 0) {
    out.push(
      heading('Motion tokens'),
      table(
        ['Token', 'Value', 'Declared in'],
        m.tokens.map((t) => [code(t.name), t.easing ?? `${t.ms} ms`, code(t.site)]),
      ),
    );
  }
  if (m.durations.length > 0) {
    out.push(
      heading('Durations'),
      table(
        ['Duration', 'Uses'],
        m.durations.slice(0, 12).map((d) => [`${d.value} ms`, d.count]),
      ),
    );
  }
  if (m.easings.length > 0) {
    out.push(
      heading('Easings'),
      table(
        ['Easing', 'Uses'],
        m.easings.slice(0, 8).map((e) => [code(e.value), e.count]),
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
    out.push(bullets(facts));
  }
  out.push(
    heading('Sound'),
    m.sounds.count > 0
      ? bullets(m.sounds.sample.map(code))
      : 'No sound files. Most products have none; nothing to do.\n',
  );
  return out;
}

function wordsBody(spec) {
  const { words } = spec;
  const out = [];
  if (spec.cli?.glyphs?.length > 0) {
    out.push(
      heading('Glyphs in the output'),
      `${spec.cli.glyphs
        .slice(0, 16)
        .map((g) => `${g.glyph}×${g.count}`)
        .join(' ')}\n`,
    );
  }
  if (words.total === 0) {
    return out;
  }
  const order = ['sentence', 'title', 'upper', 'lower', 'other'];
  out.push(
    heading(`Casing of ${plural(words.total, 'label')}`),
    `${order
      .filter((k) => words.casing[k] > 0)
      .map((k) => `${k} case ${Math.round((words.casing[k] / words.total) * 100)}%`)
      .join(' · ')}\n`,
    table(
      ['Text', 'Where', 'Casing', 'First seen'],
      words.labels.slice(0, SHOWN * 2).map((l) => [l.text, l.where, l.casing, code(l.site)]),
    ) + more(words.labels, SHOWN * 2),
  );
  return out;
}

function assetsBody(spec) {
  return spec.assets.length === 0
    ? []
    : [
        table(
          ['Kind', 'Count', 'Examples'],
          spec.assets.map((a) => [a.kind, a.count, a.sample.map(code).join(', ')]),
        ),
      ];
}

function exceptionsBody(spec) {
  const out = [];
  if (spec.literals.length > 0) {
    out.push(
      heading('Colours written by hand'),
      table(
        ['Value', 'Uses', 'Nearest token', 'Where'],
        spec.literals
          .slice(0, SHOWN)
          .map((l) => [
            code(l.value),
            l.count,
            l.token ? `${code(l.token)} (ΔE ${l.distance})` : '-',
            l.sites.slice(0, 2).map(code).join(', '),
          ]),
      ) + more(spec.literals),
    );
  }
  const off = ['space', 'radius', 'size'].flatMap((k) => spec.scales[k].offSites.map((o) => ({ ...o, k })));
  if (off.length > 0) {
    out.push(
      heading('Lengths off the scale'),
      bullets(off.slice(0, 12).map((o) => `${code(o.site)} ${code(o.raw)} (${o.k})`)),
    );
  }
  const inline = spec.census?.inlineSites ?? spec.inlineSites ?? [];
  if (inline.length > 0) {
    out.push(heading('Inline styles'), bullets(inline.slice(0, 12).map(code)));
  }
  if (spec.cli?.raw > 0) {
    out.push(`${plural(spec.cli.raw, 'raw escape code')} written by hand, outside the colour library.\n`);
  }
  if (spec.unresolved.length > 0 || spec.unused.length > 0) {
    out.push(
      heading('Tokens that do not add up'),
      bullets([
        ...spec.unresolved.slice(0, 12).map((u) => `${code(u.name)} used ${u.count}×, never declared`),
        ...spec.unused.slice(0, 12).map((u) => `${code(u.name)} declared, never used (${code(u.site)})`),
      ]),
    );
  }
  if (out.length === 0) {
    out.push('Nothing goes around the system.\n');
  }
  return out;
}

const BODY = {
  mark: markBody,
  lockups: lockupsBody,
  colour: colourBody,
  type: typeBody,
  space: spaceBody,
  components: componentsBody,
  motion: motionBody,
  words: wordsBody,
  assets: assetsBody,
  exceptions: exceptionsBody,
};

function sectionOf(spec, section) {
  const byId = new Map(spec.grade.checks.map((c) => [c.id, c]));
  const checks = [...section.checks.map((id) => byId.get(id)).filter(Boolean), ...section.findings];
  const seen = new Set();
  const verdicts = checks.filter((c) => !seen.has(c.id) && seen.add(c.id)).map(verdict);
  return [
    `## ${section.title}\n`,
    `**${STATE[section.state]}.** ${section.lead}\n`,
    ...verdicts,
    ...(section.note ? [`${section.note}\n`] : BODY[section.id](spec)),
    ...section.gaps.map(gap),
  ].join('\n');
}

const apart = (text) => text.replaceAll(/^(>.*)\n\n(?=> \[!)/gmu, '$1\n\n<!-- -->\n\n');

export function reportOf(spec) {
  const g = spec.grade;
  const sections = spec.sections ?? sectionsOf(spec);
  const out = [];
  out.push(`# Design report: ${spec.name}\n`);
  out.push(banner(spec));
  out.push(
    `Generated ${spec.generatedAt.slice(0, 10)}${spec.commit ? ` at ${code(spec.commit)}` : ''} by ${code('delamain design')}. The full spec is in ${code('design-spec.json')} next to this file. The sections below follow the UI view of the Delamain Web UI.\n`,
  );
  out.push(
    `## Summary\n\n${table(
      ['', ''],
      [
        ['Kind', spec.kind],
        ['Surfaces', spec.stacks.map((s) => `${s.label} (${s.files})${s.read ? '' : ' - not read'}`).join(', ') || '-'],
        [
          'Files read',
          `${spec.files.read} of ${spec.files.scanned} (${spec.files.excluded} tests, docs, fixtures and other non-product files left out)`,
        ],
        ['Design values found', spec.files.values],
        [
          'Tokens',
          Object.entries(spec.tokenCounts)
            .map(([k, n]) => `${n} ${k}`)
            .join(', '),
        ],
        ['Distinct colours', spec.palette.length],
        ['Design docs', spec.docs.join(', ') || '-'],
      ],
    )}`,
  );
  out.push(
    `## Sections\n\n${table(
      ['Group', 'Section', 'State', 'Open'],
      sections.map((s) => [
        s.group,
        `[${s.title}](#${s.title
          .toLowerCase()
          .replaceAll(/[^a-z0-9 -]/gu, '')
          .replaceAll(' ', '-')})`,
        STATE[s.state],
        [
          s.checks.length > 0 ? plural(s.checks.length, 'finding') : '',
          s.gaps.length > 0 ? plural(s.gaps.length, 'gap') : '',
        ]
          .filter(Boolean)
          .join(', ') || '-',
      ]),
    )}`,
  );
  if (g.checks.length > 0) {
    out.push(
      `## Checks\n\n${table(
        ['', 'Check', 'Weight', 'Score', 'Finding'],
        g.checks.map((c) => [ICON[c.status], c.title, c.weight, Math.round(c.score * 100), c.summary]),
      )}`,
    );
    out.push(
      `## Next steps\n\n${g.next.length === 0 ? '_Nothing to do._\n' : `${g.next.map((n, i) => `${i + 1}. ${n.text} _(up to +${n.gain})_`).join('\n')}\n`}`,
    );
  }
  for (const section of sections) {
    out.push(sectionOf(spec, section));
  }
  return apart(out.filter(Boolean).join('\n'));
}
