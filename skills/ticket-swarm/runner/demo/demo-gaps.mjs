// What follows the proof of a demo: gap tickets, the loop cap and the Inbox items. The record of a parent is
// `.claude/swarm/proofs/p<parent>/gaps.json`, one entry for each milestone.
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { createRequest } from '../commands/ask.mjs';
import { answerFile } from '../pause/decisions.mjs';
import { readJson, writeAtomic } from '../files.mjs';
import { ghTracker } from '../optimizer/optimizer-apply.mjs';
import { proofDir } from './proof.mjs';

/** The `GAPS` proofs of a milestone that open tickets; the next one asks the owner. */
const LOOPS = 2;
/** A decision stays in the Inbox for a week. */
const DECISION_MIN = 7 * 24 * 60;
const LABEL = 'demo-gap';
const ACCEPT = 'Accept as is';
const MORE = 'One more loop';
const HOLD = 'Hold';
const AGAIN = 'Demonstrate now';

/**
 * @typedef {{ loops?: number[], asked?: number[], gaps?: number[], closed?: number[], redemo?: boolean,
 *   accepted?: string, pending?: { id: string | null, options: string[], proof: object } | null }} Milestone
 * @typedef {{ parent: number, milestones: Record<string, Milestone>,
 *   tickets?: Record<string, { phase?: string }> }} GapState
 */

const swarmDir = (root) => path.join(root, '.claude', 'swarm');
const stateFile = (root, parent) => path.join(swarmDir(root), 'proofs', `p${parent}`, 'gaps.json');

/** @returns {GapState} the record of a parent; empty when it has none */
export const readState = (root, parent) => readJson(stateFile(root, parent)) ?? { parent, milestones: {} };

const entry = (state, parent, milestone) => (state?.parent === parent ? state.milestones?.[milestone] : null) ?? {};

/** Change the entry of a milestone. It reads the file again, so a write of another step is not lost. */
function update(root, { parent, milestone }, change) {
  const state = readState(root, parent);
  state.milestones[milestone] = { ...state.milestones[milestone], ...change(state.milestones[milestone] ?? {}) };
  const file = stateFile(root, parent);
  mkdirSync(path.dirname(file), { recursive: true });
  writeAtomic(file, `${JSON.stringify(state, null, 2)}\n`);
}

/**
 * True when every gap ticket of the milestone is closed and the next demo has not started. A ticket is closed
 * when the entry lists it, or when `state.tickets` of a run has it finished.
 * @param {GapState} state
 */
export function gapsClosed(state, parent, milestone) {
  const { gaps = [], closed = [], redemo = false } = entry(state, parent, milestone);
  const done = (n) => closed.includes(n) || ['done', 'closed'].includes(state.tickets?.[n]?.phase);
  return !redemo && gaps.length > 0 && gaps.every((n) => done(n));
}

/**
 * The head the owner accepted with its gaps; null when none.
 * @param {GapState} state
 */
export const acceptedHead = (state, parent, milestone) => entry(state, parent, milestone).accepted ?? null;

/** The Human ticket of milestone `human-<n>`, else the parent. */
const blockedTicket = (parent, milestone) => Number(/^human-(?<n>\d+)$/u.exec(milestone)?.groups.n ?? parent);

const titleOf = (problem) => {
  const line = problem.trim().split(/\r?\n/u)[0];
  return line.length > 100 ? `${line.slice(0, 97)}...` : line;
};

function gapBody({ parent, gap, folder, marker }) {
  return [
    `## Parent\n\n#${parent}`,
    `## What to build\n\n${gap.problem.trim()}\n\nEvidence: ${gap.evidence.trim()}`,
    `## Acceptance criteria\n\n- [ ] ${gap.story.trim()}`,
    `## Proof\n\n\`${folder}\``,
    marker,
  ].join('\n\n');
}

