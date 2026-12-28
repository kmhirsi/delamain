import { isClear } from './threat-acts.mjs';
import { THREAT_DOC, digestOf, parseThreats, placed, written } from './threat-model.mjs';

const ERRORS_MAX = 12;
const TEST = /test|spec/iu;

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const byId = (list) => new Map(list.map((one) => [one.id, one]));

function known(before) {
  const { model, errors } = before === null ? { errors: [''] } : parseThreats(before);
  return errors.length > 0 ? null : model;
}

function quoteErrors(place, where, tree) {
  if (!tree.has(place.file)) {
    return [`${where} names ${JSON.stringify(place.file)}, and the repo has no such file.`];
  }
  if (!place.line || !place.text) {
    return [`${where} needs the "line" in ${place.file} and the "text" of that line.`];
  }
  const { problem } = placed(place, tree);
  return problem ? [`${where}: ${problem} Copy one whole line of the file as "text".`] : [];
}

function proofErrors(proof, where, { tree, old }) {
  if (old?.proof?.some((one) => same(one, proof))) {
    return [];
  }
  if (proof.kind === 'verified') {
    return [`${where} says a person verified it. Only the owner can say that: leave it out.`];
  }
  if (proof.kind !== 'tested') {
    return quoteErrors(proof, `The proof "${proof.kind}" of ${where}`, tree);
  }
  const errors = quoteErrors(proof, `The test of ${where}`, tree);
  return errors.length > 0 || TEST.test(`${proof.file} ${proof.text}`)
    ? errors
    : [`${where} is "tested" by ${proof.file}, which is no test. Name the test, or leave "tested" out.`];
}

function actorErrors(actor, old) {
  return same(actor, old) || isClear(actor.holds)
    ? []
    : [`"${actor.id}" in "actors" needs "holds": what they already have before the attack, in a few words.`];
}

function threatErrors(threat, old, tree) {
  if (same(threat, old)) {
    return [];
  }
  const where = `threat "${threat.id}"`;
  const owned = threat.state === 'accepted' && (old?.accepted !== threat.accepted || old.state !== 'accepted');
  return [
    ...threat.in.flatMap((place) => quoteErrors(place, `A way in of ${where}`, tree)),
    ...(threat.guard ? quoteErrors(threat.guard, `The guard of ${where}`, tree) : []),
    ...(threat.proof ?? []).flatMap((proof) => proofErrors(proof, where, { tree, old })),
    ...(owned ? [`${where} is "accepted". Only the owner accepts a risk: give it the state "open".`] : []),
    ...(threat.acceptedAt && threat.acceptedAt !== old?.acceptedAt
      ? [`${where} has "acceptedAt", which only the owner's button writes.`]
      : []),
  ];
}

const mended = (place, tree) => (place?.text ? { ...place, line: placed(place, tree).line ?? place.line } : place);

function withLines(threat, tree) {
  const { guard, proof } = threat;
  return Object.assign({}, threat, {
    in: threat.in.map((place) => mended(place, tree)),
    ...(guard ? { guard: mended(guard, tree) } : {}),
    ...(proof ? { proof: proof.map((one) => (one.kind === 'verified' ? one : mended(one, tree))) } : {}),
  });
}

export function draftThreats({ before, after }, tree) {
  const { model, errors: broken } = parseThreats(after);
  const was = known(before);
  const confirmed = was?.confirmed ?? null;
  if (broken.length === 0) {
    const old = byId(was?.threats ?? []);
    const actors = byId(was?.actors ?? []);
    const empty = ['actors', 'assets', 'threats'].filter((name) => model[name].length === 0);
    broken.push(
      ...(model.confirmed && !same(model.confirmed, confirmed)
        ? ['"confirmed" is written when the owner presses Confirm: set it to null.']
        : []),
      ...empty.map((name) => `"${name}" is empty.`),
      ...model.actors.flatMap((actor) => actorErrors(actor, actors.get(actor.id))),
      ...model.threats.flatMap((threat) => threatErrors(threat, old.get(threat.id), tree)),
    );
  }
  if (broken.length > 0) {
    const rest = broken.length - ERRORS_MAX;
    const more = rest > 0 ? [`And ${rest} more.`] : [];
    return { ok: false, error: [`${THREAT_DOC}:`, ...broken.slice(0, ERRORS_MAX), ...more].join('\n') };
  }
  return {
    ok: true,
    text: written({ ...model, confirmed, threats: model.threats.map((threat) => withLines(threat, tree)) }),
  };
}

export const draftDigest = (text) => digestOf(parseThreats(text).model);

function marksOf(old, now) {
  const was = byId(old);
  return Object.fromEntries(
    now.map((one) => {
      const prior = was.get(one.id);
      return [one.id, prior ? (same(prior, one) ? 'same' : 'changed') : 'new'];
    }),
  );
}

export function threatChanges(before, after) {
  const was = known(before) ?? { actors: [], assets: [], threats: [] };
  const now = known(after) ?? { actors: [], assets: [], threats: [] };
  const [old, next] = [was, now].map((one) => one.actors.concat(one.assets));
  const kept = new Set(now.threats.map((one) => one.id));
  return {
    threats: marksOf(was.threats, now.threats),
    sides: marksOf(old, next),
    removed: was.threats.filter((one) => !kept.has(one.id)).map(({ id, title }) => ({ id, title })),
  };
}
