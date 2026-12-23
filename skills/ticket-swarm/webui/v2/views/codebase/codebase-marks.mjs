const MANY = 3;

const ICON_USER = 'M8 7.6a2.8 2.8 0 1 0 0-5.6a2.8 2.8 0 0 0 0 5.6M2.5 14.2c.3-3 2.5-4.4 5.5-4.4s5.2 1.4 5.5 4.4';

export const MARKS = {
  door: { path: 'M2.5 14h11M4.5 14V2.5h7V14M9 8.4v.2', tone: 'calm', word: 'One door' },
  'no-door': { path: 'M8 2.2 14.6 13.6H1.4zM8 6.6v3.3M8 11.7v.2', tone: 'warn', word: 'No one door' },
  hard: { path: 'M9.4 1.5 3.4 9.2h4.2l-1 5.3 6-7.7H8.4z', tone: 'bad', word: 'Hard to undo' },
  ban: { path: 'M13.5 8a5.5 5.5 0 1 1-11 0a5.5 5.5 0 0 1 11 0M4.2 4.2l7.6 7.6', tone: 'bad', word: 'Not allowed' },
  'no-face': {
    path: 'M2 13.5h12M4 13.5V3h5.5v10.5M9.5 5.5H12v8M7.3 8.4v.1',
    tone: 'warn',
    word: 'No interface',
  },
  stray: {
    path: 'M14 8A6 6 0 1 1 2 8a6 6 0 0 1 12 0M6.2 6.2a1.8 1.8 0 1 1 2.7 1.6c-.7.4-.9.8-.9 1.5M8 11.4v.1',
    tone: 'warn',
    word: 'Not on the map',
  },
  'by-hand': { path: ICON_USER, tone: 'calm', word: 'Started by hand' },
  asset: {
    path: 'M8 1.8 13.5 4.8v6.4L8 14.2l-5.5-3V4.8zM2.5 4.8 8 7.8l5.5-3M8 7.8v6.4',
    tone: 'good',
    word: 'Asset',
  },
  brings: { path: 'M13.5 2.5 7 9M7 4.6V9h4.4M2.5 13.5h11', tone: 'info', word: 'Brings in' },
};

export const ICONS = {
  user: ICON_USER,
  front: 'M1.75 2.75h12.5v10.5H1.75zM1.75 5.75h12.5',
  middle: 'M8 2 14 5.25 8 8.5 2 5.25zM2.5 8.25 8 11.25l5.5-3M2.5 11 8 14l5.5-3',
  plumbing: 'M1.75 2.75h12.5v10.5H1.75zM4.25 6.25 6.5 8.25l-2.25 2M8 10.25h3.5',
  back: 'M2.25 2.25h11.5v4.5H2.25zM2.25 9.25h11.5v4.5H2.25zM4.5 4.5h.01M4.5 11.5h.01',
  outside: 'M4.7 12.5a3 3 0 0 1-.3-6a4 4 0 0 1 7.6 1a2.5 2.5 0 0 1-.5 5z',
  tests: 'M6 2h4M6.7 2v4L3 12.3A1.2 1.2 0 0 0 4 14h8a1.2 1.2 0 0 0 1-1.7L9.3 6V2M5 10h6',
  data: 'M3.5 1.75h6l3 3v9.5h-9zM9.5 1.75v3h3',
  open: 'M6 3.5 10.5 8 6 12.5',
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