/** One ticket for each gap, as a child of the parent that blocks the milestone. A second call repeats none. */
function openTickets(proof, { cfg, tracker, log }) {
  const { parent, milestone, attempt } = proof;
  const folder = path.relative(cfg.root, proofDir(cfg.root, parent, milestone, attempt)).replaceAll('\\', '/');
  const target = blockedTicket(parent, milestone);
  const children = proof.gaps.map((gap) => {
    const marker = `<!-- swarm-gap ${parent} ${milestone} ${attempt} ${encodeURIComponent(gap.id)} -->`;
    const n =
      tracker.findIssue(marker) ??
      tracker.createIssue({
        title: titleOf(gap.problem),
        body: gapBody({ parent, gap, folder, marker }),
        labels: [LABEL],
      });
    tracker.addSubIssue(parent, n);
    tracker.setPlanned(n, gap.planned);
    tracker.setStatus(n, 'Ready');
    tracker.addBlockedBy(target, n);
    return n;
  });
  update(cfg.root, proof, (was) => ({
    loops: [...new Set([...(was.loops ?? []), attempt])],
    gaps: children,
    closed: [],
    redemo: false,
  }));
  log(`p${parent} ${milestone}: gap tickets ${children.map((n) => `#${n}`).join(', ')} block #${target}`);
  return children;
}

const settings = (deps) => ({
  tracker: deps.tracker ?? ghTracker(deps.cfg),
  raise: deps.raise ?? ((request) => createRequest(swarmDir(deps.cfg.root), request)),
  log: deps.log ?? ((line) => console.log(line)),
  cfg: deps.cfg,
  startDemo: deps.startDemo,
});

/**
 * Do what the answer `label` of the open Inbox item of a milestone says. Nothing happens with no open item or a
 * label the item does not offer.
 * @returns {Promise<number[]>} the tickets it opened
 */
export async function applyAnswer(label, { parent, milestone }, deps) {
  const d = settings(deps);
  const at = { parent, milestone };
  const { pending } = entry(readState(d.cfg.root, parent), parent, milestone);
  if (!pending?.options.includes(label)) {
    return [];
  }
  const children = label === MORE ? openTickets(pending.proof, d) : [];
  update(d.cfg.root, at, () => ({ pending: null, ...(label === ACCEPT && { accepted: pending.proof.head }) }));
  d.log(`p${parent} ${milestone}: answer "${label}"`);
  if (label === AGAIN) {
    await d.startDemo(parent, milestone);
  }
  return children;
}

/** Apply the answer the owner gave in the Web UI to the open item of a milestone, if there is one. */
export async function settle(parent, milestone, deps) {
  const { root } = deps.cfg;
  const { pending } = entry(readState(root, parent), parent, milestone);
  const label = pending?.id ? readJson(answerFile(swarmDir(root), pending.id))?.label : null;
  return label ? applyAnswer(label, { parent, milestone }, deps) : [];
}

/**
 * Raise one Inbox item for a proof. `raise` returns the id of the request, or the label when it has the answer.
 * @returns {Promise<number[]>} the tickets the answer opened
 */
async function inboxItem(proof, { text, options }, d) {
  const { parent, milestone, attempt } = proof;
  const { asked = [] } = entry(readState(d.cfg.root, parent), parent, milestone);
  if (asked.includes(attempt)) {
    return [];
  }
  update(d.cfg.root, proof, () => ({ asked: [...asked, attempt], pending: { id: null, options, proof } }));
  const reply = await d.raise({
    source: 'ask',
    key: `p${parent}`,
    ticket: blockedTicket(parent, milestone),
    text,
    options,
    timeoutMin: DECISION_MIN,
  });
  if (options.includes(reply)) {
    return applyAnswer(reply, { parent, milestone }, d);
  }
  update(d.cfg.root, proof, (was) => ({ pending: was.pending && { ...was.pending, id: reply ?? null } }));
  return [];
}

/**
 * Act on the proof of a demo.
 * @returns {Promise<{ action: 'tickets' | 'ask' | 'blocked' | 'done', children?: number[] }>}
 */
export async function onProof(proof, deps) {
  const d = settings(deps);
  const { parent, milestone, attempt, verdict } = proof;
  const name = `The demo of #${parent} (${milestone}, attempt ${attempt})`;
  if (verdict === 'BLOCKED') {
    await inboxItem(proof, { text: `${name} is blocked: ${proof.reason}`, options: [AGAIN] }, d);
    return { action: 'blocked' };
  }
  if (verdict !== 'GAPS' || proof.gaps.length === 0) {
    update(d.cfg.root, proof, () => ({ pending: null, gaps: [], closed: [] }));
    return { action: 'done' };
  }
  const { loops = [] } = entry(readState(d.cfg.root, parent), parent, milestone);
  if (loops.filter((k) => k !== attempt).length < LOOPS) {
    return { action: 'tickets', children: openTickets(proof, d) };
  }
  const problems = proof.gaps.map((gap) => `- ${gap.problem}`).join('\n');
  const text = `${name} still has gaps after ${LOOPS} loops:\n${problems}`;
  const children = await inboxItem(proof, { text, options: [ACCEPT, MORE, HOLD] }, d);
  return { action: 'ask', ...(children.length > 0 && { children }) };
}

/**
 * Start the next demo of a milestone once all its gap tickets are closed. Only the first such call starts it.
 * @returns {Promise<boolean>} true when this call started the demo
 */
export async function nextDemo(parent, milestone, deps) {
  const d = settings(deps);
  const { root } = d.cfg;
  const at = { parent, milestone };
  const { gaps = [] } = entry(readState(root, parent), parent, milestone);
  const closed = gaps.filter((n) => d.tracker.getIssue(n).state === 'CLOSED');
  update(root, at, () => ({ closed }));
  if (!gapsClosed(readState(root, parent), parent, milestone)) {
    return false;
  }
  update(root, at, () => ({ redemo: true }));
  d.log(`p${parent} ${milestone}: gap tickets closed, next demo`);
  try {
    await d.startDemo(parent, milestone);
  } catch (error) {
    update(root, at, () => ({ redemo: false }));
    throw error;
  }
  return true;
}
