import path from 'node:path';
import { staticFiles } from '../../webui/server/webui-static.mjs';

const SWARM = path.resolve(import.meta.dirname, '..', '..');
const WEBUI = path.join(SWARM, 'webui');
const V2 = path.join(WEBUI, 'v2');
const SHARED = [WEBUI, SWARM, path.dirname(SWARM)];
const PAGE = new Set(['/', '/v2', '/v2/']);
const FILES = staticFiles(WEBUI);

const inside = (dir, file) => file.startsWith(`${dir}${path.sep}`);

function decoded(text) {
  try {
    return decodeURIComponent(text);
  } catch {
    return null;
  }
}

export function pageFile(pathname) {
  const name = decoded(pathname.replace(/^\/@[0-9a-f]{12}(?=\/)/u, ''));
  if (name === null) {
    return null;
  }
  if (PAGE.has(name)) {
    return FILES.get(path.join(V2, 'shell', 'index.html'));
  }
  if (name.startsWith('/v2/')) {
    const file = path.join(V2, name.slice('/v2/'.length));
    return inside(V2, file) ? FILES.get(file) : null;
  }
  if (!name.endsWith('.mjs')) {
    return null;
  }
  const file = SHARED.map((dir) => [dir, path.join(dir, name)]).find(([dir, at]) => inside(dir, at) && FILES.get(at));
  return file ? FILES.get(file[1]) : null;
}

export const isPagePath = (pathname) =>
  /^\/(?:@[0-9a-f]{12}|v2)(?:\/|$)/u.test(pathname) || pathname === '/favicon.ico' || pageFile(pathname) !== null;
