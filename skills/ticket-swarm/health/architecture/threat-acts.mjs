import { ThreatError, digestOf, hashOf, parseThreats, written } from './threat-model.mjs';

const REASON_MAX = 300;

const bare = ({ accepted: _reason, acceptedAt: _day, ...threat }) => threat;
const unchecked = (threat) => (threat.proof ?? []).filter((one) => one.kind !== 'verified');

const ACTS = {
  accept: (threat, { reason, at }) => {
    const said = typeof reason === 'string' ? reason.replaceAll(/\s+/gu, ' ').trim() : '';
    if (!said || said.length > REASON_MAX) {
      throw new ThreatError(400, `Say in one sentence, of at most ${REASON_MAX} characters, why you accept the risk.`);
    }
    return { ...bare(threat), state: 'accepted', accepted: said, acceptedAt: at };
  },
  reopen: (threat) => {
    if (threat.state !== 'accepted') {
      throw new ThreatError(409, 'This threat is not accepted, so there is nothing to reopen.');
    }
    return { ...bare(threat), state: 'open' };
  },
  check: (threat, { at, tree }) => {
    const file = threat.guard?.file;
    const body = threat.state === 'guarded' && tree.has(file) ? tree.textOf(file) : null;
    if (typeof body !== 'string') {
      throw new ThreatError(409, 'This threat has no guard in the code that you could have checked.');
    }
    return { ...threat, proof: [...unchecked(threat), { kind: 'verified', file, at, hash: hashOf(body) }] };
  },
  uncheck: (threat) => ({ ...threat, proof: unchecked(threat) }),
};

export const isAct = (act) => Object.hasOwn(ACTS, act);

export function actedText(text, { act, id, digest, ...rest }) {
  const { model, errors } = parseThreats(text);
  if (errors.length > 0) {
    throw new ThreatError(409, `The threat model is broken. Mend it first: ${errors[0]}`);
  }
  const held = digestOf(model);
  if (held !== digest) {
    throw new ThreatError(409, 'The threat model changed since you read it. Look at it again.');
  }
  if (!model.threats.some((one) => one.id === id)) {
    throw new ThreatError(404, 'There is no such threat.');
  }
  const next = { ...model, threats: model.threats.map((one) => (one.id === id ? ACTS[act](one, rest) : one)) };
  const own = model.confirmed?.model === held;
  return written(own ? { ...next, confirmed: { ...model.confirmed, model: digestOf(next) } } : next);
}
