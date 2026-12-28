import path from 'node:path';
import { checkoutFiles } from '../health/architecture/architecture.mjs';
import { isNativeTest } from '../health/architecture/architecture-native.mjs';
import { isConfigFile } from '../health/architecture/architecture-resolve.mjs';
import { isRead, usesOf } from '../health/architecture/architecture-uses.mjs';
import { loadParser } from '../health/architecture/parser.mjs';
import { execFile } from '../health/registry/shared.mjs';

export const STEPS = 3;

const isGo = (file) => file.endsWith('.go');

function besideInGo(file, files) {
  const folder = path.posix.dirname(file);
  return isGo(file) ? files.filter((one) => isGo(one) && !isNativeTest(one) && path.posix.dirname(one) === folder) : [];
}

export async function reachOf(root, starts, tree, { steps = STEPS, exec = execFile } = {}) {
  const files = await checkoutFiles(root, exec).catch(() => []);
  const parser = { ...(await loadParser()) };
  const configs = new Map(files.filter(isConfigFile).map((file) => [file, tree.textOf(file) ?? '']));
  const textOf = (file) => starts.find((one) => one.file === file)?.text ?? tree.textOf(file);
  const all = [...new Set([...files, ...starts.map((one) => one.file)])];
  const step = (wave) => {
    const given = all.map((file) => ({ path: file, text: wave.has(file) && isRead(file) ? textOf(file) : null }));
    const { imports } = usesOf({ files: given, parts: [], parser, configs });
    return [
      ...imports.filter((one) => one.target && !one.route).map((one) => one.target),
      ...[...wave].flatMap((file) => besideInGo(file, files)),
    ];
  };
  const seen = new Set(starts.map((one) => one.file));
  let wave = new Set(seen);
  for (let at = 0; at < steps && wave.size > 0; at++) {
    wave = new Set(step(wave).filter((file) => !seen.has(file)));
    wave.forEach((file) => seen.add(file));
  }
  return [...seen].filter((file) => tree.has(file));
}
