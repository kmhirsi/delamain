const SILENT = 'The Web UI server did not answer. Check that it still runs, then try again.';

const GARBLED = 'The server sent an answer this page cannot read. Reload the page, then try again.';

const REFUSED = 'The server could not do this. Try again; if it fails again, its output says why.';

function isSilent(error) {
  return error instanceof TypeError && /fetch|network|load failed/iu.test(error.message);
}

function isOurs(error) {
  return error instanceof Error && error.constructor === Error && !/^HTTP \d|answered \d{3}/u.test(error.message);
}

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

export function refusalWords(reason) {
  const text = typeof reason === 'string' ? reason.trim() : '';
  return text || REFUSED;
}

export async function answerOf(response) {
  const answer = await response.json().catch(() => ({}));
  return response.ok ? answer : { error: refusalWords(answer?.error) };
}
