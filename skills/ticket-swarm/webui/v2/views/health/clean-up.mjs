import { agentButton } from '../../shell/agent-button.mjs';
import { banner } from '../../shell/banner.mjs';
import { h } from '../../shell/dom.mjs';
import { answerOf, failureOf } from '../../shell/failure.mjs';
import { step } from './private-setup.mjs';

const FRESH_MS = 20e3;

const state = { root: null, at: 0, data: null, error: null, busy: null, way: 'gone', message: null };

const number = (n) => n.toLocaleString('en-US');
const count = (n, word) => `${number(n)} ${word}${n === 1 ? '' : 's'}`;

async function ask(body) {
  const sent = body
    ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
    : { cache: 'no-store' };
  const answer = await answerOf(await fetch('/clean', sent));
  if (answer.error) {
    throw new Error(answer.error);
  }
  return answer;
}

function load(root, redraw) {
  if (state.root === root && Date.now() - state.at < FRESH_MS) {
    return;
  }
  if (state.root !== root) {
    Object.assign(state, { data: null, error: null, busy: null, way: 'gone', message: null });
  }
  Object.assign(state, { root, at: Date.now() });
  ask()
    .then(
      (data) => state.root === root && Object.assign(state, { data }),
      (error) => state.root === root && Object.assign(state, { error: failureOf(error) }),
    )
    .finally(redraw);
}

async function send(body, nav) {
  Object.assign(state, { busy: body.act, error: null });
  nav.redraw();
  try {
    Object.assign(state, { data: await ask(body), at: Date.now() });
  } catch (error) {
    state.error = failureOf(error);
  }
  state.busy = null;
  nav.redraw();
  return state.error === null;
}

function button(words, act, click, { primary = false, disabled = false } = {}) {
  const busy = state.busy === act;
  const el = h(
    'button',
    {
      type: 'button',
      class: primary ? 'btn primary' : 'btn',
      disabled: disabled || state.busy !== null,
      'aria-busy': busy ? 'true' : null,
      'data-act': act,
    },
    busy ? h('span', { class: 'spinner' }) : null,
    words,
  );
  el.addEventListener('click', () => !el.disabled && void click());
  return el;
}

const total = (groups) => groups.reduce((sum, one) => sum + (one.id === 'guide' ? 0 : one.files), 0);
const inGit = (groups) => groups.some((one) => one.tracked > 0);

const NAMES = {
  copies: 'Skills and agents',
  settings: 'Settings of Delamain',
  views: 'Map and stories',
  mine: 'Your other private files',
  guide: 'Lines for the agents',
};

const WORDS = {
  gone: {
    copies: 'The copies of Delamain in this repo. Skills of your own stay.',
    settings: 'The board, the labels, the tickets and the design report.',
    views: 'What agents wrote about the code and the app.',
    mine: 'Files that only stealth mode kept out of the shared repo.',
    guide: 'Only the part about Delamain. The rest of the file stays.',
  },
  stealth: {
    copies: 'They leave this repo. Delamain uses the ones in your home folder.',
    settings: 'They stay on this computer, out of git. The board of the team does not come along.',
    views: 'They stay on this computer, out of git.',
    guide: 'Only the part about Delamain. Yours goes in a file that git ignores.',
  },
};

const row = (name, words, end, props = {}) =>
  h(
    'li',
    { class: 'pv-row', ...props },
    h('b', { class: 'clean-name' }, name),
    h('span', { class: 'pv-grow pv-about' }, words),
    h('span', { class: 'pv-about' }, end),
  );

const groupRow = ({ id, files, names }) =>
  row(
    NAMES[id],
    WORDS[state.way][id],
    files > names.length ? count(files, 'file') : names.map((name) => name.split('/').at(-1)).join(', '),
    { 'data-group': id, title: names.join('\n') },
  );

function wayCard(way, title, words, nav) {
  const pick = h('input', { type: 'radio', name: 'clean-way', value: way });
  pick.checked = state.way === way;
  pick.addEventListener('change', () => {
    state.way = way;
    nav.redraw();
  });
  return h(
    'label',
    { class: 'pv-opt', 'data-on': state.way === way ? 'true' : null },
    h('h2', {}, pick, title),
    h('p', { class: 'pv-sub' }, words),
  );
}

function boardLink(board) {
  return board ? 'The board, the tickets and the labels. Close the board there if you do not need it.' : null;
}

