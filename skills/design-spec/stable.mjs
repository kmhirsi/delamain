import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const WIDE =
  /[\u1100-\u115F\u2E80-\u303E\u3041-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE6F\uFF00-\uFF60\uFFE0-\uFFE6]/gu;
const PRETTIER_FILES = ['.prettierrc', '.prettierrc.json', 'package.json'];
const PRETTIER_WIDTH = 80;
const STEP = '  ';

export const widthOf = (text) =>
  [
    ...text
      .replaceAll(/\p{RGI_Emoji}/gv, '  ')
      .replaceAll(/[\u0300-\u036F]/gu, '')
      .replaceAll(WIDE, '  '),
  ].length;

function settingsIn(file) {
  try {
    const found = JSON.parse(readFileSync(file, 'utf8'));
    return path.basename(file) === 'package.json' ? found.prettier : found;
  } catch {
    return null;
  }
}

export function lineWidth(root) {
  const found = PRETTIER_FILES.map((name) => path.join(root, name))
    .filter((file) => existsSync(file))
    .map(settingsIn)
    .find((one) => one && typeof one === 'object');
  return Number.isInteger(found?.printWidth) ? found.printWidth : PRETTIER_WIDTH;
}

const isPlain = (value) => value === null || typeof value !== 'object';
const isEmpty = (value) => !isPlain(value) && Object.keys(value).length === 0;

function flat(value) {
  if (isPlain(value) || isEmpty(value)) {
    return JSON.stringify(value);
  }
  if (!Array.isArray(value)) {
    return null;
  }
  const lists = value.length > 1 && value.every((one) => Array.isArray(one) && one.length > 1);
  const parts = lists ? [null] : value.map(flat);
  return parts.includes(null) ? null : `[${parts.join(', ')}]`;
}

function filled(numbers, pad, width) {
  const lines = [''];
  for (const [at, one] of numbers.entries()) {
    const text = `${one}${at < numbers.length - 1 ? ',' : ''}`;
    const line = lines.at(-1);
    if (line !== '' && pad.length + line.length + 1 + text.length > width) {
      lines.push(text);
    } else {
      lines[lines.length - 1] = line === '' ? text : `${line} ${text}`;
    }
  }
  return lines.map((line) => `${pad}${line}`).join('\n');
}

const tail = (list, at) => (at < list.length - 1 ? 1 : 0);

function printed(value, { pad, used, width }) {
  const short = flat(value);
  if (short !== null && (!Array.isArray(value) || used + widthOf(short) <= width)) {
    return short;
  }
  const inner = pad + STEP;
  if (Array.isArray(value)) {
    const body = value.every((one) => typeof one === 'number')
      ? filled(value, inner, width)
      : value
          .map((one, at) => `${inner}${printed(one, { pad: inner, used: inner.length + tail(value, at), width })}`)
          .join(',\n');
    return `[\n${body}\n${pad}]`;
  }
  const keys = Object.keys(value);
  const lines = keys.map((key, at) => {
    const start = `${inner}${JSON.stringify(key)}: `;
    return `${start}${printed(value[key], { pad: inner, used: widthOf(start) + tail(keys, at), width })}`;
  });
  return `{\n${lines.join(',\n')}\n${pad}}`;
}

export const stableJson = (value, width = PRETTIER_WIDTH) =>
  `${printed(JSON.parse(JSON.stringify(value)), { pad: '', used: 0, width })}\n`;
