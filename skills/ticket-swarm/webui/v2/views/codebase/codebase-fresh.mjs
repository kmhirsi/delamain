import { h } from '../../shell/dom.mjs';

export const AGAIN_MS = 2000;
export const AGAIN_MOST = 30_000;

export const askedOf = (branch, sha) => `${branch ?? ''}@${sha}`;

export function isBehind(snapshot, asked, sha) {
  if (!snapshot) {
    return false;
  }
  return Boolean(snapshot.updating) || (sha !== null && askedOf(snapshot.branch ?? null, snapshot.sha) !== asked);
}

export const nextWait = (wait) => Math.min(AGAIN_MOST, wait * 2);

export function isDue({ behind, asked, read, now }) {
  return behind && (read.asked !== asked || now >= read.again);
}

export function behindNote({ behind, error }) {
  if (error) {
    const cause = error.replace(/\.$/u, '');
    const text = behind
      ? `This map is out of date. Your latest changes were not read: ${cause}. Trying again.`
      : `The codebase was not read: ${cause}.`;
    return { tone: 'red', text };
  }
  return behind ? { tone: 'amber', text: 'This map is out of date. Reading your latest changes…' } : null;
}

export function drawNote(root, note) {
  const old = root?.querySelector('.cb-behind') ?? null;
  const says = note ? `${note.tone} ${note.text}` : '';
  if ((old?.dataset.says ?? '') === says) {
    return;
  }
  old?.remove();
  if (note) {
    const el = h(
      'p',
      { class: 'banner cb-behind', 'data-tone': note.tone, 'data-says': says, role: 'status' },
      note.tone === 'amber' ? h('i', { class: 'spinner' }) : null,
      note.text,
    );
    root.querySelector('.cb-stage')?.append(el);
  }
}