function chooseScreen({ groups, private: mine, github, board }, nav) {
  if (groups.length === 0) {
    return [
      h('h1', {}, 'No file of Delamain is in this repo'),
      h('div', { class: 'pv-foot' }, h('a', { class: 'button btn', href: '#health' }, 'Open Health')),
    ];
  }
  const canHide = !mine && github;
  const stealth = state.way === 'stealth' && canHide;
  const git = inGit(groups);
  return [
    h('h1', {}, 'Clean up the Delamain files'),
    h(
      'p',
      { class: 'pv-sub' },
      'Nothing changes until you press the button. A copy of what goes stays in .claude/swarm on this computer.',
    ),
    canHide
      ? h(
          'div',
          { class: 'pv-two', role: 'radiogroup', 'aria-label': 'What do you want?' },
          wayCard(
            'gone',
            'Remove Delamain completely',
            'The repo is as if Delamain was never set up. You can set it up again at any time.',
            nav,
          ),
          wayCard(
            'stealth',
            'Go to stealth mode',
            'The files leave git and stay on this computer. Only you see Delamain.',
            nav,
          ),
        )
      : null,
    h('span', { class: 'pv-label' }, stealth ? 'Leaves the repo' : 'Removed'),
    h('ul', { class: 'cd' }, ...groups.map(groupRow)),
    h('span', { class: 'pv-label' }, 'Left alone'),
    h(
      'ul',
      { class: 'cd' },
      row('Your own files', 'Coding standards, glossary, decision records, lint config and git hooks.', ''),
      board || mine
        ? row('On GitHub', mine ? `Your private repo ${mine.ticketRepo ?? ''}` : boardLink(board), '')
        : null,
      row('On this computer', 'Past runs, costs and chats. They are not in git.', '.claude/swarm'),
    ),
    git
      ? banner(
          'amber',
          'The past still shows Delamain.',
          'The files leave the next version of the repo. Old commits, pull requests and tickets keep them.',
        )
      : null,
    h(
      'div',
      { class: 'clean-acts' },
      button(
        stealth ? 'Take it out of git' : 'Remove Delamain',
        'remove',
        () => send({ act: 'remove', way: stealth ? 'stealth' : 'gone' }, nav),
        {
          primary: true,
        },
      ),
      h('a', { class: 'button btn', href: '#health' }, 'Not now'),
    ),
  ];
}

function commitRow({ waiting, others, message }, nav) {
  if (others > 0) {
    return banner(
      'amber',
      'Other changes are staged too.',
      'Unstage them to commit the clean-up here, or commit all of it yourself.',
    );
  }
  const field = h('input', {
    type: 'text',
    class: 'mono commit-message',
    maxlength: 200,
    value: state.message ?? message,
    'aria-label': 'Commit message',
  });
  field.addEventListener('input', () => {
    state.message = field.value;
  });
  const commit = () => send({ act: 'commit', message: field.value }, nav);
  field.addEventListener('keydown', (event) => event.key === 'Enter' && state.busy === null && void commit());
  return h(
    'div',
    { class: 'commit-offer' },
    h('p', { class: 'pv-sub' }, `${count(waiting, 'change')} ${waiting === 1 ? 'is' : 'are'} staged.`),
    h('div', { class: 'commit-row' }, field, button('Commit now', 'commit', commit, { primary: true })),
  );
}

const namedPrompt = ({ named, namedMore, way }) =>
  [
    way === 'stealth'
      ? 'I take Delamain out of this shared repo, so that only I use it. These files of the repo still name it:'
      : 'I removed Delamain from this repo. These files still name it:',
    ...named.map((file) => `- ${file}`),
    namedMore > 0 ? `- and ${namedMore} more: find them with git grep` : null,
    'Take out only what belongs to Delamain: scripts, dependencies, hooks, CI steps, ignore lines and mentions. Keep every rule and check of the repo itself, and make none weaker. Run the checks once, then show me the change and ask before you commit.',
  ]
    .filter(Boolean)
    .join('\n');

function namedNote(done, nav) {
  if (done.named.length === 0) {
    return null;
  }
  const all = done.named.length + done.namedMore;
  const first = done.named.slice(0, 4).join(', ');
  return banner(
    'amber',
    `${count(all, 'file')} of yours still ${all === 1 ? 'names' : 'name'} Delamain.`,
    all > 4 ? `${first} and ${number(all - 4)} more.` : `${first}.`,
    agentButton('Let a chat take it out', namedPrompt(done), nav.draft),
  );
}

const copyWords = ({ copy }) => (copy ? ['A copy is in ', h('code', {}, copy), '.'] : []);

