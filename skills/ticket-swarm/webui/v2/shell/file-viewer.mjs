import { btn, codeBlock, copyButton, diffBlock, termBlock } from './code-block.mjs';
import { isRemotePage } from './device.mjs';
import { h, icon } from './dom.mjs';
import { answerOf, failureOf } from './failure.mjs';
import { langName, langOfFile } from './hl.mjs';

const baseName = (file) => file.split('/').at(-1);
const dirName = (file) => file.split('/').slice(0, -1).join('/');

const SIZES = [
  [1024 * 1024, 'MB'],
  [1024, 'KB'],
];

export function sizeText(bytes) {
  const [unit, name] = SIZES.find(([size]) => bytes >= size) ?? [1, 'bytes'];
  return `${unit === 1 ? bytes : (bytes / unit).toFixed(1)} ${name}`;
}

async function readFile(file, branch) {
  const asked = new URLSearchParams({ path: file, ...(branch ? { branch } : {}) });
  const view = await answerOf(await fetch(`/pet/file?${asked}`));
  if (view.error) {
    throw new Error(view.error);
  }
  return view;
}

export function changedLines(change) {
  const marked = new Set();
  for (const hunk of change?.hunks ?? []) {
    let now = hunk.new;
    for (const line of typeof now === 'number' ? hunk.lines : []) {
      if (line.startsWith('+')) {
        marked.add(now);
      }
      now += line.startsWith('-') ? 0 : 1;
    }
  }
  return marked;
}

export const codeHref = (root, file) => `vscode://file/${encodeURI(`${root.replaceAll('\\', '/')}/${file}`)}`;

export function editorLink(root, file, line = null) {
  if (!root) {
    return null;
  }
  const full = `${String(root).replaceAll('\\', '/').replace(/\/$/u, '')}/${file}`;
  return `vscode://file/${full
    .split('/')
    .map(encodeURIComponent)
    .join('/')
    .replace(/^(?<drive>[A-Za-z])%3A/u, '$<drive>:')}${line ? `:${line}` : ''}`;
}

export function fileAct({ root, file, remote }) {
  return remote ? { open: file } : { href: codeHref(root, file) };
}

const note = (text, tone = null) => h('p', { class: 'fv-note', 'data-tone': tone }, text);

function fileBody(view, { line, change }) {
  if (view.kind === 'image') {
    return h('div', { class: 'fv-picture' }, h('img', { src: view.src, alt: view.path }));
  }
  if (view.kind === 'pdf') {
    return h(
      'div',
      { class: 'fv-picture' },
      note('A PDF is not shown here.'),
      h('a', { class: 'button', href: view.src, target: '_blank', rel: 'noopener' }, 'Open it in a new tab'),
    );
  }
  if (view.kind !== 'text') {
    return note('This file is not text, so it is not shown here.');
  }
  if (view.text === '') {
    return note('This file is empty.');
  }
  const block = codeBlock(view.text, {
    lang: langOfFile(view.path),
    numbers: true,
    bare: true,
    mark: changedLines(change),
  });
  block.classList.add('fv-code');
  const at = line ? block.querySelectorAll('.kb-rows > .cl')[line - 1] : null;
  if (at) {
    at.dataset.at = '';
  }
  return block;
}

function diffBody(change, file) {
  if (change.hunks.length === 0) {
    return note('This change has no lines to show.');
  }
  const block = diffBlock(change.hunks, { lang: langOfFile(file), bare: true });
  block.classList.add('fv-code');
  return block;
}

function tabsOf(names, show) {
  const tabs = h('div', { class: 'seg fv-tabs', role: 'group', 'aria-label': 'What to show' });
  const pick = (id) => {
    for (const tab of tabs.children) {
      tab.setAttribute('aria-pressed', String(tab.dataset.tab === id));
    }
    show(id);
  };
  for (const [id, ...label] of names) {
    const tab = h('button', { type: 'button', 'data-tab': id, 'aria-pressed': 'false' }, ...label);
    tab.addEventListener('click', () => pick(id));
    tabs.append(tab);
  }
  return Object.assign(tabs, { pick });
}

