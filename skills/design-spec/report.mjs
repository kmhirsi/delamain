const ICON = { pass: '✅', warn: '⚠️', fail: '❌' };
const BANNER = {
  clean: ['TIP', 'Clean'],
  'needs-work': ['WARNING', 'Needs work'],
  failing: ['CAUTION', 'Failing: no working design system'],
  unreadable: ['CAUTION', 'Unreadable: the UI code could not be parsed'],
  'no-ui': ['NOTE', 'No user interface found'],
  unstyled: ['NOTE', 'Unstyled: the toolkit defaults are used as they are'],
};

const cell = (value) =>
  String(value ?? '')
    .replaceAll('|', '\\|')
    .replaceAll('\n', ' ');
const table = (head, rows) =>
  rows.length === 0
    ? '_None._\n'
    : `| ${head.join(' | ')} |\n| ${head.map(() => '---').join(' | ')} |\n${rows.map((r) => `| ${r.map(cell).join(' | ')} |`).join('\n')}\n`;
const code = (text) => `\`${String(text).replaceAll('`', "'")}\``;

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
    for (const step of grade.next.slice(0, 3)) {
      lines.push(`> - ${step.text}`);
    }
  }
  return `${lines.join('\n')}\n`;
}

function failurePoints(spec) {
  const checks = spec.grade.checks.filter((c) => c.status !== 'pass' && c.failures.length > 0);
  if (checks.length === 0) {
    return '_None._\n';
  }
  return checks
    .map(
      (c) =>
        `### ${ICON[c.status]} ${c.title}\n\n${c.summary}\n\n${c.failures.map((f) => `- ${code(f.site)}: ${f.text}`).join('\n')}\n`,
    )
    .join('\n');
}

function scales(spec) {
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
          .map((h) => `${h.value}×${h.count}`)
          .join(' '),
      ];
    }),
  );
}

function cliSection(cli) {
  if (!cli) {
    return '';
  }
  return `## Command line output\n\n${table(
    ['Measure', 'Value'],
    [
      ['Files with a command-line surface', cli.files],
      ['Files that style output', cli.styledFiles],
      ['Library or helper calls', cli.calls],
      ['Raw escape codes', cli.raw],
      ['NO_COLOR or TTY check', cli.envAware ? 'yes' : 'no'],
      [
        'Colours',
        cli.words
          .map((w) => `${w.word}×${w.count}`)
          .slice(0, 10)
          .join(' ') || '-',
      ],
      [
        'Symbols',
        cli.glyphs
          .map((g) => `${g.glyph}×${g.count}`)
          .slice(0, 12)
          .join(' ') || '-',
      ],
      ['Styled most in', cli.top.map((t) => `${t.file} (${t.uses})`).join(', ') || '-'],
    ],
  )}\n`;
}

export function reportOf(spec) {
  const g = spec.grade;
  const out = [];
  out.push(`# Design report: ${spec.name}\n`);
  out.push(banner(spec));
  out.push(
    `Generated ${spec.generatedAt.slice(0, 10)}${spec.commit ? ` at ${code(spec.commit)}` : ''} by ${code('node skills/design-spec/spec.mjs')}. The full spec is in ${code('design-spec.json')} next to this file.\n`,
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
        [
          'Parts',
          Object.entries(spec.parts.counts)
            .map(([k, n]) => `${n} ${k}`)
            .join(', ') || '-',
        ],
        ['Design docs', spec.docs.join(', ') || '-'],
      ],
    )}`,
  );
  if (g.checks.length > 0) {
    out.push(
      `## Checks\n\n${table(
        ['', 'Check', 'Weight', 'Score', 'Finding'],
        g.checks.map((c) => [ICON[c.status], c.title, c.weight, Math.round(c.score * 100), c.summary]),
      )}`,
    );
    out.push(`## Failure points\n\n${failurePoints(spec)}`);
    out.push(
      `## Next steps\n\n${g.next.length === 0 ? '_Nothing to do._\n' : `${g.next.map((n, i) => `${i + 1}. ${n.text} _(up to +${n.gain})_`).join('\n')}\n`}`,
    );
  }
  if (spec.kind !== 'cli' && spec.kind !== 'none') {
    out.push(
      `## Colour tokens\n\n${table(
        ['Token', 'Value', 'Uses', 'Declared in'],
        spec.tokens
          .filter((t) => t.kind === 'colour')
          .slice(0, 40)
          .map((t) => [code(t.name), t.values.join(' / '), t.uses, `${t.file}:${t.line}`]),
      )}`,
    );
    out.push(
      `## Palette\n\n${table(
        ['Colour', 'Name', 'Uses', 'Hand-written', 'Tokens'],
        spec.palette.slice(0, 32).map((p) => [code(p.hex), p.name, p.count, p.literals, p.tokens.join(', ')]),
      )}`,
    );
    out.push(
      `## Hand-written colours\n\n${table(
        ['Colour', 'Uses', 'Nearest token', 'Where'],
        spec.literals
          .slice(0, 25)
          .map((l) => [
            code(l.value),
            l.count,
            l.token ? `${l.token} (ΔE ${l.distance})` : '-',
            l.sites.slice(0, 2).join(', '),
          ]),
      )}`,
    );
    out.push(`## Scales\n\n${scales(spec)}`);
    out.push(
      `## Type\n\n${table(
        ['Family', 'Uses', 'Token', 'Where'],
        spec.fonts.slice(0, 12).map((f) => [f.family, f.count, f.declared ? 'yes' : 'no', f.sites[0]]),
      )}`,
    );
    out.push(
      `## Themes\n\nModes: ${spec.themes.modes.join(', ')}. ${spec.themes.themedTokens} colour tokens change per theme.\n\n${table(
        ['Marker', 'Files', 'Example'],
        spec.themes.marks.map((m) => [m.mark, m.files, m.sample]),
      )}`,
    );
    out.push(
      `## Contrast\n\n${table(
        ['Text', 'Background', 'Ratio', 'AA'],
        spec.contrast
          .slice(0, 20)
          .map((p) => [
            `${p.fg} ${p.fgValue}`,
            `${p.bg} ${p.bgValue}`,
            `${p.ratio}:1`,
            p.ratio >= 4.5 ? 'pass' : p.ratio >= 3 ? 'large text only' : 'fail',
          ]),
      )}`,
    );
  }
  out.push(cliSection(spec.cli));
  out.push(
    `## Parts\n\n${table(
      ['Kind', 'Name', 'Where'],
      spec.parts.list.slice(0, 60).map((p) => [p.kind, p.name, `${p.file}:${p.line}`]),
    )}${spec.parts.total > 60 ? `\n_${spec.parts.total - 60} more in design-spec.json._\n` : ''}`,
  );
  out.push(
    `## Assets\n\n${table(
      ['Kind', 'Count', 'Examples'],
      spec.assets.map((a) => [a.kind, a.count, a.sample.join(', ')]),
    )}`,
  );
  return `${out.filter(Boolean).join('\n')}`;
}
