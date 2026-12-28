import { h } from '../../shell/dom.mjs';

const number = (n) => n.toLocaleString('en-US');

function choiceCard({ title, best, words, act }) {
  const tag = best ? h('span', { class: 'tag best' }, 'Recommended') : null;
  return h(
    'div',
    { class: 'pick', 'data-best': best ? '' : null },
    h('h3', {}, title, tag),
    h('p', {}, words),
    h('span', { class: 'acts' }, act),
  );
}

export function copiesChoice({ files, changes, mb, old, version }, { out, keep }) {
  const title = old
    ? 'This repo commits its copies of Delamain, and they are from another version'
    : 'This repo commits its copies of Delamain';
  const update = old
    ? `Updating them to ${version} changes ${number(changes)} of ${number(files)} files. `
    : `They are ${number(files)} files, and each update changes many of them. `;
  return h(
    'section',
    { class: 'loud-choice', role: 'alert', 'data-check': 'own-copies-choice' },
    h('h2', {}, title),
    h(
      'p',
      {},
      `${update}Your gates, such as format and lint, read those files too unless they leave them out. Choose before you update, or a commit may not pass.`,
    ),
    h(
      'div',
      { class: 'picks' },
      choiceCard({
        title: 'Take them out of git',
        best: true,
        words: `Delamain uses the one copy in your home folder, updated with the app. The repo gets ${mb > 0 ? `${mb} MB` : `${number(files)} files`} smaller and the next updates change no file. People who clone the repo install Delamain themselves. The change is staged: you commit it.`,
        act: out,
      }),
      choiceCard({
        title: 'Keep them in git',
        words:
          'Everyone who clones the repo gets them. A chat leaves the folders out of your gates first, then updates. Each update stays a big commit.',
        act: keep,
      }),
    ),
  );
}
