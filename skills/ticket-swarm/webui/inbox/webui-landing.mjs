const STEPS = ['catchup', 'tests', 'ci', 'merged'];
const NAMES = { catchup: 'catch up', tests: 'tests', ci: 'CI', merged: 'merged' };
const MINUTE = 60e3;
const STALE_MS = 2 * MINUTE;

const stale = ({ beat }, now) => now - Date.parse(beat) > STALE_MS;

export function landingPhase(landing, now) {
  const { step, state } = landing ?? {};
  if (step === 'merged') {
    return 'merged';
  }
  if (state === 'run') {
    return stale(landing, Number(now)) ? 'died' : 'run';
  }
  if (state === 'done') {
    return step === 'ready' ? 'ready' : null;
  }
  return { fixing: 'fixing', held: 'held', failed: 'held' }[state] ?? null;
}

function nameOf({ step, checks }) {
  if (step === 'ready') {
    return 'ready for you';
  }
  if (step !== 'ci' || !checks?.length) {
    return NAMES[step];
  }
  const passed = checks.filter((c) => c.bucket === 'pass' || c.bucket === 'skipping').length;
  return `CI ${passed}/${checks.length}`;
}

function stepLine(landing, now) {
  if (landing.step === 'tests' && landing.state === 'done') {
    return 'tests passed';
  }
  if (landing.state === 'fixing') {
    return `fixing ${(landing.fixes ?? []).map((n) => `#${n}`).join(' ')}`.trim();
  }
  const minutes = Math.floor((now - Date.parse(landing.since)) / MINUTE);
  if (landing.state === 'done' || landing.step === 'merged' || !Number.isFinite(minutes)) {
    return nameOf(landing);
  }
  return `${nameOf(landing)} · ${Math.max(0, minutes)} min`;
}

function troubleOf(landing, now) {
  const { step, state, reason } = landing;
  if (state === 'run') {
    return stale(landing, now) ? 'runner crashed' : null;
  }
  if (state !== 'held' && state !== 'failed') {
    return null;
  }
  if (step === 'tests') {
    return 'tests failed';
  }
  return step === 'ci' && String(reason).startsWith('CI failed') ? 'CI failed' : 'held';
}

export function landingView(landing, now) {
  const ready = landing?.step === 'ready';
  const at = ready ? STEPS.indexOf('ci') : STEPS.indexOf(landing?.step);
  if (at < 0) {
    return null;
  }
  const time = Number(now);
  const trouble = troubleOf(landing, time);
  let tone = 'done';
  if (trouble) {
    tone = 'bad';
  } else if (['run', 'fixing'].includes(landing.state)) {
    tone = 'run';
  }
  const bars = STEPS.map((_, i) => {
    if (i === at) {
      return tone;
    }
    return i < at ? 'done' : 'wait';
  });
  const waits = landing.step === 'ci' ? 'waiting for CI' : 'landing';
  const running = landing.state === 'fixing' ? 'fixing' : waits;
  const chip = { run: running, bad: 'held', done: null }[tone];
  return { bars, label: trouble ?? stepLine(landing, time), tone, chip };
}
