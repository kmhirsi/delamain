import { h } from '../../shell/dom.mjs';
import { ago, duration, runBars, runPanel } from '../../shell/run-panel.mjs';

const HOW = {
  how: 'How the design spec is read',
  flow: [
    'Delamain lists every file git knows, and leaves out what the config and the not-product rule say is not the product.',
    'It finds the UI toolkits the code uses from the files themselves: CSS and markup, Tailwind, native and the command line.',
    'It reads each UI file and collects every colour, size, space, font and radius it declares or writes by hand.',
    'On web pages it counts each component and rule, and the rules written twice.',
    'It infers the named tokens and their scales, and finds the near duplicates and the values written by hand.',
    'It scores each check, weighs them into a letter, and keeps the read for this commit.',
  ],
};

const STATUS = {
  running: ['blue', 'Reading'],
  done: ['green', 'Done'],
  failed: ['red', 'Stopped'],
};

const TITLES = {
  running: 'Reading the design spec',
  done: 'The design spec is read',
  failed: 'The read stopped',
};

const CHECK_TONES = { pass: 'green', warn: 'amber', fail: 'red' };
const GRADE_TONES = { A: 'green', B: 'green', C: 'amber', D: 'red', F: 'red' };

const panel = runPanel({
  name: 'cb-run ui-run',
  label: 'What the read is doing',
  feedLabel: 'What the read does',
});

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function facts(run, now) {
  const [tone, words] = STATUS[run.status] ?? [null, run.status];
  const end = run.status === 'running' ? now : Date.parse(run.endedAt ?? run.startedAt);
  return h(
    'div',
    { class: 'cb-run-facts' },
    h('span', { class: 'chip', 'data-tone': tone }, `${words} · ${duration(end - Date.parse(run.startedAt))}`),
    h('span', { class: 'chip' }, 'No agent · free'),
    run.files ? h('span', { class: 'chip' }, `${plural(run.files.read, 'file')} with values`) : null,
    run.files ? h('span', { class: 'chip' }, plural(run.files.values, 'value')) : null,
    run.grade?.letter
      ? h('span', { class: 'chip', 'data-tone': GRADE_TONES[run.grade.letter] }, `Grade ${run.grade.letter}`)
      : null,
  );
}

export function stackBars(run) {
  const most = Math.max(1, ...run.stacks.map((s) => s.files));
  return run.stacks.map((s) => ({
    name: s.label,
    state: 'done',
    count: plural(s.files, 'file'),
    share: s.files / most,
    max: most,
    now: s.files,
  }));
}

export function checkBars(run) {
  return run.checks.map((c) => {
    const scored = typeof c.score === 'number';
    const percent = scored ? Math.round(c.score * 100) : 0;
    return {
      name: c.title,
      state: scored ? 'done' : 'next',
      tone: CHECK_TONES[c.status],
      count: scored ? `${percent}% · weight ${c.weight}` : 'not scored',
      share: percent / 100,
      max: 100,
      now: percent,
    };
  });
}

export function earlierWords(one, now = Date.now()) {
  const end = Date.parse(one.endedAt ?? one.startedAt);
  return [
    one.status === 'failed' ? 'stopped' : [one.grade?.letter, one.grade?.score].filter((v) => v ?? false).join(' '),
    duration(end - Date.parse(one.startedAt)),
    ago(one.startedAt, now),
  ]
    .filter(Boolean)
    .join(' · ');
}

export function specRunItems(run, earlier = [], now = Date.now()) {
  return panel.items({
    run,
    title: run ? (TITLES[run.status] ?? TITLES.running) : '',
    sub: "Delamain reads the repo's own files, finds its UI toolkits, collects every colour, size and space, and grades them. No agent, no cost.",
    facts: run && facts(run, now),
    parts: run ? [runBars('Stacks', stackBars(run)), runBars('Checks', checkBars(run))].filter(Boolean) : [],
    how: HOW,
    earlier: earlier.map((one) => ({
      name: one.branch ? `Read of ${one.branch}` : 'Read of this branch',
      words: earlierWords(one, now),
    })),
    now,
  });
}

export const specRunBox = () => panel.box();

export function paintSpecRun(status, now = Date.now()) {
  panel.paint(specRunItems(status?.run ?? null, status?.earlier ?? [], now));
}
