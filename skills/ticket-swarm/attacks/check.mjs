import { applyEdits } from '../mcp/draft-edits.mjs';

export const REPAIRS_MAX = 2;
const SABOTAGES_MAX = 2;
const KINDS = ['removed', 'weakened'];

const failed = (note, more = {}) => ({ state: 'failed', note, ...more });

async function onRealCode(attack, { run, repair, phase }, mends = []) {
  phase('real');
  const seen = await run(attack);
  if (seen.state === 'held') {
    return { attack, seen, mends };
  }
  if (seen.needs) {
    return { attack, mends, result: { state: 'asks' } };
  }
  if (!repair) {
    return {
      attack,
      mends,
      result: seen.state === 'broken' ? { state: 'broken', input: seen.input } : failed(seen.told),
    };
  }
  phase('reading');
  const answer = await repair({ attack, told: seen.told });
  if (answer.error) {
    return { attack, mends, result: failed(answer.error, { told: seen.told }) };
  }
  if (seen.state === 'broken' && answer.cause === 'guard') {
    return { attack, mends, result: { state: 'broken', input: seen.input, hole: answer } };
  }
  const isNew = typeof answer.attack === 'string' && answer.attack.trim() !== '' && answer.attack !== attack;
  if (mends.length >= REPAIRS_MAX || !isNew) {
    return { attack, mends, result: failed('The attack itself did not work.', { told: seen.told }) };
  }
  const mend = answer.mistake?.trim() || 'It did not say what was wrong.';
  return onRealCode(answer.attack, { run, repair, phase }, [...mends, { what: mend, broke: seen.state === 'broken' }]);
}

export function sabotaged(before, one) {
  const isEdit = typeof one?.old === 'string' && typeof one?.new === 'string' && one.old !== '' && one.old !== one.new;
  return isEdit ? applyEdits(before, [{ old: one.old, new: one.new }]) : { ok: false, error: 'It changes nothing.' };
}

async function onSabotage(attack, sabotages, { run, before, phase }) {
  const texts = KINDS.map((kind) => [kind, sabotaged(before, sabotages[kind])]);
  const bad = texts.find(([, one]) => !one.ok);
  if (bad) {
    return { unusable: `"${bad[0]}": ${bad[1].error}` };
  }
  return texts.reduce(async (done, [kind, { text }]) => {
    const earlier = await done;
    if (earlier.unusable || earlier.missed) {
      return earlier;
    }
    phase(kind);
    const seen = await run(attack, text);
    if (seen.state === 'held') {
      return { missed: kind };
    }
    return seen.state === 'broken' ? {} : { unusable: `"${kind}" stops the program: ${seen.told.slice(0, 600)}` };
  }, Promise.resolve({}));
}

async function checked(attack, given, { old = null, refused = null, left = SABOTAGES_MAX } = {}) {
  const { sabotage, phase } = given;
  if (!old && (!sabotage || left === 0)) {
    return { unusable: refused };
  }
  phase('sabotage');
  const sabotages = old ?? (await sabotage({ refused }));
  if (sabotages.error) {
    return { unusable: sabotages.error };
  }
  const seen = await onSabotage(attack, sabotages, given);
  return seen.unusable
    ? checked(attack, given, { refused: seen.unusable, left: old ? left : left - 1 })
    : { ...seen, sabotages: { removed: sabotages.removed, weakened: sabotages.weakened } };
}

export async function checkAttack({ attack, sabotages = null, phase = () => {}, ...given }) {
  const real = await onRealCode(attack, { ...given, phase });
  const kept = { attack: real.attack, mends: real.mends };
  if (real.result) {
    return { ...kept, sabotages, result: real.result };
  }
  const { tries, seconds = null } = real.seen;
  const seen = await checked(real.attack, { ...given, phase }, { old: sabotages });
  if (seen.unusable !== undefined) {
    return { ...kept, sabotages: null, result: { state: 'unchecked', tries, seconds, note: seen.unusable } };
  }
  return {
    ...kept,
    sabotages: seen.sabotages,
    result: seen.missed ? { state: 'weak', tries, seconds, missed: seen.missed } : { state: 'held', tries, seconds },
  };
}
