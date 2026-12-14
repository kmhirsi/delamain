// The takes of a mockup (SPEC 5.12), as the page reads them from `GET /plan/session`: a take is one track of versions
// (A1, A2, A3) of one screen. These are the pure reads the UI part, the rail and the lenses share; what draws them
// is `plan-takes-view.mjs`. A mockup saved before takes, or read from an older server, is one take A.

const list = (value) => (Array.isArray(value) ? value : []);

/** The version numbers of `mockup`, oldest first. */
const numbersOf = (mockup) => list(mockup?.versions).map((v) => v.version);

/**
 * The takes of `mockup`, each `{ id, title, from, folded, versions }`, in the order of their letters. With no
 * `takes` from the server, its versions are one take A; with no version and no take, none.
 */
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

/** True when `mockup` has more than one take: its versions are then named by take (B2), not by number (v4). */
export const hasTakes = (mockup) => takesOf(mockup).length > 1;

/** The takes of `mockup` that are not folded, and those that are. */
export const openTakes = (mockup) => takesOf(mockup).filter((t) => !t.folded);
export const foldedTakes = (mockup) => takesOf(mockup).filter((t) => t.folded);

/** The take that holds version `v` of `mockup`; null for none. */
export const takeOfV = (mockup, v) => takesOf(mockup).find((t) => t.versions.includes(Number(v))) ?? null;

/** The newest version of take `take`; 0 before its first. */
export const newestOfTake = (take) => list(take?.versions).at(-1) ?? 0;

/** The name of version `v`: its label (B2) when the mockup has takes, else `v4`. */
export function vLabel(mockup, v) {
  if (!hasTakes(mockup)) {
    return `v${v}`;
  }
  const take = takeOfV(mockup, v);
  return take ? `${take.id}${take.versions.indexOf(Number(v)) + 1}` : `v${v}`;
}

/**
 * The version a screen shows unpicked: the newest of a take that is not folded, else its newest; 0 before the first.
 * A take chosen before its next version is drawn is then what shows, not the take drawn last.
 */
export function defaultShown(mockup) {
  const open = openTakes(mockup).flatMap((t) => t.versions);
  const pool = open.length > 0 ? open : numbersOf(mockup);
  return pool.length > 0 ? Math.max(...pool) : 0;
}

/**
 * True when the mockup is approved as it stands: its approved version is the newest of its own take. A take
 * branched later (D1 while B2 is approved) does not take the approval away; a newer version of B does.
 */
export function approvedNow(mockup) {
  const approved = Number(mockup?.approved) || 0;
  if (!approved) {
    return false;
  }
  const take = takeOfV(mockup, approved);
  return take ? newestOfTake(take) === approved : false;
}

/**
 * The versions of `mockup` that ship while the owner picks: the approved one, else the newest of each take that is
 * not folded. The server sends it as `shipping`; an older server does not, and this reads it the same way.
 */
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

/** The take being drawn now: its letter, or null. */
export const drawingTake = (mockup) => (mockup?.running ? (mockup.drawingTake ?? null) : null);

/**
 * What the Screens row of the rail says of one screen that needs the owner: `drawing take C` while a take of several
 * is drawn, `3 takes to pick` while more than one take is open and none is approved, else `B2 to approve` (`v3 to
 * approve` with no takes) or `to draw`.
 */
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

/** The letters a new take of `mockup` takes, `n` of them: the first ones no take holds. */
export function nextLetters(mockup, n) {
  const have = new Set(takesOf(mockup).map((t) => t.id));
  return [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].filter((l) => !have.has(l)).slice(0, n);
}

/** The words of a designer's answer without the HTML it drew: a session saved before the server cut it keeps it. */
export const answerWords = (answer) =>
  String(answer ?? '')
    .replace(/```html\s*\n[\s\S]*?(```|$)/giu, '')
    .replace(/<!doctype html[\s\S]*<\/html>/iu, '')
    .trim();
