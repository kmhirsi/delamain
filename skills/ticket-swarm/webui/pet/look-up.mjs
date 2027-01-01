import { realpathSync } from 'node:fs';
import { text as textOf } from 'node:stream/consumers';
import { fileURLToPath } from 'node:url';
import { recordArchitecture } from '../../health/architecture-record.mjs';
import { checkoutOf } from '../../health/architecture/checkout.mjs';
import { lensesOf, notesOf, recordsAt } from '../../health/index.mjs';
import { findPlace } from './look-places.mjs';
import { readSeen } from './look-boards.mjs';

export const LOOK_COMMAND = fileURLToPath(import.meta.url);

const MAPPED = new Set(['codebase', 'design']);
const mapNow = async (root) => recordArchitecture({ root, checkout: await checkoutOf(root) });

function withOpenFindings(root, snapshot) {
  if (!snapshot?.sha) {
    return null;
  }
  const { accepted: _accepted, ...lenses } = lensesOf(snapshot, {
    records: recordsAt(root, snapshot),
    notes: notesOf(root),
  });
  return { ...snapshot, findings: Object.values(lenses).flatMap((one) => (Array.isArray(one) ? one : [])) };
}

export async function lookUp(root, args, read = mapNow) {
  const view = args?.view;
  const record = MAPPED.has(view) ? withOpenFindings(root, await read(root)) : null;
  return findPlace({ root, record, boards: readSeen(root) }, { view, about: args?.about });
}

const isMain = () => {
  try {
    return realpathSync(process.argv[1] ?? '') === realpathSync(LOOK_COMMAND);
  } catch {
    return false;
  }
};

async function main() {
  const root = process.argv.find((one) => one.startsWith('--root='))?.slice('--root='.length) ?? process.cwd();
  const found = await lookUp(root, JSON.parse(await textOf(process.stdin)));
  process.stdout.write(`${JSON.stringify(found)}\n`);
}

if (isMain()) {
  void main();
}
