import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { THREAT_DOC, ThreatError, confirmedText, readThreats } from '../../health/architecture-record.mjs';
import { guard, readBody, reply } from '../server/webui-http.mjs';

const onDisk = (root) => ({
  has: (file) => existsSync(path.join(root, file)),
  textOf: (file) => readFileSync(path.join(root, file), 'utf8'),
});

export function confirmThreats(root, { digest, drop = [] }, { now = Date.now() } = {}) {
  const file = path.join(root, THREAT_DOC);
  if (!existsSync(file)) {
    throw new ThreatError(404, `There is no ${THREAT_DOC}.`);
  }
  const at = new Date(now).toISOString().slice(0, 10);
  const text = confirmedText(readFileSync(file, 'utf8'), { digest, drop, at });
  writeFileSync(file, text);
  return readThreats(text, onDisk(root));
}

export function confirmThreatsRoute({ root, changed }) {
  return async (req, res) => {
    try {
      guard(req);
      const { digest, drop = [] } = await readBody(req);
      if (typeof digest !== 'string' || !Array.isArray(drop)) {
        throw new ThreatError(400, 'Name the model that was read.');
      }
      const threatModel = confirmThreats(root, { digest, drop });
      changed?.();
      reply(res, 200, { threatModel });
    } catch (error) {
      reply(res, error.status ?? 500, { error: error.message });
    }
  };
}
