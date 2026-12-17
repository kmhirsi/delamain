export const SECTIONS = [
  {
    id: 'mark',
    group: 'Identity',
    title: 'Mark',
    lead: 'The logo, icon and favicon files the product ships, read from the repo.',
  },
  {
    id: 'lockups',
    group: 'Identity',
    title: 'Wordmark and lockups',
    lead: 'The product name, set in its own type, beside its mark.',
  },
  {
    id: 'colour',
    group: 'Foundations',
    title: 'Colour',
    lead: 'Every colour token, the colours used in the code grouped by how close they are, and how text sits on its surfaces.',
  },
  { id: 'type', group: 'Foundations', title: 'Type', lead: 'The fonts the code declares and the type sizes it uses.' },
  {
    id: 'space',
    group: 'Foundations',
    title: 'Space and shape',
    lead: 'The spacing and corner radii the code uses, as a scale.',
  },
  {
    id: 'components',
    group: 'Expression',
    title: 'Components',
    lead: 'The parts of the interface, read from the code.',
  },
  { id: 'motion', group: 'Expression', title: 'Motion and sound', lead: 'Durations, easings, keyframes and sound.' },
  {
    id: 'words',
    group: 'Expression',
    title: 'Words',
    lead: 'The words on buttons, headings and labels, and how they are cased.',
  },
  { id: 'assets', group: 'Files', title: 'Assets', lead: 'The files the interface draws on.' },
  {
    id: 'exceptions',
    group: 'Exceptions',
    title: 'Exceptions',
    lead: 'Everything that goes around the system: hand-written values, off-scale lengths, inline styles.',
  },
];

export const HOME = {
  readable: null,
  tokens: 'colour',
  colourUse: 'colour',
  palette: 'colour',
  themes: 'colour',
  contrast: 'colour',
  cliEnv: 'colour',
  cliPalette: 'colour',
  fonts: 'type',
  scales: 'space',
  duplicates: 'components',
  cliCentral: 'components',
  cliGlyphs: 'words',
  inline: 'exceptions',
  cliRaw: 'exceptions',
};

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const cli = (spec) => spec.kind === 'cli';
const moving = ({ motion: m }) => m.durations.length + m.keyframes.length + m.scripted + m.libraries.length > 0;
const colourTokens = (spec) => spec.tokens.filter((t) => t.kind === 'colour').length;

