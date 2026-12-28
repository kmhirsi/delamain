import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { AuditError, auditAt, auditedBy, diskTree, isSettling, settledBy } from '../../health/architecture-record.mjs';
import { readAudit } from '../../mcp/audit-tool.mjs';
import { guard, readBody, reply } from '../server/webui-http.mjs';

const FOLDER = path.join('.claude', 'swarm', 'audits');
const fileOf = (root) => path.join(root, FOLDER, 'audits.json');
const isRecord = (one) => Array.isArray(one?.findings) && Array.isArray(one.last?.read);

function recordsOf(root) {
  try {
    const records = JSON.parse(readFileSync(fileOf(root), 'utf8'));
    return Object.fromEntries(Object.entries(records).filter(([, one]) => isRecord(one)));
  } catch {
    return {};
  }
}

function keep(root, records) {
  mkdirSync(path.join(root, FOLDER), { recursive: true });
  writeFileSync(path.join(root, FOLDER, '.gitignore'), '*\n');
  writeFileSync(fileOf(root), `${JSON.stringify(records, null, 2)}\n`);
}

export function auditsOf(root) {
  const tree = diskTree(root);
  return Object.fromEntries(Object.entries(recordsOf(root)).map(([id, one]) => [id, auditAt(one, tree)]));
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
  ({ root }) =>
  async ({ res }) => {
    reply(res, 200, { audits: auditsOf(root) });
  };
