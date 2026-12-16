import { h } from './dom.mjs';
import { failureOf, refusalWords } from './failure.mjs';
import { stateMark } from './marks.mjs';

export function shortPath(root, max = 44) {
  const text = String(root ?? '');
  return text.length > max ? `…${text.slice(text.length - max + 1)}` : text;
}

export const stateOf = (repo) => {
  if (repo.current) {
    return 'Open here';
  }
  return repo.running ? 'Running' : 'Not running';
};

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
  const input = h('input', {
    type: 'text',
    class: 'repo-path',
    'aria-label': 'Full path of a folder',
    placeholder: 'Full path of a folder',
    spellcheck: 'false',
    autocomplete: 'off',
  });
  const submit = h('button', { type: 'submit' }, 'Open');
  const form = h('form', { class: 'repo-open' }, input, submit);
  menu.replaceChildren(
    h('div', { class: 'repo-label' }, 'Repos'),
    list,
    h('div', { class: 'repo-label' }, 'Open another'),
    form,
    status,
  );

  const say = (text, refused = false) => {
    status.className = refused ? 'banner repo-status' : 'repo-status';
    status.dataset.tone = refused ? 'red' : '';
    status.textContent = text;
  };

  const busy = (on) => {
    for (const control of menu.querySelectorAll('button, input')) {
      control.disabled = on || control.dataset.current === 'true';
    }
  };

  const open = async (root, name) => {
    say(`Opening ${name}…`);
    busy(true);
    const answer = await post('/repos/open', { root }, ask);
    if (answer.url) {
      go(`${answer.url}#home`);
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
      void open(root, root.split(/[\\/]/u).findLast(Boolean) ?? root);
    }
  });
  menu.addEventListener('toggle', (event) => {
    if (event.newState === 'open') {
      void draw();
    }
  });
  return { draw };
}
