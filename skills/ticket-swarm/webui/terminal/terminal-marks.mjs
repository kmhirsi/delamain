export const MARK_OSC = 6973;

const KINDS = {
  A: 'prompt',
  B: 'input',
  C: 'run',
  D: 'done',
  P: 'folder',
  U: 'home',
  H: 'typed',
  K: 'completions',
};

const splitOnce = (text) => {
  const at = text.indexOf(';');
  return at === -1 ? [text, ''] : [text.slice(0, at), text.slice(at + 1)];
};

export function fromBase64(text) {
  try {
    return new TextDecoder().decode(Uint8Array.from(atob(text), (c) => c.codePointAt(0)));
  } catch {
    return '';
  }
}

export function readMark(data, secret) {
  const [found, rest] = splitOnce(data);
  if (!secret || found !== secret) {
    return null;
  }
  const [letter, value] = splitOnce(rest);
  return Object.hasOwn(KINDS, letter) ? { kind: KINDS[letter], value } : null;
}

export function readTyped(value) {
  const found = /^\s*(?<n>\d+)\*?\s+(?<text>.*)$/su.exec(value);
  return found ? { n: Number(found.groups.n), text: found.groups.text.trimEnd() } : null;
}
