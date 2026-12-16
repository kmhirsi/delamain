import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { readLines } from '../files.mjs';

export const eventsFile = (dir, key) => path.join(dir, `${key}.optimizer.jsonl`);

export const readEvents = (dir, key) => readLines(eventsFile(dir, key));

export function writeEvent(dir, key, event) {
  mkdirSync(dir, { recursive: true });
  appendFileSync(eventsFile(dir, key), `${JSON.stringify({ t: new Date().toISOString(), ...event })}\n`);
}

export function openStarts(events) {
  const answered = new Set(events.filter((e) => e.event === 'answer').map((e) => e.id));
  return events.filter((e) => e.event === 'start' && !answered.has(e.id));
}

export const started = (T) => Boolean(T && ((T.phase && T.phase !== 'new') || T.rounds));

const changes = (r) => r.applied && (r.answer === 'split' || r.answer === 'replan') && !r.undone;

function undoable(row, rows, tickets) {
  if (!changes(row) || rows.slice(rows.indexOf(row) + 1).some((r) => r.ticket === row.ticket && changes(r))) {
    return false;
  }
  if (row.answer === 'split') {
    return row.children.every((n) => !started(tickets[n]));
  }
  return !['done', 'closed'].includes(tickets[row.ticket]?.phase);
}

export function optimizerRows(events, { key, tickets = {} }) {
  const undone = new Set(events.filter((e) => e.event === 'undo').map((e) => e.id));
  const rows = events
    .filter((e) => e.event === 'answer' && e.answer !== 'failed')
    .map((e) => {
      const start = events.find((s) => s.event === 'start' && s.id === e.id);
      return {
        type: 'optimizer',
        t: e.t ?? null,
        id: e.id,
        key,
        ticket: e.ticket,
        trigger: e.trigger ?? start?.trigger ?? null,
        reason: e.reason ?? start?.reason ?? null,
        answer: e.answer,
        reasons: e.reasons ?? '',
        children: e.children ?? [],
        model: e.model ?? null,
        costUsd: e.costUsd ?? 0,
        applied: e.applied !== false,
        undone: undone.has(e.id),
      };
    });
  return rows.map((row) => {
    const args = { ticket: row.ticket, id: row.id };
    return Object.assign({}, row, { undo: undoable(row, rows, tickets) ? { key, action: 'undo', args } : null });
  });
}
