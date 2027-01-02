const fixers = (f, workers) => (workers.includes(f.role) ? [f.role] : workers);

export function routed(findings, workers, back) {
  const who = (typeof back === 'string' ? back : back?.who) ?? 'roles-in-findings';
  if (who === 'all-workers') {
    return workers;
  }
  if (Array.isArray(who)) {
    const r = workers.filter((role) => who.includes(role));
    return r.length > 0 ? r : workers;
  }
  const r = [...new Set((findings ?? []).flatMap((f) => fixers(f, workers)))];
  return r.length > 0 ? r : workers;
}

export function findingLine(f, i) {
  const at = f.line ? `:${f.line}` : '';
  const acceptance = f.acceptance ? ` (acceptance: ${f.acceptance})` : '';
  const repeat = f.repeat ? ' [REPEATED: add a test that proves the fix]' : '';
  return `${i + 1}. ${f.file}${at} ${f.problem}${acceptance}${repeat}`;
}

export function findingsNote(T, relaunch, workers, also = () => false) {
  if (T.findings.length === 0) {
    return '';
  }
  const mine = T.findings.filter((f) => also(f) || fixers(f, workers).some((role) => relaunch.includes(role)));
  const lines = mine.map((f, i) => findingLine(f, i));
  return `Reviewer findings to fix on your branch:\n${lines.join('\n')}\n`;
}

export function roleNote(T, role, { relaunch, workers }) {
  const stray = T.findings.some((f) => !workers.includes(f.role));
  const orphan = (f) => !fixers(f, workers).some((r) => relaunch.includes(r));
  return findingsNote(T, stray ? [role] : relaunch, workers, orphan);
}

export function markRepeat(f, prev) {
  return { ...f, repeat: prev.has(`${f.file}|${f.problem}`) };
}
