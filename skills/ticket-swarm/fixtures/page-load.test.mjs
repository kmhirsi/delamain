import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { loadPage } from './page-load.mjs';

const request = (name) => ({ url: () => `http://127.0.0.1/${name}` });

function slowPage({ ms, fails = false }) {
  const page = new EventEmitter();
  const [quick, stuck] = [request('quick.mjs'), request('stuck.mjs')];
  page.goto = async () => {
    page.emit('request', quick);
    page.emit('request', stuck);
    page.emit('requestfinished', quick);
    await sleep(ms);
    if (fails) {
      throw new Error('Timeout');
    }
    page.emit('requestfinished', stuck);
  };
  return page;
}

const noted = () => {
  const notes = [];
  return { notes, diagnostic: (words) => notes.push(words) };
};

test('a page that loads in time says nothing', async () => {
  const t = noted();
  const page = slowPage({ ms: 1 });
  await loadPage(t, page, 'http://127.0.0.1/', { slowMs: 5000 });
  assert.deepEqual(t.notes, []);
  assert.equal(page.listenerCount('request'), 0);
});

test('a slow page names the requests that have no answer, and then loads', async () => {
  const t = noted();
  await loadPage(t, slowPage({ ms: 300 }), 'http://127.0.0.1/', { slowMs: 50 });
  assert.equal(t.notes.length, 2);
  assert.match(t.notes[0], /still loads.*blocked for up to \d+ ms; 1 requests with no answer: \/stuck\.mjs/u);
  assert.match(t.notes[1], /loaded after.*0 requests/u);
});

test('a page that never loads still fails', async () => {
  const t = noted();
  await assert.rejects(loadPage(t, slowPage({ ms: 100, fails: true }), 'http://127.0.0.1/', { slowMs: 20 }), /Timeout/u);
  assert.match(t.notes[0], /stuck\.mjs/u);
});
