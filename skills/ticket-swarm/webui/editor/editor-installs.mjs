import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { mkdir, readdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { writeAtomic } from '../../runner/interface-files.mjs';
import { RefusalError } from '../server/webui-http.mjs';
import { checked, each, fromTheNet } from './editor-download.mjs';
import { LANGUAGES } from './editor-languages.mjs';
import { languageServer } from './editor-lsp.mjs';
import { programOnPath, runProgram } from './editor-programs.mjs';
import { unpack } from './editor-unpack.mjs';

const LOCK = JSON.parse(readFileSync(new URL('servers.lock.json', import.meta.url), 'utf8'));
const STATE = 'delamain.json';
const ANSWERS = new Set(['later', 'never', 'ask']);
const HERE = `${process.platform}-${process.arch}`;
const NEEDS_MS = 60e3;
const BUILD_MS = 10 * 60e3;
const PROBE_MS = 20e3;

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) ?? null;
  } catch {
    return null;
  }
};

const namesIn = (dir) => {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
};

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
};

const stateOf = (dir) => readJson(path.join(dir, STATE));

const write = (dir, state) => writeAtomic(path.join(dir, STATE), `${JSON.stringify(state)}\n`);

const clear = async (dir) => {
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => null);
};

async function sizeOf(dir) {
  const rows = await readdir(dir, { withFileTypes: true, recursive: true });
  const sizes = await Promise.all(
    rows.filter((one) => one.isFile()).map(async (one) => (await stat(path.join(one.parentPath, one.name))).size),
  );
  return sizes.reduce((sum, one) => sum + one, 0);
}

const wordsFor = (error) => {
  if (error.code === 'ENOSPC') {
    return 'The disk is full.';
  }
  if (['EACCES', 'EPERM', 'EBUSY'].includes(error.code)) {
    return 'The folder of Delamain could not be written. Another program may hold it.';
  }
  return error.message;
};

const versionIn = (text, pattern) => Math.max(0, ...Array.from(text.matchAll(pattern), (one) => Number(one.groups.n)));

const inFull = ({ command, args, settings }, root) => {
  const found = path.isAbsolute(command) ? { command, args: [] } : programOnPath(command, root);
  return found ? { command: found.command, args: [...found.args, ...args], settings } : null;
};

export async function startsUp(run, cwd) {
  const server = languageServer({ cwd, ...run });
  try {
    await server.start();
  } finally {
    await server.close();
  }
}

