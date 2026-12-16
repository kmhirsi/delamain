// What the PR node and the lane chip say about the landing record of a feature (`runner/merge/landing.mjs`). No DOM.

/** The steps of a landing, in the order of the bars. */
const STEPS = ['catchup', 'tests', 'ci', 'merged'];
const NAMES = { catchup: 'catch up', tests: 'tests', ci: 'CI', merged: 'merged' };
const MINUTE = 60e3;
/** A running step with an older `beat` has no runner any more. */
const STALE_MS = 2 * MINUTE;

/** `CI 2/3`: the checks passed of all; a skipped one counts as passed, as in the merge. */
function nameOf({ step, checks }) {
  if (step !== 'ci' || !checks?.length) {
    return NAMES[step];
  }
  const passed = checks.filter((c) => c.bucket === 'pass' || c.bucket === 'skipping').length;
  return `CI ${passed}/${checks.length}`;
}

/** The step and its age; a done step and `merged` have none. */
function stepLine(landing, now) {
  if (landing.step === 'tests' && landing.state === 'done') {
    return 'tests passed';
  }
  const minutes = Math.floor((now - Date.parse(landing.since)) / MINUTE);
  if (landing.state === 'done' || landing.step === 'merged' || !Number.isFinite(minutes)) {
    return nameOf(landing);
  }
  return `${nameOf(landing)} · ${Math.max(0, minutes)} min`;
}

/** What is wrong with a stuck landing; null while all is well. */
function troubleOf({ step, state, beat, reason }, now) {
  if (state === 'run') {
    // A record with no readable `beat` counts as stale.
    return now - Date.parse(beat) <= STALE_MS ? null : 'runner crashed';
  }
  if (state !== 'held' && state !== 'failed') {
    return null;
  }
  if (step === 'tests') {
    return 'tests failed';
  }
  return step === 'ci' && String(reason).startsWith('CI failed') ? 'CI failed' : 'held';
}

/**
 * The view of a landing record; null for no record.
 * @param {{ step?: string, state?: string, since?: string, beat?: string,
 *   checks?: { name: string, bucket: string }[], reason?: string | null } | null | undefined} landing
 * @param {number | Date} now
 * @returns {{ bars: ('done' | 'run' | 'bad' | 'wait')[], label: string, tone: 'run' | 'bad' | 'done',
 *   chip: 'landing' | 'waiting for CI' | 'held' | null } | null}
 */
export function landingView(landing, now) {
  const at = STEPS.indexOf(landing?.step);
  if (at < 0) {
    return null;
  }
  const time = Number(now);
  const trouble = troubleOf(landing, time);
  let tone = 'done';
  if (trouble) {
    tone = 'bad';
  } else if (landing.state === 'run') {
    tone = 'run';
  }
  const bars = STEPS.map((_, i) => {
    if (i === at) {
      return tone;
    }
    return i < at ? 'done' : 'wait';
  });
  const running = landing.step === 'ci' ? 'waiting for CI' : 'landing';
  const chip = { run: running, bad: 'held', done: null }[tone];
  return { bars, label: trouble ?? stepLine(landing, time), tone, chip };
}
