import cp from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';

const GUARDED = ['spawn', 'spawnSync', 'execFileSync'];
for (const name of GUARDED) {
  const real = cp[name];
  cp[name] = (cmd, ...rest) => {
    const options = rest.find((a) => a && typeof a === 'object' && !Array.isArray(a));
    if (options?.windowsHide !== true) {
      throw new Error(`"${cmd}" would open a window`);
    }
    return real(cmd, ...rest);
  };
}
syncBuiltinESMExports();
