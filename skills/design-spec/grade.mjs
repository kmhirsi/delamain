const GENERIC_FONT =
  /^(serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-\w+|-apple-system|blinkmacsystemfont|inherit|initial|segoe ui|roboto|helvetica|arial|sans|mono|default|tkdefaultfont|tkfixedfont|courier|courier new|consolas|menlo|sf pro\w*|sf mono)$/iu;

const statusOf = (score, pass, warn) => (score >= pass ? 'pass' : score >= warn ? 'warn' : 'fail');
const pct = (n) => `${Math.round(n * 100)}%`;
const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

function scaleStep(kind, scale) {
  const name = kind === 'size' ? 'type size' : kind;
  const steps =
    scale.scale
      .slice(0, 8)
      .map((v) => Math.round(v * 10) / 10)
      .join(', ') || '4, 8, 12, 16, 24, 32';
  return scale.source === 'tokens'
    ? `Replace hand-written ${name} values with the declared ${name} tokens (${steps} px).`
    : `Declare a ${name} scale as tokens (the code mostly uses ${steps} px) and snap the other values to it.`;
}

const CHECKS = [
  {
    id: 'readable',
    problem: 'the UI code cannot be read',
    title: 'The UI code can be read',
    weight: 10,
    blocking: true,
    run({ stacks }) {
      if (stacks.length === 0) {
        return null;
      }
      const read = stacks.filter((s) => s.read);
      const unread = stacks.filter((s) => !s.read);
      if (read.length > 0) {
        return {
          score: 1,
          summary: `Read ${read.map((s) => s.label).join(', ')}.${unread.length ? ` Not read: ${unread.map((s) => s.label).join(', ')}.` : ''}`,
        };
      }
      return {
        score: 0,
        summary: `Only ${unread.map((s) => s.label).join(', ')} found, which this reader cannot parse.`,
        failures: unread.flatMap((s) => s.sample.slice(0, 3).map((file) => ({ site: file, text: s.label }))),
        next: `Export the design values of ${unread[0].label} to a tokens.json (W3C design tokens) so they can be read.`,
      };
    },
  },
  {
    id: 'tokens',
    problem: 'too few design tokens',
    title: 'Design tokens are declared',
    weight: 20,
    visual: true,
    run({ infer }) {
      const counts = infer.tokenCounts;
      const colour = counts.colour;
      const others = counts.space + counts.radius + counts.size;
      const score = Math.min(
        1,
        (colour >= 3 ? 0.6 : colour * 0.2) + (others >= 3 ? 0.3 : others * 0.1) + (counts.font > 0 ? 0.1 : 0),
      );
      const literalCount = infer.share.colour.literals;
      const uses = ['colour', 'space', 'radius', 'size'].reduce(
        (sum, k) => sum + infer.share[k].refs + infer.share[k].literals,
        0,
      );
      if (uses === 0 && colour + others + counts.font === 0) {
        return null;
      }
      return {
        score,
        pass: 0.9,
        warn: 0.5,
        summary: `${plural(colour, 'colour token')}, ${plural(counts.space, 'spacing token')}, ${plural(counts.radius, 'radius token')}, ${plural(counts.size, 'type-size token')}, ${plural(counts.font, 'font token')}.`,
        failures:
          colour < 3
            ? infer.literals
                .slice(0, 5)
                .map((l) => ({ site: l.sites[0], text: `${l.value} written by hand ${plural(l.count, 'time')}` }))
            : [],
        next:
          colour < 3
            ? `Create one token file (for example styles/tokens.css with :root custom properties) and declare the ${Math.min(12, infer.palette.length)} most used colours from the palette below; ${plural(literalCount, 'colour')} are written by hand today.`
            : others < 3
              ? 'Declare spacing, radius and type-size steps as tokens next to the colours, from the inferred scales below.'
              : 'Declare the font families as tokens.',
      };
    },
  },
  {
    id: 'colourUse',
    problem: 'colours written by hand',
    title: 'Colours come from tokens',
    weight: 25,
    visual: true,
    run({ infer }) {
      const { refs, literals, share } = infer.share.colour;
      if (refs + literals < 5) {
        return null;
      }
      const top = infer.literals.slice(0, 6);
      return {
        score: share,
        pass: 0.9,
        warn: 0.6,
        summary: `${pct(share)} of ${refs + literals} colour uses go through a token (${plural(literals, 'hand-written colour')}).`,
        failures: top.map((l) => ({
          site: l.sites[0],
          text: `${l.value} (${l.name}) ×${l.count}${l.token ? ` → use ${l.token}${l.distance === 0 ? '' : ` (ΔE ${l.distance})`}` : ''}`,
        })),
        next: top.some((l) => l.token)
          ? `Replace the hand-written colours that match a token: ${top
              .filter((l) => l.token)
              .slice(0, 3)
              .map((l) => `${l.value} → ${l.token}`)
              .join(', ')}.`
          : `Add tokens for the most used hand-written colours (${top
              .slice(0, 3)
              .map((l) => l.value)
              .join(', ')}) and use them in place of the literals.`,
      };
    },
  },
  {
    id: 'palette',
    problem: 'too many or near-duplicate colours',
    title: 'The palette is small and distinct',
    weight: 10,
    visual: true,
    run({ infer }) {
      const size = infer.palette.length;
      if (size === 0) {
        return null;
      }
      const near = infer.nearDuplicates.length;
      const modes = Math.max(1, infer.themes.modes.length);
      const score = Math.max(
        0,
        1 - Math.min(1, near / 6) * 0.5 - (size > 48 * modes ? 0.5 : size > 28 * modes ? 0.25 : 0),
      );
      return {
        score,
        pass: 0.85,
        warn: 0.5,
        summary: `${plural(size, 'distinct colour')} after merging shades closer than ΔE 2.3; ${plural(near, 'near-duplicate token pair')}.`,
        failures: infer.nearDuplicates
          .slice(0, 6)
          .map((p) => ({ site: p.a, text: `${p.a} ${p.aValue} ≈ ${p.b} ${p.bValue} (ΔE ${p.distance})` })),
        next:
          near > 0
            ? `Merge near-identical tokens, starting with ${infer.nearDuplicates[0].a} and ${infer.nearDuplicates[0].b}.`
            : `Cut the palette from ${size} colours to one ramp per hue; most of the long tail is used once.`,
      };
    },
  },
  {
    id: 'scales',
    problem: 'lengths off the scale',
    title: 'Spacing, radius and type sizes follow a scale',
    weight: 10,
    visual: true,
    run({ infer }) {
      const kinds = ['space', 'radius', 'size'];
      const literals = kinds.reduce((sum, k) => sum + infer.scales[k].literals, 0);
      const refs = kinds.reduce((sum, k) => sum + infer.share[k].refs, 0);
      if (literals + refs < 5) {
        return null;
      }
      const off = kinds.reduce((sum, k) => sum + infer.scales[k].offScale, 0);
      const tokenShare = refs / (refs + literals);
      const onScale = literals === 0 ? 1 : 1 - off / literals;
      const score = 0.5 * tokenShare + 0.5 * onScale;
      const worst = kinds.toSorted((a, b) => infer.scales[b].offScale - infer.scales[a].offScale)[0];
      return {
        score,
        pass: 0.8,
        warn: 0.5,
        summary: `${pct(tokenShare)} of ${refs + literals} lengths use a token; ${plural(off, 'hand-written length')} sit off the 4-step grid or the declared scale.`,
        failures: kinds.flatMap((k) =>
          infer.scales[k].offSites.slice(0, 3).map((s) => ({ site: s.site, text: `${k} ${s.raw}` })),
        ),
        next: scaleStep(worst, infer.scales[worst]),
      };
    },
  },
  {
    id: 'duplicates',
    problem: 'copy-pasted rules',
    title: 'No copy-pasted rules or components',
    weight: 10,
    visual: true,
    run({ census }) {
      if (!census || census.rules + census.components < 10) {
        return null;
      }
      const ratio = census.duplicates / (census.rules + census.components);
      return {
        score: Math.max(0, 1 - ratio / 0.16),
        pass: 0.85,
        warn: 0.5,
        summary: `${plural(census.duplicates, 'duplicate')} among ${plural(census.rules, 'style rule')} and ${plural(census.components, 'component')}.`,
        failures: census.duplicateSites.slice(0, 6).map((d) => ({ site: d.site, text: d.text })),
        next: 'Fold each group of identical rules into one shared class or component.',
      };
    },
  },
  {
    id: 'inline',
    problem: 'inline styles',
    title: 'Few inline styles',
    weight: 5,
    visual: true,
    run({ infer, census }) {
      const count = infer.inline + (census?.inline ?? 0);
      const literals = infer.share.colour.literals + infer.share.colour.refs;
      if (literals === 0 && count === 0) {
        return null;
      }
      return {
        score: 1 / (1 + count / 12),
        pass: 0.8,
        warn: 0.4,
        summary: `${plural(count, 'inline style value')}.`,
        failures: [...infer.inlineSites, ...(census?.inlineSites ?? [])]
          .slice(0, 6)
          .map((s) => ({ site: s, text: 'inline style' })),
        next: 'Move inline style values into classes that use the tokens.',
      };
    },
  },
  {
    id: 'themes',
    problem: 'one theme only',
    title: 'Light and dark themes',
    weight: 5,
    visual: true,
    warnOnly: true,
    run({ infer }) {
      if (infer.palette.length < 3) {
        return null;
      }
      const dark = infer.themes.modes.includes('dark');
      return {
        score: dark ? 1 : 0.5,
        summary: dark
          ? `Theme switching found (${infer.themes.marks.map((m) => m.mark).join(', ') || 'themed tokens'}); ${plural(infer.themes.themedTokens, 'colour token')} change per theme.`
          : 'One theme only.',
        next: dark
          ? null
          : 'Give each colour token a dark value (for example a [data-theme="dark"] block) if the product needs a dark mode.',
      };
    },
  },
  {
    id: 'contrast',
    problem: 'low-contrast text',
    title: 'Text colours have enough contrast',
    weight: 5,
    visual: true,
    run({ infer }) {
      const pairs = infer.contrast;
      if (pairs.length === 0) {
        return null;
      }
      const low = pairs.filter((p) => p.ratio < 4.5);
      return {
        score: 1 - low.length / pairs.length,
        pass: 0.95,
        warn: 0.75,
        summary: `${plural(pairs.length, 'text and background pair')} checked; ${low.length} under 4.5:1.`,
        failures: low.slice(0, 6).map((p) => ({
          site: p.source === 'name' || p.source === 'role' ? p.fg : p.source,
          text: `${p.fg} ${p.fgValue} on ${p.bg} ${p.bgValue}: ${p.ratio}:1`,
        })),
        next: low.length ? `Darken or lighten ${low[0].fg} until it reaches 4.5:1 on ${low[0].bg}.` : null,
      };
    },
  },
  {
    id: 'fonts',
    problem: 'too many font families',
    title: 'Few font families',
    weight: 5,
    visual: true,
    run({ infer }) {
      const custom = infer.fonts.filter((f) => !GENERIC_FONT.test(f.family));
      if (infer.fonts.length === 0) {
        return null;
      }
      const n = custom.length;
      return {
        score: n <= 3 ? 1 : n <= 5 ? 0.6 : 0.2,
        summary: `${plural(infer.fonts.length, 'font family', 'font families')} named (${infer.fonts
          .slice(0, 4)
          .map((f) => f.family)
          .join(', ')}).`,
        failures: custom.slice(3, 8).map((f) => ({ site: f.sites[0], text: f.family })),
        next: n > 3 ? 'Settle on one body and one mono family, and declare them as tokens.' : null,
      };
    },
  },
  {
    id: 'cliEnv',
    problem: 'colour ignores NO_COLOR and pipes',
    title: 'Coloured output respects NO_COLOR and pipes',
    weight: 10,
    cli: true,
    run({ infer }) {
      const cli = infer.cli;
      if (!cli || cli.calls + cli.raw === 0) {
        return null;
      }
      const ok = cli.raw === 0 || cli.envAware;
      return {
        score: ok ? 1 : 0,
        summary: ok
          ? cli.raw === 0
            ? 'Colour goes through a library that turns it off for pipes and NO_COLOR.'
            : 'Raw escape codes are guarded by a NO_COLOR or TTY check.'
          : `${plural(cli.raw, 'raw escape code')} with no NO_COLOR or TTY check anywhere.`,
        failures: ok ? [] : cli.rawFiles.slice(0, 6).map((f) => ({ site: f.file, text: `${f.raw} raw escape codes` })),
        next: ok ? null : 'Check NO_COLOR and stdout.isTTY once, in one helper, before writing escape codes.',
      };
    },
  },
  {
    id: 'cliRaw',
    problem: 'raw escape codes',
    title: 'Styling goes through a library or helper',
    weight: 10,
    cli: true,
    run({ infer }) {
      const cli = infer.cli;
      if (!cli || cli.calls + cli.raw === 0) {
        return null;
      }
      const score = cli.calls / (cli.calls + cli.raw);
      return {
        score,
        pass: 0.9,
        warn: 0.6,
        summary: `${cli.calls} styled calls, ${cli.raw} raw escape codes.`,
        failures: cli.rawFiles.slice(0, 6).map((f) => ({ site: f.file, text: `${f.raw} raw escape codes` })),
        next: 'Replace raw escape codes with the styling library or one shared helper module.',
      };
    },
  },
  {
    id: 'cliCentral',
    problem: 'output styles scattered',
    title: 'Output styles live in one place',
    weight: 10,
    cli: true,
    run({ infer }) {
      const cli = infer.cli;
      if (!cli || cli.styledFiles <= 2) {
        return null;
      }
      return {
        score: cli.topShare,
        pass: 0.7,
        warn: 0.4,
        summary: `Styling is spread over ${plural(cli.styledFiles, 'file')}; the top two hold ${pct(cli.topShare)}.`,
        failures: cli.top.slice(2).map((t) => ({ site: t.file, text: `${t.uses} styled calls` })),
        next: 'Gather the output styles (ok, warn, error, dim, heading) into one module and import it everywhere.',
      };
    },
  },
  {
    id: 'cliGlyphs',
    problem: 'mixed status symbols',
    title: 'Status symbols are consistent',
    weight: 5,
    cli: true,
    run({ infer }) {
      const cli = infer.cli;
      if (!cli || cli.glyphs.length === 0) {
        return null;
      }
      const mixed = cli.mixedGlyphs.length;
      return {
        score: mixed === 0 ? 1 : mixed === 1 ? 0.6 : 0.2,
        summary: `Symbols used: ${cli.glyphs
          .slice(0, 10)
          .map((g) => `${g.glyph} (${g.count})`)
          .join(', ')}.`,
        failures: cli.mixedGlyphs.map((set) => ({ site: 'glyphs', text: `${set.join(' ')} mean the same thing` })),
        next: mixed ? `Pick one symbol per meaning: ${cli.mixedGlyphs.map((s) => s.join('/')).join(', ')}.` : null,
      };
    },
  },
  {
    id: 'cliPalette',
    problem: 'too many output colours',
    title: 'Output uses a small set of colours',
    weight: 5,
    cli: true,
    run({ infer }) {
      const cli = infer.cli;
      if (!cli || cli.colours === 0) {
        return null;
      }
      return {
        score: cli.colours <= 6 ? 1 : cli.colours <= 9 ? 0.6 : 0.2,
        summary: `${plural(cli.colours, 'colour')} in output: ${cli.hues.join(', ')}.`,
        next: cli.colours > 6 ? 'Give each colour one meaning (ok, warn, error, info, dim) and drop the rest.' : null,
      };
    },
  },
];

