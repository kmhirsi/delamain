// The models that the Web UI server sends on its event stream, as the tests of the real server read them.
import assert from 'node:assert/strict';

/**
 * The first model of the event stream at `events` that passes `ok`, within `ms`. When none does, the test fails
 * with the text `seen` gives for the last model read.
 */
export async function modelWhere(events, ok, ms, seen) {
  const response = await fetch(events, { signal: AbortSignal.timeout(ms) });
  const decoder = new TextDecoder();
  let buffer = '';
  let last = null;
  try {
    for await (const chunk of response.body) {
      buffer += decoder.decode(chunk, { stream: true });
      const blocks = buffer.split('\n\n');
      buffer = blocks.pop();
      for (const block of blocks.filter((b) => b.startsWith('data: '))) {
        last = JSON.parse(block.slice('data: '.length));
        if (ok(last)) {
          return last;
        }
      }
    }
  } catch (error) {
    assert.fail(`no matching model (${error.name}): ${seen(last)}`);
  }
  return assert.fail('the event stream ended');
}
