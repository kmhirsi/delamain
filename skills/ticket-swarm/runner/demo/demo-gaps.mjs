import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { answerFile, createRequest } from '../pause/decisions.mjs';
import { readJson, writeAtomic } from '../files.mjs';
import { ghTracker } from '../optimizer/optimizer-apply.mjs';
import { proofDir } from './proof.mjs';

const LOOPS = 2;
const DECISION_MIN = 7 * 24 * 60;
export const LABEL = 'demo-gap';
export const ACCEPT = 'Accept as is';
const MORE = 'One more loop';
export const HOLD = 'Hold';
const AGAIN = 'Demonstrate now';

const swarmDir = (root) => path.join(root, '.claude', 'swarm');
const stateFile = (root, parent) => path.join(swarmDir(root), 'proofs', `p${parent}`, 'gaps.json');

export const readState = (root, parent) => readJson(stateFile(root, parent)) ?? { parent, milestones: {} };

const entry = (state, parent, milestone) => (state?.parent === parent ? state.milestones?.[milestone] : null) ?? {};

export function updateState(root, { parent, milestone }, change) {
  const state = readState(root, parent);
  state.milestones[milestone] = { ...state.milestones[milestone], ...change(state.milestones[milestone] ?? {}) };
  const file = stateFile(root, parent);
  mkdirSync(path.dirname(file), { recursive: true });
  writeAtomic(file, `${JSON.stringify(state, null, 2)}\n`);
}

export function gapsClosed(state, parent, milestone) {
  const { gaps = [], closed = [], redemo = false } = entry(state, parent, milestone);
  const done = (n) => closed.includes(n) || ['done', 'closed'].includes(state.tickets?.[n]?.phase);
  return !redemo && gaps.length > 0 && gaps.every((n) => done(n));
}

export const acceptedHead = (state, parent, milestone) => entry(state, parent, milestone).accepted ?? null;

export const loopsLeft = (state, { parent, milestone, attempt }) =>
  (entry(state, parent, milestone).loops ?? []).filter((k) => k !== attempt).length < LOOPS;

const blockedTicket = (parent, milestone) => Number(/^human-(?<n>\d+)$/u.exec(milestone)?.groups.n ?? parent);

export const titleOf = (problem) => {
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
  updateState(cfg.root, proof, (was) => ({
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

export async function applyAnswer(label, { parent, milestone }, deps) {
  const d = settings(deps);
  const at = { parent, milestone };
  const { pending } = entry(readState(d.cfg.root, parent), parent, milestone);
  if (!pending?.options.includes(label)) {
    return [];
  }
  const children = label === MORE ? openTickets(pending.proof, d) : [];
  updateState(d.cfg.root, at, () => ({ pending: null, ...(label === ACCEPT && { accepted: pending.proof.head }) }));
  d.log(`p${parent} ${milestone}: answer "${label}"`);
  if (label === AGAIN) {
    await d.startDemo(parent, milestone);
  }
  return children;
}

export async function settle(parent, milestone, deps) {
  const { root } = deps.cfg;
  const { pending } = entry(readState(root, parent), parent, milestone);
  const label = pending?.id ? readJson(answerFile(swarmDir(root), pending.id))?.label : null;
  return label ? applyAnswer(label, { parent, milestone }, deps) : [];
}

async function inboxItem(proof, { text, options }, d) {
  const { parent, milestone, attempt } = proof;
  const { asked = [] } = entry(readState(d.cfg.root, parent), parent, milestone);
  if (asked.includes(attempt)) {
    return [];
  }
  updateState(d.cfg.root, proof, () => ({ asked: [...asked, attempt], pending: { id: null, options, proof } }));
  const reply = await d.raise({
    source: 'ask',
    key: `p${parent}`,
    ticket: blockedTicket(parent, milestone),
    text,
    options,
    timeoutMin: DECISION_MIN,
    ...(milestone === 'pr' && { landing: options.filter((label) => label !== HOLD) }),
  });
  if (options.includes(reply)) {
    return applyAnswer(reply, { parent, milestone }, d);
  }
  updateState(d.cfg.root, proof, (was) => ({ pending: was.pending && { ...was.pending, id: reply ?? null } }));
  return [];
}

export async function onProof(proof, deps) {
  const d = settings(deps);
  const { parent, milestone, attempt, verdict } = proof;
  const name = `The demo of #${parent} (${milestone}, attempt ${attempt})`;
  if (verdict === 'BLOCKED') {
    await inboxItem(proof, { text: `${name} is blocked: ${proof.reason}`, options: [AGAIN] }, d);
    return { action: 'blocked' };
  }
  if (verdict !== 'GAPS' || proof.gaps.length === 0) {
    updateState(d.cfg.root, proof, () => ({ pending: null, gaps: [], closed: [] }));
    return { action: 'done' };
  }
  if (loopsLeft(readState(d.cfg.root, parent), proof)) {
    return { action: 'tickets', children: openTickets(proof, d) };
  }
  const problems = proof.gaps.map((gap) => `- ${gap.problem}`).join('\n');
  const text = `${name} still has gaps after ${LOOPS} loops:\n${problems}`;
  const children = await inboxItem(proof, { text, options: [ACCEPT, MORE, HOLD] }, d);
  return { action: 'ask', ...(children.length > 0 && { children }) };
}

export async function nextDemo(parent, milestone, deps) {
  const d = settings(deps);
  const { root } = d.cfg;
  const at = { parent, milestone };
  const { gaps = [] } = entry(readState(root, parent), parent, milestone);
  const closed = gaps.filter((n) => d.tracker.getIssue(n).state === 'CLOSED');
  updateState(root, at, () => ({ closed }));
  if (!gapsClosed(readState(root, parent), parent, milestone)) {
    return false;
  }
  updateState(root, at, () => ({ redemo: true }));
  d.log(`p${parent} ${milestone}: gap tickets closed, next demo`);
  try {
    await d.startDemo(parent, milestone);
  } catch (error) {
    updateState(root, at, () => ({ redemo: false }));
    throw error;
  }
  return true;
}
