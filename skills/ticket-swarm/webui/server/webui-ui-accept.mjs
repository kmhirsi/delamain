import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { git as procGit, gitOk } from '../../runner/interface-processes.mjs';
import { mockupDir } from '../plan/webui-mockup-create.mjs';
import { readMark } from '../../../update-gh-board/board.mjs';
import { syncDocs } from '../../private/sync.mjs';

const fail = (message, status = 400) => Object.assign(new Error(message), { status });

function saveYours({ root, parent, message, edit }) {
  syncDocs(root);
  edit(path.join(root, ...mockupDir(parent).split('/')), mockupDir(parent));
  return syncDocs(root, root, { message }).head;
}

function commitOnParent({ root, parent, git, message, edit }) {
  if (readMark(root)) {
    return saveYours({ root, parent, message, edit });
  }
  const ref = `refs/heads/parent/${parent}`;
  let before;
  try {
    before = git(root, 'rev-parse', '-q', '--verify', ref).trim();
  } catch {
    throw fail(`The branch parent/${parent} does not exist.`, 404);
  }
  const tmp = mkdtempSync(path.join(tmpdir(), 'delamain-accept-'));
  const dir = path.join(tmp, 'wt');
  try {
    git(root, 'worktree', 'add', '--detach', dir, before);
    edit(path.join(dir, ...mockupDir(parent).split('/')), mockupDir(parent));
    git(dir, 'add', '--', mockupDir(parent));
    try {
      git(dir, 'diff', '--cached', '--quiet');
      return before;
    } catch {}
    const who = gitOk(dir, 'config', 'user.email')
      ? []
      : ['-c', 'user.name=Delamain', '-c', 'user.email=delamain@localhost'];
    git(dir, ...who, 'commit', '--no-verify', '-m', message);
    const commit = git(dir, 'rev-parse', 'HEAD').trim();
    git(root, 'update-ref', ref, commit, before);
    return commit;
  } finally {
    try {
      git(root, 'worktree', 'remove', '--force', dir);
    } catch {}
    rmSync(tmp, { recursive: true, force: true });
    gitOk(root, 'worktree', 'prune');
  }
}

function screenIn(folder, id) {
  const file = path.join(folder, 'checks.json');
  let doc;
  try {
    doc = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw fail(`Cannot read checks.json of the parent: ${error.message}`, 404);
  }
  const screen = (doc.screens ?? []).find((s) => s.id === id);
  if (!screen) {
    throw fail(`No screen ${id} in checks.json.`, 404);
  }
  return { file, doc, screen };
}

const save = (file, doc) => writeFileSync(file, `${JSON.stringify(doc, null, 2)}\n`);

export function acceptShot({ root, parent, screen, png, git = procGit }) {
  if (!png) {
    throw fail('There is no screenshot to accept.');
  }
  let version = 0;
  const commit = commitOnParent({
    root,
    parent,
    git,
    message: `Accept the built ${screen} as the mockup of #${parent}`,
    edit(folder) {
      const found = screenIn(folder, screen);
      version = Number(found.screen.version ?? 1) + 1;
      found.screen.version = version;
      found.screen.outdated = true;
      const target = path.join(folder, found.screen.png ?? `${screen}.png`);
      if (typeof png === 'string') {
        copyFileSync(png, target);
      } else {
        writeFileSync(target, png);
      }
      save(found.file, found.doc);
    },
  });
  return { commit, version };
}

export function waiveCheck({ root, parent, screen, check, reason, git = procGit, now = () => new Date() }) {
  const why = String(reason ?? '').trim();
  if (!why) {
    throw fail('A waiver needs a reason.');
  }
  const at = (typeof now === 'function' ? now() : now).toISOString();
  const commit = commitOnParent({
    root,
    parent,
    git,
    message: `Waive check ${check} of ${screen} on #${parent}`,
    edit(folder) {
      const found = screenIn(folder, screen);
      const target = (found.screen.checks ?? []).find((c) => c.id === check);
      if (!target) {
        throw fail(`No check ${check} on screen ${screen}.`, 404);
      }
      target.waived = { reason: why, at };
      save(found.file, found.doc);
    },
  });
  return { commit };
}

function rounds(dir) {
  try {
    return readdirSync(dir)
      .map(Number)
      .filter((r) => Number.isInteger(r) && r > 0);
  } catch {
    return [];
  }
}

export function lastShotOf({ root, n, screen }) {
  const shots = path.join(root, '.claude', 'swarm', 'shots');
  const key = (() => {
    try {
      return readdirSync(shots)
        .filter((k) => rounds(path.join(shots, k, String(n))).length > 0)
        .toSorted()
        .at(-1);
    } catch {
      return undefined;
    }
  })();
  if (!key) {
    throw fail(`Ticket ${n} has no UI check yet.`, 404);
  }
  const base = path.join(shots, key, String(n));
  const round = Math.max(...rounds(base));
  let data;
  try {
    data = JSON.parse(readFileSync(path.join(base, String(round), 'ui-check.json'), 'utf8'));
  } catch {
    throw fail(`Ticket ${n} has no UI check yet.`, 404);
  }
  const s = (data.screens ?? []).find((x) => x.id === screen);
  if (!s) {
    throw fail(`No screen ${screen} in the UI check.`, 404);
  }
  const parent = /(?:^|\/)p(?<k>\d+)\/[^/]+$/u.exec(String(s.mockup ?? '').replaceAll(path.sep, '/'))?.groups.k;
  const shot = s.shots?.[s.theme]?.image ?? Object.values(s.shots ?? {})[0]?.image;
  if (!parent || !shot) {
    throw fail(`Screen ${screen} has no mockup of a parent or no screenshot.`);
  }
  return { parent: Number(parent), png: path.resolve(root, shot) };
}
