// `POST /codebase/review` (SPEC 5.10): a cheap read-only agent reviews the files of a part or an area with the
// architecture skill and returns candidates. It runs only on a request; the answer is cached until a file of the
// place changes.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  adrFiles,
  cacheKey,
  lastQualityRecord,
  lensesOf,
  probeRunner,
  readCache,
  reviewSkills,
  skillText,
  writeCache,
} from '../../health/index.mjs';
import { codebaseOf } from './webui-codebase.mjs';
import { guard, readBody, reply } from '../server/webui-http.mjs';

/** The kind of the cache key of an architecture review. */
const KIND = 'architecture';
/** The skill whose words the architecture skill takes. */
const VOCABULARY = 'codebase-design';
const STRENGTHS = ['Strong', 'Worth exploring', 'Speculative'];
const TEXT_FIELDS = ['title', 'problem', 'solution', 'benefits', 'before', 'after'];
const SCHEMA = {
  type: 'object',
  properties: {
    candidates: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          ...Object.fromEntries(TEXT_FIELDS.map((field) => [field, { type: 'string' }])),
          files: { type: 'array', items: { type: 'string' } },
          strength: { type: 'string', enum: STRENGTHS },
          adr: { type: 'string' },
        },
        required: [...TEXT_FIELDS, 'files', 'strength'],
      },
    },
  },
  required: ['candidates'],
};

/** One review per key at a time: a second request for a running one joins it. */
const joined = probeRunner();

const refusal = (status, message) => Object.assign(new Error(message), { status });

/** The part or area of the snapshot with its files; throws when the snapshot has no such place. */
function placeOf(snapshot, part, area) {
  const found = area
    ? (snapshot.areas ?? []).find((one) => one.part === part && one.name === area)
    : (snapshot.parts ?? []).find((one) => one.name === part);
  const files = (snapshot.files ?? [])
    .filter((file) => file.part === part && (!area || file.area === area))
    .map((file) => file.path)
    .toSorted();
  if (!found || files.length === 0) {
    throw refusal(404, `The map has no files at ${area ? `${part} › ${area}` : part}.`);
  }
  return { name: area ? `${part} › ${area}` : part, part, area, info: found, files };
}

/** The hash of the names and the content of `files`; a file that is gone counts as such. */
function hashOf(root, files) {
  const hash = createHash('sha256');
  for (const file of files) {
    hash.update(`${file}\0`);
    try {
      hash.update(readFileSync(path.join(root, file)));
    } catch {
      hash.update('\0gone');
    }
    hash.update('\0');
  }
  return hash.digest('hex').slice(0, 12);
}

function adrTitles(root) {
  return adrFiles(root)
    .toSorted()
    .map((file) => {
      const title = /^#\s+(?<title>.+)$/mu.exec(readFileSync(file, 'utf8'))?.groups.title.trim();
      return `${path.basename(file, '.md')}: ${title ?? ''}`;
    });
}

const listed = (title, lines) => `## ${title}\n${lines.length > 0 ? lines.map((l) => `- ${l}`).join('\n') : 'None.'}`;

function termLines(snapshot, names = []) {
  const meaning = new Map((snapshot.terms ?? []).map((one) => [one.term, one.meaning]));
  return names.map((term) => `${term}: ${meaning.get(term) ?? ''}`);
}

function interfaceLines(snapshot, place, paths) {
  const names = (snapshot.interfaces ?? []).find((one) => one.part === place.part)?.names ?? [];
  return names
    .filter((one) => !place.area || paths.has(one.file))
    .map((one) => `${one.name} (${one.file}), relied on by ${(one.reliedOnBy ?? []).join(', ') || 'no part'}`);
}

function aroundLines(snapshot, place, paths) {
  return (snapshot.uses ?? [])
    .filter((use) => use.around && use.part === place.part && paths.has(use.file))
    .map((use) => `${use.user} takes ${(use.names ?? []).join(', ')} from ${use.file}`);
}

function findingLines(snapshot, place, paths) {
  const all = [...(snapshot.lenses?.structure ?? snapshot.findings ?? []), ...(snapshot.lenses?.quality ?? [])];
  const holds = (one) =>
    (!place.area && (one.parts ?? []).includes(place.part)) ||
    (one.places ?? one.files ?? []).some((file) => paths.has(file));
  return [...new Set(all.filter(holds).map((one) => one.text))];
}

