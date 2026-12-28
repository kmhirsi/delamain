import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { attackAgents } from '../../attacks/agents.mjs';
import { attackAsk } from '../../attacks/ask.mjs';
import { checkAttack } from '../../attacks/check.mjs';
import { homeOf } from '../../attacks/languages.mjs';
import { reachOf } from '../../attacks/reach.mjs';
import {
  attackAt,
  attackFile,
  digestOf,
  isRecord,
  modelIn,
  readAttack,
  recordOf,
  restsOf,
  targetOf,
} from '../../attacks/record.mjs';
import { runAttack } from '../../attacks/run.mjs';
import { AuditError, diskTree } from '../../health/architecture-record.mjs';
import { hashOf } from '../../health/architecture/threat-model.mjs';
import { applyEdits } from '../../mcp/draft-edits.mjs';
import { guard, readBody, reply } from '../server/webui-http.mjs';
import { keepBreak, mendBreaks } from './webui-codebase-audits.mjs';
import { hasLink, readKept, writeKept } from './webui-codebase-records.mjs';

const FILE = 'attacks.json';
const going = new Map();
const lines = new Map();

const keyOf = (root, id) => `${path.resolve(root)}\n${id}`;
const recordsOf = (root) => Object.fromEntries(Object.entries(readKept(root, FILE)).filter(([, one]) => isRecord(one)));
const keep = (root, id, record) => writeKept(root, FILE, { ...recordsOf(root), [id]: record });

export function attacksOf(root) {
  const tree = diskTree(root);
  const threats = modelIn(tree)?.threats ?? [];
  return Object.fromEntries(
    Object.entries(recordsOf(root)).map(([id, one]) => [
      id,
      attackAt(one, threats.find((threat) => threat.id === id) ?? null, {
        tree,
        phase: going.get(keyOf(root, id)) ?? null,
      }),
    ]),
  );
}

function writeAttack(root, id, { language, attack }) {
  const file = attackFile(id, language);
  if (hasLink(root, file)) {
    return null;
  }
  const full = path.join(root, file);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, attack);
  return file;
}

function onDisk(root, id, record) {
  if (!record.file || record.result?.state === 'asks') {
    return record.attack;
  }
  return diskTree(root).textOf(attackFile(id, record.language)) ?? record.attack;
}

function placedHole(result, tree) {
  if (!result.hole) {
    return result;
  }
  const { path: file } = result.hole;
  const isHere = typeof file === 'string' && tree.has(file);
  const at = isHere ? { file, hash: hashOf(tree.textOf(file) ?? '') } : null;
  return { ...result, hole: { ...result.hole, at } };
}

async function settle(root, id, { record, attack, again, changed, agents, run, now }) {
  const tree = diskTree(root);
  const target = targetOf(modelIn(tree), id, tree);
  if (!target.ok) {
    return { ...record, result: { state: 'failed', note: target.error } };
  }
  const { threat, language } = target;
  if (language.id !== record.language) {
    return { ...record, result: { state: 'failed', note: 'The guard is in another language now. Attack it again.' } };
  }
  const { file } = threat.guard;
  const before = tree.textOf(file);
  const home = homeOf(language, file, tree);
  const notedFor = async (text) => {
    const starts = [{ file }, { file: language.place({ guard: file, home }), text }];
    return restsOf(await reachOf(root, starts, tree), file, tree);
  };
  await notedFor(attack);
  const asked = agents({ root, provider: record.provider, threat, model: modelIn(tree), language, tree });
  const done = await checkAttack({
    attack,
    sabotages: record.sabotages,
    before,
    applyEdits,
    phase: (name) => {
      going.set(keyOf(root, id), name);
      changed?.();
    },
    run: (source, text = null) =>
      run({
        root,
        language,
        attack: source,
        guard: file,
        home,
        changes: text === null ? {} : { [file]: text },
        programs: record.programs && record.allowed === digestOf(source),
      }),
    ...(again ? {} : { repair: asked.repair }),
    sabotage: asked.sabotage,
  });
  const at = new Date(now()).toISOString().slice(0, 10);
  const result = placedHole(done.result, tree);
  const wantsPrograms = result.state === 'asks';
  const ranLocked = !record.programs && !wantsPrograms;
  const next = {
    ...record,
    at,
    guard: { file, hash: hashOf(before) },
    rests: await notedFor(done.attack),
    attack: done.attack,
    programs: record.programs || wantsPrograms,
    allowed: ranLocked ? digestOf(done.attack) : wantsPrograms ? null : record.allowed,
    sabotages: done.sabotages,
    mends: again ? record.mends : done.mends,
    result,
  };
  const counts = ['held', 'broken'].includes(result.state);
  const kept = { ...next, file: counts ? writeAttack(root, id, next) : null };
  if (result.state === 'broken') {
    keepBreak(root, id, { ...result, guard: threat.guard, file: kept.file, at, tree });
  } else if (result.state === 'held') {
    mendBreaks(root, id);
  }
  return kept;
}

