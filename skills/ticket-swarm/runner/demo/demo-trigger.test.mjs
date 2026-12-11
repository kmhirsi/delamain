// Tests for when the runner starts a demo at a ready Human ticket (#274): once per head, never with an open
// blocker, never for a Human ticket with no built sibling to show, and never with `swarm.demonstrator` off.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demoDue } from '../loop/loop.mjs';

const HEAD = 'a'.repeat(40);
const NEXT_HEAD = 'b'.repeat(40);

/** A run state as the loop keeps it: a fresh run of parent 267 with no tickets yet. */
const freshState = () => ({ key: 'p267', base: 'c'.repeat(40), tickets: {} });

/** The children of parent 267: the Human ticket 300 and the built ticket 299 that blocks it. */
const SIBLINGS = new Set([299, 300]);

/** An open Human child of the parent, blocked only by its closed sibling 299. */
const humanTicket = (over = {}) => ({
  n: 300,
  state: 'OPEN',
  blockers: [{ number: 299, state: 'CLOSED' }],
  openBlockers: [],
  item: { planned: 'Human' },
  ...over,
});

/**
 * One loop tick: ask `demoDue`, and when it says due, record the head the way the loop does
 * (`state.demos[n] = head`) before the next tick.
 */
const tick = (state, issue, head, on = true) => {
  const due = demoDue(state, issue, { on, head, siblings: SIBLINGS });
  if (due) {
    state.demos = { ...state.demos, [issue.n]: head };
  }
  return due;
};

void test('a ready Human ticket starts one demo at its head', () => {
  assert.equal(tick(freshState(), humanTicket(), HEAD), true);
});

void test('a later loop tick at the same head starts no demo', () => {
  const state = freshState();
  const issue = humanTicket();
  assert.equal(tick(state, issue, HEAD), true);
  assert.equal(tick(state, issue, HEAD), false);
  assert.equal(tick(state, issue, HEAD), false);
});

void test('a new head starts a demo again', () => {
  const state = freshState();
  const issue = humanTicket();
  assert.equal(tick(state, issue, HEAD), true);
  assert.equal(tick(state, issue, NEXT_HEAD), true);
});

void test('a Human ticket with an open blocker starts no demo', () => {
  const issue = humanTicket({ openBlockers: [267] });
  assert.equal(demoDue(freshState(), issue, { on: true, head: HEAD, siblings: SIBLINGS }), false);
});

void test('a Human ticket that is not open starts no demo', () => {
  const issue = humanTicket({ state: 'CLOSED' });
  assert.equal(demoDue(freshState(), issue, { on: true, head: HEAD, siblings: SIBLINGS }), false);
});

void test('a ticket planned for a model other than Human starts no demo', () => {
  const issue = humanTicket({ item: { planned: 'Sonnet' } });
  assert.equal(demoDue(freshState(), issue, { on: true, head: HEAD, siblings: SIBLINGS }), false);
});

void test('with swarm.demonstrator off nothing starts, at any head', () => {
  const state = freshState();
  assert.equal(demoDue(state, humanTicket(), { on: false, head: HEAD, siblings: SIBLINGS }), false);
  assert.equal(demoDue(state, humanTicket(), { on: false, head: NEXT_HEAD, siblings: SIBLINGS }), false);
});

void test('a Human ticket with no blocker at all (an owner action) starts no demo', () => {
  const issue = humanTicket({ blockers: [] });
  assert.equal(demoDue(freshState(), issue, { on: true, head: HEAD, siblings: SIBLINGS }), false);
});

void test('a Human ticket blocked only by a ticket of another parent (a gate) starts no demo', () => {
  const issue = humanTicket({ blockers: [{ number: 311, state: 'CLOSED' }] });
  assert.equal(demoDue(freshState(), issue, { on: true, head: HEAD, siblings: SIBLINGS }), false);
});
