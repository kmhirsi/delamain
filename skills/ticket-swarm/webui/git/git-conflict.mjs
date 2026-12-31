import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { limited } from './git-run.mjs';

const TEXT_MAX = 512 * 1024;
const WHOLE = {
  DD: 'both removed it',
  AU: 'only yours adds it',
  UA: 'only theirs adds it',
  DU: 'you deleted it, they changed it',
  UD: 'you changed it, they deleted it',
};

export const hashOf = (text) => createHash('sha1').update(text).digest('hex').slice(0, 16);

export function partsOf(text) {
  const parts = [];
  let same = [];
  let block = null;
  let side = null;
  const flush = () => {
    if (same.length > 0) {
      parts.push({ same });
      same = [];
    }
  };
  for (const one of text.split('\n')) {
    const bare = one.replace(/\r$/u, '');
    if (!block && /^<{7}(?: |$)/u.test(bare)) {
      flush();
      block = { mine: [], theirs: [], raw: [one] };
      side = 'mine';
    } else if (block && /^\|{7}(?: |$)/u.test(bare)) {
      side = 'base';
      block.raw.push(one);
    } else if (block && bare === '=======' && side !== 'theirs') {
      side = 'theirs';
      block.raw.push(one);
    } else if (block && side === 'theirs' && /^>{7}(?: |$)/u.test(bare)) {
      parts.push({ mine: block.mine, theirs: block.theirs });
      block = null;
    } else if (block) {
      block.raw.push(one);
      if (side !== 'base') {
        block[side].push(one);
      }
    } else {
      same.push(one);
    }
  }
  if (block) {
    same.push(...block.raw);
  }
  flush();
  return parts;
}

export function joined(parts, picks) {
  let at = 0;
  return parts
    .flatMap((part) => {
      if (part.same) {
        return part.same;
      }
      const pick = picks[at];
      at += 1;
      return { mine: part.mine, theirs: part.theirs, both: [...part.mine, ...part.theirs] }[pick];
    })
    .join('\n');
}

async function clashOf(cwd, file) {
  const whole = WHOLE[file.xy] ?? null;
  try {
    const bytes = await readFile(path.join(cwd, file.path));
    const text = bytes.toString('utf8');
    const readable = bytes.length <= TEXT_MAX && !bytes.includes(0) && Buffer.from(text).equals(bytes);
    const parts = readable && !whole ? partsOf(text) : [];
    return parts.some((part) => part.mine)
      ? { ...file, parts, hash: hashOf(text) }
      : {
          ...file,
          parts: [],
          whole: whole ?? (readable ? 'no marks are left in it' : 'git cannot join it line by line'),
          hash: hashOf(text),
        };
  } catch {
    return { ...file, parts: [], whole: whole ?? 'the file is not there', hash: null };
  }
}

export const conflictsOf = async (cwd, files) =>
  limited(files, 8, async (file) => (file.s === 'C' ? clashOf(cwd, file) : file));
