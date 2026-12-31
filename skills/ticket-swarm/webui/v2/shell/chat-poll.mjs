import { answerOf, failureOf } from './failure.mjs';

const RETRY_MS = 4000;

export async function petPost(path, body) {
  try {
    const response = await fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return await answerOf(response);
  } catch (error) {
    return { error: failureOf(error) };
  }
}

export function followChat({ onThread, onGone, onFail = () => {} }) {
  let token = 0;
  let abort = null;

  async function once(mine, query, since) {
    abort = new AbortController();
    let next = since;
    let delay = 0;
    let news = null;
    try {
      const response = await fetch(`/pet/thread?${query}&since=${since}`, { signal: abort.signal });
      if (mine !== token) {
        return;
      }
      if (response.status === 404) {
        onGone();
        return;
      }
      const answer = await answerOf(response);
      if (answer.error) {
        throw new Error(answer.error);
      }
      next = answer.seq;
      news = answer.same ? null : answer;
    } catch (error) {
      delay = RETRY_MS;
      if (mine === token) {
        onFail(failureOf(error));
      }
    }
    setTimeout(() => {
      if (mine === token) {
        void once(mine, query, next);
      }
    }, delay);
    if (news && mine === token) {
      onThread(news);
    }
  }

  const stop = () => {
    token += 1;
    abort?.abort();
    abort = null;
  };

  return {
    stop,
    start(params) {
      stop();
      void once(token, new URLSearchParams(params).toString(), -1);
    },
  };
}
