const CSI = '\u001B[';
const MODES = {
  applicationCursorKeysMode: '?1h',
  applicationKeypadMode: '?66h',
  bracketedPasteMode: '?2004h',
  insertMode: '4h',
  reverseWraparoundMode: '?45h',
  sendFocusMode: '?1004h',
};
const MOUSE = { x10: '?9h', vt200: '?1000h', drag: '?1002h', any: '?1003h' };
const FLAGS = [
  ['isBold', 1],
  ['isDim', 2],
  ['isItalic', 3],
  ['isUnderline', 4],
  ['isBlink', 5],
  ['isInverse', 7],
  ['isInvisible', 8],
  ['isStrikethrough', 9],
  ['isOverline', 53],
];
const DEFAULT = -1;
const HEARD = new Set([25, 1006, 1015, 1016]);

const rgb = (value) => [Math.floor(value / 65_536) % 256, Math.floor(value / 256) % 256, value % 256].join(';');
const indexed = (value, plain, bright, more) => {
  if (value < 8) {
    return plain + value;
  }
  return value < 16 ? bright + value - 8 : `${more};5;${value}`;
};

function styleOf(cell) {
  const codes = [0, ...FLAGS.filter(([is]) => cell[is]()).map(([, code]) => code)];
  if (cell.isFgRGB()) {
    codes.push(`38;2;${rgb(cell.getFgColor())}`);
  } else if (cell.isFgPalette()) {
    codes.push(indexed(cell.getFgColor(), 30, 90, 38));
  }
  if (cell.isBgRGB()) {
    codes.push(`48;2;${rgb(cell.getBgColor())}`);
  } else if (cell.isBgPalette()) {
    codes.push(indexed(cell.getBgColor(), 40, 100, 48));
  }
  return `${CSI}${codes.join(';')}m`;
}

const isBlank = (cell) => cell.getChars() === '' && cell.getWidth() === 1 && cell.isAttributeDefault();

function endOf(line, cols, cell) {
  let end = cols;
  while (end > 0 && isBlank(line.getCell(end - 1, cell))) {
    end -= 1;
  }
  return end;
}

const flagsOf = (cell) =>
  (cell.isBold() ? 1 : 0) +
  (cell.isDim() ? 2 : 0) +
  (cell.isItalic() ? 4 : 0) +
  (cell.isUnderline() ? 8 : 0) +
  (cell.isBlink() ? 16 : 0) +
  (cell.isInverse() ? 32 : 0) +
  (cell.isInvisible() ? 64 : 0) +
  (cell.isStrikethrough() ? 128 : 0) +
  (cell.isOverline() ? 256 : 0);

function rowOf(line, end, cell) {
  let out = '';
  let style = null;
  let [front, back, flags] = [DEFAULT, DEFAULT, 0];
  for (let x = 0; x < end; x += 1) {
    line.getCell(x, cell);
    if (cell.getWidth() !== 0) {
      const nowFront = cell.getFgColorMode() + cell.getFgColor();
      const nowBack = cell.getBgColorMode() + cell.getBgColor();
      const nowFlags = flagsOf(cell);
      if (nowFront !== front || nowBack !== back || nowFlags !== flags) {
        [front, back, flags] = [nowFront, nowBack, nowFlags];
        style = styleOf(cell);
        out += style;
      }
      out += cell.getChars() || ' ';
    }
  }
  return style === null ? out : `${out}${CSI}m`;
}

function flowsOn({ line, end, next, cols, cell }) {
  if (!next?.isWrapped) {
    return false;
  }
  next.getCell(0, cell);
  const wide = cell.getWidth() === 2;
  return end === cols ? cell.getChars() !== '' : wide && end === cols - 1 && !line.isWrapped;
}

function cursorTo(buffer, cols, cell) {
  const { cursorX: x, cursorY: y } = buffer;
  if (x < cols) {
    return `${CSI}${y + 1};${x + 1}H`;
  }
  const line = buffer.getLine(buffer.baseY + y);
  const wide = line.getCell(cols - 1, cell).getWidth() === 0;
  line.getCell(wide ? cols - 2 : cols - 1, cell);
  return `${CSI}${y + 1};${wide ? cols - 1 : cols}H${styleOf(cell)}${cell.getChars() || ' '}${CSI}m`;
}

function flowing(buffer, cols, cell) {
  const parts = [];
  for (let y = 0; y < buffer.length; y += 1) {
    const line = buffer.getLine(y);
    const end = endOf(line, cols, cell);
    parts.push(rowOf(line, end, cell));
    if (y < buffer.length - 1 && !flowsOn({ line, end, next: buffer.getLine(y + 1), cols, cell })) {
      parts.push('\r\n');
    }
  }
  return parts.join('') + cursorTo(buffer, cols, cell);
}

function placed(buffer, cols, cell) {
  const rows = Array.from({ length: buffer.length }, (_, y) => {
    const line = buffer.getLine(y);
    return `${CSI}${y + 1}H${rowOf(line, endOf(line, cols, cell), cell)}`;
  });
  return rows.join('') + cursorTo(buffer, cols, cell);
}

export function screenKeeper(term) {
  const set = new Map();
  let shape = null;
  const hear = (on) => (params) => {
    for (const mode of params.flat().filter((one) => HEARD.has(one))) {
      set.set(mode, on);
    }
    return false;
  };
  term.parser.registerCsiHandler({ prefix: '?', final: 'h' }, hear(true));
  term.parser.registerCsiHandler({ prefix: '?', final: 'l' }, hear(false));
  term.parser.registerCsiHandler({ intermediates: ' ', final: 'q' }, ([kind]) => {
    shape = kind;
    return false;
  });
  term.parser.registerEscHandler({ final: 'c' }, () => {
    set.clear();
    shape = null;
    return false;
  });
  const modes = () =>
    [
      ...Object.entries(MODES).flatMap(([name, code]) => (term.modes[name] ? [code] : [])),
      ...[MOUSE[term.modes.mouseTrackingMode] ?? []].flat(),
      ...[...set].map(([mode, on]) => `?${mode}${on ? 'h' : 'l'}`),
      ...(shape === null ? [] : [`${shape} q`]),
      ...(term.modes.wraparoundMode ? [] : ['?7l']),
    ]
      .map((code) => CSI + code)
      .join('');
  const draw = () => {
    const { cols } = term;
    const { normal, alternate, active } = term.buffer;
    const cell = normal.getNullCell();
    const other = active.type === 'alternate' ? `${CSI}?1049h${placed(alternate, cols, cell)}` : '';
    return flowing(normal, cols, cell) + other + modes();
  };
  return { draw };
}