function begin(root, id, opts) {
  const key = keyOf(root, id);
  going.set(key, 'waiting');
  const before = lines.get(root) ?? Promise.resolve();
  const work = before
    .then(() => settle(root, id, opts))
    .catch((error) => ({ ...opts.record, result: { state: 'failed', note: error.message } }))
    .then((record) => keep(root, id, record))
    .catch(() => {})
    .finally(() => {
      going.delete(key);
      opts.changed?.();
    });
  lines.set(root, work);
  return work;
}

const working = ({ agents = attackAgents, run = runAttack, now = Date.now, changed }) => ({
  agents,
  run,
  now,
  changed,
});

export function takeAttack(root, input, { provider = null, now = Date.now } = {}) {
  const tree = diskTree(root);
  const read = readAttack(input, tree);
  if (!read.ok) {
    return read;
  }
  const { id, title } = read.threat;
  if (going.has(keyOf(root, id))) {
    return { ok: false, error: 'An attack on this guard is running already. Wait for its result.' };
  }
  const at = new Date(now()).toISOString().slice(0, 10);
  keep(root, id, { ...recordOf(read, { tree, at, provider }), result: { state: 'asks' } });
  return { ok: true, threat: id, title };
}

const ACTS = {
  run: (record, attack) => ({ record, attack, again: ['held', 'broken'].includes(record.result?.state) }),
  allow: (record, attack) => ({ record: { ...record, allowed: digestOf(attack) }, attack, again: false }),
};

export function actOnAttack(root, { act, threat, hash = null }, given = {}) {
  const records = recordsOf(root);
  if (!Object.hasOwn(records, threat)) {
    throw new AuditError(404, 'There is no attack on this guard.');
  }
  if (going.has(keyOf(root, threat))) {
    throw new AuditError(409, 'This attack is running already.');
  }
  const attack = onDisk(root, threat, records[threat]);
  if (act === 'allow' && hash !== digestOf(attack)) {
    throw new AuditError(409, 'The attack is not the one you were shown. Look at it again.');
  }
  if (act === 'run' && records[threat].allowed !== digestOf(attack)) {
    keep(root, threat, { ...records[threat], attack, result: { state: 'asks' } });
    return null;
  }
  return begin(root, threat, { ...working(given), ...ACTS[act](records[threat], attack) });
}

function attackRoute(act) {
  return async (req, res) => {
    try {
      guard(req);
      const sent = (await readBody(req)) ?? {};
      if (typeof sent.threat !== 'string') {
        throw new AuditError(400, 'Name the threat.');
      }
      reply(res, 200, act(sent));
    } catch (error) {
      reply(res, error.status ?? 500, { error: error.message });
    }
  };
}

export const attackAskRoute = ({ root }) =>
  attackRoute(({ threat }) => {
    const tree = diskTree(root);
    const model = modelIn(tree);
    const target = targetOf(model, threat, tree);
    if (!target.ok) {
      throw new AuditError(409, target.error);
    }
    return attackAsk(target.threat, model, { language: target.language, tree });
  });

export const attackActRoute = ({ root, ...given }) =>
  attackRoute(({ act, threat, hash }) => {
    if (typeof act !== 'string' || !Object.hasOwn(ACTS, act)) {
      throw new AuditError(400, 'Say what to do with the attack: run or allow.');
    }
    void actOnAttack(root, { act, threat, hash }, given);
    return { attacks: attacksOf(root) };
  });
