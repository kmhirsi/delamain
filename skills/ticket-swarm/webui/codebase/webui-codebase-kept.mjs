import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const FOLDER = path.join('.claude', 'swarm', 'audits');

export function readKept(root, name) {
  try {
    const value = JSON.parse(readFileSync(path.join(root, FOLDER, name), 'utf8'));
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

export function writeKept(root, name, value) {
  mkdirSync(path.join(root, FOLDER), { recursive: true });
  writeFileSync(path.join(root, FOLDER, '.gitignore'), '*\n');
  writeFileSync(path.join(root, FOLDER, name), `${JSON.stringify(value, null, 2)}\n`);
}
