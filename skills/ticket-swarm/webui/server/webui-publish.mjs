import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readMark } from '../../../update-gh-board/private-mark.mjs';
import { gitText, isPrivatePath } from '../../private/files.mjs';
import { readPublish } from '../../private/publish.mjs';
import { privateDir, storeDirOf } from '../../private/store.mjs';
import { offThread } from './off-thread.mjs';
import { RefusalError } from './webui-http.mjs';
import { posting, reading } from './webui-private.mjs';

const SWARM = path.join(import.meta.dirname, '..', '..', 'swarm.mjs');
const ACTS = new URL('webui-publish-acts.mjs', import.meta.url);
const PREPARE_WAIT_MS = 60 * 60e3;
const POLL_MS = 60e3;
const BRANCH_NAME = /^\w[\w./-]{0,80}$/u;
const TITLE_MAX = 200;
const BODY_MAX = 20_000;
const POLLED = new Set(['published', 'closed']);

function prepareArgs(root, parent, { title, body, name }) {
  const args = [SWARM, 'publish', String(parent)];
  if (title !== undefined) {
    args.push('--title', title);
  }
  if (name !== undefined) {
    args.push('--name', name);
  }
  if (body !== undefined) {
    const file = path.join(privateDir(root), 'publish', `${parent}.body.md`);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, body);
    args.push('--body-file', file);
  }
  return args;
}

const defaultPublishing = (root) => ({
  prepare: (parent, options) =>
    new Promise((resolve, reject) => {
      execFile(
        process.execPath,
        prepareArgs(root, parent, options),
        { cwd: root, windowsHide: true, timeout: PREPARE_WAIT_MS, maxBuffer: 16 << 20 },
        (error, _, err) => (error ? reject(new Error((err || error.message).trim().slice(-600))) : resolve()),
      );
    }),
  approve: async (parent, code) => {
    await offThread(ACTS, 'approveAt', root, parent, code);
    return readPublish(root, parent);
  },
  status: async (parent) => {
    await offThread(ACTS, 'statusAt', root, parent);
    return readPublish(root, parent);
  },
});

function recordsOf(root) {
  const folder = path.join(privateDir(root), 'publish');
  const names = existsSync(folder) ? readdirSync(folder) : [];
  return names
    .flatMap((name) => {
      const parent = /^(?<n>\d+)\.json$/u.exec(name)?.groups.n;
      return parent ? [readPublish(root, parent)] : [];
    })
    .filter(Boolean);
}

export function publishItems(root, features = []) {
  const mark = readMark(root);
  if (!mark || mark.broken) {
    return [];
  }
  return features.flatMap((feature) => {
    if (!feature.n) {
      return [];
    }
    const record = readPublish(root, feature.n);
    feature.publish = { state: record?.state ?? null, url: record?.pr?.url ?? null, sharedRepo: mark.sharedRepo };
    const finished = feature.total > 0 && feature.done === feature.total;
    if (!finished || record?.state === 'published' || record?.state === 'merged') {
      return [];
    }
    const reason =
      record?.state === 'closed'
        ? `The pull request on ${mark.sharedRepo} was closed without a merge.`
        : `Nothing reaches ${mark.sharedRepo} until you approve it.`;
    const id = `p${feature.n}|publish`;
    return [
      {
        id,
        kind: 'publish',
        key: `p${feature.n}`,
        parent: feature.n,
        ticket: null,
        title: feature.title ?? `#${feature.n}`,
        reason,
        detail: reason,
        at: new Date(0).toISOString(),
        deadline: null,
        answers: [{ letter: 'A', label: 'Review', action: { page: `inbox?item=${encodeURIComponent(id)}` } }],
      },
    ];
  });
}

function statsOf(root, { base, tip }) {
  const rows = gitText(root, ['diff', '--numstat', '--no-renames', base, tip]).split('\n').filter(Boolean);
  return Object.fromEntries(
    rows.map((row) => {
      const [added, removed, file] = row.split('\t');
      return [file, { added: Number(added) || 0, removed: Number(removed) || 0 }];
    }),
  );
}

function heldOf(root, { base, branch }) {
  const during = gitText(root, ['log', '--reverse', '--format=%cI', `${base}..${branch}`]);
  const since = during.split('\n').find(Boolean) ?? gitText(root, ['log', '-1', '--format=%cI', base]);
  const rows = gitText(storeDirOf(root), ['log', `--since=${since}`, '--name-only', '--format=']).split('\n');
  return [...new Set(rows.filter((file) => file && isPrivatePath(file)))].toSorted();
}

function attempt(work, fallback) {
  try {
    return work();
  } catch {
    return fallback;
  }
}

function parentOf(value) {
  const parent = Number(value);
  if (!Number.isInteger(parent) || parent < 1) {
    throw new RefusalError(400, 'Send the number of a parent issue.');
  }
  return parent;
}

const fits = (value, max) => value === undefined || (typeof value === 'string' && value.length <= max);

function wordsOf({ title, body, name }) {
  if (!fits(title, TITLE_MAX) || title?.startsWith('--') || !fits(body, BODY_MAX)) {
    throw new RefusalError(400, 'The title or the description is too long.');
  }
  if (name !== undefined && !(typeof name === 'string' && BRANCH_NAME.test(name))) {
    throw new RefusalError(400, 'The branch name takes letters, numbers, dots, dashes and slashes.');
  }
  return { title, body, name };
}

export function publishRoutes({ root, publishing = defaultPublishing(root), changed = () => {}, pollMs = POLL_MS }) {
  const jobs = new Map();

  const shown = async (url) => {
    const parent = parentOf(url.searchParams.get('parent'));
    const record = readPublish(root, parent);
    return {
      record,
      sharedRepo: readMark(root)?.sharedRepo ?? null,
      stats: record ? attempt(() => statsOf(root, record), {}) : {},
      held: record ? attempt(() => heldOf(root, record), []) : [],
      job: jobs.get(parent) ?? null,
    };
  };

  const prepare = async (body) => {
    const parent = parentOf(body.parent);
    const words = wordsOf(body);
    if (!jobs.get(parent)?.running) {
      jobs.set(parent, { running: true, error: null });
      void publishing.prepare(parent, words).then(
        () => {
          jobs.set(parent, { running: false, error: null });
          changed();
        },
        (error) => jobs.set(parent, { running: false, error: error.message }),
      );
    }
    return { ok: true };
  };

  const approve = async (body) => {
    const parent = parentOf(body.parent);
    if (jobs.get(parent)?.running) {
      throw new RefusalError(409, 'The check still runs.');
    }
    const record = await publishing.approve(parent, String(body.code ?? ''));
    changed();
    return { record };
  };

  let polling = false;
  const poll = async () => {
    if (polling || !readMark(root)) {
      return;
    }
    polling = true;
    for await (const record of recordsOf(root).filter((one) => one.pr && POLLED.has(one.state))) {
      try {
        const now = await publishing.status(record.parent);
        if (now.state !== record.state) {
          changed();
        }
      } catch (error) {
        console.error(`#${record.parent}: the pull request was not read: ${error.message}`);
      }
    }
    polling = false;
  };
  const timer = setInterval(() => void poll(), pollMs);
  timer.unref();
  const first = setTimeout(() => void poll(), Math.min(pollMs, 5e3));
  first.unref();

  return {
    reads: { '/private/publish': reading(shown) },
    posts: { '/private/publish/prepare': posting(prepare), '/private/publish/approve': posting(approve) },
    close: () => {
      clearInterval(timer);
      clearTimeout(first);
    },
  };
}
