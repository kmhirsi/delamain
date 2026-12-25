import { s } from './dom.mjs';

const QUIET = 4;
const MAX_VERSION = 10;

const BLOCKS_M = [
  [10, 1, 16, 0, 0],
  [16, 1, 28, 0, 0],
  [26, 1, 44, 0, 0],
  [18, 2, 32, 0, 0],
  [24, 2, 43, 0, 0],
  [16, 4, 27, 0, 0],
  [18, 4, 31, 0, 0],
  [22, 2, 38, 2, 39],
  [22, 3, 36, 2, 37],
  [26, 4, 43, 1, 44],
];

const ALIGN = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

const EXP = Array.from({ length: 512 }, () => 0);
const LOG = Array.from({ length: 256 }, () => 0);
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = x;
  LOG[x] = i;
  x <<= 1;
  if (x & 0x100) x ^= 0x11d;
}
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return EXP[LOG[a] + LOG[b]];
}

function rsDivisor(degree) {
  const result = Array.from({ length: degree }, () => 0);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      result[j] = gfMul(result[j], root);
      if (j + 1 < degree) result[j] ^= result[j + 1];
    }
    root = gfMul(root, 0x02);
  }
  return result;
}

function rsRemainder(data, divisor) {
  const result = Array.from({ length: divisor.length }, () => 0);
  for (const byte of data) {
    const factor = byte ^ result.shift();
    result.push(0);
    divisor.forEach((coef, i) => {
      result[i] ^= gfMul(coef, factor);
    });
  }
  return result;
}

const grid = (n, value) => Array.from({ length: n }, () => Array.from({ length: n }, () => value));

function formatBits(mask) {
  const data = mask;
  let rem = data << 10;
  for (let i = 14; i >= 10; i--) {
    if ((rem >> i) & 1) rem ^= 0x537 << (i - 10);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function versionBits(version) {
  let rem = version << 12;
  for (let i = 17; i >= 12; i--) {
    if ((rem >> i) & 1) rem ^= 0x1f25 << (i - 12);
  }
  return (version << 12) | rem;
}

function drawFormat(mods, n, mask) {
  const bits = formatBits(mask);
  const bit = (i) => ((bits >> i) & 1) === 1;
  for (let i = 0; i <= 5; i++) mods[i][8] = bit(i);
  mods[7][8] = bit(6);
  mods[8][8] = bit(7);
  mods[8][7] = bit(8);
  for (let i = 9; i <= 14; i++) mods[8][14 - i] = bit(i);
  for (let i = 0; i <= 7; i++) mods[8][n - 1 - i] = bit(i);
  for (let i = 8; i <= 14; i++) mods[n - 15 + i][8] = bit(i);
}

function functionPatterns(version) {
  const n = 17 + 4 * version;
  const mods = grid(n, false);
  const reserved = grid(n, false);
  const set = (r, c, dark) => {
    mods[r][c] = dark;
    reserved[r][c] = true;
  };

  for (const [r0, c0] of [
    [0, 0],
    [0, n - 7],
    [n - 7, 0],
  ]) {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = r0 + dr;
        const c = c0 + dc;
        if (r < 0 || c < 0 || r >= n || c >= n) continue;
        const inside = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        set(r, c, inside && Math.max(Math.abs(dr - 3), Math.abs(dc - 3)) !== 2);
      }
    }
  }

  for (let i = 8; i < n - 8; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }

  const pos = ALIGN[version - 1];
  const last = pos.length - 1;
  for (let i = 0; i <= last; i++) {
    for (let j = 0; j <= last; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          set(pos[i] + dr, pos[j] + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
        }
      }
    }
  }

  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      reserved[8][i] = true;
      reserved[i][8] = true;
    }
  }
  for (let i = 0; i <= 7; i++) reserved[8][n - 1 - i] = true;
  for (let i = 8; i <= 14; i++) reserved[n - 15 + i][8] = true;
  set(n - 8, 8, true);

  if (version >= 7) {
    const bits = versionBits(version);
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >> i) & 1) === 1;
      const a = n - 11 + (i % 3);
      const b = Math.floor(i / 3);
      set(a, b, dark);
      set(b, a, dark);
    }
  }

  return { n, mods, reserved };
}

const MASKS = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_r, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 2)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

const PATTERN_A = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
const PATTERN_B = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];

function matchesAt(line, start, pattern) {
  return pattern.every((v, k) => line[start + k] === v);
}

function penalty(mods) {
  const n = mods.length;
  const cols = Array.from({ length: n }, (_, c) => mods.map((row) => row[c]));
  let total = 0;

  for (const lines of [mods, cols]) {
    for (const line of lines) {
      let run = 1;
      for (let i = 1; i <= n; i++) {
        if (i < n && line[i] === line[i - 1]) {
          run++;
        } else {
          if (run >= 5) total += run - 2;
          run = 1;
        }
      }
      for (let i = 0; i + 11 <= n; i++) {
        if (matchesAt(line, i, PATTERN_A) || matchesAt(line, i, PATTERN_B)) total += 40;
      }
    }
  }

  for (let r = 0; r < n - 1; r++) {
    for (let c = 0; c < n - 1; c++) {
      const v = mods[r][c];
      if (v === mods[r][c + 1] && v === mods[r + 1][c] && v === mods[r + 1][c + 1]) total += 3;
    }
  }

  let dark = 0;
  for (const row of mods) for (const v of row) if (v) dark++;
  const total2 = n * n;
  const k = dark * 20 === total2 * 10 ? 0 : Math.ceil(Math.abs(dark * 20 - total2 * 10) / total2) - 1;
  total += k * 10;

  return total;
}

