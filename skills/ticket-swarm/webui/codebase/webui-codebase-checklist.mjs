import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { sectionsFor } from '../../health/architecture-record.mjs';
import { guard, readBody, reply } from '../server/webui-http.mjs';

export const ASVS = {
  name: 'OWASP ASVS 5.0.0',
  url: 'https://raw.githubusercontent.com/OWASP/ASVS/v5.0.0/5.0/docs_en/OWASP_Application_Security_Verification_Standard_5.0.0_en.flat.json',
  sha256: '8201b20eec2908c3380ac600c91c8ba746346fbb808859366abb232027532311',
};
const WAIT_MS = 10e3;
const WAYS_MAX = 40;

const cacheFile = (home) => path.join(home, '.claude', 'swarm-cache', 'asvs-5.0.0.json');
const isWhole = (bytes, sha256) => createHash('sha256').update(bytes).digest('hex') === sha256;

function heldAt(file, sha256) {
  try {
    const bytes = readFileSync(file);
    return isWhole(bytes, sha256) ? bytes : null;
  } catch {
    return null;
  }
}

async function fetched({ url, sha256 }, load) {
  let answer;
  try {
    answer = await load(url, { redirect: 'error', signal: AbortSignal.timeout(WAIT_MS) });
  } catch {
    throw new Error('it could not be fetched');
  }
  if (!answer.ok) {
    throw new Error(`its server answered ${answer.status}`);
  }
  const bytes = Buffer.from(await answer.arrayBuffer());
  if (!isWhole(bytes, sha256)) {
    throw new Error('the file that came is not the known one');
  }
  return bytes;
}

function kept(file, bytes) {
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, bytes);
  } catch {}
}

export async function checklistFor(ways, { home = homedir(), load = fetch, source = ASVS } = {}) {
  const sections = new Set(sectionsFor(ways));
  try {
    const file = cacheFile(home);
    let bytes = heldAt(file, source.sha256);
    if (!bytes) {
      bytes = await fetched(source, load);
      kept(file, bytes);
    }
    const { requirements } = JSON.parse(bytes.toString('utf8'));
    return {
      name: source.name,
      points: requirements
        .filter((one) => sections.has(one.section_id))
        .map((one) => `${one.req_id} ${one.req_description.replaceAll(/\s+/gu, ' ').trim()}`),
      missing: null,
    };
  } catch (error) {
    return { name: source.name, points: [], missing: error.message };
  }
}

export const checklistRoute =
  ({ home, load }) =>
  async (req, res) => {
    try {
      guard(req);
      const { ways } = (await readBody(req)) ?? {};
      const given = Array.isArray(ways) ? ways.filter((one) => typeof one === 'string').slice(0, WAYS_MAX) : [];
      reply(res, 200, await checklistFor(given, { home, ...(load ? { load } : {}) }));
    } catch (error) {
      reply(res, error.status ?? 500, { error: error.message });
    }
  };
