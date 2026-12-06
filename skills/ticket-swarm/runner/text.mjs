// Text helpers.

/** Cut `s` to at most `max` chars at a word end: a cut word fails the spell gate on the log. */
export function clip(s, max) {
  if (s.length <= max) {
    return s;
  }
  const cut = s.slice(0, max + 1).replace(/\s+\S*$/u, '');
  return `${cut || s.slice(0, max)} ...`;
}

/**
 * `body` with its `Unit:` line set to `unit`; null removes each `Unit:` line. A body with none gets one at its end.
 * @param {string} body
 * @param {string | null} unit
 * @returns {string}
 */
export function setUnitLine(body, unit) {
  if (unit === null) {
    return body.replaceAll(/^unit:[ \t]*\S[^\r\n]*(?:\r?\n|$)/gimu, '');
  }
  const line = /^unit:[ \t]*\S[^\r\n]*/imu;
  if (line.test(body)) {
    return body.replace(line, () => `Unit: ${unit}`);
  }
  const eol = body.includes('\r\n') ? '\r\n' : '\n';
  const text = body.trimEnd();
  return `${text}${text ? eol + eol : ''}Unit: ${unit}${eol}`;
}
