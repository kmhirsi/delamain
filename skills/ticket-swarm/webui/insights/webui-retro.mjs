// The retro of the Web UI (SPEC 5.7): a headless Claude reads the rounds, findings, stops, usage records and optimizer
// counts of a time range and returns lessons. A result that does not match the schema stores nothing.
import { spawn as nodeSpawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { claudeProvider } from '../../providers/claude.mjs';
import { providerEnv } from '../../providers/index.mjs';
import { readJson, readLines, readText, runKeys } from '../../runner/files.mjs';
import { roundHistory } from '../model/webui-history.mjs';
import { insightsOf, RANGES } from './webui-insights.mjs';
import { KINDS, lessonOf, METRICS, ROLES, saveLessons } from './webui-lessons.mjs';
import { logLines } from '../../runner/run-files/runlog.mjs';
import { claudeBin } from '../model/webui-providers.mjs';

const RETRO_MODEL = 'sonnet';
/** The longest a retro may run. */
const RETRO_MS = 10 * 60e3;
/** The most characters of data the prompt carries. */
const DATA_MAX = 60_000;
const FINDING_MAX = 300;

/** The result schema of the retro. */
export const RETRO_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['lessons'],
  properties: {
    lessons: {
      type: 'array',
      maxItems: 6,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'evidence', 'tickets', 'scope', 'metric', 'before', 'action'],
        properties: {
          title: { type: 'string' },
          evidence: { type: 'string' },
          tickets: { type: 'array', items: { type: 'integer' } },
          scope: { enum: ['repo', 'all'] },
          metric: { enum: Object.keys(METRICS) },
          before: { type: 'number' },
          action: {
            type: 'object',
            additionalProperties: false,
            required: ['kind', 'label', 'text'],
            properties: {
              kind: { enum: KINDS },
              label: { type: 'string' },
              text: { type: 'string' },
              role: { enum: ROLES },
            },
          },
        },
      },
    },
  },
};

const PROMPT = `You run the retro of a ticket swarm. The JSON below holds the rounds, findings, stops, usage records,
optimizer counts and insight tiles of one time range. Find at most 6 lessons that would save rounds or money.
Each lesson: a short title; the evidence with numbers and ticket numbers; the tickets; the scope ("all" for how to
cut and plan work, such as a ticket too large, a model too strong or a vague test seam; "repo" for this code); the
insight tile it should improve (metric) and its value now (before); and one action: "rubric" (a line of the
planned-model rubric), "size-check" (a size check of Plan) or "prompt" (a line of the prompt of agent "role").
The action text is the exact line to add. Give no lesson without evidence in the data.

DATA:
`;

/** A refused retro; `status` is the HTTP status. */
export class RetroError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'RetroError';
    this.status = status;
  }
}

const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const at = (v) => (typeof v === 'number' ? v : Date.parse(v));

function roundOf(R) {
  return {
    round: R.round,
    startedAt: R.startedAt,
    model: R.tier?.model ?? null,
    verdict: R.verdict,
    stage: R.stage ?? null,
    costUsd: sum((R.agents ?? []).map((a) => Number(a.costUsd) || 0)),
    findings: (R.findings ?? []).map((f) => `${f.role}: ${String(f.text).slice(0, FINDING_MAX)}`),
  };
}

/** The usage records by role: the runs, the cost and the mean tokens. */
function usageOf(records) {
  return Object.fromEntries(
    [...Map.groupBy(records, (r) => r.role ?? 'unknown')].map(([role, rs]) => {
      const tokens = rs.map((r) => sum(Object.values(r.usage ?? {}).map((x) => Number(x) || 0)));
      const costUsd = sum(rs.map((r) => Number(r.costUsd) || 0));
      return [role, { runs: rs.length, costUsd, meanTokens: Math.round(sum(tokens) / rs.length) }];
    }),
  );
}

/**
 * What the retro reads: the data of the range `range` that ends at `now`, and its counts.
 * @param {string} root
 * @param {string} range a key of RANGES
 * @param {Date} now
 */
export function retroInput(root, range, now = new Date()) {
  const dir = path.join(root, '.claude', 'swarm');
  const to = now.getTime();
  const from = to - RANGES[range];
  const inRange = (v) => at(v) >= from && at(v) <= to;
  const usage = readLines(path.join(dir, 'usage.jsonl')).filter((r) => inRange(r.t));
  const tickets = [];
  const stops = [];
  const optimizer = {};
  for (const key of runKeys(dir)) {
    for (const [n, T] of Object.entries(readJson(path.join(dir, `${key}.json`))?.tickets ?? {})) {
      const rounds = roundHistory(T).filter((R) => inRange(R.startedAt));
      if (rounds.length > 0) {
        tickets.push({ key, ticket: Number(n), phase: T.phase ?? null, rounds: rounds.map((R) => roundOf(R)) });
        for (const trigger of T.triggered ?? []) {
          optimizer[trigger] = (optimizer[trigger] ?? 0) + 1;
        }
      }
    }
    const log = path.join(dir, `${key}.log`);
    // The lines of a log have no date: the log counts when it changed in the range.
    if (inRange(statSync(log, { throwIfNoEntry: false })?.mtimeMs ?? Number.NaN)) {
      const lines = logLines(readText(log)).filter((l) => l.text.startsWith('STOP '));
      stops.push(...lines.map((l) => ({ key, ticket: l.ticket, text: l.text.slice(0, FINDING_MAX) })));
    }
  }
  const rounds = tickets.flatMap((t) => t.rounds);
  const read = {
    rounds: rounds.length,
    findings: sum(rounds.map((R) => R.findings.length)),
    stops: stops.length,
    usage: usage.length,
    optimizer: sum(Object.values(optimizer)),
  };
  const { tiles } = insightsOf(root, range, now);
  return { read, data: { range, tiles, usage: usageOf(usage), optimizer, stops, tickets } };
}

