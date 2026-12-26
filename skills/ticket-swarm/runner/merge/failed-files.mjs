import { existsSync } from 'node:fs';
import path from 'node:path';

const FAILED_AT = /^\s*test at (.+?):\d+:\d+\s*$/gmu;
const TAP_FAILED_AT = /^not ok\b[^\n]*\n(?:[ \t][^\n]*\n)*?[ \t]+location: '(.+?):\d+:\d+'/gmu;

const ON_MACHINE = /^.*\/runs\/r-[\w-]+\/tree\//u;

export function failedTestFiles(out, dir) {
  const named = [...out.matchAll(FAILED_AT), ...out.matchAll(TAP_FAILED_AT)].map((m) =>
    m[1].replaceAll(/\\+/gu, '/').replace(ON_MACHINE, ''),
  );
  const files = named.map((f) => (path.isAbsolute(f) ? path.relative(dir, f).replaceAll('\\', '/') : f));
  return [...new Set(files)].filter(
    (f) => f && !f.startsWith('../') && !path.isAbsolute(f) && existsSync(path.join(dir, f)),
  );
}
