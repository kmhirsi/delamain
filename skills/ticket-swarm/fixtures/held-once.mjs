import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

export function heldOnce(t) {
  const real = fs.renameSync;
  let refused = 0;
  fs.renameSync = (from, to) => {
    if (refused === 0) {
      refused += 1;
      throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' });
    }
    return real(from, to);
  };
  syncBuiltinESMExports();
  t.after(() => {
    fs.renameSync = real;
    syncBuiltinESMExports();
  });
  return () => refused;
}
