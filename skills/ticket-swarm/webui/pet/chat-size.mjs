import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readJson } from '../../runner/interface-files.mjs';

export const SIZE_MIN = 100_000;
export const FULL = 'auto';

const fileOf = (root) => path.join(root, '.claude', 'swarm', 'chat-size.json');

export const sizeIn = (value) => (value === FULL || (Number.isInteger(value) && value >= SIZE_MIN) ? value : undefined);

function saved(root) {
  const { window, at } = readJson(fileOf(root)) ?? {};
  return { window: sizeIn(window) ?? FULL, at: Number(at) || 0 };
}

export const sizeOfAll = (root) => saved(root).window;

export function setSizeOfAll(root, value, at) {
  const window = sizeIn(value);
  if (window === undefined) {
    throw new Error(`Write a size from ${SIZE_MIN / 1000}k, or ${FULL}.`);
  }
  mkdirSync(path.dirname(fileOf(root)), { recursive: true });
  writeFileSync(fileOf(root), JSON.stringify({ window, at }));
  return window;
}

export function sizeOf(root, { window, sized = 0 } = {}) {
  const all = saved(root);
  return sizeIn(window) !== undefined && sized >= all.at ? window : all.window;
}
