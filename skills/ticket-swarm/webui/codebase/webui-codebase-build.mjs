import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  architectureCounts,
  architectureFile,
  architectureOf,
  recordArchitecture,
} from '../../health/architecture-record.mjs';
import { checkoutOf } from '../../health/architecture/checkout.mjs';
import { execFile } from '../../health/index.mjs';
import { planFor } from '../v2/views/codebase/codebase-layout.mjs';

const LAYOUT = path.join(import.meta.dirname, '..', 'v2', 'views', 'codebase');
const DRAWER = createHash('sha1')
  .update(
    readdirSync(LAYOUT)
      .filter((name) => name.endsWith('.mjs') && !name.includes('.test.'))
      .toSorted()
      .map((name) => readFileSync(path.join(LAYOUT, name), 'utf8'))
      .join('\n'),
  )
  .digest('hex')
  .slice(0, 12);

const planFile = (root) => path.join(path.dirname(architectureFile(root)), 'architecture-plan.json');

function keptPlan(root) {
  try {
    const kept = JSON.parse(readFileSync(planFile(root), 'utf8'));
    return kept.drawer === DRAWER ? kept : null;
  } catch {
    return null;
  }
}

function keepPlan(root, kept) {
  mkdirSync(path.dirname(planFile(root)), { recursive: true });
  writeFileSync(planFile(root), `${JSON.stringify({ ...kept, drawer: DRAWER })}\n`);
}

export function planAt(root, { sha, head = null }) {
  const kept = keptPlan(root);
  return kept && (kept.sha === sha || (head !== null && kept.head === head)) ? kept.plan : null;
}

export async function buildCheckout(root, checkout) {
  const snapshot = await recordArchitecture({ root, exec: execFile, checkout });
  const { sha, head = null } = snapshot;
  const kept = planAt(root, snapshot);
  const plan = planFor(snapshot, kept);
  if (sha && plan !== kept) {
    keepPlan(root, { sha, head, plan });
  }
  return { ...snapshot, plan };
}

export async function countCheckout(root) {
  const checkout = await checkoutOf(root);
  if (!checkout) {
    throw new Error('git could not list the files of the checkout');
  }
  const counts = architectureCounts(await recordArchitecture({ root, exec: execFile, checkout }));
  return { checkout: { stamp: checkout.stamp, head: checkout.head }, counts };
}

export async function buildCommit(root, sha, texts = {}) {
  const snapshot = await architectureOf(root, { exec: execFile, sha, texts });
  return { ...snapshot, plan: planFor(snapshot) };
}