function promptOf(root, snapshot, place) {
  const paths = new Set(place.files);
  const vocabulary = skillText(root, VOCABULARY);
  return [
    vocabulary,
    `Review the ${place.area ? 'area' : 'part'} "${place.name}" of this repo as steps 1 and 2 of the skill above say.`,
    'You are read-only: spawn no sub-agent, write no HTML file or other file, open nothing and ask nothing.',
    'Read the files of the place, then answer with the candidates of step 2 as JSON. For each: title, files,',
    'problem, solution, benefits (in terms of locality and leverage), before and after (the shape of the modules in',
    `a few lines of text), strength (${STRENGTHS.join(', ')}), and adr: the name of the ADR it contradicts, else "".`,
    `## Purpose\n${place.info.purpose ?? 'Not written.'}`,
    listed('Files', place.files),
    listed('Glossary terms', termLines(snapshot, place.info.terms)),
    listed('Interface, and who relies on each name', interfaceLines(snapshot, place, paths)),
    listed('Uses around the interface', aroundLines(snapshot, place, paths)),
    listed('Findings', findingLines(snapshot, place, paths)),
    listed('ADRs', adrTitles(root)),
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** The files of the repo that the `Read` calls of a stream name. */
function readsOf(root, out) {
  const files = new Set();
  for (const line of String(out ?? '').split('\n')) {
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    const content = event?.type === 'assistant' ? event.message?.content : null;
    for (const block of Array.isArray(content) ? content : []) {
      if (block.type === 'tool_use' && block.name === 'Read' && block.input?.file_path) {
        const file = path.relative(root, path.resolve(root, block.input.file_path)).replaceAll('\\', '/');
        files.add(file);
      }
    }
  }
  return [...files];
}

function candidateOf(raw) {
  const text = Object.fromEntries(TEXT_FIELDS.map((field) => [field, String(raw?.[field] ?? '')]));
  return {
    ...text,
    files: Array.isArray(raw?.files) ? raw.files.map(String) : [],
    strength: STRENGTHS.includes(raw?.strength) ? raw.strength : 'Speculative',
    adr: raw?.adr ? String(raw.adr) : null,
  };
}

function answerOf(entry, files, cached) {
  const found = entry.findings?.length ? entry.findings : (entry.candidates ?? []);
  return {
    candidates: found.map(candidateOf),
    read: entry.read?.length ? entry.read : files,
    cost: entry.costUsd ?? 0,
    cached,
  };
}

/**
 * The review of the part `part`, or of its area `area`: the cached answer while no file of the place changes, else
 * one run. `run` has the signature of `cachedRun`. A failed run is not kept.
 * @param {{ root: string, part: string, area?: string, snapshot: any, run?: Function }} options
 * @returns {Promise<{ candidates: object[], read: string[], cost: number, cached: boolean }>}
 */
export async function reviewPlace({ root, part, area, snapshot, run = joined }) {
  const place = placeOf(snapshot, part, area);
  const id = area ? `${part}/${area}` : part;
  const hash = hashOf(root, place.files);
  const key = cacheKey(KIND, id, hash);
  const hit = readCache(root)[key];
  if (hit && hit.status !== 'fail') {
    return answerOf(hit, place.files, true);
  }
  const skill = reviewSkills(root)[KIND];
  if (!skillText(root, skill)) {
    throw new Error(`The skill "${skill}" has no SKILL.md.`);
  }
  const result = await run({
    root,
    kind: KIND,
    id,
    hash,
    fresh: true,
    skill,
    schema: SCHEMA,
    prompt: promptOf(root, snapshot, place),
    judge: ({ run: ran, verdict }) => ({
      ...verdict,
      findings: verdict.candidates ?? [],
      read: readsOf(root, ran.out),
    }),
  });
  if (result.status === 'fail') {
    throw refusal(502, `The review failed: ${result.detail}`);
  }
  const answer = answerOf(result, place.files, false);
  const { status = 'pass', detail = '', at = new Date().toISOString() } = result;
  const entry = { status, detail, at, findings: answer.candidates, costUsd: answer.cost, read: answer.read };
  writeCache(root, key, entry);
  return answer;
}

/**
 * The handler of `POST /codebase/review` with `{ part, area?, branch? }` for the repo `root`: the place in the snapshot
 * of `branch`, the branch the page shows (the checked-out one with none).
 * @param {{ root: string }} options
 */
export function codebaseReviewRoute({ root }) {
  return async (req, res) => {
    try {
      guard(req, `http://127.0.0.1:${req.socket.localPort}`);
      const { part, area, branch = null } = (await readBody(req)) ?? {};
      const named = branch === null || typeof branch === 'string';
      if (typeof part !== 'string' || !part || (area !== undefined && typeof area !== 'string') || !named) {
        reply(res, 400, { error: 'Send a part, and an area for one area of it.' });
        return;
      }
      const snapshot = await codebaseOf(root, { branch: branch || null });
      const record = lastQualityRecord(root);
      const lenses = lensesOf(snapshot, { records: record?.sha === snapshot.sha ? [record] : [] });
      reply(res, 200, await reviewPlace({ root, part, area, snapshot: { ...snapshot, lenses } }));
    } catch (error) {
      reply(res, error.status ?? 500, { error: error.message });
    }
  };
}
