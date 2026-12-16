// The words of a failed request (SPEC 5.15): the page never shows a raw exception, a status code or an HTTP line.
// The raw cause goes to the console as a warning, for whoever debugs it.

/** Words for a server that did not answer at all. */
const SILENT = 'The Web UI server did not answer. Check that it still runs, then try again.';

/** Words for an answer the page cannot read. */
const GARBLED = 'The server sent an answer this page cannot read. Reload the page, then try again.';

/** Words for a refusal that came with no reason. */
const REFUSED = 'The server could not do this. Try again; if it fails again, its output says why.';

/** Whether `error` is the failure of `fetch` itself: no server, no network. */
function isSilent(error) {
  return error instanceof TypeError && /fetch|network|load failed/iu.test(error.message);
}

/** Whether `error` carries an English sentence of ours, not an engine's or a runtime's wording. */
function isOurs(error) {
  return error instanceof Error && error.constructor === Error && !/^HTTP \d|answered \d{3}/u.test(error.message);
}

/**
 * The words to show for `error`, caught around a request or a parse. A server that did not answer, an answer that
 * is not JSON and any runtime exception become plain words; an `Error` thrown with our own sentence keeps it.
 */
export function failureOf(error) {
  console.warn('Web UI request failed:', error);
  if (isSilent(error)) {
    return SILENT;
  }
  if (error instanceof SyntaxError) {
    return GARBLED;
  }
  if (isOurs(error) && error.message.trim()) {
    return error.message;
  }
  return REFUSED;
}

/** The words of a refused answer: the server's own reason when it gave one, never its status code. */
export function refusalWords(reason) {
  const text = typeof reason === 'string' ? reason.trim() : '';
  return text || REFUSED;
}

/** The body of a JSON answer, or `{ error }` in words when the server refused it. */
export async function answerOf(response) {
  const answer = await response.json().catch(() => ({}));
  return response.ok ? answer : { error: refusalWords(answer?.error) };
}
