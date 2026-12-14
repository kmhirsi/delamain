// What Create does with the contract of a plan session (SPEC 5.5, 5.12): commit it, with the approved mockups when it
// has screens, to `parent/<n>`, and put the `Contract:` line, the `Mockup:` lines and the checks into the tickets.
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { defaultBranch, git as procGit, gitOk } from '../../runner/interface-processes.mjs';

/** The folder of the contract of parent `n` in the repo: its `contract.md`, and the mockups when it has screens. */
export const mockupDir = (parent) => `docs/mockups/p${parent}`;

/** The line each ticket of parent `n`, and the parent, carries: where its contract is (SPEC 5.12). */
export const contractLine = (parent) => `Contract: ${mockupDir(parent)}/contract.md`;

/**
 * The `checks.json` of a parent: its screens with their checks (SPEC 5.12).
 * @param {number | string} parent
 * @param {{ id: string, title?: string, view?: string, width?: number, theme?: string, fixture?: string,
 *   version: number, checks?: object[] }[]} screens
 */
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

/** One check as an acceptance item. */
const itemOf = (c) => `- [ ] ${c.text ?? c.id}${selectorText(c.a)}${c.b ? ` and${selectorText(c.b)}` : ''}`;

/**
 * The body of `ticket` with its mockup lines and the checks of its screens as acceptance items. A ticket that
 * changes no screen keeps its body. With `uiCheck` false the lines are links without the `Mockup:` key.
 * @param {{ body: string, screens?: string[] }} ticket
 * @param {{ id: string, title?: string, checks?: object[] }[]} screens
 * @param {{ parent: number | string, uiCheck: boolean }} options
 */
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

/** The ref of the head of the default branch: origin's when it has one. */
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

/**
 * Commit the contract and the approved version of each screen to `docs/mockups/p<parent>/` on `parent/<parent>`: the branch is made
 * from the head of the default branch when missing, else the commit goes on top of its head. A temporary worktree
 * does the work: the default branch and the working tree stay as they are.
 * `extra` are more files of the folder, such as `contract.md`, `story.md` and `impact.json` (SPEC 5.12). With no
 * screen it writes no `checks.json`.
 * @param {{ root: string, parent: number | string, git?: typeof procGit, screens: { id: string, version: number,
 *   htmlFile: string, pngFile?: string | null, checks?: object[] }[], extra?: { name: string, text: string }[] }} input
 * @returns {{ branch: string, files: string[] }}
 */
export function commitMockups({ root, parent, screens, extra = [], git = procGit }) {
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
    const out = path.join(dir, ...mockupDir(parent).split('/'));
    mkdirSync(out, { recursive: true });
    const files = [];
    for (const s of screens) {
      if (s.htmlFile) {
        copyFileSync(s.htmlFile, path.join(out, `${s.id}.html`));
      } else {
        writeFileSync(path.join(out, `${s.id}.html`), s.html ?? '');
      }
      files.push(`${mockupDir(parent)}/${s.id}.html`);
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
    } catch {
      // The folder goes next.
    }
    rmSync(tmp, { recursive: true, force: true });
    gitOk(root, 'worktree', 'prune');
  }
}
