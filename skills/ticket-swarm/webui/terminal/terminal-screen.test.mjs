import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { screenKeeper } from './terminal-screen.mjs';

const { Terminal } = createRequire(import.meta.url)('@xterm/headless');
const [COLS, ROWS] = [12, 7];
const LETTERS = 'abcdefghijklmnopqrstuvwxyz';

function made() {
  const term = new Terminal({ cols: COLS, rows: ROWS, scrollback: 30, allowProposedApi: true });
  return { term, keeper: screenKeeper(term), write: (data) => new Promise((resolve) => term.write(data, resolve)) };
}

const cellWords = (cell) =>
  [
    cell.getChars() || ' ',
    cell.getWidth(),
    cell.getFgColorMode(),
    cell.getFgColor(),
    cell.getBgColorMode(),
    cell.getBgColor(),
    cell.isBold(),
    cell.isInverse(),
    cell.isUnderline(),
  ].join(' ');

function seen({ buffer: { active } }) {
  const rows = Array.from({ length: active.length }, (_, y) =>
    Array.from({ length: COLS }, (__, x) => cellWords(active.getLine(y).getCell(x))),
  );
  return { rows, x: active.cursorX, y: active.cursorY, base: active.baseY, type: active.type };
}

function dice(start) {
  let seed = start;
  return (sides) => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    return Math.floor(seed / 256) % sides;
  };
}

function step(roll) {
  const all = [
    LETTERS.slice(0, 1 + roll(26)),
    ' '.repeat(roll(5)),
    `\u001B[${1 + roll(ROWS)};${1 + roll(COLS)}H`,
    '\r\n',
    `\u001B[${1 + roll(4)}X`,
    `\u001B[${[1, 4, 7, 31, 97, 42, 103, '38;5;200', '48;2;1;2;3', 0][roll(10)]}m`,
    '日本語'.slice(0, 1 + roll(3)),
    ['\u001B[J', '\u001B[K', '\u001B[1K'][roll(3)],
  ];
  return all[roll(all.length)];
}

async function again(source) {
  const [first, second] = [made(), made()];
  await first.write(source);
  await second.write(first.keeper.draw());
  return [first, second];
}

test('a screen that is drawn again is the same: text, colours, scrollback and cursor, in both buffers', async () => {
  const roll = dice(7);
  for await (const n of Array.from({ length: 1200 }).keys()) {
    const source = (n % 2 ? '\u001B[?1049h' : '') + Array.from({ length: 16 }, () => step(roll)).join('');
    const [first, second] = await again(source);
    assert.deepEqual(seen(second.term), seen(first.term), JSON.stringify(source));
  }
});

test('the shell screen is still there under a full-screen program', async () => {
  const [, second] = await again('shell $ vim\u001B[?1049h\u001B[Hvim');
  await second.write('\u001B[?1049l');
  assert.equal(second.term.buffer.active.getLine(0).translateToString(true), 'shell $ vim');
});

test('a long line stays one line, also with wide characters', async () => {
  const [, second] = await again(`${LETTERS}\r\nabcdefghijk日本`);
  const { active } = second.term.buffer;
  assert.deepEqual(
    [0, 1, 2, 3, 4].map((y) => active.getLine(y).isWrapped),
    [false, true, true, false, true],
  );
});

test('what a program asked of the terminal is asked again', async () => {
  const [first] = await again('\u001B[?1h\u001B[?1002h\u001B[?1006h\u001B[?2004h\u001B[?25l\u001B[5 q');
  const drawn = first.keeper.draw();
  for (const mode of ['?1h', '?1002h', '?1006h', '?2004h', '?25l', '5 q']) {
    assert.ok(drawn.includes(`\u001B[${mode}`), mode);
  }
  await first.write('\u001Bc');
  assert.equal(first.keeper.draw().includes('?1006'), false);
});
