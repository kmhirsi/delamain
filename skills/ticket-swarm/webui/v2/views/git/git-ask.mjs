import { answerOf, failureOf } from '../../shell/failure.mjs';

export async function ask(path, body = null) {
  try {
    const sent = body
      ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
      : { cache: 'no-store' };
    return await answerOf(await fetch(path, sent));
  } catch (error) {
    return { error: failureOf(error) };
  }
}

export const queryOf = (all) =>
  new URLSearchParams(Object.entries(all).filter(([, value]) => value !== null && value !== undefined)).toString();
