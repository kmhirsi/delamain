const MANY = 3;

export const MARKS = {
  door: { path: 'M2.5 14h11M4.5 14V2.5h7V14M9 8.4v.2', tone: 'calm', word: 'One door' },
  'no-door': { path: 'M8 2.2 14.6 13.6H1.4zM8 6.6v3.3M8 11.7v.2', tone: 'warn', word: 'No one door' },
  hard: { path: 'M9.4 1.5 3.4 9.2h4.2l-1 5.3 6-7.7H8.4z', tone: 'bad', word: 'Hard to undo' },
  brings: { path: 'M13.5 2.5 7 9M7 4.6V9h4.4M2.5 13.5h11', tone: 'info', word: 'Brings in' },
};

export const MARK_GAP = 4;
export const MARK_MOST = 20;

export const markStrip = (count) => (count > 0 ? count * (MARK_MOST + MARK_GAP) + MARK_GAP : 0);

export const markLeft = ({ right, at, count }, size) => right - (count - at) * (size + MARK_GAP) + MARK_GAP;

const listOf = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

export function marksOf(system) {
  if (!system) {
    return [];
  }
  const out = [];
  const direct = (system.users ?? []).filter((user) => user.files.length > 0).map((user) => user.part);
  if (system.door) {
    out.push({ id: 'door', says: `One door: the code reaches ${system.name} through ${system.door}` });
  } else if (direct.length >= MANY) {
    out.push({ id: 'no-door', says: `No one door: ${listOf(direct)} each reach ${system.name} themselves` });
  }
  const hard = (system.operations ?? []).filter((one) => one.kind === 'hard' && one.files.length > 0);
  if (hard.length > 0) {
    out.push({ id: 'hard', says: `Hard to undo: the code runs ${listOf(hard.map((one) => one.name))}` });
  }
  if (system.brings) {
    out.push({ id: 'brings', says: `Brings in ${system.brings}, which the repo does not write` });
  }
  return out;
}