export const GAPS = [
  {
    key: 'mark',
    section: 'mark',
    when: (spec) => spec.identity.marks.length === 0,
    found: 'a mark',
    looked:
      'No logo, icon or favicon file was found, and the HTML links no icon. Looked for files named `logo`, `brand`, `mark`, `icon` or `favicon`.',
    next: 'Draw the mark as an SVG, keep it in `public/`, and link it as the favicon.',
  },
  {
    key: 'markRules',
    section: 'mark',
    when: (spec) => spec.identity.marks.length > 0,
    found: 'rules for the mark',
    looked: 'The code holds the mark, not how to use it: clear space, smallest size, where it goes, what not to do.',
    next: 'Write those rules into the design doc, next to the mark.',
  },
  {
    key: 'name',
    section: 'lockups',
    when: (spec) => spec.identity.source === 'folder name',
    found: 'a product name',
    looked:
      'No app manifest, page title, package name or README heading names the product, so the folder name stands in.',
    next: 'Give the product its name in the page `<title>` or the app manifest.',
  },
  {
    key: 'lockups',
    section: 'lockups',
    when: () => true,
    found: 'lockups',
    looked: 'No mark beside the name, and no rules for how the two sit together, were found in the code.',
    next: 'Draw the lockups the product uses (mark and name side by side, mark alone) and keep them as files next to the mark.',
  },
  {
    key: 'colourTokens',
    section: 'colour',
    when: (spec) => !cli(spec) && colourTokens(spec) === 0,
    found: 'colour tokens',
    looked: 'No CSS custom property, theme object or constant holds a colour.',
    next: 'Put the colours in one token module (CSS custom properties or one theme file), and use them everywhere.',
  },
  {
    key: 'pairs',
    section: 'colour',
    when: (spec) => !cli(spec) && spec.contrast.length === 0,
    found: 'text and surface pairs',
    looked: 'No token pair of text on surface could be read, so contrast was not checked.',
    next: 'Name the text and surface tokens by role (`--text`, `--surface`) so the pairs can be checked.',
  },
  {
    key: 'terminalColours',
    section: 'colour',
    when: (spec) => cli(spec) && spec.cli.hues.length === 0,
    found: 'terminal colours',
    looked: 'The command line prints no coloured output.',
    next: 'Pick a few colours by role (success, failure, warning) in one module.',
  },
  {
    key: 'themes',
    section: 'colour',
    when: (spec) => !cli(spec) && spec.themes.modes.length < 2,
    found: 'a dark or light theme',
    looked: 'Only one colour scheme was found: no `prefers-color-scheme`, `light-dark()` or theme switch.',
    next: 'Give each surface and text token a value for both schemes.',
  },
  {
    key: 'fonts',
    section: 'type',
    when: (spec) => !cli(spec) && spec.fonts.length === 0,
    found: 'fonts',
    looked: 'No `font-family`, font token or font file was found, so the platform default is used.',
    next: 'Choose a text face and a code face and declare them as tokens.',
  },
  {
    key: 'typeSizes',
    section: 'type',
    when: (spec) => !cli(spec) && spec.scales.size.scale.length === 0,
    found: 'type sizes',
    looked: 'No font size was set in code.',
    next: 'Declare a short type scale as tokens.',
  },
  {
    key: 'typeTokens',
    section: 'type',
    when: (spec) => spec.scales.size.scale.length > 0 && spec.scales.size.source !== 'tokens',
    found: 'type-size tokens',
    looked: (spec) => `${plural(spec.scales.size.distinct, 'size')} are written by hand.`,
    next: 'Declare these sizes as tokens and use them.',
  },
  {
    key: 'space',
    section: 'space',
    when: (spec) => !cli(spec) && spec.scales.space.scale.length === 0 && spec.scales.radius.scale.length === 0,
    found: 'space and shape',
    looked: 'No spacing or corner radius was set in code.',
    next: 'Declare a spacing scale and a few radii as tokens.',
  },
  {
    key: 'styledOutput',
    section: 'components',
    when: (spec) => cli(spec) && spec.cli.top.length === 0,
    found: 'styled output',
    looked: 'No file styles its output.',
    next: null,
  },
  {
    key: 'components',
    section: 'components',
    when: (spec) => !cli(spec) && spec.parts.total === 0,
    found: 'components',
    looked: 'No component, view or screen was found in the code.',
    next: 'Split the UI into named components, one per file.',
  },
  {
    key: 'specimens',
    section: 'components',
    when: (spec) => !cli(spec) && spec.parts.total > 0,
    found: 'live specimens',
    looked: 'The parts are listed from the code. Drawing them live needs the app running, which the spec does not do.',
    next: 'Add a story or a specimen page per component, so each can be seen on its own.',
  },
  {
    key: 'motion',
    section: 'motion',
    when: (spec) => !moving(spec) && spec.motion.tokens.length === 0,
    found: 'motion',
    looked: 'No transition, animation, keyframes or motion library was found.',
    next: 'If the UI moves, declare its durations and easings as tokens first.',
  },
  {
    key: 'motionTokens',
    section: 'motion',
    when: (spec) => moving(spec) && spec.motion.tokens.length === 0,
    found: 'motion tokens',
    looked: 'Durations and easings are written by hand where they are used.',
    next: 'Declare two or three durations and one easing as tokens.',
  },
  {
    key: 'words',
    section: 'words',
    when: (spec) => spec.words.total === 0,
    found: 'interface words',
    looked:
      'No button, heading, label, placeholder or aria-label text was found in the code. The words may live in translation files.',
    next: 'Keep the interface words in one place, and write down their voice and casing.',
  },
  {
    key: 'voice',
    section: 'words',
    when: (spec) => spec.words.total > 0,
    found: 'a voice guide',
    looked: 'The words were read, but no rules for tone, casing or naming were found.',
    next: 'Write a short voice guide: casing, tense, and the words the product never uses.',
  },
  {
    key: 'assets',
    section: 'assets',
    when: (spec) => spec.assets.length === 0,
    found: 'assets',
    looked: 'No image, vector, font or sound file was found.',
    next: null,
  },
  {
    key: 'exceptions',
    section: 'exceptions',
    when: () => true,
    found: 'approved exceptions',
    looked: 'No list says which of these are meant.',
    next: 'Fix the ones that are mistakes, and list the rest with a reason, so the next read can tell them apart.',
  },
];

