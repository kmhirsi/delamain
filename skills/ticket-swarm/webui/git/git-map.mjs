import { codebaseNow } from '../codebase/webui-codebase.mjs';

const slimFile = ({ path, lines, part, area, dev }) => ({ path, lines, part, area, ...(dev ? { dev } : {}) });
const slimArea = ({ part, name, surface }) => ({ part, name, surface });

export function mapOf(snapshot) {
  const { parts, interfaces, uses, data, outside, stories, plan } = snapshot;
  return {
    parts,
    interfaces,
    uses,
    data,
    outside,
    stories,
    plan,
    areas: (snapshot.areas ?? []).map(slimArea),
    files: (snapshot.files ?? []).map(slimFile),
  };
}

export async function readMap(root) {
  const { snapshot, updating } = await codebaseNow(root);
  return { sha: snapshot.sha, updating, map: mapOf(snapshot) };
}
