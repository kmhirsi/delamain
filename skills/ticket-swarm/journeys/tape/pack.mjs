#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, hostname, userInfo } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { brotliCompressSync, brotliDecompressSync, constants, gzipSync } from 'node:zlib';
import { framesOf, postsOf } from './frames.mjs';
import { followed, smaller } from './recipe.mjs';
import { keepRun } from './run-keep.mjs';
import { findPrivate, isText, rulesFor, scrubBytes, scrubUrl } from './scrub.mjs';
import { VERSION, hashOf, pathOf, readStore } from './store.mjs';

export const BIG = 5 * 1024 * 1024;
const EMPTY_PICTURE =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const HELP = `pack.mjs: a small tape without private things, from a raw one
  pack.mjs --from <dir> --out <file.tape> --scenes <a,b,c>
  --scenes <list>    the scenes to keep, in the order to play them (default: all)
  --drop <path>      leave the answers of this path out; more than once is fine (as /proof/)
  --blank <text>     put an empty picture where the address holds this text; more than once is fine
  --account <name>   an account name to remove; more than once is fine
  --machine <name>   a machine name to remove (the name of this machine is always removed)
  --user <name>      a user name to remove (the user of this machine is always removed)
  --word <text>      any other private word to remove
  --recipe <file>    a JSON file that says the scenes: at (name: ms), lapse (name, from, to, count), blank, drop,
                     shrink (a path: the width of its pictures) and the chapters of the demo
  --run <folder>     the repo the run was made in: keep the words and the commands of its agents too
  --key <name>       the run to keep, as p482
  --check <file>     only look for private things in a packed tape`;

export const privateHere = () => ({ home: homedir(), users: [userInfo().username], machines: [hostname()] });

const merged = (own, more) => ({
  home: more.home ?? own.home,
  users: [...(own.users ?? []), ...(more.users ?? [])],
  machines: [...(own.machines ?? []), ...(more.machines ?? [])],
  accounts: more.accounts ?? [],
  words: more.words ?? [],
});

