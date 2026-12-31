import { chatOptions, setChatOptions } from './chat-feed.mjs';
import { kTokens } from './chat-model.mjs';
import { petPost } from './chat-poll.mjs';

const FULL = 'auto';
const SIZES = [100_000, 150_000, 200_000];

export const sizeName = (size) => (size === FULL ? 'Auto' : kTokens(size));

export const sizesWith = (now) =>
  [...[...new Set([...SIZES, ...(now === FULL ? [] : [now])])].toSorted((a, b) => a - b), FULL].map((id) => ({
    id,
    name: sizeName(id),
    note:
      id === FULL ? 'As your Claude settings say, or when the context is almost full.' : `At ${kTokens(id)} tokens.`,
  }));

export function sizeWords(own, all) {
  const costs = 'A smaller chat costs less with each message, and forgets details sooner.';
  return own === all ? `${costs} Every chat uses this size.` : `${costs} Other chats: ${sizeName(all).toLowerCase()}.`;
}

export async function saveSize(window) {
  const answer = await petPost('/pet/size', { window });
  const options = chatOptions();
  if (!answer.error && options) {
    setChatOptions(Object.assign(options, { size: answer.size }));
  }
  return answer;
}
