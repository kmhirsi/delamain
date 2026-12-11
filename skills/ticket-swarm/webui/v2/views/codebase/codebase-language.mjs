// The language of each file of the Codebase view (SPEC 5.10), by the end of its name, and the share of each language
// in a set of files by their lines. Pure: no DOM. A logo is the file of its language in `logos/`.

/**
 * The languages the view knows, with the ends of their file names. `logo` is the name of the file in `logos/`,
 * `tint` the colour token of the files of the language on the canvas.
 */
export const LANGUAGES = [
  { id: 'javascript', name: 'JavaScript', short: 'JS', logo: 'javascript', ends: ['js', 'mjs', 'cjs', 'jsx'] },
  { id: 'typescript', name: 'TypeScript', short: 'TS', logo: 'typescript', ends: ['ts', 'mts', 'cts', 'tsx'] },
  { id: 'css', name: 'CSS', short: 'CSS', logo: 'css3', ends: ['css'] },
  { id: 'html', name: 'HTML', short: 'HTML', logo: 'html5', ends: ['html', 'htm'] },
  { id: 'markdown', name: 'Markdown', short: 'MD', logo: 'markdown', ends: ['md', 'mdx'] },
  { id: 'json', name: 'JSON', short: 'JSON', logo: 'json', ends: ['json', 'jsonc', 'jsonl'] },
  { id: 'shell', name: 'Shell', short: 'SH', logo: 'bash', ends: ['sh', 'bash'] },
  { id: 'python', name: 'Python', short: 'PY', logo: 'python', ends: ['py'] },
];

const BY_ID = new Map(LANGUAGES.map((one) => [one.id, one]));
const BY_END = new Map(LANGUAGES.flatMap((one) => one.ends.map((end) => [end, one.id])));
/** The least share of the lines that a language has to be named. */
const LEAST = 0.01;

/**
 * The language of the file at `path`: the id of one of `LANGUAGES`, or null for a file of none of them.
 * @param {string} path
 * @returns {string | null}
 */
export function languageOf(path) {
  const end = /\.(?<end>[^./\\]+)$/u.exec(String(path ?? ''))?.groups.end.toLowerCase();
  return BY_END.get(end) ?? null;
}

/** The language with the id `id`, or undefined. */
export const languageBy = (id) => BY_ID.get(id);

/** The address of the logo of the language `id` on the Web UI server. */
export const logoOf = (id) => `/v2/views/codebase/logos/${BY_ID.get(id)?.logo}.svg`;

/**
 * The languages of `files` with the share of each in their lines, the biggest first. A file with no lines counts as
 * one line, so a language of empty files is still named. A language under one percent is left out.
 * @param {Array<{ path: string, lines?: number }>} files
 * @returns {Array<{ id: string, name: string, lines: number, share: number }>}
 */
export function languageShares(files) {
  const lines = new Map();
  let all = 0;
  for (const file of files) {
    const weight = Math.max(1, file.lines ?? 0);
    const id = languageOf(file.path);
    all += weight;
    if (id) {
      lines.set(id, (lines.get(id) ?? 0) + weight);
    }
  }
  return [...lines]
    .map(([id, count]) => ({ id, name: BY_ID.get(id).name, lines: count, share: count / all }))
    .filter((one) => one.share >= LEAST)
    .toSorted((a, b) => b.lines - a.lines || a.name.localeCompare(b.name));
}

/** `92%`, and `<1%` for a share that rounds to none. */
export const shareText = (share) => (share > 0 && share < 0.005 ? '<1%' : `${Math.round(share * 100)}%`);

/** The files of a laid out world, or of one of its parts. */
export const filesOf = (holder) =>
  (holder.parts ?? [holder]).flatMap((part) => part.areas.flatMap((area) => area.files));