/** The prompt text of the data: the newest tickets first, cut to DATA_MAX characters. */
function promptOf(data) {
  const tickets = data.tickets.toSorted((a, b) => at(b.rounds[0].startedAt) - at(a.rounds[0].startedAt));
  let text = JSON.stringify({ ...data, tickets });
  while (text.length > DATA_MAX && tickets.length > 0) {
    tickets.pop();
    text = JSON.stringify({ ...data, tickets });
  }
  return `${PROMPT}${text.slice(0, DATA_MAX)}\n`;
}

/** The `claude` arguments of the retro. The prompt goes in on stdin: it is too long for a command line. */
export function retroArgv() {
  return [
    '-p',
    '--output-format',
    'json',
    '--json-schema',
    JSON.stringify(RETRO_SCHEMA),
    '--model',
    RETRO_MODEL,
    '--strict-mcp-config',
    '--disable-slash-commands',
  ];
}

function retroEnv() {
  const env = { ...process.env, SWARM_HEADLESS: '1' };
  delete env.CLAUDE_CODE_ENTRYPOINT;
  return env;
}

/** Run Claude with `prompt` on stdin. Its output goes to `file`; a child with a stdout pipe adds that too. */
async function runClaude({ root, spawn }, prompt, file) {
  writeFileSync(file, '');
  const out = openSync(file, 'a');
  const errors = openSync(`${file}.err`, 'w');
  let piped = '';
  try {
    const code = await new Promise((resolve, reject) => {
      const options = {
        cwd: root,
        stdio: ['pipe', out, errors],
        windowsHide: true,
        env: providerEnv(claudeProvider, retroEnv()),
      };
      const child = spawn(claudeBin(root), retroArgv(), options);
      const timer = setTimeout(() => {
        child.kill?.();
        reject(new RetroError(504, 'The retro took too long.'));
      }, RETRO_MS);
      timer.unref?.();
      const end = (status) => {
        clearTimeout(timer);
        resolve(status ?? 0);
      };
      child.stdout?.on?.('data', (chunk) => {
        piped += String(chunk);
      });
      child.on?.('error', (error) => {
        clearTimeout(timer);
        reject(new RetroError(502, `Claude did not start: ${error.message}`));
      });
      child.on?.('exit', end);
      child.on?.('close', end);
      child.stdin?.on?.('error', () => {
        // Claude ended before it read the prompt: its exit gives the error.
      });
      child.stdin?.end?.(prompt);
    });
    return { code, text: `${readText(file)}\n${piped}` };
  } finally {
    closeSync(out);
    closeSync(errors);
  }
}

/** The JSON values of the output: the whole text, or one value a line. */
function valuesOf(text) {
  try {
    return [JSON.parse(text)].flat();
  } catch {
    return text.split(/\r?\n/u).flatMap((line) => {
      try {
        return [JSON.parse(line)].flat();
      } catch {
        return [];
      }
    });
  }
}

/** The lessons and the cost of the result line of the output. Throws a RetroError for a bad result. */
function resultOf(text, code) {
  const result = valuesOf(text.trim()).findLast((v) => v?.type === 'result');
  if (!result || result.is_error) {
    const why = result?.result ? `: ${String(result.result).slice(0, 300)}` : '';
    throw new RetroError(502, `Claude gave no result (exit ${code})${why}.`);
  }
  let structured = result.structured_output;
  if (structured === undefined || structured === null) {
    try {
      structured = JSON.parse(String(result.result ?? ''));
    } catch {
      structured = null;
    }
  }
  if (!Array.isArray(structured?.lessons)) {
    throw new RetroError(502, 'The retro result has no list of lessons.');
  }
  try {
    const lessons = structured.lessons.map((raw) => lessonOf({ ...raw, id: undefined, status: 'new' }));
    return { lessons, costUsd: Number(result.total_cost_usd) || 0 };
  } catch (error) {
    throw new RetroError(502, `The retro result is not valid: ${error.message}`);
  }
}

/** The last retro of the repo: `{ at, range, read, costUsd, lessons }`; null before the first. */
export const lastRetro = (root) => readJson(path.join(root, '.claude', 'swarm', 'retro.json'));

/**
 * Run the retro of the range `range` (a key of RANGES) and store its lessons. A bad result throws a RetroError
 * and stores nothing. Returns `{ at, range, read, costUsd, count, lessons }`: `lessons` are all stored lessons.
 * @param {{ root: string, home: string, range: string, spawn?: Function, now?: Date }} input
 */
export async function runRetro({ root, home, range, spawn = nodeSpawn, now = new Date() }) {
  if (!Object.hasOwn(RANGES, range ?? '')) {
    throw new RetroError(400, 'The range is 24h, 7d, 30d or all.');
  }
  const { read, data } = retroInput(root, range, now);
  const dir = path.join(root, '.claude', 'swarm');
  mkdirSync(dir, { recursive: true });
  const { code, text } = await runClaude({ root, spawn }, promptOf(data), path.join(dir, 'retro.out'));
  const { lessons, costUsd } = resultOf(text, code);
  const all = saveLessons({ root, home, lessons });
  const retro = { at: now.toISOString(), range, read, costUsd, count: lessons.length };
  writeFileSync(path.join(dir, 'retro.json'), `${JSON.stringify(retro)}\n`);
  return { ...retro, lessons: all };
}
