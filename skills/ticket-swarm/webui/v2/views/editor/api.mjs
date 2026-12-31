import { failureOf, refusalWords } from '../../shell/failure.mjs';

export class CallError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'CallError';
    this.status = status;
    this.words = message;
  }
}

export async function call(name, body = {}, { signal } = {}) {
  let response;
  try {
    response = await fetch(`/editor/${name}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
  } catch (error) {
    throw new CallError(0, failureOf(error));
  }
  const answer = await response.json().catch(() => ({ error: 'The app gave no answer.' }));
  if (!response.ok) {
    throw new CallError(response.status, refusalWords(answer.error));
  }
  return answer;
}

export const wordsOf = (error) => (error instanceof CallError ? error.words : failureOf(error));
