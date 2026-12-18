import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const OUT = path.resolve(process.argv[2]);
const read = (f) => readFileSync(path.join(OUT, f), 'utf8');
const walk = JSON.parse(read('walker/walk.json'));
const net = JSON.parse(read('walker/network.json'));
let changes = [];
try {
  changes = JSON.parse(read('changes.json'));
} catch {}
const times = Object.fromEntries(
  read('times.txt')
    .trim()
    .split('\n')
    .map((l) => l.split(' '))
    .map(([k, v]) => [k, Number(v)]),
);

const covFiles = readdirSync(path.join(OUT, 'cov')).filter((f) => f.endsWith('.json') && f !== 'routes.json');
const union = new Map();
const byUri = new Map();
for (const f of covFiles) {
  const c = JSON.parse(readFileSync(path.join(OUT, 'cov', f), 'utf8'));
  byUri.set(c.uri, (byUri.get(c.uri) ?? 0) + 1);
  for (const [file, n] of Object.entries(c.files ?? {})) union.set(file, Math.max(union.get(file) ?? 0, n));
}
const appFiles = [...union.keys()].filter((f) => /^\/app\/(app|routes|config|database|resources)\//.test(f));
let routes = [];
try {
  routes = JSON.parse(read('cov/routes.json'));
} catch {}

const stats = read('stats.jsonl')
  .trim()
  .split('\n')
  .filter(Boolean)
  .map((l) => JSON.parse(l));
const peak = {};
for (const s of stats) {
  const cpu = parseFloat(s.CPUPerc);
  const mem = s.MemUsage.split('/')[0].trim();
  const memMiB = /GiB/.test(mem) ? parseFloat(mem) * 1024 : /KiB/.test(mem) ? parseFloat(mem) / 1024 : parseFloat(mem);
  const p = (peak[s.Name] ??= { cpu: 0, memMiB: 0, samples: 0 });
  p.cpu = Math.max(p.cpu, cpu);
  p.memMiB = Math.max(p.memMiB, memMiB);
  p.samples += 1;
}

const summary = {
  times,
  changes,
  signIn: walk.signIn ?? null,
  pages: walk.pages.map((p) => ({
    phase: p.phase ?? 'guest',
    path: p.landed ?? p.want,
    status: p.status,
    title: p.title,
    ms: p.ms,
    perf: p.perf,
    loginWall: p.loginWall,
    forms: p.forms?.length ?? p.forms,
    error: p.error,
  })),
  requests: net.length,
  failedRequests: net.filter((r) => r.failed || r.status >= 400).length,
  console: walk.console.length,
  jsUsedBytes: walk.jsCov.reduce((a, c) => a + (c.usedBytes ?? 0), 0),
  jsTotalBytes: walk.jsCov.reduce((a, c) => a + (c.bytes ?? 0), 0),
  cssUsedBytes: walk.cssCov.reduce((a, c) => a + (c.usedBytes ?? 0), 0),
  cssTotalBytes: walk.cssCov.reduce((a, c) => a + (c.bytes ?? 0), 0),
  serverCoverage: {
    requestsRecorded: covFiles.length,
    byUri: Object.fromEntries(byUri),
    filesTouched: union.size,
    appFilesTouched: appFiles.length,
    appLinesCovered: appFiles.reduce((a, f) => a + union.get(f), 0),
  },
  routes: Array.isArray(routes) ? routes.length : 0,
  routesWalked: walk.pages.filter((p) => p.status).length,
  signedInPages: walk.pages.filter((p) => p.phase === 'signed-in' && p.status).length,
  peak,
  egress: read('egress.txt').trim().split('\n'),
};
writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(summary, null, 1));
console.log(JSON.stringify(summary, null, 1));