export function openFileViewer(
  file,
  { line = null, tab = 'file', change = null, root = '', read = readFile, tree = '', more = null, branch = null } = {},
) {
  const path = String(file).replaceAll('\\', '/');
  const files = tree !== null;
  const remote = isRemotePage(globalThis.location);
  const info = h('span', { class: 'ck-meta' }, files ? 'Reading…' : '');
  const stage = h('div', { class: 'fv-stage' }, note('Reading the file…'));
  const bodies = { file: files ? stage : null, changes: change ? diffBody(change, path) : null };
  const show = (id) => {
    for (const [name, body] of Object.entries(bodies)) {
      if (body) {
        body.hidden = name !== id;
      }
    }
  };
  const tabs =
    change && files
      ? tabsOf(
          [
            ['file', 'File'],
            [
              'changes',
              tree ? 'Changes' : 'Changes in this chat',
              h(
                'span',
                { class: 'ck-meta' },
                change.added ? h('span', { class: 'ck-add' }, `+${change.added}`) : null,
                change.removed ? h('span', { class: 'ck-del' }, `−${change.removed}`) : null,
              ),
            ],
          ],
          show,
        )
      : null;
  const editor = remote || branch ? null : editorLink(root, path, line);
  const dialog = h(
    'dialog',
    { class: 'fv', 'aria-label': path },
    h(
      'header',
      { class: 'fv-head' },
      h('span', { class: 'ck-ico', 'data-tone': 'blue' }, icon('file')),
      h('div', { class: 'fv-name' }, h('strong', {}, baseName(path)), h('span', {}, dirName(path))),
      tabs,
      info,
      more
        ? btn(
            more.name,
            [icon(more.mark), h('span', {}, more.name)],
            () => {
              dialog.close();
              more.act();
            },
            { cls: 'ghost fv-btn' },
          )
        : null,
      copyButton(path, 'Copy the path'),
      editor
        ? h(
            'a',
            { class: 'button ghost fv-btn', href: editor, title: 'Open in your editor' },
            icon('external'),
            h('span', {}, 'Editor'),
          )
        : null,
      btn('Close', icon('close'), () => dialog.close(), { title: 'Close (Esc)' }),
    ),
    bodies.file,
    bodies.changes,
  );
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) {
      dialog.close();
    }
  });
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  tabs?.pick(tab === 'changes' || !files ? 'changes' : 'file');
  if (files) {
    void read(tree ? `${tree}/${path}` : path, branch).then(
      (view) => {
        const words =
          view.kind === 'text'
            ? [`${view.cut ? 'First ' : ''}${view.lines} lines`, langName(langOfFile(view.path))]
            : [sizeText(view.size)];
        info.textContent = [...words, ...(branch ? [`on ${branch}`] : [])].join(' · ');
        const cut = `Only the first part of this file shows. The whole file is ${sizeText(view.size)}.`;
        stage.replaceChildren(...(view.cut ? [note(cut)] : []), fileBody(view, { line, change }));
        stage.querySelector('[data-at]')?.scrollIntoView({ block: 'center' });
      },
      (error) => {
        info.textContent = '';
        stage.replaceChildren(note(failureOf(error), 'bad'));
      },
    );
  }
  return dialog;
}

const TASK_STATE = { run: 'Running', stopping: 'Stopping', ok: 'Done', fail: 'Failed', stopped: 'Stopped' };
const TASK_TONE = { run: 'blue', stopping: 'amber', ok: 'green', fail: 'red', stopped: 'grey' };

export function openPictureViewer(src, name = 'Picture') {
  const dialog = h(
    'dialog',
    { class: 'fv', 'aria-label': name },
    h(
      'header',
      { class: 'fv-head' },
      h('span', { class: 'ck-ico', 'data-tone': 'blue' }, icon('image')),
      h('div', { class: 'fv-name' }, h('strong', {}, name), h('span', {}, 'Attached to the chat')),
      btn('Close', icon('close'), () => dialog.close(), { title: 'Close (Esc)' }),
    ),
    h('div', { class: 'fv-stage' }, h('div', { class: 'fv-picture' }, h('img', { src, alt: name }))),
  );
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) {
      dialog.close();
    }
  });
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}

export function openOutputViewer(task, { read, every = 2000 } = {}) {
  const info = h('span', { class: 'ck-meta fv-state' }, 'Reading…');
  const stage = h('div', { class: 'fv-stage' }, note('Reading the output…'));
  let timer = 0;
  const dialog = h(
    'dialog',
    { class: 'fv', 'aria-label': `Output of ${task.title ?? 'the command'}` },
    h(
      'header',
      { class: 'fv-head' },
      h('span', { class: 'ck-ico', 'data-tone': 'text' }, icon('terminal')),
      h('div', { class: 'fv-name' }, h('strong', {}, 'Background command'), h('span', {}, task.title ?? '')),
      info,
      btn('Close', icon('close'), () => dialog.close(), { title: 'Close (Esc)' }),
    ),
    stage,
  );
  const show = (out) => {
    const atEnd = stage.scrollHeight - stage.scrollTop - stage.clientHeight < 40;
    info.dataset.tone = TASK_TONE[out.state] ?? 'grey';
    info.textContent = [TASK_STATE[out.state] ?? '', out.cut ? 'only the end is shown' : '']
      .filter(Boolean)
      .join(' · ');
    const block = termBlock({
      shell: out.cmd?.shell ?? 'sh',
      command: out.cmd?.text ?? out.title ?? task.title ?? '',
      output: out.text || 'No output yet.',
      failed: out.state === 'fail',
      max: 0,
    });
    block.classList.add('fv-code');
    stage.replaceChildren(block);
    if (atEnd) {
      stage.scrollTop = stage.scrollHeight;
    }
  };
  const load = async () => {
    try {
      const out = await read(task);
      if (out.error) {
        throw new Error(out.error);
      }
      show(out);
      if (dialog.open && (out.state === 'run' || out.state === 'stopping')) {
        timer = setTimeout(load, every);
      }
    } catch (error) {
      info.textContent = '';
      stage.replaceChildren(note(failureOf(error), 'bad'));
    }
  };
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) {
      dialog.close();
    }
  });
  dialog.addEventListener('close', () => {
    clearTimeout(timer);
    dialog.remove();
  });
  document.body.append(dialog);
  dialog.showModal();
  void load();
  return dialog;
}
