const LIVE = new Set(['start', 'on', 'stopping']);
const WORDS = { start: 'starts', on: 'runs', stopping: 'stops', off: 'does not run', bad: 'stopped by itself' };
const TONES = { start: 'blue', on: 'green', stopping: 'amber', bad: 'red' };
const TAIL_MAX = 6000;

export const keyOf = ({ app, tree }) => `${app}@${tree}`;

export const isLive = (run) => LIVE.has(run?.state);

export const toneOf = (run) => TONES[run?.state] ?? 'grey';

export const runWords = (run) => WORDS[run?.state] ?? WORDS.off;

export function faceOf({ open, pick, runs }) {
  if (!open || !pick) {
    return { name: 'Run app', icon: 'play', tone: 'green', run: null, title: 'Choose what to run' };
  }
  const run = runs.find(({ key }) => key === keyOf(pick)) ?? null;
  const name = run?.name ?? pick.name;
  if (isLive(run)) {
    return { name, icon: 'stop', tone: 'red', run, title: `Stop ${name}` };
  }
  const bad = run?.state === 'bad';
  return {
    name,
    icon: bad ? 'died' : 'play',
    tone: bad ? 'red' : 'green',
    run: bad ? run : null,
    title: bad ? `${name} stopped by itself. Start it again` : `Start ${name}`,
  };
}

export const fromWords = ({ from, source }) => {
  if (from === 'repo') {
    return `Found in ${source}`;
  }
  return from === 'delamain' ? 'By Delamain' : 'By you';
};

export const SETUP_PROMPT = [
  'Find out how the app of this repo is started, and offer me the command for the Run app button.',
  'When it needs several things at once, such as a site and its API, offer them together, in the order they start.',
].join(' ');

export const whyPrompt = ({ run, command, output }) =>
  [
    `"${run.name}" stopped by itself with exit code ${run.code}${run.branch ? `, on ${run.branch}` : ''}. Find out why, and say how to put it right.`,
    command,
    output.trim().slice(-TAIL_MAX),
  ]
    .filter(Boolean)
    .join('\n\n');
