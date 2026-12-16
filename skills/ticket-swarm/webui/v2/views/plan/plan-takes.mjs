const list = (value) => (Array.isArray(value) ? value : []);

const numbersOf = (mockup) => list(mockup?.versions).map((v) => v.version);

export function takesOf(mockup) {
  const kept = list(mockup?.takes).filter((t) => t && t.id);
  if (kept.length > 0) {
    return kept.map((t) =>
      Object.assign({}, t, { title: t.title ?? '', from: t.from ?? null, versions: list(t.versions) }),
    );
  }
  const numbers = numbersOf(mockup);
  return numbers.length > 0 ? [{ id: 'A', title: '', from: null, folded: false, versions: numbers }] : [];
}

export const hasTakes = (mockup) => takesOf(mockup).length > 1;

export const openTakes = (mockup) => takesOf(mockup).filter((t) => !t.folded);
export const foldedTakes = (mockup) => takesOf(mockup).filter((t) => t.folded);

export const takeOfV = (mockup, v) => takesOf(mockup).find((t) => t.versions.includes(Number(v))) ?? null;

export const newestOfTake = (take) => list(take?.versions).at(-1) ?? 0;

export function vLabel(mockup, v) {
  if (!hasTakes(mockup)) {
    return `v${v}`;
  }
  const take = takeOfV(mockup, v);
  return take ? `${take.id}${take.versions.indexOf(Number(v)) + 1}` : `v${v}`;
}

export function defaultShown(mockup) {
  const open = openTakes(mockup).flatMap((t) => t.versions);
  const pool = open.length > 0 ? open : numbersOf(mockup);
  return pool.length > 0 ? Math.max(...pool) : 0;
}

export function approvedNow(mockup) {
  const approved = Number(mockup?.approved) || 0;
  if (!approved) {
    return false;
  }
  const take = takeOfV(mockup, approved);
  return take ? newestOfTake(take) === approved : false;
}

export function shippingOf(mockup) {
  if (Array.isArray(mockup?.shipping)) {
    return mockup.shipping;
  }
  const approved = Number(mockup?.approved) || 0;
  if (approved) {
    return [approved];
  }
  return openTakes(mockup).flatMap((t) => (t.versions.length > 0 ? [newestOfTake(t)] : []));
}

export const drawingTake = (mockup) => (mockup?.running ? (mockup.drawingTake ?? null) : null);

export function screenWord(mockup) {
  const take = drawingTake(mockup);
  if (take && hasTakes(mockup)) {
    return `drawing take ${take}`;
  }
  const open = openTakes(mockup).filter((t) => t.versions.length > 0);
  if (open.length > 1 && !Number(mockup?.approved)) {
    return `${open.length} takes to pick`;
  }
  const v = defaultShown(mockup);
  return v > 0 ? `${vLabel(mockup, v)} to approve` : 'to draw';
}

export function nextLetters(mockup, n) {
  const have = new Set(takesOf(mockup).map((t) => t.id));
  return [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].filter((l) => !have.has(l)).slice(0, n);
}

export const answerWords = (answer) =>
  String(answer ?? '')
    .replace(/```html\s*\n[\s\S]*?(```|$)/giu, '')
    .replace(/<!doctype html[\s\S]*<\/html>/iu, '')
    .trim();
