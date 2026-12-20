import { gateOf } from './plan-rail.mjs';

export const GROUPS = [
  { id: 'drafting', name: 'Drafting', quarters: 1 },
  { id: 'waiting', name: 'Waiting for your go', quarters: 2 },
  { id: 'board', name: 'On the board', quarters: 3 },
  { id: 'shipped', name: 'Shipped', quarters: 4 },
];

export const shippedParents = (model) =>
  (Array.isArray(model?.shipped) ? model.shipped : []).map((feature) => Number(feature?.n)).filter(Boolean);

export function groupOf(session, shipped) {
  if (!session.published) {
    return gateOf(session).ready ? 'waiting' : 'drafting';
  }
  return shipped.has(Number(session.published.parent)) ? 'shipped' : 'board';
}

export function planGroups(sessions, model) {
  const shipped = new Set(shippedParents(model));
  const byGroup = Object.groupBy(sessions, (session) => groupOf(session, shipped));
  return GROUPS.filter((group) => byGroup[group.id]).map((group) =>
    Object.assign({ sessions: byGroup[group.id] }, group),
  );
}
