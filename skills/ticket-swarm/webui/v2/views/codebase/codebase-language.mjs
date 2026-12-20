export const LANGUAGES = [
  { id: 'javascript', name: 'JavaScript', short: 'JS', logo: 'javascript', ends: ['js', 'mjs', 'cjs', 'jsx'] },
  { id: 'typescript', name: 'TypeScript', short: 'TS', logo: 'typescript', ends: ['ts', 'mts', 'cts', 'tsx'] },
  { id: 'css', name: 'CSS', short: 'CSS', logo: 'css3', ends: ['css'] },
  { id: 'html', name: 'HTML', short: 'HTML', logo: 'html5', ends: ['html', 'htm'] },
  { id: 'markdown', name: 'Markdown', short: 'MD', logo: 'markdown', ends: ['md', 'mdx'] },
  { id: 'json', name: 'JSON', short: 'JSON', logo: 'json', ends: ['json', 'jsonc', 'jsonl'] },
  { id: 'shell', name: 'Shell', short: 'SH', logo: 'bash', ends: ['sh', 'bash'] },
  { id: 'python', name: 'Python', short: 'PY', logo: 'python', ends: ['py'] },
  { id: 'go', name: 'Go', short: 'GO', logo: 'go', ends: ['go'] },
  { id: 'rust', name: 'Rust', short: 'RS', logo: 'rust', ends: ['rs'] },
  { id: 'c', name: 'C', short: 'C', logo: 'c', ends: ['c', 'h'] },
  { id: 'cpp', name: 'C++', short: 'C++', logo: 'cplusplus', ends: ['cpp', 'cc', 'cxx', 'hpp', 'hh', 'hxx'] },
  { id: 'csharp', name: 'C#', short: 'C#', logo: 'csharp', ends: ['cs'] },
  { id: 'java', name: 'Java', short: 'JAVA', logo: 'java', ends: ['java'] },
  { id: 'kotlin', name: 'Kotlin', short: 'KT', logo: 'kotlin', ends: ['kt', 'kts'] },
  { id: 'swift', name: 'Swift', short: 'SW', logo: 'swift', ends: ['swift'] },
  { id: 'dart', name: 'Dart', short: 'DART', logo: 'dart', ends: ['dart'] },
  { id: 'ruby', name: 'Ruby', short: 'RB', logo: 'ruby', ends: ['rb'] },
  { id: 'php', name: 'PHP', short: 'PHP', logo: 'php', ends: ['php'] },
  { id: 'vue', name: 'Vue', short: 'VUE', logo: 'vuejs', ends: ['vue'] },
  { id: 'svelte', name: 'Svelte', short: 'SV', logo: 'svelte', ends: ['svelte'] },
];

const BY_ID = new Map(LANGUAGES.map((one) => [one.id, one]));
const BY_END = new Map(LANGUAGES.flatMap((one) => one.ends.map((end) => [end, one.id])));
const LEAST = 0.01;

export function languageOf(path) {
  const end = /\.(?<end>[^./\\]+)$/u.exec(String(path ?? ''))?.groups.end.toLowerCase();
  return BY_END.get(end) ?? null;
}

export const languageBy = (id) => BY_ID.get(id);

export const logoOf = (id) => `/v2/views/codebase/logos/${BY_ID.get(id)?.logo}.svg`;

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

export const shareText = (share) => (share > 0 && share < 0.005 ? '<1%' : `${Math.round(share * 100)}%`);

export const filesOf = (holder) =>
  (holder.parts ?? [holder]).flatMap((part) => part.areas.flatMap((area) => area.files));