export function serverInstalls({
  root,
  home,
  source = fromTheNet,
  lock = LOCK,
  languages = LANGUAGES,
  tryOut = startsUp,
}) {
  const base = path.join(home, '.claude', 'swarm', 'language-servers');
  const shown = path.join('~', path.relative(home, base));
  const answersFile = path.join(base, 'answers.json');
  const jobs = new Map();
  const heard = new Set();
  const needs = new Map();

  const offered = (id) => {
    const language = languages.find((one) => one.id === id);
    if (!language?.offer) {
      throw new RefusalError(404, 'There is nothing to install for this language.');
    }
    return language;
  };

  const ready = (id) =>
    namesIn(path.join(base, id))
      .map((name) => path.join(base, id, name))
      .map((dir) => Object.assign({ dir }, stateOf(dir)))
      .filter((one) => one.state === 'ready')
      .toSorted(
        (a, b) => Number(b.version === lock[id]?.version) - Number(a.version === lock[id]?.version) || b.at - a.at,
      );

  const workOf = (id, cwd) =>
    path.join(base, 'work', id, createHash('sha256').update(path.resolve(cwd)).digest('hex').slice(0, 12));

  const installed = (language, cwd) => {
    const [one] = language.offer ? ready(language.id) : [];
    if (!one || !language.offer.run) {
      return null;
    }
    const work = workOf(language.id, cwd);
    mkdirSync(work, { recursive: true });
    return inFull(language.offer.run(one.dir, work), root);
  };

  const partsOf = (id) => (lock[id]?.files ?? []).filter((one) => !one.on || one.on === HERE);
  const bytesOf = (id) => partsOf(id).reduce((sum, one) => sum + one.bytes, 0);
  const fits = (language) => Boolean(language.offer.module) || partsOf(language.id).length > 0;
  const hasAll = (id) => !lock[id]?.files.some((one) => one.on) || partsOf(id).some((one) => one.on);

  const needOf = async ({ offer }) => {
    if (!offer?.needs) {
      return null;
    }
    const { name, program, args, version, least, href } = offer.needs;
    const kept = needs.get(program);
    if (kept && Date.now() - kept.at < NEEDS_MS) {
      return kept.answer;
    }
    const found = programOnPath(program, root);
    const said = found
      ? await runProgram({ command: found.command, args: [...found.args, ...args] }, { cwd: home, ms: PROBE_MS }).catch(
          () => null,
        )
      : null;
    const met = Boolean(found) && (said === null || versionIn(said.out + said.err, version) >= least);
    const answer = { name, href, met };
    needs.set(program, { at: Date.now(), answer });
    return answer;
  };

  const answers = () => readJson(answersFile) ?? {};
  const keepAnswer = (id, answer) => {
    offered(id);
    if (!ANSWERS.has(answer)) {
      throw new RefusalError(400, 'There is no such answer.');
    }
    const { [id]: _, ...rest } = answers();
    mkdirSync(base, { recursive: true });
    writeAtomic(answersFile, `${JSON.stringify(answer === 'ask' ? rest : { ...rest, [id]: answer }, null, 2)}\n`);
  };

  const sweep = () =>
    Promise.all(
      Object.keys(lock).flatMap((id) =>
        namesIn(path.join(base, id))
          .map((name) => path.join(base, id, name))
          .filter((dir) => {
            const state = stateOf(dir);
            return state?.state === 'gone' || (state?.state === 'making' && !alive(state.pid));
          })
          .map(clear),
      ),
    );

  const drop = async (id, dirs) => {
    for (const { dir } of dirs) {
      write(dir, { state: 'gone' });
    }
    await Promise.all([...heard].map((listener) => listener(id)));
    await Promise.all(dirs.map(({ dir }) => clear(dir)));
  };

  const download = async (job, id, dir) => {
    const { signal } = job.stop;
    const parts = partsOf(id);
    job.total = parts.reduce((sum, one) => sum + one.bytes, 0);
    await each(parts, async (one) => {
      signal.throwIfAborted();
      try {
        const heardOf = (size) => {
          job.done += size;
        };
        const bytes = await source(one.url, { signal, max: one.bytes, heard: heardOf });
        job.phase = job.done < job.total ? job.phase : 'unpacking';
        await unpack(checked(bytes, one), { ...one, dir: path.join(dir, one.into ?? '') });
      } catch (error) {
        job.stop.abort(error);
        throw error;
      }
    });
  };

  const build = async (job, { offer, id }, dir) => {
    const go = programOnPath('go', root);
    const cache = path.join(dir, 'cache');
    const env = {
      ...process.env,
      GOBIN: dir,
      GOPATH: path.join(cache, 'path'),
      GOCACHE: path.join(cache, 'build'),
      GOMODCACHE: path.join(cache, 'modules'),
      GOFLAGS: '-modcacherw',
      GOTOOLCHAIN: 'local',
      GOENV: 'off',
      GOPROXY: 'https://proxy.golang.org',
      GOSUMDB: 'sum.golang.org',
      GONOSUMDB: '',
      GONOSUMCHECK: '',
      GOPRIVATE: '',
      GOINSECURE: '',
    };
    const { code, err } = await runProgram(
      { command: go.command, args: [...go.args, 'install', `${offer.module}@${lock[id].version}`] },
      { cwd: dir, env, ms: BUILD_MS, signal: job.stop.signal },
    );
    if (code !== 0) {
      throw new Error(`Go could not build it: ${err.trim().split('\n').at(-1)}`);
    }
    await clear(cache);
  };

  const make = async (job, language) => {
    const { id, offer } = language;
    const { version } = lock[id];
    const dir = path.join(base, id, `${version}-${randomBytes(4).toString('hex')}`);
    await mkdir(dir, { recursive: true });
    write(dir, { state: 'making', pid: process.pid });
    try {
      if (offer.module) {
        job.phase = 'building';
        await build(job, language, dir);
      } else {
        await download(job, id, dir);
      }
      job.stop.signal.throwIfAborted();
      if (offer.run) {
        job.phase = 'starting';
        const work = path.join(dir, 'work');
        await mkdir(work);
        await tryOut(inFull(offer.run(dir, work), root), work);
        await clear(work);
      }
      job.stop.signal.throwIfAborted();
      const before = ready(id);
      write(dir, { state: 'ready', version, at: Date.now(), size: await sizeOf(dir) });
      await drop(id, before);
    } catch (error) {
      write(dir, { state: 'gone' });
      await clear(dir);
      throw error;
    }
  };

  const start = async (id) => {
    const language = offered(id);
    if (jobs.get(id)?.phase && !jobs.get(id).error) {
      return;
    }
    const need = await needOf(language);
    if (need && !need.met) {
      throw new RefusalError(409, `This needs ${need.name} first. Delamain does not install it.`);
    }
    if (!fits(language) || !hasAll(id)) {
      throw new RefusalError(409, 'There is no build of this server for this computer.');
    }
    const job = { phase: 'downloading', done: 0, total: bytesOf(id), stop: new AbortController(), error: null };
    jobs.set(id, job);
    job.ended = make(job, language).then(
      () => jobs.delete(id),
      (error) => {
        if (job.cancelled) {
          jobs.delete(id);
        } else {
          job.error = `${wordsFor(error)} Nothing was installed.`;
        }
      },
    );
  };

  const cancel = async (id) => {
    const job = jobs.get(id);
    if (job) {
      job.cancelled = true;
      job.stop.abort(new Error('It was cancelled.'));
      await job.ended;
      jobs.delete(id);
    }
  };

  const remove = async (id) => {
    offered(id);
    await drop(id, ready(id));
  };

  const jobOf = (id) => {
    const job = jobs.get(id);
    return job ? { phase: job.phase, done: job.done, total: job.total, error: job.error } : null;
  };

  const briefOf = async (language) => {
    const { id, offer } = language;
    if (!offer) {
      return null;
    }
    const [kept] = ready(id);
    return {
      server: offer.server,
      gives: offer.gives,
      licence: offer.licence,
      from: offer.from,
      href: offer.href,
      version: lock[id].version,
      bytes: offer.module ? null : bytesOf(id),
      fits: fits(language) && hasAll(id),
      needs: await needOf(language),
      into: shown,
      kept: kept ? { version: kept.version, size: kept.size, old: kept.version !== lock[id].version } : null,
      answer: answers()[id] ?? null,
      job: jobOf(id),
    };
  };

  void sweep();

  return {
    shown,
    installed,
    briefOf,
    start,
    cancel,
    remove,
    answer: keepAnswer,
    dirOf: (id) => ready(id)[0]?.dir ?? null,
    onChange: (listener) => heard.add(listener),
    settled: (id) => jobs.get(id)?.ended,
    close: () => Promise.all([...jobs.keys()].map(cancel)),
  };
}
