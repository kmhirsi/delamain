import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { defaultBranch, git as procGit, gitOk } from '../../runner/interface-processes.mjs';
import { readMark } from '../../../update-gh-board/board.mjs';
import { withoutComments } from '../../health/suppressions.mjs';
import { syncDocs } from '../../private/sync.mjs';

export const mockupDir = (parent) => `docs/mockups/p${parent}`;

export const contractLine = (parent) => `Contract: ${mockupDir(parent)}/contract.md`;

export function checksFile(parent, screens) {
  return {
    parent: Number(parent),
    screens: screens.map((s) => ({
      id: s.id,
      title: s.title ?? s.id,
      view: s.view ?? '',
      width: s.width ?? 1440,
      theme: s.theme ?? 'dark',
      fixture: s.fixture ?? '',
      html: `${s.id}.html`,
      png: `${s.id}.png`,
      version: s.version,
      outdated: false,
      checks: s.checks ?? [],
    })),
  };
}

const selectorText = (a) =>
  a
    ? ` (${[a.role, a.name ? `"${a.name}"` : ''].filter(Boolean).join(' ')}${a.within ? ` within ${selectorText(a.within).trim().slice(1, -1)}` : ''})`
    : '';

const itemOf = (c) => `- [ ] ${c.text ?? c.id}${selectorText(c.a)}${c.b ? ` and${selectorText(c.b)}` : ''}`;

export function mockupText(ticket, screens, { parent, uiCheck }) {
  const own = (ticket.screens ?? []).flatMap((id) => screens.find((s) => s.id === id) ?? []);
  if (own.length === 0) {
    return ticket.body;
  }
  const lines = own.map((s) => {
    const file = `${mockupDir(parent)}/${s.id}.html`;
    return uiCheck ? `Mockup: ${file}` : `Mockup of ${s.title ?? s.id} (no UI check in this repo): ${file}`;
  });
  const items = own.flatMap((s) => (s.checks ?? []).map(itemOf));
  return [ticket.body, '', ...lines, ...(items.length > 0 ? ['', '## Mockup checks', '', ...items] : [])]
    .join('\n')
    .trim();
}

function baseRef(root, git) {
  const main = defaultBranch(root);
  if (!main) {
    throw new Error('The repo has no default branch.');
  }
  const remote = `refs/remotes/origin/${main}`;
  const has = (ref) => {
    try {
      git(root, 'rev-parse', '-q', '--verify', ref);
      return true;
    } catch {
      return false;
    }
  };
  return has(remote) ? remote : `refs/heads/${main}`;
}

function writeMockups(dir, { parent, screens, extra }) {
  const out = path.join(dir, ...mockupDir(parent).split('/'));
  mkdirSync(out, { recursive: true });
  const files = [];
  for (const s of screens) {
    const page = `${s.id}.html`;
    const html = s.htmlFile ? readFileSync(s.htmlFile, 'utf8') : (s.html ?? '');
    writeFileSync(path.join(out, page), withoutComments(page, html));
    files.push(`${mockupDir(parent)}/${page}`);
    if (s.pngFile || s.png) {
      if (s.pngFile) {
        copyFileSync(s.pngFile, path.join(out, `${s.id}.png`));
      } else {
        writeFileSync(path.join(out, `${s.id}.png`), s.png);
      }
      files.push(`${mockupDir(parent)}/${s.id}.png`);
    }
  }
  if (screens.length > 0) {
    writeFileSync(path.join(out, 'checks.json'), `${JSON.stringify(checksFile(parent, screens), null, 2)}\n`);
    files.push(`${mockupDir(parent)}/checks.json`);
  }
  for (const one of extra) {
    writeFileSync(path.join(out, one.name), one.text);
    files.push(`${mockupDir(parent)}/${one.name}`);
  }
  return files;
}

function keepMockups({ root, parent, screens, extra }) {
  syncDocs(root);
  const files = writeMockups(root, { parent, screens, extra });
  syncDocs(root, root, { message: `Contract and mockups of #${parent}` });
  return { branch: null, files };
}

export function commitMockups({ root, parent, screens, extra = [], git = procGit }) {
  if (readMark(root)) {
    return keepMockups({ root, parent, screens, extra });
  }
  const branch = `parent/${parent}`;
  const ref = `refs/heads/${branch}`;
  let exists = true;
  try {
    git(root, 'rev-parse', '-q', '--verify', ref);
  } catch {
    exists = false;
  }
  const start = exists ? ref : baseRef(root, git);
  const before = git(root, 'rev-parse', start).trim();
  const tmp = mkdtempSync(path.join(tmpdir(), 'delamain-mockups-'));
  const dir = path.join(tmp, 'wt');
  try {
    git(root, 'worktree', 'add', '--detach', dir, before);
    const files = writeMockups(dir, { parent, screens, extra });
    git(dir, 'add', '--', mockupDir(parent));
    let changed = false;
    try {
      git(dir, 'diff', '--cached', '--quiet');
    } catch {
      changed = true;
    }
    if (changed) {
      const who = gitOk(dir, 'config', 'user.email')
        ? []
        : ['-c', 'user.name=Delamain', '-c', 'user.email=delamain@localhost'];
      const what = screens.length > 0 ? 'Contract and mockups' : 'Contract';
      git(dir, ...who, 'commit', '--no-verify', '-m', `${what} of #${parent}`);
      git(root, 'update-ref', ref, git(dir, 'rev-parse', 'HEAD').trim(), exists ? before : '');
    }
    return { branch, files };
  } finally {
    try {
      git(root, 'worktree', 'remove', '--force', dir);
    } catch {}
    rmSync(tmp, { recursive: true, force: true });
    gitOk(root, 'worktree', 'prune');
  }
}