function stealthScreen(done, nav) {
  const { committed, waiting, onMain } = done;
  const ready = waiting === 0 && onMain === 0;
  return [
    h('h1', {}, 'On the way to stealth mode'),
    h('p', { class: 'pv-sub' }, 'The files are out of git and still on this computer. ', ...copyWords(done)),
    waiting > 0 ? commitRow(done, nav) : null,
    h(
      'ol',
      { class: 'cd pv-steps' },
      committed
        ? step(1, 'Commit the change', waiting === 0 ? 'Done.' : 'The files leave the repo with this commit.', null, {
            ok: waiting === 0,
          })
        : null,
      committed
        ? step(
            2,
            'Bring it to the main branch on GitHub',
            onMain === 0
              ? 'Nothing of Delamain is there.'
              : `${count(onMain, 'file')} of Delamain ${onMain === 1 ? 'is' : 'are'} still there. Push the commit, or merge its branch.`,
            onMain > 0 ? button('Look again', 'look', () => send({ act: 'look' }, nav)) : null,
            { ok: ready },
          )
        : null,
      step(
        committed ? 3 : 1,
        'Start stealth mode',
        'Your tickets go to a private repo of yours, and a check stops a push that would show Delamain.',
        button('Go on', 'stealth', () => nav.go('#health/private/set'), { primary: ready, disabled: !ready }),
      ),
    ),
    namedNote(done, nav),
  ];
}

function goneScreen(done, nav) {
  const { committed, waiting, files, onMain } = done;
  const again = async () => {
    if (await send({ act: 'forget' }, nav)) {
      nav.go('#start');
    }
  };
  return [
    h('h1', {}, waiting > 0 ? 'Delamain is out of this repo, not committed yet' : 'Delamain is out of this repo'),
    h('p', { class: 'pv-sub' }, `${count(files, 'file')} removed. `, ...copyWords(done)),
    waiting > 0 ? commitRow(done, nav) : null,
    committed && waiting === 0 && onMain > 0
      ? h('p', { class: 'pv-sub' }, 'Push it, or merge its branch, and GitHub no longer has the files either.')
      : null,
    namedNote(done, nav),
    h('div', { class: 'clean-acts' }, button('Set it up again', 'forget', again, { primary: waiting === 0 })),
  ];
}

function screenOf(nav) {
  const { data, error } = state;
  const failure = error ? banner('red', 'Delamain could not do that.', error) : null;
  if (!data) {
    return [failure ?? h('p', { class: 'pv-sub' }, 'Reading the repo…')];
  }
  const { done } = data;
  if (!done) {
    return [failure, ...chooseScreen(data, nav)];
  }
  return [failure, ...(done.way === 'stealth' ? stealthScreen(done, nav) : goneScreen(done, nav))];
}

export function renderClean(el, model, nav) {
  load(model?.webui?.root ?? '', nav.redraw);
  const { data, error, busy, way } = state;
  const seen = JSON.stringify([data, error, busy, way]);
  if (el.querySelector(':scope > .pv')?.dataset.seen === seen) {
    return;
  }
  const back = h('a', { class: 'clean-back', href: '#health' }, 'Back to Health');
  el.replaceChildren(h('div', { class: 'pv pv-clean', 'data-seen': seen }, back, ...screenOf(nav).filter(Boolean)));
}

function offerWords({ groups, done }) {
  if (done) {
    const open = done.way === 'stealth' || done.waiting > 0;
    return open
      ? {
          title: 'The clean-up is not finished',
          words:
            done.waiting > 0
              ? 'Delamain is out of the repo, and the change waits for a commit.'
              : 'Delamain is out of git here. Stealth mode is not started yet.',
          act: 'Go on',
        }
      : null;
  }
  const files = total(groups);
  if (files === 0) {
    return null;
  }
  return {
    title: 'Clean up the Delamain files',
    words: `${count(files, 'file')} of Delamain ${files === 1 ? 'is' : 'are'} in this repo. Remove ${files === 1 ? 'it' : 'them'} completely, or keep Delamain to yourself.`,
    act: 'Clean up…',
  };
}

export function cleanOffer(model, nav) {
  load(model?.webui?.root ?? '', nav.redraw);
  const words = state.data ? offerWords(state.data) : null;
  if (!words) {
    return { node: null, stamp: null };
  }
  const node = h(
    'section',
    { class: 'cd strip clean-offer' },
    h('div', {}, h('h3', {}, words.title), h('p', {}, words.words)),
    h('a', { class: 'button btn', href: '#health/clean' }, words.act),
  );
  return { node, stamp: words };
}
