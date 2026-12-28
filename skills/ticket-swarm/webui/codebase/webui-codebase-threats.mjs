import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  THREAT_DOC,
  ThreatError,
  actedText,
  confirmedText,
  diskTree,
  isAct,
  readThreats,
} from '../../health/architecture-record.mjs';
import { guard, readBody, reply } from '../server/webui-http.mjs';
import { hasLink } from './webui-codebase-records.mjs';

function rewrite(root, now, change) {
  const file = path.join(root, THREAT_DOC);
  if (!existsSync(file)) {
    throw new ThreatError(404, `There is no ${THREAT_DOC}.`);
  }
  if (hasLink(root, THREAT_DOC)) {
    throw new ThreatError(409, `${THREAT_DOC} is a link, so it is not written.`);
  }
  const at = new Date(now).toISOString().slice(0, 10);
  const text = change(readFileSync(file, 'utf8'), at);
  writeFileSync(file, text);
  return readThreats(text, diskTree(root));
}

export const confirmThreats = (root, { digest, drop = [] }, { now = Date.now() } = {}) =>
  rewrite(root, now, (text, at) => confirmedText(text, { digest, drop, at }));

export const actOnThreat = (root, { act, id, digest, reason }, { now = Date.now() } = {}) =>
  rewrite(root, now, (text, at) => actedText(text, { act, id, digest, reason, at, tree: diskTree(root) }));

function threatRoute({ root, changed }, act) {
  return async (req, res) => {
    try {
      guard(req);
      const threatModel = act(root, (await readBody(req)) ?? {});
      changed?.();
      reply(res, 200, { threatModel });
    } catch (error) {
      reply(res, error.status ?? 500, { error: error.message });
    }
  };
}

export const confirmThreatsRoute = (given) =>
  threatRoute(given, (root, { digest, drop = [] }) => {
    if (typeof digest !== 'string' || !Array.isArray(drop)) {
      throw new ThreatError(400, 'Name the model that was read.');
    }
    return confirmThreats(root, { digest, drop });
  });

export const actOnThreatRoute = (given) =>
  threatRoute(given, (root, { act, id, digest, reason }) => {
    if (typeof digest !== 'string' || typeof id !== 'string' || !isAct(act)) {
      throw new ThreatError(400, 'Name the threat, what to do with it, and the model that was read.');
    }
    return actOnThreat(root, { act, id, digest, reason });
  });
