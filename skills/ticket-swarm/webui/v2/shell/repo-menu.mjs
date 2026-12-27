import { h, icon } from './dom.mjs';
import { failureOf, refusalWords } from './failure.mjs';
import { stateMark } from './marks.mjs';

export function shortPath(root, max = 44) {
  const text = String(root ?? '');
  return text.length > max ? `…${text.slice(text.length - max + 1)}` : text;
}

export function crumbsOf(dir) {
  const text = String(dir ?? '');
  const win = /^[A-Za-z]:/u.test(text);
  const sep = win ? '\\' : '/';
  const parts = text.split(/[\\/]/u).filter(Boolean);
  const crumbs = win ? [] : [{ name: '/', path: '/' }];
  let at = win ? '' : '/';
  for (const part of parts) {
    if (win && at === '') {
      at = `${part}${sep}`;
    } else {
      at = at.endsWith(sep) ? `${at}${part}` : `${at}${sep}${part}`;
    }
    crumbs.push({ name: part, path: at });
  }
  return crumbs;
}

const nameOf = (dir) => String(dir).split(/[\\/]/u).findLast(Boolean) ?? String(dir);

export const stateOf = (repo) => {
  if (repo.current) {
    return 'Open here';
  }
  return repo.running ? 'Running' : 'Not running';
};

const GAP = 6;
const EDGE = 8;
const NARROW = 600;
const SLOW_MS = 1500;
const JUST_CLOSED_MS = 300;

export function anchorOf(box, size, view) {
  if (view.width < NARROW) {
    return null;
  }
  const most = (room, length) => Math.max(EDGE, room - length - EDGE);
  const left = Math.min(Math.max(EDGE, box.left + box.width / 2 - size.width / 2), most(view.width, size.width));
  const below = box.bottom + GAP;
  const above = box.top - GAP - size.height;
  let top = Math.min(below, most(view.height, size.height));
  if (below + size.height > view.height - EDGE && above >= EDGE) {
    top = above;
  }
  return { left: Math.round(left), top: Math.round(top) };
}

export function openRepoMenu(from, menu = document.getElementById('repo-menu')) {
  if (!menu) {
    return;
  }
  if (menu.matches(':popover-open')) {
    menu.hidePopover();
    return;
  }
  if (Date.now() - Number(menu.dataset.closedAt ?? 0) < JUST_CLOSED_MS) {
    return;
  }
  menu.showPopover();
  const at = anchorOf(
    from.getBoundingClientRect(),
    { width: menu.offsetWidth, height: menu.offsetHeight },
    { width: innerWidth, height: innerHeight },
  );
  if (at) {
    menu.style.inset = `${at.top}px auto auto ${at.left}px`;
  }
}