function dataCapacity(version) {
  const [, g1Blocks, g1Data, g2Blocks, g2Data] = BLOCKS_M[version - 1];
  return g1Blocks * g1Data + g2Blocks * g2Data;
}

const countBitsOf = (version) => (version <= 9 ? 8 : 16);

function dataCodewords(bytes, version) {
  const capacity = dataCapacity(version);
  const countBits = countBitsOf(version);
  const bits = [];
  const push = (value, width) => {
    for (let i = width - 1; i >= 0; i--) bits.push((value >> i) & 1);
  };
  push(0b0100, 4);
  push(bytes.length, countBits);
  for (const b of bytes) push(b, 8);

  const total = capacity * 8;
  push(0, Math.min(4, total - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);
  const out = [];
  for (let i = 0; i < bits.length; i += 8) {
    out.push(bits.slice(i, i + 8).reduce((acc, bit) => (acc << 1) | bit, 0));
  }
  for (let pad = 0; out.length < capacity; pad++) out.push(pad % 2 === 0 ? 0xec : 0x11);
  return out;
}

function interleave(data, version) {
  const [ecLen, g1Blocks, g1Data, g2Blocks, g2Data] = BLOCKS_M[version - 1];
  const divisor = rsDivisor(ecLen);
  const blocks = [];
  let at = 0;
  for (let i = 0; i < g1Blocks + g2Blocks; i++) {
    const size = i < g1Blocks ? g1Data : g2Data;
    const chunk = data.slice(at, at + size);
    at += size;
    blocks.push({ data: chunk, ec: rsRemainder(chunk, divisor) });
  }
  const out = [];
  const maxData = Math.max(...blocks.map((b) => b.data.length));
  for (let i = 0; i < maxData; i++) {
    for (const b of blocks) if (i < b.data.length) out.push(b.data[i]);
  }
  for (let i = 0; i < ecLen; i++) {
    for (const b of blocks) out.push(b.ec[i]);
  }
  return out;
}

const maxBytesOf = (version) => Math.floor((dataCapacity(version) * 8 - 4 - countBitsOf(version)) / 8);

function chooseVersion(byteLength) {
  for (let version = 1; version <= MAX_VERSION; version++) {
    if (byteLength <= maxBytesOf(version)) return version;
  }
  return 0;
}

export function qrModules(text) {
  const bytes = Array.from(new TextEncoder().encode(String(text)));
  const version = chooseVersion(bytes.length);
  if (!version) {
    throw new Error(
      `The text is too long for a QR code: ${bytes.length} bytes, but version ${MAX_VERSION} holds at most ${maxBytesOf(MAX_VERSION)}`,
    );
  }
  const { n, mods: base, reserved } = functionPatterns(version);
  const data = interleave(dataCodewords(bytes, version), version);
  const bits = [];
  for (const cw of data) for (let i = 7; i >= 0; i--) bits.push((cw >> i) & 1);

  let best = null;
  let bestPenalty = Infinity;
  for (let mask = 0; mask < MASKS.length; mask++) {
    const mods = base.map((row) => row.slice());
    let at = 0;
    for (let right = n - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < n; vert++) {
        for (let j = 0; j < 2; j++) {
          const c = right - j;
          const upward = ((right + 1) & 2) === 0;
          const r = upward ? n - 1 - vert : vert;
          if (reserved[r][c]) continue;
          if (at < bits.length) mods[r][c] = bits[at] === 1;
          at++;
        }
      }
    }
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (!reserved[r][c] && MASKS[mask](r, c)) mods[r][c] = !mods[r][c];
      }
    }
    drawFormat(mods, n, mask);
    const p = penalty(mods);
    if (p < bestPenalty) {
      bestPenalty = p;
      best = mods;
    }
  }
  return best;
}

export function qrSvg(text, label) {
  const modules = qrModules(text);
  const size = modules.length + 2 * QUIET;
  let d = '';
  modules.forEach((row, r) => {
    row.forEach((dark, c) => {
      if (dark) d += `M${c + QUIET} ${r + QUIET}h1v1h-1z`;
    });
  });
  return s(
    'svg',
    {
      class: 'qr-code',
      viewBox: `0 0 ${size} ${size}`,
      role: 'img',
      'aria-label': label,
      'shape-rendering': 'crispEdges',
    },
    s('rect', { width: size, height: size, fill: '#ffffff' }),
    s('path', { d, fill: '#000000' }),
  );
}
