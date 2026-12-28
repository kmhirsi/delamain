import {
  AuditError,
  auditAt,
  auditedBy,
  brokenBy,
  diskTree,
  isSettling,
  mendedBy,
  settledBy,
} from '../../health/architecture-record.mjs';
import { readAudit } from '../../mcp/audit-tool.mjs';
import { guard, readBody, reply } from '../server/webui-http.mjs';
import { readKept, writeKept } from './webui-codebase-records.mjs';
import { headSha, scansOf } from './webui-codebase-scans.mjs';

const FILE = 'audits.json';
const isRecord = (one) => Array.isArray(one?.findings) && (one.last === null || Array.isArray(one.last?.read));

const recordsOf = (root) => Object.fromEntries(Object.entries(readKept(root, FILE)).filter(([, one]) => isRecord(one)));

const keep = (root, records) => writeKept(root, FILE, records);

export function auditsOf(root) {
  const tree = diskTree(root);
  return Object.fromEntries(Object.entries(recordsOf(root)).map(([id, one]) => [id, auditAt(one, tree)]));
}

export function keepBreak(root, threat, found) {
  const records = recordsOf(root);
  keep(root, { ...records, [threat]: brokenBy(records[threat], found) });
}

export function mendBreaks(root, threat) {
  const records = recordsOf(root);
  if (Object.hasOwn(records, threat)) {
    keep(root, { ...records, [threat]: mendedBy(records[threat]) });
  }
}

const dayOf = (now) => new Date(now).toISOString().slice(0, 10);

export function takeAudit(root, input, { now = Date.now() } = {}) {
  const tree = diskTree(root);
  const read = readAudit(root, input, tree);
  if (read.ok) {
    const records = recordsOf(root);
    keep(root, { ...records, [read.threat]: auditedBy(records[read.threat], read, { tree, at: dayOf(now) }) });
  }
  return read;
}

export function settleFinding(root, { act, threat, id, reason }, { now = Date.now() } = {}) {
  const records = recordsOf(root);
  if (!Object.hasOwn(records, threat)) {
    throw new AuditError(404, 'There is no audit of this threat.');
  }
  keep(root, { ...records, [threat]: settledBy(records[threat], { act, id, reason, at: dayOf(now) }) });
  return auditsOf(root);
}

export const settleFindingRoute =
  ({ root, changed }) =>
  async (req, res) => {
    try {
      guard(req);
      const { act, threat, id, reason } = (await readBody(req)) ?? {};
      if (typeof threat !== 'string' || typeof id !== 'string' || !isSettling(act)) {
        throw new AuditError(400, 'Name the threat, the finding and what to do with it.');
      }
      const audits = settleFinding(root, { act, threat, id, reason });
      changed?.();
      reply(res, 200, { audits });
    } catch (error) {
      reply(res, error.status ?? 500, { error: error.message });
    }
  };

export const auditsRoute =
  ({ root, attacks }) =>
  async ({ res }) => {
    reply(res, 200, {
      audits: auditsOf(root),
      attacks: attacks(root),
      scans: scansOf(root, { sha: await headSha(root) }),
    });
  };
