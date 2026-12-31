export function lineAt(buffer, { line, x }) {
  const cursorY = buffer.baseY + buffer.cursorY;
  if (line < 0 || line > cursorY) {
    return null;
  }
  let before = '';
  let after = '';
  let last = cursorY;
  while (buffer.getLine(last + 1)?.isWrapped) {
    last += 1;
  }
  for (let y = line; y <= last; y += 1) {
    const row = buffer.getLine(y);
    if (!row || (y > line && !row.isWrapped)) {
      return null;
    }
    const start = y === line ? x : 0;
    if (y < cursorY) {
      before += row.translateToString(false, start);
    } else if (y === cursorY) {
      before += row.translateToString(false, start, buffer.cursorX);
      after += row.translateToString(false, buffer.cursorX);
    } else {
      after += row.translateToString(false);
    }
  }
  return { before, after: after.trimEnd() };
}

export function suggestionFor(text, items, cwd) {
  if (text.trim() === '') {
    return '';
  }
  const fitting = items.filter((one) => one.text.length > text.length && one.text.startsWith(text));
  const best = fitting.find((one) => one.cwd === cwd && one.code === 0) ?? fitting.find(({ code }) => !code);
  return (best ?? fitting[0])?.text.slice(text.length) ?? '';
}

export const nextWord = (rest) => /^\s*(?:[\\/]?[^\s\\/]+[\\/]?|[\\/]+)/u.exec(rest)?.[0] ?? rest;

export function keysFor(word, text) {
  return text.startsWith(word) ? text.slice(word.length) : `${'\u007F'.repeat([...word].length)}${text}`;
}

const scoreOf = (text, words) => {
  const low = text.toLowerCase();
  let score = 0;
  for (const word of words) {
    const at = low.indexOf(word);
    if (at === -1) {
      return null;
    }
    score += at === 0 ? 0 : 1 + at / 100;
  }
  return score;
};

export function searchHistory(items, query, most = 60) {
  const words = query.toLowerCase().split(/\s+/u).filter(Boolean);
  return items
    .map((one, at) => ({ one, at, score: scoreOf(one.text, words) }))
    .filter(({ score }) => score !== null)
    .toSorted((a, b) => Math.trunc(a.score) - Math.trunc(b.score) || a.at - b.at)
    .slice(0, most)
    .map(({ one }) => one);
}

export function tookWords(ms) {
  if (ms === null || ms === undefined) {
    return '';
  }
  if (ms < 1000) {
    return `${Math.max(1, Math.round(ms))} ms`;
  }
  if (ms < 60_000) {
    return `${(ms / 1000).toFixed(1)} s`;
  }
  return `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`;
}

export function agoWords(at, now = Date.now()) {
  if (!at) {
    return '';
  }
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) {
    return 'just now';
  }
  if (minutes < 60) {
    return `${minutes} min ago`;
  }
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours} h ago` : `${Math.floor(hours / 24)} d ago`;
}
