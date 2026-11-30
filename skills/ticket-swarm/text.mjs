// Text helpers.

/** Cut `s` to at most `max` chars at a word end: a cut word fails the spell gate on the log. */
export function clip(s, max) {
  if (s.length <= max) {
    return s;
  }
  const cut = s.slice(0, max + 1).replace(/\s+\S*$/u, '');
  return `${cut || s.slice(0, max)} ...`;
}