async function post(path, body, ask) {
  try {
    const response = await ask(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const answer = await response.json();
    return response.ok ? answer : { error: refusalWords(answer.error) };
  } catch (error) {
    return { error: failureOf(error) };
  }
}

export function repoMenu(menu, { ask = (...args) => fetch(...args), go = (url) => location.assign(url) } = {}) {
  const list = h('div', { class: 'repo-list', role: 'group', 'aria-label': 'Opened repos' });
  const status = h('p', { class: 'repo-status', role: 'status' });
  const crumbs = h('nav', { class: 'repo-crumbs', 'aria-label': 'Folder' });
  const folders = h('div', { class: 'repo-folders', role: 'group', 'aria-label': 'Folders' });
  const input = h('input', {
    type: 'text',
    class: 'repo-path',
    'aria-label': 'Full path of a folder',
    placeholder: 'Full path of a folder',
    spellcheck: 'false',
    autocomplete: 'off',
  });
  const submit = h('button', { type: 'submit', class: 'primary' }, 'Open');
  const form = h('form', { class: 'repo-open' }, input, submit);
  const projects = h('a', { class: 'button repo-new', href: '#projects' }, icon('plus'), 'New project or clone');
  projects.addEventListener('click', () => menu.hidePopover());
  const picker = { here: null };
  menu.replaceChildren(
    h('div', { class: 'repo-label' }, 'Repos'),
    list,
    projects,
    h('div', { class: 'repo-label' }, 'Open another'),
    h('div', { class: 'repo-picker' }, crumbs, folders, form),
    status,
  );

  const say = (text, refused = false, working = false) => {
    status.className = refused ? 'banner repo-status' : 'repo-status';
    status.dataset.tone = refused ? 'red' : '';
    status.toggleAttribute('data-busy', working);
    status.textContent = text;
  };

  const busy = (on) => {
    for (const control of menu.querySelectorAll('button, input')) {
      control.disabled = on || control.dataset.current === 'true';
    }
  };

  const open = async (root, name) => {
    say(`Starting Delamain for ${name}…`, false, true);
    busy(true);
    const slow = setTimeout(() => say(`Waiting for ${name} to answer…`, false, true), SLOW_MS);
    const answer = await post('/repos/open', { root }, ask);
    clearTimeout(slow);
    if (answer.url) {
      say(`Opening ${name}…`, false, true);
      go(answer.url);
      return;
    }
    busy(false);
    say(answer.error, true);
  };

  const stop = async (repo) => {
    say(`Stopping ${repo.name}…`);
    busy(true);
    const answer = await post('/repos/stop', { root: repo.root }, ask);
    busy(false);
    if (answer.error) {
      say(answer.error, true);
      return;
    }
    await draw();
    say(`${repo.name} stopped.`);
  };

  const row = (repo) => {
    const button = h(
      'button',
      {
        type: 'button',
        class: 'repo-row',
        title: repo.root,
        'aria-current': repo.current ? 'true' : null,
        'data-current': String(repo.current),
        'data-running': String(repo.running),
        disabled: repo.current,
      },
      h('span', { class: 'repo-row-name' }, repo.name),
      h(
        'span',
        { class: 'repo-row-state' },
        stateMark(repo.current || repo.running ? 'progress' : 'todo', stateOf(repo)),
        stateOf(repo),
      ),
      h('span', { class: 'repo-row-path mono' }, shortPath(repo.root)),
    );
    button.addEventListener('click', () => void open(repo.root, repo.name));
    if (repo.current || !repo.running) {
      return button;
    }
    const end = h(
      'button',
      { type: 'button', class: 'repo-stop', 'aria-label': `Stop ${repo.name}`, title: 'Stop its Web UI' },
      'Stop',
    );
    end.addEventListener('click', () => void stop(repo));
    return h('div', { class: 'repo-item' }, button, end);
  };

  const folderRow = (folder) => {
    const into = h(
      'button',
      { type: 'button', class: 'repo-folder', title: folder.path, 'data-repo': String(folder.repo) },
      icon('folder'),
      h('span', { class: 'repo-folder-name' }, folder.name),
      folder.repo ? h('span', { class: 'repo-tag' }, 'git repo') : null,
    );
    into.addEventListener('click', () => void browse(folder.path));
    if (!folder.repo) {
      return into;
    }
    const start = h(
      'button',
      { type: 'button', class: 'repo-small', 'aria-label': `Open ${folder.name}`, title: `Open ${folder.path}` },
      'Open',
    );
    start.addEventListener('click', () => void open(folder.path, folder.name));
    return h('div', { class: 'repo-item' }, into, start);
  };

  const crumbButton = (crumb, last) => {
    const button = h(
      'button',
      { type: 'button', class: 'repo-crumb', title: crumb.path, 'aria-current': last ? 'location' : null },
      crumb.name,
    );
    button.addEventListener('click', () => void browse(crumb.path));
    return button;
  };

  const browse = async (dir = picker.here) => {
    const query = dir ? `?dir=${encodeURIComponent(dir)}` : '';
    try {
      const response = await ask(`/repos/folders${query}`);
      const answer = await response.json();
      if (!response.ok) {
        say(refusalWords(answer.error), true);
        return;
      }
      say('');
      picker.here = answer.dir;
      input.value = answer.dir;
      const trail = crumbsOf(answer.dir);
      crumbs.replaceChildren(...trail.map((crumb, at) => crumbButton(crumb, at === trail.length - 1)));
      crumbs.scrollLeft = crumbs.scrollWidth;
      const others = answer.parent
        ? []
        : answer.roots
            .filter((r) => r.toLowerCase() !== answer.dir.toLowerCase())
            .map((r) => ({ name: r, path: r, repo: false }));
      const rows = [...others, ...answer.folders].map(folderRow);
      const empty = rows.length === 0 ? [h('p', { class: 'repo-empty' }, 'No folders in here.')] : [];
      const more =
        answer.more > 0 ? [h('p', { class: 'repo-empty' }, `${answer.more} more not shown: type the path.`)] : [];
      folders.replaceChildren(...rows, ...empty, ...more);
      folders.scrollTop = 0;
    } catch (error) {
      say(failureOf(error), true);
    }
  };

  const draw = async () => {
    say('');
    try {
      const response = await ask('/repos');
      const { repos = [] } = await response.json();
      list.replaceChildren(...repos.map(row));
    } catch {
      list.replaceChildren(
        h(
          'p',
          { class: 'banner repo-status', 'data-tone': 'red' },
          'Delamain cannot read the list of repos. Reload the page.',
        ),
      );
    }
  };

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const root = input.value.trim();
    if (root) {
      void open(root, nameOf(root));
    }
  });
  input.addEventListener('keydown', (event) => {
    const typed = input.value.trim();
    if (event.key === 'Enter' && typed && typed !== picker.here) {
      event.preventDefault();
      void browse(typed);
    }
  });
  menu.addEventListener('toggle', (event) => {
    if (event.newState === 'closed') {
      menu.style.inset = '';
      menu.dataset.closedAt = String(Date.now());
    }
    if (event.newState === 'open') {
      void draw();
      void browse();
    }
  });
  return { draw, browse };
}
