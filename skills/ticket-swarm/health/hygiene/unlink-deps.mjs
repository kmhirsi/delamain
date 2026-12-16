import path from 'node:path';
import { unlinkDeps } from '../../runner/interface-files.mjs';
import { configOf } from '../registry/shared.mjs';

const root = path.resolve(process.argv[2] ?? '.');
const share = configOf(root)?.swarm?.shareDeps;
if (!share) {
  throw new Error(`no swarm.shareDeps in the board config of ${root}`);
}
unlinkDeps(share, root);