const NA = {
  type: 'A command line prints in the font and size of the terminal, so it has no type of its own to declare.',
  space: 'A command line is laid out on the character grid of the terminal, so it has no spacing or radius scale.',
};

export function emptyOf(spec, id) {
  const empty = {
    mark: spec.identity.marks.length === 0,
    lockups: spec.identity.source === 'folder name',
    colour: cli(spec) ? spec.cli.hues.length === 0 : spec.tokenCounts.colour === 0,
    type: spec.fonts.length === 0,
    space: spec.scales.space.scale.length === 0 && spec.scales.radius.scale.length === 0,
    components: cli(spec) ? spec.cli.top.length === 0 : spec.parts.total === 0,
    motion: spec.motion.durations.length + spec.motion.keyframes.length + spec.motion.scripted === 0,
    words: spec.words.total === 0 && !(spec.cli?.glyphs?.length > 0),
    assets: spec.assets.length === 0,
    exceptions: false,
  };
  return empty[id];
}

export function gapsOf(spec, id) {
  return GAPS.filter((g) => g.section === id && g.when(spec)).map((g) => ({
    key: g.key,
    found: g.found,
    looked: typeof g.looked === 'function' ? g.looked(spec) : g.looked,
    next: g.next,
  }));
}

const mixedCasing = ({ words }) =>
  words.total > 0 &&
  words.casing.title > 0 &&
  words.casing.sentence > 0 &&
  Math.min(words.casing.title, words.casing.sentence) / words.total > 0.15;

export function findingsOf(spec, id) {
  const found = [];
  if (id === 'motion' && moving(spec) && spec.motion.reducedCount === 0) {
    found.push({
      id: 'reducedMotion',
      status: 'fail',
      title: 'Reduced motion is honoured',
      summary: 'The UI moves, but no `prefers-reduced-motion` rule was found.',
      failures: [],
      next: 'Stop or shorten every animation under `prefers-reduced-motion: reduce`.',
    });
  }
  if (id === 'words' && mixedCasing(spec)) {
    found.push({
      id: 'casing',
      status: 'warn',
      title: 'Labels use one casing',
      summary: 'Sentence case and title case are mixed across the labels.',
      failures: spec.words.labels
        .filter((l) => l.casing === 'title')
        .slice(0, 4)
        .map((l) => ({ site: l.site, text: `“${l.text}”` })),
      next: 'Pick one casing for buttons and headings, and write it down.',
    });
  }
  return found;
}

export function sectionsOf(spec) {
  const open = spec.grade.checks.filter((c) => c.status !== 'pass');
  return SECTIONS.map(({ id, group, title, lead }) => {
    if (cli(spec) && NA[id]) {
      return { id, group, title, lead, state: 'na', note: NA[id], checks: [], findings: [], gaps: [] };
    }
    const findings = findingsOf(spec, id);
    const checks = [...open.filter((c) => HOME[c.id] === id), ...findings];
    const gaps = gapsOf(spec, id);
    const state = checks.some((c) => c.status === 'fail')
      ? 'fail'
      : emptyOf(spec, id)
        ? 'gap'
        : checks.length > 0
          ? 'warn'
          : gaps.length > 0
            ? 'partial'
            : 'pass';
    return { id, group, title, lead, state, checks: checks.map((c) => c.id), findings, gaps };
  });
}