export function encodeTape(tape) {
  const bytes = Buffer.from(JSON.stringify(tape));
  return brotliCompressSync(bytes, {
    params: {
      [constants.BROTLI_PARAM_QUALITY]: bytes.length > 64 * 1024 * 1024 ? 6 : 10,
      [constants.BROTLI_PARAM_LGWIN]: 24,
      [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length,
    },
  });
}

export const decodeTape = (bytes) => JSON.parse(brotliDecompressSync(bytes).toString('utf8'));

export const bodyOf = ({ text, base64 }) => (text === undefined ? Buffer.from(base64, 'base64') : Buffer.from(text));

function chosen(frames, names) {
  if (frames.length === 0) {
    throw new Error('The tape has no scene. Mark one first: record.mjs mark <name> --at <url>.');
  }
  if (names === undefined) {
    return frames;
  }
  return names.map((name) => {
    const frame = frames.find((one) => one.name === name);
    if (!frame) {
      throw new Error(`No scene "${name}" on the tape. It has: ${frames.map((one) => one.name).join(', ')}.`);
    }
    return frame;
  });
}

const words = (text) => (text.length > 60 ? `${text.slice(0, 57)}...` : text);

export function privateIn(tape, rules) {
  const found = [];
  const look = (where, text) => {
    for (const one of findPrivate(text, rules)) {
      found.push({ where, ...one });
    }
  };
  const places = new Map();
  const place = (hash, url) => places.set(hash, places.get(hash) ?? url);
  for (const frame of tape.scenes) {
    look('a scene name', frame.name);
    for (const [url, { body }] of Object.entries(frame.answers)) {
      look('an address', url);
      look('an address', decodeURIComponent(url));
      place(body, url);
    }
    for (const [url, stream] of Object.entries(frame.streams)) {
      look('an address', decodeURIComponent(url));
      Object.values(stream).forEach(({ body }) => place(body, url));
    }
  }
  for (const post of tape.posts) {
    look('an address', decodeURIComponent(post.url));
    [post.sent, post.body, ...post.events].forEach((hash) => place(hash, `POST ${post.url}`));
  }
  if (tape.run) {
    look('the run', JSON.stringify(tape.run));
  }
  const literal = rules.filter((rule) => rule.kind.endsWith('name'));
  for (const [hash, body] of Object.entries(tape.bodies)) {
    const where = places.get(hash) ?? hash;
    if (body.text === undefined) {
      for (const one of findPrivate(bodyOf(body).toString('latin1'), literal)) {
        found.push({ where, ...one });
      }
    } else {
      look(where, body.text);
    }
  }
  const seen = new Set();
  return found.filter(({ where, kind, text }) => {
    const id = `${where}\n${kind}\n${text}`;
    return !seen.has(id) && seen.add(id);
  });
}

export function assertClean(tape, rules) {
  const found = privateIn(tape, rules);
  if (found.length > 0) {
    const list = found.slice(0, 20).map(({ where, kind, text }) => `  ${kind} in ${where}: ${words(text)}`);
    const more = found.length > 20 ? `\n  and ${found.length - 20} more` : '';
    throw new Error(
      `PRIVATE THINGS ARE STILL ON THE TAPE (${found.length}), nothing was written:\n${list.join('\n')}${more}`,
    );
  }
}

export function packTape(
  raw,
  { scenes, drop = [], blank = [], shrink = {}, chapters = null, away = null, run = null, rules },
) {
  const bodies = {};
  const taken = new Map();
  const take = (hash, type) => {
    if (hash === null) {
      return null;
    }
    const known = `${hash} ${isText(type)}`;
    if (!taken.has(known)) {
      const bytes = scrubBytes(raw.body(hash), type, rules);
      const clean = hashOf(bytes);
      bodies[clean] = isText(type) ? { text: bytes.toString('utf8') } : { base64: bytes.toString('base64') };
      taken.set(known, clean);
    }
    return taken.get(known);
  };
  const empty = () => {
    const hash = hashOf(Buffer.from(EMPTY_PICTURE, 'base64'));
    bodies[hash] = { base64: EMPTY_PICTURE };
    return hash;
  };
  const small = new Map();
  const shrunk = (hash, width) => {
    if (!small.has(hash)) {
      const bytes = smaller(raw.body(hash), width);
      const clean = hashOf(bytes);
      bodies[clean] = { base64: bytes.toString('base64') };
      small.set(hash, clean);
    }
    return small.get(hash);
  };
  const widthFor = (url, type) =>
    isText(type) ? undefined : Object.entries(shrink).find(([start]) => pathOf(url).startsWith(start))?.[1];
  const answerOf = (url, answer) => {
    if (blanked(url, answer.type)) {
      return { ...answer, body: empty() };
    }
    const width = widthFor(url, answer.type);
    return width
      ? { ...answer, type: 'image/webp', body: shrunk(answer.body, width) }
      : { ...answer, body: take(answer.body, answer.type) };
  };
  const blanked = (url, type) => !isText(type) && blank.some((part) => url.includes(part));
  const JSON_TYPE = 'application/json';
  const kept = (url) => !drop.some((start) => pathOf(url).startsWith(start));
  const frames = chosen(framesOf(raw), scenes).map((frame) => ({
    name: frame.name,
    t: frame.t,
    at: frame.at,
    answers: Object.fromEntries(
      Object.entries(frame.answers)
        .filter(([url]) => kept(url))
        .map(([url, answer]) => [scrubUrl(url, rules), answerOf(url, answer)]),
    ),
    streams: Object.fromEntries(
      Object.entries(frame.streams).map(([url, stream]) => [
        scrubUrl(url, rules),
        Object.fromEntries(
          Object.entries(stream).map(([event, { t, body }]) => [event, { t, body: take(body, JSON_TYPE) }]),
        ),
      ]),
    ),
  }));
  const posts = postsOf(raw)
    .filter((post) => kept(post.url))
    .map(({ t, url, status, type, sent, body, events }) => ({
      t,
      url: scrubUrl(url, rules),
      status,
      type,
      sent: take(sent, JSON_TYPE),
      body: take(body, type),
      events: events.map((hash) => take(hash, JSON_TYPE)),
    }));
  const tape = {
    version: VERSION,
    scenes: frames,
    posts,
    bodies,
    ...(chapters && { chapters }),
    ...(away && { away }),
    ...(run && { run }),
  };
  assertClean(tape, rules);
  return tape;
}

export function sizesOf(tape) {
  const sizes = new Map();
  const counted = new Set();
  const add = (route, hash) => {
    if (hash === null || counted.has(hash)) {
      return;
    }
    counted.add(hash);
    const size = gzipSync(bodyOf(tape.bodies[hash])).length;
    const row = sizes.get(route) ?? { route, bodies: 0, size: 0 };
    sizes.set(route, { route, bodies: row.bodies + 1, size: row.size + size });
  };
  for (const { answers, streams } of tape.scenes) {
    for (const [url, { body }] of Object.entries(answers)) {
      add(pathOf(url).split('/').slice(0, 3).join('/'), body);
    }
    for (const stream of Object.values(streams)) {
      Object.values(stream).forEach(({ body }) => add('/events', body));
    }
  }
  for (const { url, sent, body, events } of tape.posts) {
    [sent, body, ...events].forEach((hash) => add(`POST ${pathOf(url)}`, hash));
  }
  return [...sizes.values()].toSorted((a, b) => b.size - a.size);
}

const pictures = (tape) =>
  new Set(
    tape.scenes.flatMap(({ answers }) =>
      Object.entries(answers)
        .filter(([, { type }]) => type && !isText(type))
        .map(([url]) => pathOf(url)),
    ),
  );

const MACHINE = /((?:[\w-]+\.)+)ts\.net/giu;

function machinesOf(raw) {
  const names = new Set();
  for (const line of raw.lines) {
    if (line.body && (line.kind === 'event' || isText(line.type))) {
      for (const [, name] of raw.body(line.body).toString('utf8').matchAll(MACHINE)) {
        names.add(name.split('.')[0]);
      }
    }
  }
  return [...names];
}

export async function pack({ from, out, scenes, drop, blank, recipe = {}, run, hide = {}, own = privateHere() }) {
  const raw = followed(await readStore(from), recipe);
  const rules = rulesFor(merged(own, hide));
  const tape = packTape(raw, {
    scenes,
    drop: [...(drop ?? []), ...(recipe.drop ?? [])],
    blank: [...(blank ?? []), ...(recipe.blank ?? [])],
    shrink: recipe.shrink,
    chapters: recipe.chapters,
    away: recipe.away,
    run: run ? await keepRun({ ...run, rules }) : null,
    rules,
  });
  const bytes = encodeTape(tape);
  mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  writeFileSync(out, bytes);
  const known = new Set([...(own.machines ?? []), ...(hide.machines ?? [])].map((name) => name.toLowerCase()));
  const machines = machinesOf(raw).filter((name) => !known.has(name.toLowerCase()));
  return {
    file: path.resolve(out),
    size: bytes.length,
    scenes: tape.scenes.map(({ name, at }) => ({ name, at })),
    sizes: sizesOf(tape),
    pictures: [...pictures(tape)].toSorted(),
    machines,
    broken: raw.broken,
    big: bytes.length > BIG,
  };
}

const size = (bytes) =>
  bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

export function reportOf(done) {
  const lines = [`${done.file}: ${size(done.size)}, scenes ${done.scenes.map((scene) => scene.name).join(', ')}`];
  for (const { route, bodies, size: own } of done.sizes) {
    lines.push(`  ${size(own).padStart(9)}  ${String(bodies).padStart(4)}  ${route}`);
  }
  if (done.pictures.length > 0) {
    lines.push(`LOOK AT ${done.pictures.length} PICTURES YOURSELF: words drawn in them are not checked.`);
    lines.push(...done.pictures.map((url) => `  ${url}`));
  }
  if (done.machines.length > 0) {
    lines.push(
      `MACHINES SEEN: ${done.machines.join(', ')}. Pack again with --machine <name> if one stands alone in a text.`,
    );
  }
  if (done.broken > 0) {
    lines.push(`${done.broken} lines of the raw tape could not be read.`);
  }
  if (done.big) {
    lines.push(`THE TAPE IS OVER ${size(BIG)}: keep fewer scenes, or leave a path out with --drop.`);
  }
  return lines.join('\n');
}

const listed = { type: 'string', multiple: true, default: [] };

async function main(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      help: { type: 'boolean', short: 'h' },
      from: { type: 'string' },
      out: { type: 'string' },
      scenes: { type: 'string' },
      recipe: { type: 'string' },
      run: { type: 'string' },
      key: { type: 'string' },
      check: { type: 'string' },
      drop: listed,
      blank: listed,
      account: listed,
      machine: listed,
      user: listed,
      word: listed,
    },
  });
  if (values.help) {
    console.log(HELP);
    return;
  }
  const hide = { accounts: values.account, machines: values.machine, users: values.user, words: values.word };
  if (values.check) {
    assertClean(decodeTape(readFileSync(values.check)), rulesFor(merged(privateHere(), hide)));
    console.log(`${values.check}: nothing private found.`);
    return;
  }
  if (!values.from || !values.out) {
    throw new Error(HELP);
  }
  const scenes = values.scenes?.split(',').map((name) => name.trim());
  const { from, out, drop, blank } = values;
  const recipe = values.recipe ? JSON.parse(readFileSync(values.recipe, 'utf8')) : {};
  const run = values.run ? { root: path.resolve(values.run), key: values.key } : undefined;
  console.log(reportOf(await pack({ from, out, scenes, drop, blank, recipe, run, hide })));
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
