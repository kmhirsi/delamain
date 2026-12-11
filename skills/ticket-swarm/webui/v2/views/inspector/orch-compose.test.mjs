// The pure parts of the Orchestrator tab: its status, what the composer allows, the limits of a message, the echo of
// a sent message in the feed, and the fields of the feed that the conversation needs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { partialOf } from '../../../orchestrators/webui-orch-feed.mjs';
import {
  composerOf,
  countBefore,
  IMAGE_BYTES_MAX,
  IMAGE_ONLY_TEXT,
  refuseImage,
  shownText,
  statusOf,
  stillPending,
} from './orch-compose.mjs';
import { feedModel } from './orch-feed.mjs';

const stream = (...events) => events.map((e) => JSON.stringify(e)).join('\n');
const delta = (text) => ({
  type: 'stream_event',
  event: { type: 'content_block_delta', delta: { type: 'text_delta', text } },
});

void test('the status of an orchestrator follows live, busy and its state', () => {
  assert.equal(statusOf({ live: true, busy: true }).id, 'working');
  assert.equal(statusOf({ live: true, busy: false }).id, 'waiting');
  assert.equal(statusOf({ live: false, state: 'dead' }).id, 'dead');
  assert.equal(statusOf({ live: false, state: 'stopped' }).id, 'stopped');
  assert.equal(statusOf({ live: false, state: 'ended' }).id, 'ended');
  // A process that ended after a turn waits: the next message resumes it.
  assert.equal(statusOf({ live: false, state: 'idle' }).id, 'waiting');
  assert.equal(statusOf({ started: false }).id, 'none');
});

void test('the composer is open while the turn runs and says that the orchestrator takes the message into account', () => {
  const working = composerOf(statusOf({ live: true, busy: true }));
  assert.equal(working.enabled, true);
  assert.match(working.placeholder, /takes this into account/u);
  const queued = composerOf(statusOf({ live: true, busy: true }), { liveInput: false });
  assert.match(queued.placeholder, /queued until the turn ends/u);
});

void test('the composer restarts a dead or stopped orchestrator, and is closed for an ended or shipped one', () => {
  for (const state of ['dead', 'stopped']) {
    const restart = composerOf(statusOf({ state }));
    assert.equal(restart.enabled, true);
    assert.equal(restart.restart, true);
    assert.match(restart.hint, /brings it back/u);
  }
  assert.equal(composerOf(statusOf({ state: 'ended' })).enabled, false);
  assert.equal(composerOf(statusOf({ live: true }), { shipped: true }).enabled, false);
  assert.equal(composerOf(statusOf({ started: false })).enabled, false);
  assert.equal(composerOf(statusOf({ live: true }), { chats: false }).enabled, false);
});

void test('an image is refused over five, over 5 MB, and for a type the server does not take', () => {
  const png = { type: 'image/png', size: 10 };
  assert.equal(refuseImage(png, 0), null);
  assert.equal(refuseImage(png, 4), null);
  assert.match(refuseImage(png, 5), /At most 5 images/u);
  assert.match(refuseImage({ type: 'image/svg+xml', size: 10 }, 0), /PNG, JPEG, GIF and WebP/u);
  assert.match(refuseImage({ type: 'image/png', size: IMAGE_BYTES_MAX + 1 }, 0), /5 MB/u);
  assert.equal(refuseImage({ type: 'image/png', size: IMAGE_BYTES_MAX }, 0), null);
});

void test('a message of images with no words is shown as the text that the server gives it', () => {
  assert.equal(shownText('  hello  '), 'hello');
  assert.equal(shownText('', true), IMAGE_ONLY_TEXT);
  assert.equal(shownText('x'.repeat(5000)).length, 4001, 'cut like the feed cuts it');
});

/** A feed with the owner messages `texts`. */
const feedOf = (...texts) =>
  feedModel([
    { sessionId: 's', messages: texts.map((text) => ({ kind: 'user', text, t: '2026-11-01T10:00:00.000Z' })) },
  ]);

void test('a pending message is echoed when the feed holds one more of its text', () => {
  const feed = feedOf('go');
  const entry = { shown: 'go', status: 'sending', before: countBefore(feed, [], 'go') };
  assert.equal(entry.before, 1);
  assert.deepEqual(stillPending([entry], feed), [entry], 'the feed has only the older message');
  assert.deepEqual(stillPending([entry], feedOf('go', 'go')), []);
});

void test('two pending messages of one text are echoed one after the other', () => {
  const feed = feedOf();
  const first = { shown: 'again', status: 'sending', before: countBefore(feed, [], 'again') };
  const second = { shown: 'again', status: 'sending', before: countBefore(feed, [first], 'again') };
  assert.deepEqual(stillPending([first, second], feedOf('again')), [second]);
  assert.deepEqual(stillPending([first, second], feedOf('again', 'again')), []);
});

void test('a failed message stays until the owner retries or edits it', () => {
  const failed = { shown: 'x', status: 'failed', before: 0 };
  assert.deepEqual(stillPending([failed], feedOf('x', 'x')), [failed]);
  assert.equal(countBefore(feedOf(), [failed], 'x'), 0, 'a failed message does not count before a new one');
});

void test('the partial text is the deltas since the last whole line', () => {
  assert.equal(partialOf(''), '');
  assert.equal(partialOf(stream(delta('Hel'), delta('lo'))), 'Hello');
  const whole = { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Hello' }] } };
  assert.equal(partialOf(stream(delta('Hel'), delta('lo'), whole)), '', 'the whole message takes its place');
  assert.equal(partialOf(stream(delta('old'), whole, delta('new'))), 'new');
  assert.equal(partialOf(stream(delta('old'), { type: 'result', subtype: 'success' })), '');
  const start = { type: 'stream_event', event: { type: 'message_start' } };
  assert.equal(partialOf(stream(delta('old'), start, delta('fresh'))), 'fresh');
  assert.equal(partialOf(`${stream(delta('ok'))}\n{"type":"stream_ev`), 'ok', 'a cut-off last line is skipped');
  const sub = { ...delta('sub'), parent_tool_use_id: 'toolu_1' };
  assert.equal(partialOf(stream(delta('a'), sub)), 'a', 'a subagent does not stream into the feed');
});

void test('the partial text is cut to its end', () => {
  const text = partialOf(stream(delta('x'.repeat(9000))));
  assert.equal(text.length, 4001);
  assert.ok(text.startsWith('…'));
});

void test('the feed carries the partial text of the latest session, and the input of an action to open', () => {
  const tool = {
    kind: 'tool',
    t: null,
    text: 'gh issue edit 7',
    tool: { name: 'Bash', input: { command: 'gh issue edit 7 --add-label held' } },
  };
  const records = [
    { sessionId: 'a', startedAt: '2026-11-01T10:00:00.000Z', messages: [tool] },
    { sessionId: 'b', startedAt: '2026-11-02T10:00:00.000Z', messages: [], partial: 'Working on it' },
  ];
  const feed = feedModel(records, { parent: 1 });
  assert.equal(feed.sessions[1].partial, 'Working on it');
  assert.equal(feed.sessions[0].partial, '');
  const [row] = feed.sessions[0].rows;
  assert.equal(row.type, 'action');
  assert.match(row.input, /gh issue edit 7 --add-label held/u);
  // With the chats off no text leaves: no partial and no input.
  const bare = feedModel(records, { chats: false, parent: 1 });
  assert.equal(bare.sessions[1].partial, '');
  assert.equal(bare.sessions[0].rows[0].input, null);
});
