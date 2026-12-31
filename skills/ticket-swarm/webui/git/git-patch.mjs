import { createHash } from 'node:crypto';

const START = /^@@ -(?<o>\d+)(?:,\d+)? \+(?<n>\d+)(?:,\d+)? @@/u;
const ESCAPES = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, '\\': 92 };

function unquoted(text) {
  if (!text.startsWith('"')) {
    return text.replace(/\t$/u, '');
  }
  const bytes = [];
  const inside = text.slice(1, text.lastIndexOf('"'));
  for (const [whole, octal, sign] of inside.matchAll(/\\(?:(?<octal>[0-7]{3})|(?<sign>.))|[^\\]/gu)) {
    if (octal) {
      bytes.push(Number.parseInt(octal, 8));
    } else if (sign) {
      bytes.push(ESCAPES[sign] ?? sign.codePointAt(0));
    } else {
      bytes.push(...Buffer.from(whole));
    }
  }
  return Buffer.from(bytes).toString('utf8');
}

const nameIn = (head, mark) => {
  const found = head.find((one) => one.startsWith(`${mark} `))?.slice(mark.length + 1);
  const name = found ? unquoted(found) : null;
  return name === null || name === '/dev/null' ? null : name.replace(/^[ab]\//u, '');
};

const idOf = (path, lines, seen) => {
  const base = createHash('sha1')
    .update(`${path}\n${lines.join('\n')}`)
    .digest('hex')
    .slice(0, 12);
  const count = seen.get(base) ?? 0;
  seen.set(base, count + 1);
  return count ? `${base}-${count}` : base;
};

export function parsePatch(text) {
  const files = [];
  let file = null;
  let hunk = null;
  for (const one of text.split('\n')) {
    if (one.startsWith('diff --git ')) {
      file = { head: [one], hunks: [] };
      hunk = null;
      files.push(file);
    } else if (file && one.startsWith('@@ ')) {
      const at = START.exec(one)?.groups;
      hunk = { o: Number(at?.o ?? 0), n: Number(at?.n ?? 0), lines: [] };
      file.hunks.push(hunk);
    } else if (hunk && /^[ +\-\\]/u.test(one)) {
      hunk.lines.push(one);
    } else if (file && !hunk && one) {
      file.head.push(one);
    }
  }
  return files.map(({ head, hunks }) => {
    const seen = new Map();
    const to = nameIn(head, '+++') ?? nameIn(head, 'rename to');
    const path = to ?? nameIn(head, '---');
    return {
      path,
      head,
      whole: head.some((x) => /^(?:new file|deleted file|rename|copy|old mode|Binary|GIT binary)/u.test(x)),
      hunks: hunks.map((x) => ({ ...x, id: idOf(path, x.lines, seen) })),
    };
  });
}

const sizes = (lines) => ({
  o: lines.filter((x) => x[0] === ' ' || x[0] === '-').length,
  n: lines.filter((x) => x[0] === ' ' || x[0] === '+').length,
});

export function patchOf(file, hunks) {
  const body = hunks.flatMap((x) => {
    const { o, n } = sizes(x.lines);
    return [`@@ -${x.o},${o} +${x.n},${n} @@`, ...x.lines];
  });
  return `${[...file.head, ...body].join('\n')}\n`;
}

export const countOf = (hunks) => {
  let add = 0;
  let del = 0;
  for (const one of hunks.flatMap((x) => x.lines)) {
    add += one[0] === '+' ? 1 : 0;
    del += one[0] === '-' ? 1 : 0;
  }
  return { add, del };
};

export function freshHunk(path, text) {
  const lines = text.split('\n');
  const ended = lines.at(-1) === '';
  const kept = (ended ? lines.slice(0, -1) : lines).map((one) => `+${one}`);
  const all = ended || kept.length === 0 ? kept : [...kept, String.raw`\ No newline at end of file`];
  return { o: 0, n: 1, lines: all, id: idOf(path, all, new Map()) };
}