export const GATE = 0.3;

export const LETTERS = [
  [90, 'A'],
  [80, 'B'],
  [65, 'C'],
  [50, 'D'],
  [0, 'F'],
];

export function grade(spec) {
  const visual = spec.stacks.some((s) => s.surface !== 'cli' && s.read);
  const cli = spec.stacks.some((s) => s.surface === 'cli' || s.surface === 'tui');
  const checks = [];
  for (const check of CHECKS) {
    if ((check.visual && !visual) || (check.cli && !cli)) {
      continue;
    }
    const result = check.run(spec);
    if (!result) {
      continue;
    }
    const score = Math.max(0, Math.min(1, result.score ?? 0));
    let status = statusOf(score, result.pass ?? 0.9, result.warn ?? 0.5);
    if (check.warnOnly && status === 'fail') {
      status = 'warn';
    }
    checks.push({
      id: check.id,
      title: check.title,
      problem: check.problem,
      weight: check.weight,
      blocking: Boolean(check.blocking),
      score: Math.round(score * 100) / 100,
      status,
      summary: result.summary,
      failures: status === 'pass' ? [] : (result.failures ?? []),
      next: status === 'pass' ? null : (result.next ?? null),
    });
  }
  if (spec.stacks.length === 0) {
    return { score: null, letter: null, verdict: 'no-ui', checks, next: [] };
  }
  const blocked = checks.some((c) => c.blocking && c.status === 'fail');
  const weighted = checks.filter((c) => c.weight > 0 && !c.blocking);
  if (!blocked && weighted.length === 0) {
    return { score: null, letter: null, verdict: 'unstyled', checks, next: [] };
  }
  const total = weighted.reduce((sum, c) => sum + c.weight, 0);
  const raw = total === 0 ? 100 : Math.round((100 * weighted.reduce((sum, c) => sum + c.weight * c.score, 0)) / total);
  const gate = checks.find(
    (c) => (c.id === 'colourUse' && c.score < GATE) || (c.id === 'tokens' && c.status === 'fail'),
  );
  const score = gate ? Math.min(raw, 49) : raw;
  const letter = blocked ? 'F' : LETTERS.find(([min]) => score >= min)[1];
  const verdict = blocked
    ? 'unreadable'
    : score >= 80 && !checks.some((c) => c.status === 'fail' && c.weight >= 20)
      ? 'clean'
      : score < 50
        ? 'failing'
        : 'needs-work';
  const next = checks
    .filter((c) => c.next)
    .toSorted((a, b) => b.weight * (1 - b.score) - a.weight * (1 - a.score))
    .map((c) => ({
      check: c.id,
      gain: Math.round((100 * c.weight * (1 - c.score)) / Math.max(1, total)),
      text: c.next,
    }));
  return {
    score: blocked ? 0 : score,
    raw,
    gate: gate ? { check: gate.id, problem: gate.problem, summary: gate.summary } : null,
    letter,
    verdict,
    checks,
    next,
  };
}
