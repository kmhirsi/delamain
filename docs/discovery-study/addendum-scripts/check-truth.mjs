import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const HARNESS = 'C:/Users/Khalil/Documents/repos/delamain/docs/discovery-study/harness';
const { codebookOf } = await import(pathToFileURL(path.join(HARNESS, 'codebook.mjs')).href);
const book = codebookOf();

const listed = (header) => {
  const m = header.match(/\)[.:]\s*[^:]*:\s*(.+)\.$/u) ?? header.match(/\):\s*(.+)\.$/u);
  return m ? m[1].split(/,\s*/u).map((s) => s.trim()) : null;
};
const values = {};
for (const [axis, fields] of Object.entries(book)) {
  for (const f of Object.values(fields).filter((one) => one?.header)) {
    values[`${axis}.${f.name}`] = listed(f.header);
  }
}

const [truthDir, cloneDir] = process.argv.slice(2);
const list = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);
for (const file of readdirSync(truthDir).filter((f) => f.endsWith('.json'))) {
  const t = JSON.parse(readFileSync(path.join(truthDir, file), 'utf8'));
  const root = path.join(cloneDir, t.repo);
  const problems = [];
  const check = (key, v) => {
    const allowed = values[key];
    if (!allowed || key.endsWith('languages')) return;
    for (const one of list(v)) {
      if (one != null && !allowed.includes(one)) problems.push(`${key} "${one}" not listed`);
    }
  };
  for (const f of ['kind', 'devices', 'os', 'ships']) check(`passport.${f}`, t.passport?.[f]);
  for (const [k, r] of Object.entries(t.passport?.readings ?? {})) {
    check('passport.kind', k);
    for (const f of ['devices', 'os', 'ships']) check(`passport.${f}`, r[f]);
  }
  if (Array.isArray(t.passport?.kind) && !t.passport.readings) problems.push('kind tie without readings');
  if (typeof t.ux?.class !== 'string') problems.push('ux.class not one string');
  check('ux.class', t.ux?.class);
  if (String(t.ux?.class).startsWith('web') && !t.ux.uxStart && !/^20/u.test(t.ux.run ?? '')) problems.push('web without uxStart');
  for (const f of ['ui', 'stack', 'styling', 'themes']) check(`ui.${f}`, t.ui?.[f]);
  const paths = [
    ...list(t.ui?.tokens),
    ...(t.arch?.entries ?? []).flat(),
    ...Object.values(t.passport?.evidence ?? {}).flat(),
  ];
  for (const p of paths) {
    if (!existsSync(path.join(root, p))) problems.push(`missing path ${p}`);
  }
  if (!t.head || !t.stratum) problems.push('no head or stratum');
  console.log(`${t.repo}: ${problems.length ? problems.join('; ') : 'ok'}`);
}
