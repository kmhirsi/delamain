// The first step of the shared-install fix: remove the dependency links of the checkout `argv[2]`, never their
// targets. An install through such a link empties the shared install that other worktrees use.
import path from 'node:path';
import { unlinkDeps } from '../../runner/interface-files.mjs';
import { configOf } from '../registry/shared.mjs';

const root = path.resolve(process.argv[2] ?? '.');
const share = configOf(root)?.swarm?.shareDeps;
// With a failure the install after this step does not run.
if (!share) {
  throw new Error(`no swarm.shareDeps in the board config of ${root}`);
}
unlinkDeps(share, root);
