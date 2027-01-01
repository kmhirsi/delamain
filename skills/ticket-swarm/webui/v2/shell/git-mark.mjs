import { icon } from './dom.mjs';

const FIRST_MS = 4000;
const EACH_MS = 30e3;
const ALL_EACH = 20;
const MIN_MB = 100;
const PHONE = 760;
const seen = { turn: 0, mb: 0, n: 0, timer: 0 };

export const freeWords = (mb) =>
  mb >= 1000 ? `${(mb / 1000).toFixed(mb >= 10_000 ? 0 : 1)} GB can be freed` : `${Math.round(mb)} MB can be freed`;

const plural = (n) => `${n} ${n === 1 ? 'change' : 'changes'}`;
const byId = (id) => document.querySelector(`#${id}`);

export function drawGitMark({ n, mb }) {
  const badge = byId('git-count');
  badge.hidden = n === 0;
  badge.textContent = n > 99 ? '99+' : String(n);
  badge.parentElement.title = n > 0 ? `Git: ${plural(n)} not committed` : 'Git';
  const quick = byId('status-git');
  quick.hidden = n === 0;
  quick.replaceChildren(icon('commit'), `${plural(n)} to commit`);
  quick.title = 'Commit here, beside this view';
  const unused = byId('status-unused');
  unused.hidden = mb < MIN_MB;
  unused.replaceChildren(icon('broom'), freeWords(mb));
  unused.title = 'Unused worktrees that are safe to remove';
}

async function read() {
  const all = seen.turn % ALL_EACH === 0;
  seen.turn += 1;
  try {
    const response = await fetch(`/git/mark${all ? '?all=1' : ''}`);
    if (response.ok) {
      const { n, mb, measuring } = await response.json();
      Object.assign(seen, { n, mb: all ? mb : seen.mb, turn: measuring ? 0 : seen.turn });
      drawGitMark(seen);
    }
  } catch {
    seen.turn = 0;
  }
}

function again(ms) {
  clearTimeout(seen.timer);
  seen.timer = setTimeout(async () => {
    if (!document.hidden) {
      await read();
    }
    again(EACH_MS);
  }, ms);
}

export function startGitMark(nav) {
  const button = byId('status-git');
  const close = () => {
    byId('git-quick')?.remove();
    button.setAttribute('aria-expanded', 'false');
  };
  button.addEventListener('click', async () => {
    if (innerWidth < PHONE) {
      location.hash = '#git';
      return;
    }
    if (byId('git-quick')) {
      close();
      return;
    }
    const { openQuick } = await import('../views/git/git.mjs');
    const host = document.createElement('aside');
    host.id = 'git-quick';
    host.setAttribute('aria-label', 'Git, small');
    document.querySelector('.app').append(host);
    button.setAttribute('aria-expanded', 'true');
    openQuick(host, nav(), close);
  });
  addEventListener('hashchange', () => {
    if (/^#\/?git(?:\/|\?|$)/u.test(location.hash)) {
      close();
    }
  });
  addEventListener('delamain:git', () => again(200));
  again(FIRST_MS);
}
