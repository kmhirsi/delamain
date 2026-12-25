import { execFile } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { listFiles, readJson, readStamp, shotsDir } from '../../runner/interface-files.mjs';
import { ownHost, reply } from '../server/webui-http.mjs';
import { isYours } from '../../private/files.mjs';
import { branchFacts, hasEnded } from './contract-facts.mjs';
import { verdictOf } from './contract-verdict.mjs';
import { git } from './webui-git.mjs';
import { uiCheckOf } from './webui-ticket.mjs';

const JOURNEYS = ['.claude', 'journeys'];
const FILE = /^[\w.-]+\.(?:html|png)$/u;
const SHOT = /^p(?<parent>\d+)\/(?<rel>[\w./-]+\.png)$/u;
const TYPES = { '.html': 'text/html; charset=utf-8', '.png': 'image/png' };
const MOST = 64 * 1024 * 1024;
const compared = new Map();

const folderOf = (parent) => `docs/mockups/p${parent}`;
const line = (out) => out.trim().split(/\r?\n/u)[0] ?? '';

async function refsOf(root, parent) {
  const shaOf = async (ref) => line(await git(root, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`));
  const origin = line(await git(root, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD')) || 'origin/main';
  const branches = [`refs/heads/parent/${parent}`, `refs/remotes/origin/parent/${parent}`];
  const [remote, ...shas] = await Promise.all([origin, ...branches].map(shaOf));
  const ownSha = shas.find(Boolean) ?? '';
  const own = branches[shas.findIndex(Boolean)] ?? null;
  const main = remote ? origin : 'HEAD';
  const mainSha = own && !remote ? await shaOf('HEAD') : remote;
  return { own, main, ownSha, mainSha, refs: [...new Set([own, main, 'HEAD'])].filter(Boolean) };
}

function parsed(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

const yourBytes = (root, file) =>
  isYours(root, file) ? readFile(path.join(root, file)).catch(() => null) : Promise.resolve(null);

async function jsonAt(root, refs, file) {
  const own = await yourBytes(root, file);
  const texts = own ? [String(own)] : await Promise.all(refs.map((ref) => git(root, 'show', `${ref}:${file}`)));
  return texts.map(parsed).find(Boolean) ?? null;
}

function touchedIn(facts) {
  return facts && [...facts.changes].filter(([, { kind }]) => kind !== 'movedOut').map(([file]) => file);
}

function builtScreens(root, parent) {
  const found = new Map();
  for (const n of listFiles(path.join(root, '.claude', 'swarm', 'shots', `p${parent}`))) {
    for (const { id, shots, mockup, checks } of uiCheckOf({ root, key: `p${parent}`, n })?.screens ?? []) {
      found.set(id, { shots, png: mockup.png, failed: checks.filter((c) => c.state === 'fail').length });
    }
  }
  return found;
}

const fileUrl = (parent, name) => `/contract/file?${new URLSearchParams({ parent, name })}`;

function agreedScreens(root, parent, checks) {
  const built = builtScreens(root, parent);
  return (checks?.screens ?? []).map(({ id, title, width, theme, html, png }) => {
    const own = built.get(id);
    return {
      id,
      name: title ?? id,
      target: width && width < 700 ? 'web-mobile' : 'web-pc',
      page: fileUrl(parent, html ?? `${id}.html`),
      agreed: own?.png ?? fileUrl(parent, png ?? `${id}.png`),
      built: own?.shots?.[theme] ?? Object.values(own?.shots ?? {}).find(Boolean) ?? null,
      failed: own?.failed ?? 0,
    };
  });
}

async function sameBytes(before, after) {
  const [a, b] = await Promise.all([stat(before), stat(after)]);
  if (a.size !== b.size) {
    return false;
  }
  const [old, now] = await Promise.all([readFile(before), readFile(after)]);
  return old.equals(now);
}

async function rowOf({ root, own, stamps, parent }, { place, map, old }) {
  const main = path.join(root, ...JOURNEYS);
  const here = { ...map.places.find((one) => one.id === place) };
  const known = old?.places.find((one) => one.id === place && one.shot && !one.absent);
  const files = [here.shot, known?.shot].filter(Boolean);
  const found = await Promise.all(
    files.map((file) =>
      stat(path.join(main, file)).then(
        () => file,
        () => null,
      ),
    ),
  );
  const was = found.find(Boolean) ?? null;
  const same = was !== null && (await sameBytes(path.join(main, was), path.join(own, here.shot)).catch(() => false));
  return {
    id: `${place}/${map.target}/${map.scheme}`,
    place,
    name: here.name ?? place,
    target: map.target,
    scheme: map.scheme,
    before: was ? `/journeys/${was}?at=${encodeURIComponent(stamps.main ?? '')}` : null,
    after: `/contract/shots/p${parent}/${here.shot}?at=${encodeURIComponent(stamps.own)}`,
    same,
  };
}

async function compare(root, parent, stamps) {
  const own = shotsDir(root, parent);
  const now = readJson(path.join(own, 'map.json'));
  const before = readJson(path.join(root, ...JOURNEYS, 'map.json'));
  const rows = Object.entries(now?.maps ?? {}).flatMap(([key, map]) =>
    map.places
      .filter((place) => place.shot && !place.absent)
      .map((place) => ({ place: place.id, map, old: before?.maps?.[key] ?? null })),
  );
  return Promise.all(rows.map((row) => rowOf({ root, own, stamps, parent }, row)));
}

async function shotsOf(root, parent) {
  const at = readJson(path.join(shotsDir(root, parent), 'capture.json'))?.at ?? null;
  if (!at) {
    return null;
  }
  const stamps = { own: at, main: readStamp(root)?.at ?? null };
  const key = `${path.resolve(root)}|${parent}`;
  const stamp = `${stamps.own}|${stamps.main}`;
  if (compared.get(key)?.stamp !== stamp) {
    compared.set(key, { stamp, rows: compare(root, parent, stamps) });
  }
  return { at, rows: await compared.get(key).rows };
}

export async function contractOf(root, parent, { boards = [] } = {}) {
  const refs = await refsOf(root, parent);
  const [impact, checks, shots] = await Promise.all([
    jsonAt(root, refs.refs, `${folderOf(parent)}/impact.json`),
    jsonAt(root, refs.refs, `${folderOf(parent)}/checks.json`),
    shotsOf(root, parent),
  ]);
  const facts = await branchFacts(root, parent, { ...refs, impact });
  const screens = agreedScreens(root, parent, checks);
  const folders = readStamp(root)?.places ?? {};
  const walks = {
    own: shots && readJson(path.join(shotsDir(root, parent), 'map.json')),
    main: readJson(path.join(root, ...JOURNEYS, 'map.json')),
  };
  const ended = hasEnded(root, parent, { impact, boards });
  return {
    parent,
    branch: refs.own ? `parent/${parent}` : null,
    impact,
    screens,
    touched: touchedIn(facts),
    folders,
    shots,
    verdict: verdictOf({ parent, impact, screens, branch: Boolean(refs.own), facts, ended, folders, shots, walks }),
  };
}

const parentOf = (url) => {
  const parent = Number(url.searchParams.get('parent'));
  return Number.isInteger(parent) && parent > 0 ? parent : null;
};

export function contractRoute({ root, boards = () => [] }) {
  return async ({ res, url }) => {
    const parent = parentOf(url);
    if (!parent) {
      reply(res, 400, { error: 'Send the number of a feature.' });
      return;
    }
    try {
      reply(res, 200, await contractOf(root, parent, { boards: boards() }));
    } catch (error) {
      reply(res, 500, { error: error.message });
    }
  };
}

function bytesAt(root, ref, file) {
  return new Promise((resolve) => {
    const options = { encoding: 'buffer', maxBuffer: MOST, windowsHide: true };
    execFile('git', ['-C', root, 'show', `${ref}:${file}`], options, (error, stdout) => resolve(error ? null : stdout));
  });
}

function send(res, name, bytes) {
  res.writeHead(200, {
    'content-type': TYPES[path.extname(name)],
    'cache-control': 'no-store',
    'content-security-policy': 'sandbox allow-scripts',
  });
  res.end(bytes);
}

export function contractFileRoute({ root }) {
  return async ({ res, url }) => {
    const parent = parentOf(url);
    const name = url.searchParams.get('name') ?? '';
    if (!parent || !FILE.test(name)) {
      reply(res, 404, { error: 'No such file.' });
      return;
    }
    const { refs } = await refsOf(root, parent);
    const file = `${folderOf(parent)}/${name}`;
    const own = await yourBytes(root, file);
    const found = own ? [own] : await Promise.all(refs.map((ref) => bytesAt(root, ref, file)));
    const bytes = found.find(Boolean);
    if (bytes) {
      send(res, name, bytes);
    } else {
      reply(res, 404, { error: 'No such file.' });
    }
  };
}

export function contractShots({ root }) {
  return (req, res, url) => {
    if (req.method !== 'GET' || !url.pathname.startsWith('/contract/shots/')) {
      return false;
    }
    const at = SHOT.exec(url.pathname.slice('/contract/shots/'.length))?.groups;
    if (!ownHost(req) || !at || at.rel.split('/').includes('..')) {
      reply(res, 404, { error: 'No such file.' });
      return true;
    }
    readFile(path.join(shotsDir(root, at.parent), at.rel)).then(
      (bytes) => send(res, at.rel, bytes),
      () => reply(res, 404, { error: 'No such file.' }),
    );
    return true;
  };
}
