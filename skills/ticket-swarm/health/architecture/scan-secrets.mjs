export const LEAKS_MAX = 300;
const FOUND = 77;
const TROUBLE = /\b(?:ERR|FTL)\b/u;
const RULE = /^[\w.-]{1,80}$/u;

export const secretsCall = () => [
  'git',
  '--no-banner',
  '--no-color',
  '--redact',
  '--exit-code',
  String(FOUND),
  '--report-format',
  'json',
  '--report-path',
  '-',
  '.',
];

function listIn(out) {
  try {
    const list = JSON.parse(out);
    return Array.isArray(list) ? list : null;
  } catch {
    return null;
  }
}

const leakOf = (one) => ({
  rule: RULE.test(one.RuleID) ? one.RuleID : 'unnamed rule',
  file: String(one.File ?? ''),
  line: Number.isInteger(one.StartLine) ? one.StartLine : null,
  commit: /^[\da-f]{7,64}$/u.test(one.Commit) ? one.Commit : null,
});

function problemOf({ code, timedOut, err }, list) {
  if (timedOut) {
    return 'It took too long and was stopped.';
  }
  if (code === 1 && /config/iu.test(err)) {
    return 'It cannot read its settings in .gitleaks.toml.';
  }
  if (code !== 0 && code !== FOUND) {
    return `It stopped with error ${code}.`;
  }
  if (list === null || (code === FOUND) !== list.length > 0) {
    return 'Its answer could not be read.';
  }
  const commits = Number(/(\d+) commits scanned/u.exec(err)?.[1] ?? 0);
  if (commits === 0 && list.length === 0) {
    return 'It read no commit.';
  }
  return TROUBLE.test(err) ? 'It could not read every commit.' : null;
}

export function readLeaks(run) {
  const list = listIn(run.out);
  return { problem: problemOf(run, list), leaks: (list ?? []).filter((one) => one?.File).map(leakOf) };
}

export function linesNow(blame) {
  const now = new Map();
  for (const [, commit, was, is, count] of blame.matchAll(/^([\da-f]{40,64}) (\d+) (\d+) (\d+)$/gmu)) {
    for (let at = 0; at < Number(count); at += 1) {
      now.set(`${commit}:${Number(was) + at}`, Number(is) + at);
    }
  }
  return now;
}

export function placedLeaks(leaks, blames) {
  const seen = new Map();
  for (const one of leaks) {
    const line = blames.get(one.file)?.get(`${one.commit}:${one.line}`) ?? null;
    const row = line === null ? { ...one, now: false } : { ...one, line, now: true };
    seen.set(`${one.rule}\n${one.file}\n${row.now ? line : `${one.commit}:${one.line}`}`, row);
  }
  const rows = [...seen.values()].toSorted(
    (a, b) => Number(b.now) - Number(a.now) || a.file.localeCompare(b.file) || a.line - b.line,
  );
  return { leaks: rows.slice(0, LEAKS_MAX), more: Math.max(0, rows.length - LEAKS_MAX) };
}
