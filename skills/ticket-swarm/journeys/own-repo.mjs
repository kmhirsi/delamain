import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const NAME = '@kmhirsi/delamain';

export const captureIn = (root) => path.join(path.resolve(root), 'skills', 'ticket-swarm', 'journeys', 'capture.mjs');

export function ownRepo(root) {
  try {
    const { name } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
    return name === NAME && existsSync(captureIn(root));
  } catch {
    return false;
  }
}
